// "Originals": casino games in the style of shuffle.com / stake.com.
// Every game takes `!game <coin> <amount> [options]` (coin and amount in either order),
// supports $ amounts / half / all, records to ,history, and uses the coin's logo and color.
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COINS } from './config.js';
import { COLORS, makeEmbed, fmtUsd, coinAmount, coinAmountSigned, coinImage, random, randInt, sleep, safeHandler } from './util.js';
import { needCoin, betArgs, takeBet, pendingEmbed, resultEmbed, finishGame, cap } from './gamekit.js';
import { recordBet } from './history.js';
import { looksLikeDuel, startRpsDuel } from './duel.js';
import { renderCrash, chartsAvailable } from './crashchart.js';
import { hiloCommand } from './hilo.js';
import { renderWheel, rotationFor } from './wheelchart.js';
import { renderChicken } from './chickenchart.js';
import { renderPlinko } from './plinkochart.js';
import { renderBaccarat } from './bacchart.js';
import { renderRps } from './rpschart.js';
import { renderTower } from './towerchart.js';
import { holdBet, releaseBet } from './inplay.js'; // the slider Hi-Lo (replaced the old card game)

const EDGE = 0.99; // 1% house edge for multiplier games
const LIMBO_MAINTENANCE = true; // Limbo is switched off for now; set to false to turn it back on
const LIMBO_EDGE = 0.90; // Limbo only: 10% house edge (win chance = 90% ÷ target)
const fmtX = (x) => `${x >= 100 ? Math.round(x).toLocaleString('en-US') : x >= 10 ? x.toFixed(1) : x.toFixed(2)}x`;
const usdOf = (ctx, coin, units) => fmtUsd(ctx.market.usd(coin, units));
const btn = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const notYours = (i) => i.reply({ content: "This isn't your game. Start your own!", flags: MessageFlags.Ephemeral });

/** Standard opening for every game: parse coin + amount, validate extra options, take the bet. */
async function open(ctx, validate) {
  const [coinArg, amountArg, ...rest] = betArgs(ctx.args);
  const coin = await needCoin(ctx, coinArg);
  if (!coin) return null;
  const opts = validate ? await validate(rest) : {};
  if (opts === null) return null; // validate already replied with an error
  const bet = await takeBet(ctx, coin, amountArg);
  if (!bet) return null;
  return { coin, bet, ...opts };
}

/** Limbo/Crash outcome: P(result >= x) = edge / x. */
const rollMultiplier = (edge = EDGE) => Math.max(1, Math.floor((edge / (1 - random())) * 100) / 100);

/** For interactive games: refund if no move was made, otherwise cash out at the current multiplier. */
async function timeoutSettle(ctx, msg, { game, coin, bet, mult, moved, title, description, ...extra }) {
  const payout = moved ? Math.floor(bet * mult) : bet;
  // `extra` can carry a final picture (files + image) for games that draw one
  return finishGame(ctx, msg, { game, coin, bet, payout, title, description: `⏰ Timed out. ${moved ? 'Auto cashed out.' : 'Bet refunded.'}\n${description}`, ...extra });
}

// ───────────────────────────── Limbo ─────────────────────────────

const limbo = {
  name: 'limbo', aliases: ['lim'], category: 'originals',
  usage: 'limbo <coin> <amount> <target e.g. 2x>', description: 'Hit your target multiplier or higher',
  details: `Pick a target from 1.01x to 1,000,000x. The game rolls a multiplier; if it lands at or above your target you win bet × target. Win chance = ${LIMBO_EDGE * 100}% ÷ target.`,
  async run(ctx) {
    if (LIMBO_MAINTENANCE) return ctx.fail('can not run this game, under maintenance'); // nothing is bet
    const g = await open(ctx, async ([t]) => {
      const target = Number(String(t ?? '2').toLowerCase().replace('x', ''));
      if (!(target >= 1.01 && target <= 1_000_000)) { await ctx.fail('Target must be between `1.01x` and `1000000x`.'); return null; }
      return { target: Math.floor(target * 100) / 100 };
    });
    if (!g) return;
    const msg = await ctx.reply({ embeds: [pendingEmbed(ctx, 'limbo', '🎯 Limbo', `Target **${fmtX(g.target)}** · rolling...`, g.coin)] });
    await sleep(900);
    const result = rollMultiplier(LIMBO_EDGE);
    const payout = result >= g.target ? Math.floor(g.bet * g.target) : 0;
    if (payout) ctx.store.add(ctx.user.id, g.coin, payout);
    return msg.edit({ embeds: [resultEmbed(ctx, {
      game: 'limbo', coin: g.coin, bet: g.bet, payout,
      title: `🎯 ${fmtX(result)}`, description: `Target ${fmtX(g.target)} · ${(LIMBO_EDGE / g.target * 100).toFixed(2)}% chance`,
    })] });
  },
};

// ───────────────────────────── Crash ─────────────────────────────

const CRASH_SPEED = 0.08;          // multiplier = e^(0.08 · seconds): 2x ≈ 9s, 10x ≈ 29s
const CRASH_TICK_MS = 1100;
const CRASH_MAX = 1000;
const CRASH_RECENT = 10; // crash points remembered for the pills at the top of the chart

/** The chart picture for one moment of a round, as message fields (empty if charts are off). */
function crashFrame(store, o) {
  const png = renderCrash({ speed: CRASH_SPEED, recent: store.data.crashHistory ?? [], ...o });
  return png ? { files: [new AttachmentBuilder(png, { name: 'crash.png' })], attachments: [] } : {};
}
const withChart = (embed) => (chartsAvailable() ? embed.setImage('attachment://crash.png') : embed);

const crash = {
  name: 'crash', aliases: ['cr'], category: 'originals',
  usage: 'crash <coin> <amount> [auto cash-out e.g. 2x]', description: 'Cash out before the rocket crashes',
  details: 'The multiplier climbs until it crashes at a random point. Press **Cash out** to lock in bet × multiplier. Add an auto cash-out like `2x` to cash out automatically.',
  async run(ctx) {
    const g = await open(ctx, async ([a]) => {
      if (!a) return { auto: null };
      const auto = Number(String(a).toLowerCase().replace('x', ''));
      if (!(auto >= 1.01 && auto <= CRASH_MAX)) { await ctx.fail(`Auto cash-out must be between \`1.01x\` and \`${CRASH_MAX}x\`.`); return null; }
      return { auto };
    });
    if (!g) return;
    const { coin, bet, auto } = g;
    const crashAt = Math.min(rollMultiplier(), CRASH_MAX);
    let start = null; // set when the rocket launches (after the countdown)
    const multAt = (t = Date.now()) => (start == null ? 1 : Math.floor(Math.exp(CRASH_SPEED * ((t - start) / 1000)) * 100) / 100);
    let done = false;
    let timer = null;
    let collector = null;
    let shown = 1; // the multiplier currently on the player's screen (what Cash out pays)

    const live = (m) => withChart(makeEmbed({
      user: ctx.user, title: '📈 Crash', color: COINS[coin].color, thumbnail: coinImage(coin),
      description: `${chartsAvailable() ? '' : `## ${fmtX(m)}\n`}${coinAmount(bet, coin)} → **${usdOf(ctx, coin, Math.floor(bet * m))}**${auto ? `\nAuto cash-out at ${fmtX(auto)}` : ''}`,
    }));
    const secondsAt = (t = Date.now()) => (start == null ? 0 : (t - start) / 1000);
    const secondsFor = (m) => Math.log(m) / CRASH_SPEED; // when the curve reaches multiplier m
    const rows = (m, locked = false) => [new ActionRowBuilder().addComponents(
      btn('crash_cash', locked ? 'Launching…' : `Cash out ${fmtX(m)}`, ButtonStyle.Success).setDisabled(locked),
    )];
    const countdown = (n) => withChart(makeEmbed({
      user: ctx.user, title: '📈 Crash', color: COINS[coin].color, thumbnail: coinImage(coin),
      description: `${chartsAvailable() ? '' : `## 🚀 Launching in ${n}…\n`}${coinAmount(bet, coin)} (${usdOf(ctx, coin, bet)})${auto ? ` · auto cash-out at ${fmtX(auto)}` : ''}
Press **Cash out** before it crashes.`,
    }));

    const end = async (target, cashedAt) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      collector?.stop();
      const won = cashedAt != null;
      // Remember this round's crash point for the pills, then draw the final chart.
      ctx.store.data.crashHistory = [crashAt, ...(ctx.store.data.crashHistory ?? [])].slice(0, CRASH_RECENT);
      const shown = won ? cashedAt : crashAt;
      const frame = crashFrame(ctx.store, {
        state: won ? 'cashed' : 'crashed', mult: shown, elapsed: shown > 1 ? secondsFor(shown) : 0, crashAt,
      });
      await finishGame(ctx, target, {
        ...frame, image: frame.files ? 'attachment://crash.png' : undefined,
        game: 'crash', coin, bet, payout: won ? Math.floor(bet * cashedAt) : 0,
        title: won ? `📈 Cashed out at ${fmtX(cashedAt)}` : `💥 Crashed at ${fmtX(crashAt)}`,
        description: won ? `It crashed at ${fmtX(crashAt)}.` : 'You didn\'t cash out in time.',
      });
    };

    // Countdown with the button locked, so nobody cashes out by accident before launch.
    const msg = await ctx.reply({ embeds: [countdown(3)], components: rows(1, true), ...crashFrame(ctx.store, { state: 'countdown', count: 3, mult: 1, elapsed: 0 }) });
    for (const n of [2, 1]) {
      await sleep(1000);
      await msg.edit({ embeds: [countdown(n)], components: rows(1, true), ...crashFrame(ctx.store, { state: 'countdown', count: n, mult: 1, elapsed: 0 }) }).catch(() => {});
    }
    await sleep(1000);
    start = Date.now();
    if (crashAt <= 1) return end(msg, null); // instant crash (1% of rounds)
    await msg.edit({ embeds: [live(1)], components: rows(1), ...crashFrame(ctx.store, { state: 'live', mult: 1, elapsed: 0 }) }).catch(() => {});

    // One frame at a time: the next update is only sent after the previous one is on screen, so the picture
    // never falls behind the game. `shown` is what the player sees, and Cash out pays exactly that.
    const tick = async () => {
      if (done) return;
      const startedAt = Date.now();
      const m = multAt();
      if (auto && m >= auto && auto < crashAt) return end(msg, auto);
      if (m >= crashAt) return end(msg, null);
      await msg.edit({ embeds: [live(m)], components: rows(m), ...crashFrame(ctx.store, { state: 'live', mult: m, elapsed: secondsAt() }) }).catch(() => {});
      if (done) return;
      shown = m;
      timer = setTimeout(() => tick().catch((e) => console.error('[crash]', e)), Math.max(150, CRASH_TICK_MS - (Date.now() - startedAt)));
    };
    timer = setTimeout(() => tick().catch((e) => console.error('[crash]', e)), CRASH_TICK_MS);

    collector = msg.createMessageComponentCollector({ time: 120_000 });
    collector.on('collect', safeHandler('crash', async (i) => {
      if (i.user.id !== ctx.user.id) return notYours(i);
      if (done) return i.deferUpdate();
      // Pay what's on the button the player pressed. The round only ends once the crash is about to be shown,
      // so anything still on screen is below the crash point.
      const m = shown;
      if (start == null || m < 1.01) return i.deferUpdate(); // not launched yet / no gain yet
      return end(i, Math.min(m, Math.floor((crashAt - 0.01) * 100) / 100));
    }));
    collector.on('end', () => { if (!done) end(msg, null).catch(() => {}); });
  },
};

// ───────────────────────────── Mines ─────────────────────────────

const MINE_CHOICES = [3, 5, 10, 15, 19]; // allowed mine counts
const MINE_ROWS = 5;   // 5 rows × 5 = 25 tiles, like the real game. That fills Discord's 5 button rows,
const MINE_TILES = MINE_ROWS * 5; // so the Cash out button sits on a small second message below.

const mines = {
  name: 'mines', aliases: ['mine', 'm'], category: 'originals',
  usage: 'mines <coin> <amount> [3|5|10|15|19 mines]', description: 'Reveal gems, dodge mines, cash out anytime',
  details: `A ${MINE_TILES}-tile board hides mines (default 3). Each gem raises your multiplier; hit a mine and you lose. Cash out whenever you like.\n**More mines = much bigger multipliers.** The board shows the next five multipliers and the prize for clearing it.`,
  async run(ctx) {
    const g = await open(ctx, async ([n]) => {
      const count = Number(n ?? 3);
      if (!MINE_CHOICES.includes(count)) { await ctx.fail(`Pick ${MINE_CHOICES.map((x) => `\`${x}\``).join(', ')} mines.`); return null; }
      return { count };
    });
    if (!g) return;
    const { coin, bet, count } = g;
    const mineSet = new Set();
    while (mineSet.size < count) mineSet.add(randInt(0, MINE_TILES - 1));
    const revealed = new Set();
    let done = false;

    const multFor = (k) => {
      let m = EDGE;
      for (let i = 0; i < k; i++) m *= (MINE_TILES - i) / (MINE_TILES - count - i);
      return k === 0 ? 1 : m;
    };
    // The next few multipliers, so you can see how fast they climb with more mines.
    const ladder = (k) => {
      const steps = [];
      for (let n = k + 1; n <= Math.min(k + 5, MINE_TILES - count); n++) steps.push(fmtX(multFor(n)));
      return steps.join(' → ') || 'none left';
    };
    const embed = () => {
      const k = revealed.size;
      return makeEmbed({
        user: ctx.user, title: '💣 Mines', color: COINS[coin].color, thumbnail: coinImage(coin),
        description: [
          `${count} mines · ${k} gem${k === 1 ? '' : 's'} found`,
          `Now **${fmtX(multFor(k))}** (${usdOf(ctx, coin, Math.floor(bet * multFor(k)))})`,
          `Next gems: ${ladder(k)}`,
          `Clear the board: **${fmtX(multFor(MINE_TILES - count))}**`,
        ].join('\n'),
      });
    };
    const board = (showAll = false, boom = -1) => {
      const rows = [];
      for (let r = 0; r < MINE_ROWS; r++) {
        const row = new ActionRowBuilder();
        for (let c = 0; c < 5; c++) {
          const idx = r * 5 + c;
          const b = new ButtonBuilder().setCustomId(`mine_${idx}`);
          if (revealed.has(idx)) b.setEmoji('💎').setStyle(ButtonStyle.Success).setDisabled(true);
          else if (showAll) b.setEmoji(mineSet.has(idx) ? (idx === boom ? '💥' : '💣') : '💎').setStyle(idx === boom ? ButtonStyle.Danger : ButtonStyle.Secondary).setDisabled(true);
          else b.setEmoji('❔').setStyle(ButtonStyle.Secondary);
          row.addComponents(b);
        }
        rows.push(row);
      }
      if (!showAll) {
        rows.push(new ActionRowBuilder().addComponents(
          btn('mine_cash', `Cash out ${fmtX(multFor(revealed.size))}`, ButtonStyle.Success).setDisabled(revealed.size === 0),
        ));
      }
      return rows;
    };

    // Message 1: status + the 25 tiles. Message 2: just the Cash out button (removed when the game ends).
    const part1 = (rows, e) => ({ embeds: [e], components: rows.slice(0, 5) });
    const part2 = (rows) => ({ content: '💰', components: rows.slice(5) });
    const msg = await ctx.reply(part1(board(), embed()));
    const msg2 = await ctx.reply(part2(board()));
    const collectors = [msg, msg2].map((x) => x.createMessageComponentCollector({ time: 120_000 }));
    const stopAll = (reason) => collectors.forEach((c) => c.stop(reason));

    // Updates both messages; the one that was clicked is answered through the click itself.
    const show = async (i, rows, e) => {
      const onSecond = i?.message?.id != null && i.message.id === msg2.id;
      if (rows.length <= 5) { // game over: no Cash out row left, so drop the second message
        if (i && onSecond) await i.deferUpdate().catch(() => {});
        msg2.delete().catch(() => {});
        return i && !onSecond ? i.update(part1(rows, e)) : msg.edit(part1(rows, e));
      }
      if (!i) return Promise.all([msg.edit(part1(rows, e)), msg2.edit(part2(rows))]);
      if (onSecond) { await i.update(part2(rows)); return msg.edit(part1(rows, e)).catch(() => {}); }
      await i.update(part1(rows, e));
      return msg2.edit(part2(rows)).catch(() => {});
    };

    const end = (i, payout, title, boom, note) => {
      done = true;
      stopAll('done');
      if (payout > 0) ctx.store.add(ctx.user.id, coin, payout);
      const e = resultEmbed(ctx, { game: 'mines', coin, bet, payout, title, description: `${note ? `${note}\n` : ''}${count} mines · ${revealed.size} gems` });
      return show(i, board(true, boom), e);
    };

    const onClick = safeHandler('mines', async (i) => {
      if (i.user.id !== ctx.user.id) return notYours(i);
      if (done) return i.deferUpdate();
      collectors.forEach((c) => c.resetTimer());
      if (i.customId === 'mine_cash') {
        const m = multFor(revealed.size);
        return end(i, Math.floor(bet * m), `💎 Cashed out at ${fmtX(m)}`);
      }
      const idx = Number(i.customId.slice(5));
      if (revealed.has(idx)) return i.deferUpdate();
      if (mineSet.has(idx)) return end(i, 0, '💥 Boom! You hit a mine', idx);
      revealed.add(idx);
      if (revealed.size === MINE_TILES - count) {
        const m = multFor(revealed.size);
        return end(i, Math.floor(bet * m), `💎 Cleared the board! ${fmtX(m)}`);
      }
      return show(i, board(), embed());
    });
    collectors.forEach((c) => c.on('collect', onClick));
    collectors[0].on('end', (_, reason) => {
      if (done || reason === 'done') return;
      // Timed out: cash out if any gems were found, otherwise refund.
      const moved = revealed.size > 0;
      end(null, moved ? Math.floor(bet * multFor(revealed.size)) : bet, '💣 Mines', -1, `⏰ Timed out. ${moved ? 'Auto cashed out.' : 'Bet refunded.'}`).catch(() => {});
    });
  },
};

// ───────────────────────────── Plinko ─────────────────────────────

// 12 rows → 13 buckets. ~99% return on every risk level.
const PLINKO = {
  low: [10, 3, 1.6, 1.4, 1.1, 1, 0.5, 1, 1.1, 1.4, 1.6, 3, 10],
  medium: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
  high: [170, 24, 8.1, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 8.1, 24, 170],
};
const RISK_ALIASES = { l: 'low', low: 'low', m: 'medium', med: 'medium', medium: 'medium', h: 'high', high: 'high' };

const PLINKO_ROWS = 12;
const PLINKO_W = 13; // 13 buckets, board is 13 cells wide

// One board frame, drawn in a code block so columns line up. `depth` = how many rows the ball
// has fallen (null before a drop); `path` = the ball's column at each depth; `landed` highlights a bucket.
function plinkoBoard(table, path, depth, landed) {
  const lines = [];
  for (let d = 0; d <= PLINKO_ROWS; d++) {
    let row = '';
    for (let col = 0; col < PLINKO_W; col++) {
      if (path && depth != null && d === depth && col === path[d]) row += 'O';       // the ball
      else if (d > 0 && d <= PLINKO_ROWS && col % 2 === d % 2) row += '.';           // staggered pegs
      else row += ' ';
    }
    lines.push(row);
  }
  const strip = table.map((m, i) => (i === landed ? `[${m}]` : ` ${m} `)).join('');
  return '```\n' + lines.join('\n') + '\n' + '─'.repeat(PLINKO_W) + '\n' + strip + '\n```';
}

// Ball column at each depth 0..12. Final bucket = number of right bounces. `rightsAt[d]` = right bounces after d rows.
function plinkoPath() {
  const path = [6];
  const rightsAt = [0];
  let rights = 0;
  for (let d = 1; d <= PLINKO_ROWS; d++) {
    if (randInt(0, 1)) rights++;
    rightsAt.push(rights);
    path.push(Math.max(0, Math.min(PLINKO_W - 1, Math.round(6 + rights - d / 2))));
  }
  return { path, bucket: rights, rightsAt };
}

// The board as a picture (falls back to the text board if pictures are off).
function plinkoView(table, opts, textBoard) {
  const png = renderPlinko({ table, rows: PLINKO_ROWS, ...opts });
  if (!png) return { text: `\n${textBoard}`, files: [] };
  return { text: '', files: [new AttachmentBuilder(png, { name: 'plinko.png' })], image: 'attachment://plinko.png' };
}

const plinko = {
  name: 'plinko', aliases: ['pl'], category: 'originals',
  usage: 'plinko <coin> <amount> [low|medium|high]', description: 'Drop balls down the pegboard for up to 170x',
  details: 'Press **Drop ball** to send a ball bouncing through 12 rows of pegs into a bucket; edge buckets pay the most. Keep dropping the same bet until you press Done.\n' +
    Object.entries(PLINKO).map(([k, v]) => `**${cap(k)}:** ${v.slice(0, 7).join(' · ')}…`).join('\n'),
  async run(ctx) {
    // Validate risk, then take the FIRST bet so the game can't start for free.
    const [coinArg, amountArg, ...rest] = betArgs(ctx.args);
    const coin = await needCoin(ctx, coinArg);
    if (!coin) return;
    const risk = RISK_ALIASES[(rest[0] ?? 'medium').toLowerCase()];
    if (!risk) return ctx.fail('Risk must be `low`, `medium` or `high`.');
    const bet = await takeBet(ctx, coin, amountArg);
    if (!bet) return;
    const table = PLINKO[risk];

    let drops = 0;
    let profit = 0; // running net across all drops, in units
    let sideUsd = 0; // whole-wallet bets: dollar result of the other coins (settled on the first drop)
    let dropping = false;
    let done = false;

    const header = () => {
      const bal = ctx.store.get(ctx.user.id, coin);
      return [
        `**${cap(risk)} risk** · bet ${coinAmount(bet, coin)} ${coin} per drop`,
        drops ? `Drops: **${drops}** · P/L: ${profit >= 0 ? '✅' : '❌'} ${coinAmountSigned(profit, coin)} (${fmtUsd(ctx.market.usd(coin, Math.abs(profit)))})` : 'Press **Drop ball** to play.',
        `Balance: ${coinAmount(bal, coin)} ${coin}`,
      ].join('\n');
    };
    const idleView = () => plinkoView(table, {}, plinkoBoard(table, null, null, null));
    const idleEmbed = (note, v = idleView()) => {
      const e = makeEmbed({
        user: ctx.user, title: '🔻 Plinko', color: COINS[coin].color, thumbnail: coinImage(coin),
        description: `${note ? `${note}\n` : ''}${header()}${v.text}`,
      });
      if (v.image) e.setImage(v.image);
      return e;
    };
    const rows = (disabled) => [new ActionRowBuilder().addComponents(
      btn('plinko_drop', '🔻 Drop ball', ButtonStyle.Success).setDisabled(disabled),
      btn('plinko_done', 'Done', ButtonStyle.Secondary).setDisabled(disabled),
    )];

    const first = idleView();
    const msg = await ctx.reply({ embeds: [idleEmbed(null, first)], files: first.files, components: rows(false) });
    const collector = msg.createMessageComponentCollector({ time: 180_000 });

    const finishUp = async (target, note) => {
      done = true;
      collector.stop('done');
      if (drops === 0) {
        // No ball dropped: give the bet back (and every other coin of a whole-wallet bet)
        ctx.store.add(ctx.user.id, coin, bet);
        for (const x of ctx.allIn?.sides ?? []) ctx.store.add(ctx.user.id, x.c, x.units);
        releaseBet(ctx.store, ctx.user.id, coin, bet, 'plinko'); // refunded, so no longer in play
        for (const x of ctx.allIn?.sides ?? []) releaseBet(ctx.store, ctx.user.id, x.c, x.units, 'plinko');
        if (ctx.allIn) ctx.allIn.settled = [];
        note = `${note} Bet refunded.`;
      }
      const payload = {
        attachments: [], files: [],
        embeds: [makeEmbed({
          user: ctx.user, title: '🔻 Plinko', color: profit > 0 ? COLORS.win : profit < 0 ? COLORS.lose : COLORS.push,
          thumbnail: coinImage(coin),
          description: `${note}\n**${drops}** drop${drops === 1 ? '' : 's'} · net ${profit >= 0 ? '✅' : '❌'} ${coinAmountSigned(profit, coin)} (${fmtUsd(ctx.market.usd(coin, Math.abs(profit)))})${sideUsd ? `\nOther coins (whole wallet): ${sideUsd >= 0 ? '+' : '-'}${fmtUsd(Math.abs(sideUsd))}` : ''}\nBalance: ${coinAmount(ctx.store.get(ctx.user.id, coin), coin)} ${coin}`,
        })],
        components: [],
      };
      return target.update ? target.update(payload) : target.edit(payload);
    };

    collector.on('collect', safeHandler('plinko', async (i) => {
      if (i.user.id !== ctx.user.id) return notYours(i);
      if (done) return i.deferUpdate();

      if (i.customId === 'plinko_done') return finishUp(i, 'Thanks for playing!');

      // Drop: charge the bet (the first was already taken when the game started).
      if (dropping) return i.deferUpdate();
      if (drops > 0 && !ctx.store.take(ctx.user.id, coin, bet)) {
        return i.reply({ content: `You can't afford another ${coinAmount(bet, coin)} ${coin} drop.`, flags: MessageFlags.Ephemeral });
      }
      if (drops > 0) holdBet(ctx.store, ctx.user.id, coin, bet, 'plinko', ctx.message?.channelId ?? ctx.message?.channel?.id); // crash protection
      dropping = true;
      await i.deferUpdate();

      const { path, bucket, rightsAt } = plinkoPath();
      // Animate the ball down the board (every 3rd row: each frame is a new picture).
      for (let d = 0; d < PLINKO_ROWS; d += 3) {
        const v = plinkoView(table, { depth: d, rights: rightsAt[d] }, plinkoBoard(table, path, d, null));
        const e = makeEmbed({ user: ctx.user, title: '🔻 Plinko · dropping…', color: COINS[coin].color, thumbnail: coinImage(coin), description: `${header()}${v.text}` });
        if (v.image) e.setImage(v.image);
        await msg.edit({ embeds: [e], files: v.files, attachments: [], components: rows(true) }).catch(() => {});
        await sleep(v.image ? 350 : 260);
      }

      const mult = table[bucket];
      const payout = Math.floor(bet * mult);
      if (payout) ctx.store.add(ctx.user.id, coin, payout);
      const firstWholeWallet = ctx.allIn && !ctx.allIn.settled;
      recordBet(ctx, 'plinko', coin, bet, payout);
      if (firstWholeWallet) sideUsd = ctx.allIn.settled.slice(1).reduce((t, x) => t + ctx.market.usd(x.c, x.payout - x.bet), 0);
      const dropUsd = ctx.market.usd(coin, payout - bet) + (firstWholeWallet ? sideUsd : 0);
      drops += 1;
      profit += payout - bet;
      dropping = false;
      if (done) return;

      const v = plinkoView(table, { depth: PLINKO_ROWS, rights: bucket, landed: bucket }, plinkoBoard(table, path, PLINKO_ROWS, bucket));
      const e = makeEmbed({
        user: ctx.user, title: `🔻 ${mult}x`, color: payout > bet ? COLORS.win : payout < bet ? COLORS.lose : COLORS.push,
        thumbnail: coinImage(coin),
        description: `### ${dropUsd >= 0 ? '+' : '-'}${fmtUsd(Math.abs(dropUsd))}${firstWholeWallet ? ' (whole wallet)' : ''}\n${header()}${v.text}`,
      });
      if (v.image) e.setImage(v.image);
      await msg.edit({ embeds: [e], files: v.files, attachments: [], components: rows(false) }).catch(() => {});
    }));

    collector.on('end', (_, reason) => {
      if (done || reason === 'done') return;
      finishUp(msg, '⏰ Timed out.').catch(() => {});
    });
  },
};

// Playing cards (used by Baccarat)
const RANK_NAMES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];
const drawCard = () => ({ rank: randInt(1, 13), suit: SUITS[randInt(0, 3)] });
const cardText = (c) => `\`${RANK_NAMES[c.rank - 1]}${c.suit}\``;

// ───────────────────────────── Keno ─────────────────────────────

const KENO_SIZE = 40;
const KENO_DRAW = 10;
const comb = (n, k) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r; };
// Payout tables built so every pick count returns ~97%.
const KENO_PAY = {};
for (let n = 1; n <= 10; n++) {
  const minHit = n <= 2 ? 1 : Math.floor(n / 2);
  const p = (h) => (comb(n, h) * comb(KENO_SIZE - n, KENO_DRAW - h)) / comb(KENO_SIZE, KENO_DRAW);
  let ev = 0;
  for (let h = minHit; h <= n; h++) ev += p(h) * 3 ** (h - minHit);
  KENO_PAY[n] = {};
  for (let h = minHit; h <= n; h++) KENO_PAY[n][h] = Math.round(((3 ** (h - minHit)) * 0.97 / ev) * 100) / 100;
}

const keno = {
  name: 'keno', aliases: ['kn'], category: 'originals',
  usage: 'keno <coin> <amount> <1-10 numbers from 1-40 | random N>', description: 'Pick numbers, 10 get drawn',
  details: 'Pick up to 10 numbers from 1–40 (or `random 5` for 5 random picks). 10 numbers are drawn; more hits pay more.\nExample: `!keno btc $1 4 8 15 16 23 40`',
  async run(ctx) {
    const g = await open(ctx, async (rest) => {
      let picks;
      if (!rest.length || /^(r|rand|random)$/i.test(rest[0])) {
        const n = Number(rest[1] ?? 5);
        if (!Number.isInteger(n) || n < 1 || n > 10) { await ctx.fail('Random picks must be 1–10, e.g. `random 5`.'); return null; }
        const set = new Set();
        while (set.size < n) set.add(randInt(1, KENO_SIZE));
        picks = [...set];
      } else {
        picks = [...new Set(rest.join(' ').split(/[\s,]+/).filter(Boolean).map(Number))];
        if (!picks.length || picks.length > 10 || picks.some((x) => !Number.isInteger(x) || x < 1 || x > KENO_SIZE)) {
          await ctx.fail('Pick 1–10 different numbers from 1 to 40, e.g. `!keno btc $1 3 7 21`.');
          return null;
        }
      }
      return { picks: picks.sort((a, b) => a - b) };
    });
    if (!g) return;
    const drawn = new Set();
    while (drawn.size < KENO_DRAW) drawn.add(randInt(1, KENO_SIZE));
    const hits = g.picks.filter((x) => drawn.has(x));
    const mult = KENO_PAY[g.picks.length][hits.length] ?? 0;

    const msg = await ctx.reply({ embeds: [pendingEmbed(ctx, 'keno', '🔢 Keno', `Your picks: ${g.picks.join(' ')}\nDrawing...`, g.coin)] });
    await sleep(1200);
    const payout = Math.floor(g.bet * mult);
    if (payout) ctx.store.add(ctx.user.id, g.coin, payout);
    const table = Object.entries(KENO_PAY[g.picks.length]).map(([h, m]) => (Number(h) === hits.length ? `**${h}→${m}x**` : `${h}→${m}x`)).join(' · ');
    return msg.edit({ embeds: [resultEmbed(ctx, {
      game: 'keno', coin: g.coin, bet: g.bet, payout,
      title: `🔢 ${hits.length}/${g.picks.length} hits${mult ? ` · ${mult}x` : ''}`,
      description: `Picks: ${g.picks.map((x) => (drawn.has(x) ? `**${x}**✅` : `${x}`)).join(' ')}\nDrawn: ${[...drawn].sort((a, b) => a - b).join(' ')}\nPays: ${table}`,
    })] });
  },
};

// ───────────────────────────── Tower ─────────────────────────────

const TOWER_LEVELS = 8;
const TOWER_MODES = {
  easy: { tiles: 4, safe: 3 },
  medium: { tiles: 3, safe: 2 },
  hard: { tiles: 2, safe: 1 },
  expert: { tiles: 3, safe: 1 },
};

const tower = {
  name: 'tower', aliases: ['towers', 'dragon'], category: 'originals',
  usage: 'tower <coin> <amount> [easy|medium|hard|expert]', description: 'Climb 8 levels, cash out anytime',
  details: 'Pick a safe tile on each level to climb. Easy: 3 of 4 tiles safe · Medium: 2 of 3 · Hard: 1 of 2 · Expert: 1 of 3. Cash out whenever you like.',
  async run(ctx) {
    const g = await open(ctx, async ([d]) => {
      const mode = (d ?? 'medium').toLowerCase();
      if (!TOWER_MODES[mode]) { await ctx.fail('Difficulty must be `easy`, `medium`, `hard` or `expert`.'); return null; }
      return { mode };
    });
    if (!g) return;
    const { coin, bet, mode } = g;
    const { tiles, safe } = TOWER_MODES[mode];
    // For each level, which tiles are safe
    const layout = Array.from({ length: TOWER_LEVELS }, () => {
      const s = new Set();
      while (s.size < safe) s.add(randInt(0, tiles - 1));
      return s;
    });
    const picks = [];      // safe tiles chosen so far, one per level
    let failedPick = -1;   // the tile that broke, if any
    let done = false;
    const multFor = (lvl) => (lvl === 0 ? 1 : 0.98 * (tiles / safe) ** lvl);

    const drawTower = (reveal = false, failedAt = -1) => {
      const lines = [];
      for (let lvl = TOWER_LEVELS - 1; lvl >= 0; lvl--) {
        let row = '';
        for (let t = 0; t < tiles; t++) {
          if (lvl < picks.length) row += picks[lvl] === t ? '🟩' : '⬛';
          else if (lvl === failedAt) row += failedPick === t ? '💥' : layout[lvl].has(t) ? '🟢' : '⬛';
          else if (reveal) row += layout[lvl].has(t) ? '🟢' : '⬛';
          else row += lvl === picks.length ? '❔' : '⬛';
        }
        lines.push(`${row} \`${fmtX(multFor(lvl + 1))}\``);
      }
      return lines.join('\n');
    };
    // Tower picture (wall, dragon, $ per level, tiles). Text tower if pictures are off.
    const picture = (reveal = false, failedAt = -1) => {
      const values = Array.from({ length: TOWER_LEVELS }, (_, lvl) => usdOf(ctx, coin, Math.floor(bet * multFor(lvl + 1))));
      const png = renderTower({ tiles, values, picks, layout, reveal, failedAt, failedPick });
      return png ? { files: [new AttachmentBuilder(png, { name: 'tower.png' })], attachments: [] } : null;
    };
    const embed = (pic) => {
      const e = makeEmbed({
        user: ctx.user, title: `🗼 Tower · ${cap(mode)}`, color: COINS[coin].color, thumbnail: coinImage(coin),
        description: `${pic ? '' : `${drawTower()}\n`}Level **${picks.length}/${TOWER_LEVELS}** · Now **${fmtX(multFor(picks.length))}** (${usdOf(ctx, coin, Math.floor(bet * multFor(picks.length)))})${pic ? ' · pick a tile' : ''}`,
      });
      return pic ? e.setImage('attachment://tower.png') : e;
    };
    const view = () => {
      const pic = picture();
      return { embeds: [embed(pic)], components: rows(), ...(pic ?? {}) };
    };
    const rows = () => [
      new ActionRowBuilder().addComponents(...Array.from({ length: tiles }, (_, t) => btn(`tw_${t}`, `${t + 1}`, ButtonStyle.Primary))),
      new ActionRowBuilder().addComponents(btn('tw_cash', `Cash out ${fmtX(multFor(picks.length))}`, ButtonStyle.Success).setDisabled(picks.length === 0)),
    ];

    const msg = await ctx.reply(view());
    const collector = msg.createMessageComponentCollector({ time: 120_000 });
    const end = (target, payout, title, failedAt = -1) => {
      done = true;
      collector.stop('done');
      const pic = picture(true, failedAt);
      return finishGame(ctx, target, {
        game: 'tower', coin, bet, payout, title,
        description: pic ? `${cap(mode)} · level ${picks.length}/${TOWER_LEVELS}` : drawTower(true, failedAt),
        ...(pic ?? {}), image: pic ? 'attachment://tower.png' : undefined,
      });
    };

    collector.on('collect', safeHandler('tower', async (i) => {
      if (i.user.id !== ctx.user.id) return notYours(i);
      if (done) return i.deferUpdate();
      collector.resetTimer();
      if (i.customId === 'tw_cash') {
        const m = multFor(picks.length);
        return end(i, Math.floor(bet * m), `🗼 Cashed out at ${fmtX(m)}`);
      }
      const t = Number(i.customId.slice(3));
      const lvl = picks.length;
      if (!layout[lvl].has(t)) {
        failedPick = t;
        return end(i, 0, `🗼 Fell on level ${lvl + 1}`, lvl);
      }
      picks.push(t);
      if (picks.length === TOWER_LEVELS) {
        const m = multFor(TOWER_LEVELS);
        return end(i, Math.floor(bet * m), `🗼 Reached the top! ${fmtX(m)}`);
      }
      return i.update(view());
    }));
    collector.on('end', (_, reason) => {
      if (done || reason === 'done') return;
      done = true;
      const pic = picture(true);
      timeoutSettle(ctx, msg, {
        game: 'tower', coin, bet, mult: multFor(picks.length), moved: picks.length > 0, title: '🗼 Tower', description: `Level ${picks.length}`,
        ...(pic ?? {}), image: pic ? 'attachment://tower.png' : undefined,
      }).catch(() => {});
    });
  },
};

// ───────────────────────────── Chicken Road ─────────────────────────────

// Each lane the chicken survives with `survive` chance. Lane k pays 0.99 ÷ survive^k (1% house edge).
const CHICKEN_MODES = {
  easy: { survive: 0.9, lanes: 24 },
  medium: { survive: 0.84, lanes: 20 },
  hard: { survive: 0.7, lanes: 16 },
  hardcore: { survive: 0.55, lanes: 12 },
};

const chicken = {
  name: 'chicken', aliases: ['chickenroad', 'road', 'ck'], category: 'originals',
  usage: 'chicken <coin> <amount> [easy|medium|hard|hardcore]', description: 'Cross the road lane by lane, cash out before a car hits',
  details: 'Press **Go** to hop one lane: each lane raises your multiplier, but a car can hit you. **Cash out** whenever you like. '
    + 'Easy: 24 lanes, 10% hit chance per lane · Medium: 20 lanes, 16% · Hard: 16 lanes, 30% · Hardcore: 12 lanes, 45%. Lane multipliers = 0.99 ÷ (survive chance)^lane.',
  async run(ctx) {
    const g = await open(ctx, async ([d]) => {
      const mode = (d ?? 'medium').toLowerCase();
      if (!CHICKEN_MODES[mode]) { await ctx.fail('Difficulty must be `easy`, `medium`, `hard` or `hardcore`.'); return null; }
      return { mode };
    });
    if (!g) return;
    const { coin, bet, mode } = g;
    const { survive, lanes } = CHICKEN_MODES[mode];
    const mults = Array.from({ length: lanes }, (_, k) => Math.floor((0.99 / survive ** (k + 1)) * 100) / 100);
    let pos = 0; // lanes crossed
    let done = false;
    let seed = randInt(1, 1_000_000);
    const multNow = () => (pos ? mults[pos - 1] : 1);

    const frame = (state) => {
      const png = renderChicken({ mults, pos, state, seed: seed++ });
      return png ? { files: [new AttachmentBuilder(png, { name: 'chicken.png' })], attachments: [] } : null;
    };
    // Text road for when pictures are off: 🐔 on the lane it reached, next few lanes after it.
    const textRoad = (state) => {
      const from = Math.max(0, pos - 1);
      const cells = [];
      for (let k = from; k < Math.min(lanes, from + 5); k++) {
        const icon = k === pos - 1 ? (state === 'hit' ? '💥' : '🐔') : k < pos ? '✅' : '⬛';
        cells.push(`${icon} \`${fmtX(mults[k])}\``);
      }
      return `${pos === 0 ? '🐔 ' : ''}${cells.join('  ')}`;
    };
    const embed = (pic, state = 'playing') => {
      const e = makeEmbed({
        user: ctx.user, title: `🐔 Chicken Road · ${cap(mode)}`, color: COINS[coin].color, thumbnail: coinImage(coin),
        description: `${pic ? '' : `${textRoad(state)}\n`}Lane **${pos}/${lanes}** · Now **${fmtX(multNow())}** (${usdOf(ctx, coin, Math.floor(bet * multNow()))})${pos < lanes ? ` · Next **${fmtX(mults[pos])}**` : ''}`,
      });
      return pic ? e.setImage('attachment://chicken.png') : e;
    };
    const rows = () => [new ActionRowBuilder().addComponents(
      btn('ck_go', `Go → ${fmtX(mults[pos])}`, ButtonStyle.Primary),
      btn('ck_cash', `Cash out ${fmtX(multNow())}`, ButtonStyle.Success).setDisabled(pos === 0),
    )];
    const view = () => {
      const pic = frame('playing');
      return { embeds: [embed(pic)], components: rows(), ...(pic ?? {}) };
    };

    const msg = await ctx.reply(view());
    const collector = msg.createMessageComponentCollector({ time: 120_000 });
    const end = (target, payout, title, state) => {
      done = true;
      collector.stop('done');
      const pic = frame(state);
      return finishGame(ctx, target, {
        game: 'chicken', coin, bet, payout, title,
        description: `${pic ? '' : `${textRoad(state)}\n`}${cap(mode)} · lane ${pos}/${lanes}`,
        ...(pic ?? {}), image: pic ? 'attachment://chicken.png' : undefined,
      });
    };

    collector.on('collect', safeHandler('chicken', async (i) => {
      if (i.user.id !== ctx.user.id) return notYours(i);
      if (done) return i.deferUpdate();
      collector.resetTimer();
      if (i.customId === 'ck_cash') {
        if (pos === 0) return i.deferUpdate();
        return end(i, Math.floor(bet * multNow()), `🐔 Cashed out at ${fmtX(multNow())}`, 'cashed');
      }
      // Go: hop one lane
      pos++;
      if (random() >= survive) return end(i, 0, `🐔 Hit by a car on lane ${pos}`, 'hit');
      if (pos === lanes) return end(i, Math.floor(bet * mults[pos - 1]), `🐔 Made it across! ${fmtX(mults[pos - 1])}`, 'cashed');
      return i.update(view());
    }));
    collector.on('end', (_, reason) => {
      if (done || reason === 'done') return;
      done = true;
      const pic = frame(pos > 0 ? 'cashed' : 'playing');
      timeoutSettle(ctx, msg, {
        game: 'chicken', coin, bet, mult: multNow(), moved: pos > 0, title: '🐔 Chicken Road', description: `Lane ${pos}/${lanes}`,
        ...(pic ?? {}), image: pic ? 'attachment://chicken.png' : undefined,
      }).catch(() => {});
    });
  },
};

// ───────────────────────────── Wheel ─────────────────────────────

// 20 segments each, ~98% return.
const WHEEL_SETS = {
  low: { 0: 5, 1.2: 11, 1.5: 3, 2: 1 },
  medium: { 0: 11, 1.5: 4, 1.8: 2, 2: 1, 3: 1, 5: 1 },
  high: { 0: 19, 19.6: 1 },
};
// Spread the segments around the wheel in a fixed order.
const WHEELS = Object.fromEntries(Object.entries(WHEEL_SETS).map(([risk, set]) => {
  const segs = [];
  for (const [m, n] of Object.entries(set)) for (let i = 0; i < n; i++) segs.push(Number(m));
  const order = [];
  const zeros = segs.filter((x) => x === 0);
  const wins = segs.filter((x) => x > 0);
  while (zeros.length || wins.length) {
    if (wins.length) order.push(wins.shift());
    if (zeros.length) order.push(zeros.shift());
  }
  return [risk, order];
}));

const wheel = {
  name: 'wheel', aliases: ['wh'], category: 'originals',
  usage: 'wheel <coin> <amount> [low|medium|high]', description: 'Spin the wheel for up to 19.6x',
  details: Object.entries(WHEEL_SETS).map(([k, v]) => `**${cap(k)}:** ${Object.entries(v).map(([m, n]) => `${m}x ×${n}`).join(' · ')}`).join('\n'),
  async run(ctx) {
    const g = await open(ctx, async ([r]) => {
      const risk = RISK_ALIASES[(r ?? 'medium').toLowerCase()];
      if (!risk) { await ctx.fail('Risk must be `low`, `medium` or `high`.'); return null; }
      return { risk };
    });
    if (!g) return;
    const segs = WHEELS[g.risk];
    const at = randInt(0, segs.length - 1);
    const mult = segs[at];
    const payout = Math.floor(g.bet * mult);
    const view = (center) => {
      const cells = [-2, -1, 0, 1, 2].map((o) => {
        const m = segs[(center + o + segs.length) % segs.length];
        const txt = m === 0 ? '0x' : `${m}x`;
        return o === 0 ? `**[${txt}]**` : txt;
      });
      return cells.join('  ·  ');
    };
    // Picture frames: two spinning positions that slow down onto the result, then the result box.
    const finalRot = rotationFor(at, segs.length, random() * 2 - 1);
    const frame = (rotation, result) => {
      const png = renderWheel({ segs, rotation, result });
      return png ? { files: [new AttachmentBuilder(png, { name: 'wheel.png' })], attachments: [] } : null;
    };
    const withPic = (embed, pic) => (pic ? embed.setImage('attachment://wheel.png') : embed);
    const spinning = (rotation, center) => {
      const pic = frame(rotation, null);
      const text = pic ? `${cap(g.risk)} risk · spinning...` : `${cap(g.risk)} risk · spinning...\n${view(center)}`;
      return { embeds: [withPic(pendingEmbed(ctx, 'wheel', '🛞 Wheel', text, g.coin), pic)], ...(pic ?? {}) };
    };

    const msg = await ctx.reply(spinning(finalRot + Math.PI * 1.4 + random(), randInt(0, segs.length - 1)));
    await sleep(700);
    await msg.edit(spinning(finalRot + 0.9 + random() * 0.4, (at + 3) % segs.length));
    await sleep(700);
    if (payout) ctx.store.add(ctx.user.id, g.coin, payout);
    const pic = frame(finalRot, { mult, usd: fmtUsd(ctx.market.usd(g.coin, payout)) });
    const embed = resultEmbed(ctx, {
      game: 'wheel', coin: g.coin, bet: g.bet, payout, title: `🛞 ${mult}x`, description: pic ? `${cap(g.risk)} risk` : `${cap(g.risk)} risk\n${view(at)}`,
    });
    return msg.edit({ embeds: [withPic(embed, pic)], ...(pic ?? {}) });
  },
};

// ───────────────────────────── Baccarat ─────────────────────────────

const bacValue = (c) => (c.rank >= 10 ? 0 : c.rank);
const bacTotal = (hand) => hand.reduce((s, c) => s + bacValue(c), 0) % 10;
const BAC_PAY = { player: 2, banker: 1.95, tie: 9 };
const BAC_ALIASES = { p: 'player', player: 'player', b: 'banker', banker: 'banker', t: 'tie', tie: 'tie' };

const baccarat = {
  name: 'baccarat', aliases: ['bacc', 'bc'], category: 'originals',
  usage: 'baccarat <coin> <amount> <player|banker|tie>', description: 'Player 2x · Banker 1.95x · Tie 9x',
  details: 'Standard baccarat drawing rules. A tie returns Player and Banker bets.',
  async run(ctx) {
    const g = await open(ctx, async ([s]) => {
      const side = BAC_ALIASES[(s ?? '').toLowerCase()];
      if (!side) { await ctx.fail('Bet on `player`, `banker` or `tie`.'); return null; }
      return { side };
    });
    if (!g) return;
    const player = [drawCard(), drawCard()];
    const banker = [drawCard(), drawCard()];
    const natural = bacTotal(player) >= 8 || bacTotal(banker) >= 8;
    if (!natural) {
      let p3 = null;
      if (bacTotal(player) <= 5) { p3 = drawCard(); player.push(p3); }
      const b = bacTotal(banker);
      const v = p3 ? bacValue(p3) : null;
      const bankerDraws = p3 == null
        ? b <= 5
        : b <= 2 || (b === 3 && v !== 8) || (b === 4 && v >= 2 && v <= 7) || (b === 5 && v >= 4 && v <= 7) || (b === 6 && (v === 6 || v === 7));
      if (bankerDraws) banker.push(drawCard());
    }
    const pt = bacTotal(player);
    const bt = bacTotal(banker);
    const winner = pt > bt ? 'player' : bt > pt ? 'banker' : 'tie';
    let payout = 0;
    if (winner === g.side) payout = Math.floor(g.bet * BAC_PAY[g.side]);
    else if (winner === 'tie') payout = g.bet; // push on Player/Banker bets

    // Table picture: first the opening two cards each, then the full hands with the result.
    const betText = fmtUsd(ctx.market.usd(g.coin, g.bet));
    const table = (final) => {
      const png = renderBaccarat(final
        ? { player, banker, pt, bt, side: g.side, betText, winner, mult: `${(payout / g.bet).toFixed(2)}×`,
          profit: payout > g.bet ? `+${fmtUsd(ctx.market.usd(g.coin, payout - g.bet))}` : payout < g.bet ? `-${fmtUsd(ctx.market.usd(g.coin, g.bet - payout))}` : fmtUsd(0) }
        : { player: player.slice(0, 2), banker: banker.slice(0, 2), pt: bacTotal(player.slice(0, 2)), bt: bacTotal(banker.slice(0, 2)), side: g.side, betText });
      return png ? { files: [new AttachmentBuilder(png, { name: 'baccarat.png' })], attachments: [] } : null;
    };
    const deal = table(false);
    const pending = pendingEmbed(ctx, 'baccarat', '🎴 Baccarat', `You bet **${cap(g.side)}** · dealing...`, g.coin);
    if (deal) pending.setImage('attachment://baccarat.png');
    const msg = await ctx.reply({ embeds: [pending], ...(deal ?? {}) });
    await sleep(1300);
    if (payout) ctx.store.add(ctx.user.id, g.coin, payout);
    const done = table(true);
    const embed = resultEmbed(ctx, {
      game: 'baccarat', coin: g.coin, bet: g.bet, payout,
      title: winner === 'tie' ? `🎴 Tie ${pt}–${bt}` : `🎴 ${cap(winner)} wins ${Math.max(pt, bt)}–${Math.min(pt, bt)}`,
      description: done ? `You bet ${cap(g.side)}.` : `Player: ${player.map(cardText).join(' ')} **${pt}**\nBanker: ${banker.map(cardText).join(' ')} **${bt}**\nYou bet ${cap(g.side)}.`,
    });
    if (done) embed.setImage('attachment://baccarat.png');
    return msg.edit({ embeds: [embed], ...(done ?? {}) });
  },
};

// ───────────────────────────── Rock Paper Scissors ─────────────────────────────

const RPS = { rock: '🪨', paper: '📄', scissors: '✂️' };
const RPS_ALIASES = { r: 'rock', rock: 'rock', p: 'paper', paper: 'paper', s: 'scissors', scissors: 'scissors', scissor: 'scissors' };
const BEATS = { rock: 'scissors', paper: 'rock', scissors: 'paper' };

// Streak mode vs the house: win a round to double your multiplier (1.96x, 3.92x, 7.84x …), tie = pick again,
// lose = game over. Cash out after any win. 10 rounds max.
const RPS_ROUNDS = 10;
const HAND = { rock: '✊', paper: '✋', scissors: '✌️' };
const rx = (m) => `${m.toFixed(2)}x`; // two decimals, like 15.68x
const RPS_MULTS = Array.from({ length: RPS_ROUNDS }, (_, k) => Math.round(1.96 * 2 ** k * 100) / 100);

const rps = {
  name: 'rps', aliases: ['rockpaperscissors'], category: 'originals',
  usage: 'rps <coin> <amount> [rock|paper|scissors]  ·  rps @user <coin> <amount>', description: 'Win streak vs the house (1.96x → 1003x) or duel a player',
  details: '**Vs house:** `!rps btc $10`, then pick ✊ ✋ ✌️ each round. Every win doubles your multiplier (1.96x, 3.92x, 7.84x, 15.68x … up to 1003.52x after 10 wins). A tie means pick again; a loss ends the game. **Cash out** after any win.\n**Duel:** `!rps @user btc $10`. Both pick with hidden buttons, then reveal; ties replay; winner takes both stakes.',
  async run(ctx) {
    if (looksLikeDuel(ctx.args)) return startRpsDuel(ctx);
    const g = await open(ctx, async ([c]) => {
      if (c == null) return {};
      const pick = RPS_ALIASES[c.toLowerCase()];
      if (!pick) { await ctx.fail('Pick `rock`, `paper` or `scissors` (or `r` / `p` / `s`), or leave it out and use the buttons.'); return null; }
      return { first: pick };
    });
    if (!g) return;
    const { coin, bet } = g;
    const wins = [];       // rounds won: { house, you, result: 'win' }
    let last = null;       // the round just played (shown in the middle column)
    let done = false;
    const multNow = () => (wins.length ? RPS_MULTS[wins.length - 1] : 1);
    const labels = RPS_MULTS.map(rx);

    const picture = () => {
      const lastIsWin = last?.result === 'win';
      const png = renderRps({ mults: labels, won: lastIsWin ? wins.slice(0, -1) : wins, current: last, picked: last?.you ?? null });
      return png ? { files: [new AttachmentBuilder(png, { name: 'rps.png' })], attachments: [] } : null;
    };
    const status = () => {
      if (!last) return wins.length ? `**${wins.length}** win${wins.length === 1 ? '' : 's'} · now **${rx(multNow())}** · next **${rx(RPS_MULTS[wins.length])}**` : `Pick ✊ ✋ or ✌️ · a win pays **${rx(RPS_MULTS[0])}**`;
      const vs = `You ${HAND[last.you]} vs ${HAND[last.house]} house`;
      if (last.result === 'tie') return `${vs} · **Tie!** Pick again.`;
      return `${vs} · **Win!** Now **${rx(multNow())}** (${usdOf(ctx, coin, Math.floor(bet * multNow()))})${wins.length < RPS_ROUNDS ? ` · next **${rx(RPS_MULTS[wins.length])}**` : ''}`;
    };
    const embed = (pic) => {
      const e = makeEmbed({ user: ctx.user, title: '✊ Rock Paper Scissors', color: COINS[coin].color, thumbnail: coinImage(coin), description: status() });
      return pic ? e.setImage('attachment://rps.png') : e;
    };
    const rows = () => [new ActionRowBuilder().addComponents(
      btn('rps_rock', 'Rock', ButtonStyle.Primary).setEmoji('✊'),
      btn('rps_paper', 'Paper', ButtonStyle.Primary).setEmoji('✋'),
      btn('rps_scissors', 'Scissors', ButtonStyle.Primary).setEmoji('✌️'),
      btn('rps_cash', wins.length ? `Cash out ${rx(multNow())}` : 'Cash out', ButtonStyle.Success).setDisabled(!wins.length),
    )];
    const view = () => { const pic = picture(); return { embeds: [embed(pic)], components: rows(), ...(pic ?? {}) }; };

    let collector;
    const end = (target, payout, title) => {
      done = true;
      collector?.stop('done');
      const pic = picture();
      return finishGame(ctx, target, {
        game: 'rps', coin, bet, payout, title,
        description: `${status()}\n${wins.length} win${wins.length === 1 ? '' : 's'} in a row`,
        ...(pic ?? {}), image: pic ? 'attachment://rps.png' : undefined,
      });
    };
    // Plays one round; returns 'over' if the game ended.
    const play = async (target, you) => {
      const house = Object.keys(RPS)[randInt(0, 2)];
      const result = you === house ? 'tie' : BEATS[you] === house ? 'win' : 'lose';
      last = { house, you, result };
      if (result === 'lose') { await end(target, 0, `✊ ${HAND[you]} vs ${HAND[house]} · You lose`); return 'over'; }
      if (result === 'win') {
        wins.push(last);
        if (wins.length === RPS_ROUNDS) { await end(target, Math.floor(bet * multNow()), `✊ Perfect streak! ${rx(multNow())}`); return 'over'; }
      }
      return 'on';
    };

    let msg;
    if (g.first) { // pick given in the command: play the first round straight away
      const tmp = { update: async (p) => { msg = await ctx.reply(p); } };
      if ((await play(tmp, g.first)) === 'over') return;
    }
    if (!msg) msg = await ctx.reply(view()); else await msg.edit(view());
    collector = msg.createMessageComponentCollector({ time: 120_000 });
    collector.on('collect', safeHandler('rps', async (i) => {
      if (i.user.id !== ctx.user.id) return notYours(i);
      if (done) return i.deferUpdate();
      collector.resetTimer();
      if (i.customId === 'rps_cash') {
        if (!wins.length) return i.deferUpdate();
        return end(i, Math.floor(bet * multNow()), `✊ Cashed out at ${rx(multNow())}`);
      }
      const you = i.customId.slice(4);
      if (!RPS[you]) return i.deferUpdate();
      if ((await play(i, you)) === 'over') return;
      return i.update(view());
    }));
    collector.on('end', (_, reason) => {
      if (done || reason === 'done') return;
      done = true;
      const pic = picture();
      timeoutSettle(ctx, msg, {
        game: 'rps', coin, bet, mult: multNow(), moved: wins.length > 0, title: '✊ Rock Paper Scissors', description: `${wins.length} win${wins.length === 1 ? '' : 's'} in a row`,
        ...(pic ?? {}), image: pic ? 'attachment://rps.png' : undefined,
      }).catch(() => {});
    });
  },
};

export const originals = [limbo, crash, mines, plinko, hiloCommand, keno, tower, chicken, wheel, baccarat, rps];
