// Player-vs-player wagers. A shared challenge flow (Accept/Decline, stakes held by the bot,
// payout, refund after restarts) plus four game modes: dice, coinflip, rock-paper-scissors, blackjack.
// Connect 4 duels live in connect4.js and use the same flow.
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COINS } from './config.js';
import {
  COLORS, makeEmbed, fmtAmount, fmtUsd, coinAmount, coinAmountSigned, coinImage, parseAmount, resolveCoin,
  randInt, shuffle, sleep, safeHandler,
} from './util.js';
import { recordBet } from './history.js';
import { announceRankUps } from './ranked.js';
import { coinProblem, biggestCoin, isAllWord, confirmAllIn } from './gamekit.js';
import { topUpFromVault, vaultSpendUsd } from './usernames.js';
import { handValue } from './blackjack.js';
import { renderBjDuel } from './bjchart.js';
import { renderRpsDuel } from './rpschart.js';
import { dec10 } from './live.js';

const ACCEPT_MS = 60_000;
const duels = new Map(); // userId -> active duel (both players point at the same object)

const isUserArg = (a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a ?? '');
export const looksLikeDuel = (args) => args.some(isUserArg);
const nameOf = (u) => u.displayName ?? u.username;
const btn = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

/** Refund stakes from duels that were still running when the bot stopped. Call once at startup. */
export function refundOpenDuels(store) {
  const open = store.data.duelEscrow ?? {};
  const refunds = []; // for the refund messages (inplay.js announceRefunds)
  for (const d of Object.values(open)) {
    store.add(d.a, d.coin, d.stake);
    store.add(d.b, d.coin, d.stake);
    for (const uid of [d.a, d.b]) refunds.push({ uid, coin: d.coin, units: d.stake, game: (d.game ?? 'duel').toLowerCase(), channelId: d.channelId ?? null, t: Date.now() });
  }
  if (Object.keys(open).length) console.log(`Refunded ${Object.keys(open).length} unfinished duel(s).`);
  store.data.duelEscrow = {};
  store.dirty = true;
  return refunds;
}

// ───────────────────────────── Shared challenge flow ─────────────────────────────

// Wallet short? The rest of a stake can come from the player's vault (like casino bets, usernames.js topUpFromVault).
/** Can this player cover `stake` of `coin` with their wallet plus their vault? */
function canCover(store, market, uid, coin, stake) {
  const short = stake - store.get(uid, coin);
  return short <= 0 || vaultSpendUsd(store, market, uid) + 0.005 >= market.usd(coin, short);
}
/** Takes the stake, moving whatever the wallet is missing in from the vault first. Returns true if taken. */
function takeStake(store, market, uid, coin, stake) {
  const short = stake - store.get(uid, coin);
  if (short > 0 && canCover(store, market, uid, coin, stake)) topUpFromVault(store, market, uid, coin, short);
  return store.take(uid, coin, stake);
}
const shortText = (store, market, uid, coin, stake) => {
  const inVault = vaultSpendUsd(store, market, uid);
  return `You need ${fmtAmount(stake, coin)} (${fmtUsd(market.usd(coin, stake))}). You have ${fmtAmount(store.get(uid, coin), coin)} in your wallet${inVault > 0 ? ` and ${fmtUsd(inVault)} in your vault` : ''}.`;
};

/** Reads "@user coin amount [extras…]" in any order. Returns null after replying with an error. */
async function parseChallenge(ctx) {
  const userArg = ctx.args.find(isUserArg);
  const target = await ctx.resolveUser(userArg);
  if (!target) { await ctx.fail("I couldn't find that user."); return null; }
  if (target.bot || target.id === ctx.user.id) { await ctx.fail('Challenge another (human) player.'); return null; }
  const rest = ctx.args.filter((a) => a !== userArg);
  const coinArg = rest.find((a) => resolveCoin(a));
  // "@user all" with no coin: stake whichever coin you hold the most of
  const coin = resolveCoin(coinArg) ?? (rest.some(isAllWord) ? biggestCoin(ctx, ctx.command?.name) : null);
  if (!coin) { await ctx.fail('Which coin? Example: `@user sol $10`'); return null; }
  const problem = coinProblem(ctx.command?.name, coin, ctx.user.id);
  if (problem) { await ctx.fail(problem); return null; }
  const others = rest.filter((a) => a !== coinArg);
  const balance = ctx.store.get(ctx.user.id, coin);
  const stake = parseAmount(others[0], coin, balance, ctx.market.prices[coin]);
  if (!stake) { await ctx.fail('Enter a stake like `$10`, `0.5` or `all`.'); return null; }
  if (!canCover(ctx.store, ctx.market, ctx.user.id, coin, stake)) { await ctx.fail(shortText(ctx.store, ctx.market, ctx.user.id, coin, stake)); return null; }
  if (duels.has(ctx.user.id)) { await ctx.fail("You're already in a duel. Finish it first."); return null; }
  if (duels.has(target.id)) { await ctx.fail(`${target} is already in a duel.`); return null; }
  if (/^(all|max)$/i.test(others[0] ?? '') && !(await confirmAllIn(ctx, coin, stake, 'stake'))) return null;
  return { target, coin, stake, extras: others.slice(1) };
}

/**
 * Posts the wager, waits for the opponent to accept, takes both stakes.
 * Resolves to { d, i } (i = the Accept click, not yet answered) or null if declined/expired.
 */
async function challenge(ctx, p, { game, title, rules }) {
  const { store, market, user } = ctx;
  const { target, coin, stake } = p;
  const stakeText = `${coinAmount(stake, coin)} ${coin} (${fmtUsd(market.usd(coin, stake))})`;
  const msg = await ctx.reply({
    content: `${target}, you've been challenged to a wager!`,
    allowedMentions: { users: [target.id] },
    embeds: [makeEmbed({
      user, title: `⚔️ ${title}`, color: COINS[coin].color, thumbnail: coinImage(coin),
      description: [
        `${user} wants to wager ${stakeText} against you.`,
        `Winner takes ${coinAmount(stake * 2, coin)} ${coin} · ${rules}`,
        '',
        `${target}, do you accept? *(expires in 60s)*`,
      ].join('\n'),
    })],
    components: [new ActionRowBuilder().addComponents(btn('duel_accept', 'Accept', ButtonStyle.Success), btn('duel_decline', 'Decline', ButtonStyle.Danger))],
  });

  return new Promise((resolve) => {
    const collector = msg.createMessageComponentCollector({ time: ACCEPT_MS });
    let settled = false;
    const close = (text) => msg.edit({ content: '', embeds: [makeEmbed({ color: COLORS.push, description: text })], components: [] }).catch(() => {});

    collector.on('collect', safeHandler('duel-accept', async (i) => {
      if (settled) return i.deferUpdate();
      if (i.customId === 'duel_decline' && (i.user.id === target.id || i.user.id === user.id)) {
        settled = true;
        collector.stop();
        await i.deferUpdate();
        await close(i.user.id === target.id ? `${target} declined the wager.` : `${user} cancelled the wager.`);
        return resolve(null);
      }
      if (i.user.id !== target.id) {
        return i.reply({ content: i.user.id === user.id ? `Waiting for ${nameOf(target)} to accept.` : "This wager isn't for you.", flags: MessageFlags.Ephemeral });
      }
      if (duels.has(user.id) || duels.has(target.id)) return i.reply({ content: 'One of you is already in another duel.', flags: MessageFlags.Ephemeral });
      if (!canCover(store, market, target.id, coin, stake)) {
        return i.reply({ content: shortText(store, market, target.id, coin, stake), flags: MessageFlags.Ephemeral });
      }
      settled = true;
      collector.stop();
      if (!takeStake(store, market, user.id, coin, stake)) {
        await i.deferUpdate();
        await close(`${user} no longer has enough ${coin}. Wager cancelled.`);
        return resolve(null);
      }
      if (!takeStake(store, market, target.id, coin, stake)) { // can't happen after the check above, but never take one stake only
        store.add(user.id, coin, stake);
        await i.deferUpdate();
        await close(`${target} no longer has enough ${coin}. Wager cancelled.`);
        return resolve(null);
      }

      const d = { id: msg.id, game, title, a: user, b: target, coin, stake, store, market, msg, channel: msg.channel, timer: null };
      duels.set(user.id, d);
      duels.set(target.id, d);
      store.data.duelEscrow = { ...(store.data.duelEscrow ?? {}), [d.id]: { a: user.id, b: target.id, coin, stake, game: title, channelId: msg.channelId ?? msg.channel?.id ?? null } };
      store.dirty = true;
      resolve({ d, i });
    }));
    collector.on('end', () => {
      if (!settled) { close(`${target} didn't accept in time. Wager expired.`); resolve(null); }
    });
  });
}

function cleanup(d) {
  clearTimeout(d.timer);
  d.collector?.stop('done');
  duels.delete(d.a.id);
  duels.delete(d.b.id);
  if (d.store.data.duelEscrow) delete d.store.data.duelEscrow[d.id];
  d.store.dirty = true;
}

const duelEmbed = (d, title, lines) => makeEmbed({
  title, color: COINS[d.coin].color, thumbnail: coinImage(d.coin), description: lines.filter((l) => l != null).join('\n'),
});

/** Games with a picture (blackjack) set d.picture(winner|null) → png; it's shown on the final card. */
function finalPicture(d, embed, winner) {
  const png = d.picture?.(winner);
  if (!png) return {};
  embed.setImage(`attachment://${d.pictureName}`);
  return { files: [new AttachmentBuilder(png, { name: d.pictureName })], attachments: [] };
}

/** Pays the pot to the winner. `show` displays the final card (defaults to editing the duel message). */
async function finish(d, winner, lines, show) {
  if (d.over) return;
  d.over = true;
  cleanup(d);
  const loser = winner.id === d.a.id ? d.b : d.a;
  d.store.add(winner.id, d.coin, d.stake * 2);
  recordBet({ store: d.store, market: d.market, user: winner }, d.game, d.coin, d.stake, d.stake * 2);
  recordBet({ store: d.store, market: d.market, user: loser }, d.game, d.coin, d.stake, 0);
  const embed = duelEmbed(d, `🏆 ${nameOf(winner)} wins the ${d.title.toLowerCase()}!`, [
    `### +${fmtUsd(d.market.usd(d.coin, d.stake))}`, ...lines, `${winner} won ${coinAmountSigned(d.stake, d.coin)} ${d.coin}`,
  ]);
  const out = await (show ?? ((x) => d.msg.edit(x)))({ content: '', embeds: [embed], components: [], allowedMentions: { parse: [] }, ...finalPicture(d, embed, winner) });
  await announceRankUps(d.channel ?? d.msg?.channel); // "ranked up to Silver 3!"
  return out;
}

/** Refunds both players (a draw). */
async function draw(d, lines, show) {
  if (d.over) return;
  d.over = true;
  cleanup(d);
  for (const u of [d.a, d.b]) {
    d.store.add(u.id, d.coin, d.stake);
    recordBet({ store: d.store, market: d.market, user: u }, d.game, d.coin, d.stake, d.stake);
  }
  const embed = duelEmbed(d, `🤝 ${d.title}: draw`, [...lines, '', 'Both stakes were returned.']);
  const out = await (show ?? ((x) => d.msg.edit(x)))({ content: '', embeds: [embed], components: [], allowedMentions: { parse: [] }, ...finalPicture(d, embed, null) });
  await announceRankUps(d.channel ?? d.msg?.channel);
  return out;
}

// ───────────────────────────── Dice duel (!dice @user → !roll) ─────────────────────────────

const DICE_WINS = 3;
const DICE_TURN_MS = 120_000;
const scoreLine = (d) => `**${nameOf(d.a)}** ${d.score[d.a.id]} – ${d.score[d.b.id]} **${nameOf(d.b)}**`;

export async function startDuel(ctx) {
  const p = await parseChallenge(ctx);
  if (!p) return;
  const r = await challenge(ctx, p, { game: 'duel', title: 'Dice duel', rules: `first to **${DICE_WINS}** · higher \`!roll\` (1–100) wins each round` });
  if (!r) return;
  const { d, i } = r;
  Object.assign(d, { score: { [d.a.id]: 0, [d.b.id]: 0 }, round: 1, order: [d.a, d.b], turn: 0, rolls: {} });
  armDiceTimer(d);
  await i.update({
    content: '', components: [],
    embeds: [duelEmbed(d, '⚔️ Dice duel on!', [`Pot: ${coinAmount(d.stake * 2, d.coin)} ${d.coin} · first to ${DICE_WINS}`, '', `**Round 1** · ${d.order[0]}, type \`!roll\``, '', scoreLine(d)])],
  });
}

function armDiceTimer(d) {
  clearTimeout(d.timer);
  d.timer = setTimeout(() => {
    const quitter = d.order[d.turn];
    const winner = quitter.id === d.a.id ? d.b : d.a;
    finish(d, winner, [`⏰ ${quitter} didn't roll in time and forfeits.`, scoreLine(d)], (x) => d.channel.send(x))
      .catch((e) => console.error('[duel] timeout error:', e));
  }, DICE_TURN_MS);
}

export const rollCommand = {
  name: 'roll', aliases: ['r'], category: 'games',
  usage: 'roll', description: 'Roll your turn in a dice duel',
  async run(ctx) {
    const d = duels.get(ctx.user.id);
    if (!d || d.game !== 'duel') return ctx.fail('You\'re not in a dice duel. Start one with `!dice @user sol $10`.');
    const current = d.order[d.turn];
    if (current.id !== ctx.user.id) return ctx.fail(`It's ${current}'s turn to roll.`);

    const n = randInt(1, 100);
    d.rolls[ctx.user.id] = n;
    armDiceTimer(d);
    const reply = (title, lines) => ctx.reply({ embeds: [duelEmbed(d, title, [...lines, '', scoreLine(d)])], allowedMentions: { parse: [] } });

    if (d.turn === 0) {
      d.turn = 1;
      return reply(`🎲 ${n}`, [`${ctx.user} rolled **${n}** · Round ${d.round}`, `${d.order[1]}, type \`!roll\``]);
    }
    const [p1, p2] = d.order;
    const r1 = d.rolls[p1.id];
    const r2 = d.rolls[p2.id];
    d.rolls = {};
    d.turn = 0;
    if (r1 === r2) return reply(`🎲 ${n} · Tie!`, [`${p1} ${r1} – ${r2} ${p2}`, `Round ${d.round} replays. ${d.order[0]}, type \`!roll\``]);

    const winner = r1 > r2 ? p1 : p2;
    d.score[winner.id]++;
    if (d.score[winner.id] >= DICE_WINS) {
      return finish(d, winner, [`${p1} ${r1} – ${r2} ${p2} · ${winner} takes the final round.`, scoreLine(d)], (x) => ctx.message.channel.send(x));
    }
    d.round++;
    d.order = [p2, p1];
    return reply(`🎲 ${n} · ${nameOf(winner)} wins the round`, [`${p1} ${r1} – ${r2} ${p2}`, `**Round ${d.round}** · ${d.order[0]}, type \`!roll\``]);
  },
};

// ───────────────────────────── Coinflip duel ─────────────────────────────

export async function startCoinflipDuel(ctx) {
  const p = await parseChallenge(ctx);
  if (!p) return;
  const side = { h: 'heads', heads: 'heads', t: 'tails', tails: 'tails' }[(p.extras[0] ?? 'heads').toLowerCase()];
  if (!side) return ctx.fail('Pick `heads` or `tails`, e.g. `!cf @user btc $10 tails`.');
  const other = side === 'heads' ? 'tails' : 'heads';
  const r = await challenge(ctx, p, { game: 'cf_duel', title: 'Coinflip duel', rules: `${ctx.user} is **${side}**, you're **${other}** · one flip decides it` });
  if (!r) return;
  const { d, i } = r;
  await i.update({ content: '', components: [], embeds: [duelEmbed(d, '🪙 Coinflip duel', [`${d.a} **${side}** vs ${d.b} **${other}**`, '', 'Flipping...'])] });
  await sleep(1500);
  const result = randInt(0, 1) ? 'heads' : 'tails';
  const winner = result === side ? d.a : d.b;
  return finish(d, winner, [`🪙 It landed on **${result}**.`, `${d.a} ${side} vs ${d.b} ${other}`]);
}

// ───────────────────────────── Rock Paper Scissors duel ─────────────────────────────

const RPS_NEW = { rock: '✊', paper: '✋', scissors: '✌️' }; // the same hands as solo !rps (Dec 10 update)
const RPS_OLD = { rock: '🪨', paper: '📄', scissors: '✂️' };
const BEATS = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
const RPS_PICK_MS = 60_000;

export async function startRpsDuel(ctx) {
  const p = await parseChallenge(ctx);
  if (!p) return;
  const r = await challenge(ctx, p, { game: 'rps_duel', title: 'RPS duel', rules: 'both pick in secret, then reveal · ties replay' });
  if (!r) return;
  const { d, i } = r;
  const live = dec10(); // the new look comes with the Dec 10 update (held until !release all)
  const RPS = live ? RPS_NEW : RPS_OLD;
  let picks = {};
  let round = 1;
  const ties = [];      // earlier rounds that tied: { a, b }
  let shown = null;     // the round on show: { a, b, result: 'a' | 'b' | 'tie' }

  // Same picture as solo RPS: both players' cards, tied rounds on the left, the hand buttons at the bottom.
  const picture = (winner) => !live ? null : renderRpsDuel({
    a: nameOf(d.a), b: nameOf(d.b), ties,
    current: winner === undefined ? (shown?.result === 'tie' ? null : shown) : shown,
    picked: { a: !!picks[d.a.id], b: !!picks[d.b.id] },
    status: winner === undefined ? `Round ${round}` : winner === null ? 'Draw' : `${nameOf(winner)} wins`,
  });
  d.picture = picture;
  d.pictureName = 'rps.png';
  const view = (note) => {
    const embed = duelEmbed(d, '✊ Rock Paper Scissors duel', [
      note,
      `Round ${round} · pick with the buttons (nobody else can see your choice)`,
      `${d.a} ${picks[d.a.id] ? '✅ picked' : '⏳ choosing'} · ${d.b} ${picks[d.b.id] ? '✅ picked' : '⏳ choosing'}`,
    ]);
    const png = picture(undefined);
    if (!png) return { embeds: [embed] };
    embed.setImage('attachment://rps.png');
    return { embeds: [embed], files: [new AttachmentBuilder(png, { name: 'rps.png' })], attachments: [] };
  };
  const rows = [new ActionRowBuilder().addComponents(
    ...Object.entries(RPS).map(([k, e]) => new ButtonBuilder().setCustomId(`rpsd_${k}`).setLabel(k[0].toUpperCase() + k.slice(1)).setEmoji(e).setStyle(ButtonStyle.Primary)),
  )];

  await i.update({ content: '', ...view(null), components: rows });
  d.collector = d.msg.createMessageComponentCollector({ time: RPS_PICK_MS });

  d.collector.on('collect', safeHandler('rps-duel', async (b) => {
    if (b.user.id !== d.a.id && b.user.id !== d.b.id) return b.reply({ content: "You're not in this duel.", flags: MessageFlags.Ephemeral });
    if (d.over) return b.deferUpdate();
    if (picks[b.user.id]) return b.reply({ content: `You already picked ${RPS[picks[b.user.id]]} ${picks[b.user.id]}.`, flags: MessageFlags.Ephemeral });
    picks[b.user.id] = b.customId.slice(5);

    if (!picks[d.a.id] || !picks[d.b.id]) {
      return b.update({ ...view(null), components: rows });
    }
    const pa = picks[d.a.id];
    const pb = picks[d.b.id];
    const reveal = `${d.a} ${RPS[pa]} ${pa} vs ${pb} ${RPS[pb]} ${d.b}`;
    if (pa === pb) {
      ties.push({ a: pa, b: pb });
      shown = { a: pa, b: pb, result: 'tie' };
      picks = {};
      round++;
      d.collector.resetTimer();
      return b.update({ ...view(`Tie! ${reveal}`), components: rows });
    }
    const aWins = BEATS[pa] === pb;
    shown = { a: pa, b: pb, result: aWins ? 'a' : 'b' };
    return finish(d, aWins ? d.a : d.b, [reveal], (x) => b.update(x));
  }));
  d.collector.on('end', (_, reason) => {
    if (reason === 'done' || d.over) return;
    const pickedA = !!picks[d.a.id];
    const pickedB = !!picks[d.b.id];
    shown = null;
    if (pickedA && !pickedB) finish(d, d.a, [`⏰ ${d.b} didn't pick in time and forfeits.`]).catch(() => {});
    else if (pickedB && !pickedA) finish(d, d.b, [`⏰ ${d.a} didn't pick in time and forfeits.`]).catch(() => {});
    else draw(d, ['⏰ Nobody picked in time.']).catch(() => {});
  });
}

// ───────────────────────────── Blackjack duel ─────────────────────────────

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];
const BJ_TURN_MS = 60_000;
const cards = (hand) => hand.map((c) => `\`${c}\``).join(' ');
const label = (hand) => { const v = handValue(hand); return v > 21 ? `${v} · Bust` : hand.length === 2 && v === 21 ? 'Blackjack' : String(v); };

export async function startBlackjackDuel(ctx) {
  const p = await parseChallenge(ctx);
  if (!p) return;
  const r = await challenge(ctx, p, { game: 'bj_duel', title: 'Blackjack duel', rules: 'each plays a hand (Hit/Stand) · closest to 21 wins, bust loses' });
  if (!r) return;
  const { d, i } = r;
  const deck = shuffle(Array.from({ length: 2 }, () => RANKS.flatMap((x) => SUITS.map((s) => x + s))).flat());
  const hands = { [d.a.id]: [deck.pop(), deck.pop()], [d.b.id]: [deck.pop(), deck.pop()] };
  const order = [d.a, d.b];
  let turn = 0;

  // Same table picture as solo blackjack: both hands, a green bar under whoever's turn it is.
  const bubble = (hand) => { const v = handValue(hand); return v > 21 ? `${v} BUST` : hand.length === 2 && v === 21 ? 'BJ' : String(v); };
  const picture = (winner) => renderBjDuel({
    players: order.map((u, k) => ({
      name: nameOf(u), cards: hands[u.id], value: bubble(hands[u.id]),
      active: winner === undefined && turn === k,
      outcome: winner === undefined ? null : winner === null ? 'push' : winner.id === u.id ? 'win' : 'lose',
    })),
    status: winner === undefined ? `${nameOf(order[turn])}'s turn: Hit or Stand` : winner === null ? 'Draw: both stakes returned' : `${nameOf(winner)} wins ${fmtUsd(d.market.usd(d.coin, d.stake))}`,
    outcome: winner === undefined ? null : winner === null ? 'push' : 'win',
  });
  d.picture = picture;
  d.pictureName = 'blackjack.png';
  const view = (note) => duelEmbed(d, '🃏 Blackjack duel', [
    `${d.a}: ${cards(hands[d.a.id])} **${label(hands[d.a.id])}**`,
    `${d.b}: ${cards(hands[d.b.id])} **${label(hands[d.b.id])}**`,
    '',
    note ?? `${order[turn]}, your move: Hit or Stand.`,
  ]);
  const withPicture = (embed) => {
    const png = picture(undefined);
    if (!png) return { embeds: [embed] };
    embed.setImage('attachment://blackjack.png');
    return { embeds: [embed], files: [new AttachmentBuilder(png, { name: 'blackjack.png' })], attachments: [] };
  };
  const rows = () => [new ActionRowBuilder().addComponents(btn('bjd_hit', 'Hit', ButtonStyle.Primary), btn('bjd_stand', 'Stand'))];

  const settle = (show) => {
    const va = handValue(hands[d.a.id]);
    const vb = handValue(hands[d.b.id]);
    const summary = [`${d.a}: ${cards(hands[d.a.id])} **${label(hands[d.a.id])}**`, `${d.b}: ${cards(hands[d.b.id])} **${label(hands[d.b.id])}**`];
    const bustA = va > 21;
    const bustB = vb > 21;
    if ((bustA && bustB) || va === vb) return draw(d, summary, show);
    if (bustA) return finish(d, d.b, summary, show);
    if (bustB) return finish(d, d.a, summary, show);
    return finish(d, va > vb ? d.a : d.b, summary, show);
  };

  // Skip anyone already at 21 or bust, then wait for the next move or settle.
  const advance = (show) => {
    while (turn < 2 && handValue(hands[order[turn].id]) >= 21) turn++;
    if (turn >= 2) return settle(show);
    armTimer();
    return show({ content: '', ...withPicture(view()), components: rows() });
  };
  const armTimer = () => {
    clearTimeout(d.timer);
    d.timer = setTimeout(() => {
      if (d.over) return;
      turn++; // auto-stand
      advance((x) => d.msg.edit(x)).catch((e) => console.error('[bj duel] timeout', e));
    }, BJ_TURN_MS);
  };

  d.collector = d.msg.createMessageComponentCollector({ time: 10 * 60_000 });
  d.collector.on('collect', safeHandler('bj-duel', async (b) => {
    if (d.over) return b.deferUpdate();
    if (b.user.id !== order[turn]?.id) {
      const inDuel = b.user.id === d.a.id || b.user.id === d.b.id;
      return b.reply({ content: inDuel ? `It's ${nameOf(order[turn])}'s turn.` : "You're not in this duel.", flags: MessageFlags.Ephemeral });
    }
    if (b.customId === 'bjd_hit') hands[b.user.id].push(deck.pop());
    else turn++;
    return advance((x) => b.update(x));
  }));
  d.collector.on('end', (_, reason) => {
    if (reason !== 'done' && !d.over) settle((x) => d.msg.edit(x)).catch(() => {});
  });

  return advance((x) => i.update(x));
}

// Shared with other duel games (Connect 4)
export { parseChallenge, challenge, finish, draw, duelEmbed, nameOf };
