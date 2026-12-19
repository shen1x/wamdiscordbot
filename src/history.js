import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { renderNet } from './netchart.js';
import { sendGambleNotice } from './notice.js';
import { COLORS, makeEmbed, fmtUsd, coinEmoji, discordTime, safeHandler, setStreakLookup } from './util.js';
import { releaseBet, usesOwnProtection } from './inplay.js';
import { recordRanked } from './ranked.js';
import { freeGame, settleFree } from './freeplay.js';
import { vaultBoost } from './vaultboost.js';

const DAY = 24 * 60 * 60 * 1000;
export const HISTORY_KEEP_MS = 30 * DAY; // bets older than this are pruned
const HISTORY_MAX = 5000;                 // per player

export const GAMES = {
  coinflip: { icon: '🪙', name: 'Coinflip' },
  dice: { icon: '🎲', name: 'Dice' },
  slots: { icon: '🎰', name: 'Slots' },
  roulette: { icon: '🎡', name: 'Roulette' },
  blackjack: { icon: '🃏', name: 'Blackjack' },
  duel: { icon: '⚔️', name: 'Dice duel' },
  cf_duel: { icon: '⚔️', name: 'Coinflip duel' },
  blacktea: { icon: '🍵', name: 'Black Tea' },
  rps_duel: { icon: '⚔️', name: 'RPS duel' },
  bj_duel: { icon: '⚔️', name: 'Blackjack duel' },
  c4_duel: { icon: '⚔️', name: 'Connect 4 duel' },
  b4b_duel: { icon: '⚔️', name: 'B4B duel' },
  connect4: { icon: '🔴', name: 'Connect 4' },
  limbo: { icon: '🎯', name: 'Limbo' },
  crash: { icon: '📈', name: 'Crash' },
  mines: { icon: '💣', name: 'Mines' },
  plinko: { icon: '🔻', name: 'Plinko' },
  hilo: { icon: '⬆️', name: 'Hi-Lo' },
  keno: { icon: '🔢', name: 'Keno' },
  tower: { icon: '🗼', name: 'Tower' },
  chicken: { icon: '🐔', name: 'Chicken Road' },
  wheel: { icon: '🛞', name: 'Wheel' },
  baccarat: { icon: '🎴', name: 'Baccarat' },
  rps: { icon: '✊', name: 'Rock Paper Scissors' },
  sports: { icon: '🏟️', name: 'Sports bet' },
};

const PERIODS = {
  '1d': { label: '24h', title: 'Last 24 hours', ms: DAY },
  '7d': { label: '7d', title: 'Last 7 days', ms: 7 * DAY },
  '14d': { label: '14d', title: 'Last 14 days', ms: 14 * DAY },
};

/**
 * Saves one finished bet. Dollar values are locked in at the price when the bet happened,
 * so later price moves don't rewrite your history.
 */
/**
 * All-time gambling totals for a player. Created on first use from the history the bot still has,
 * then kept up to date by recordBet, so it never expires.
 */
/** One-time (runs on !release all, the Dec 10 update): every player's net and bet history start over from $0.
 *  Balances, Ranked and everything else are kept. */
const NET_RESET_ID = 'net-history-reset-2026-12-10';
export function resetNetHistoryOnce(store) {
  if (store.data.netResetId === NET_RESET_ID) return;
  store.data.netResetId = NET_RESET_ID;
  const now = Date.now();
  let n = 0;
  for (const u of Object.values(store.data.users ?? {})) {
    if (!u.history?.length && !u.lifetime) continue;
    u.history = [];
    u.lifetime = { wagered: 0, net: 0, bets: 0, wins: 0, losses: 0, best: 0, worst: 0, since: now, netResetAt: now };
    n++;
  }
  store.dirty = true;
  console.log(`[net reset] reset net and history for ${n} players.`);
}

/** Net and wagered per UTC day, kept forever (small: one entry per day played). Backfilled from history. */
export function dailyOf(u) {
  if (!u.daily) {
    u.daily = {};
    for (const e of u.history ?? []) addToDaily(u.daily, e);
  }
  return u.daily;
}
function addToDaily(daily, e) {
  const k = new Date(e.t).toISOString().slice(0, 10);
  const d = (daily[k] ??= { n: 0, w: 0, b: 0 });
  d.n += e.net; d.w += e.usd; d.b += 1;
}

export function lifetime(u) {
  if (!u.lifetime) {
    const lt = { wagered: 0, net: 0, bets: 0, wins: 0, losses: 0, best: 0, worst: 0, since: Date.now() };
    for (const e of u.history ?? []) addToLifetime(lt, e);
    if (u.history?.length) lt.since = u.history[0].t;
    u.lifetime = lt;
  }
  return u.lifetime;
}
function addToLifetime(lt, e) {
  lt.wagered += e.usd;
  lt.net += e.net;
  lt.bets += 1;
  if (e.p > e.b) lt.wins += 1;
  else if (e.p < e.b) lt.losses += 1;
  lt.best = Math.max(lt.best, e.net);
  lt.worst = Math.min(lt.worst, e.net);
  if (e.b > 0 && e.p > e.b) lt.bestMult = Math.max(lt.bestMult ?? 0, e.p / e.b);
}

/** Best multiplier ever won (backfilled from the kept history the first time). */
export function bestMultOf(u) {
  const lt = lifetime(u);
  if (lt.bestMult == null) {
    lt.bestMult = 0;
    for (const e of u.history ?? []) if (e.b > 0 && e.p > e.b) lt.bestMult = Math.max(lt.bestMult, e.p / e.b);
  }
  return lt.bestMult;
}

/** Days in a row with at least one bet, ending today (or yesterday, so it doesn't drop to 0 before today's first bet). UTC days. */
export function dayStreakOf(u) {
  const d = dailyOf(u);
  const key = (t) => new Date(t).toISOString().slice(0, 10);
  let t = Date.now();
  if (!d[key(t)]) t -= DAY;
  let n = 0;
  while (d[key(t)]) { n++; t -= DAY; }
  return n;
}

/**
 * Whole-wallet bets ("!bj all"): once the lead coin's result is known, every other coin
 * that was bet gets the same multiplier. Runs once per game.
 */
function settleWholeWallet(ctx, game, coin, bet, payout) {
  const a = ctx.allIn;
  if (!a || a.settled || a.coin !== coin) return;
  a.settled = [{ c: coin, bet, payout }];
  for (const x of a.sides) {
    const p = bet > 0 ? Math.floor((x.units * payout) / bet) : 0;
    if (p > 0) ctx.store.add(ctx.user.id, x.c, p);
    recordBet({ store: ctx.store, market: ctx.market, user: ctx.user }, game, x.c, x.units, p);
    a.settled.push({ c: x.c, bet: x.units, payout: p });
  }
}

/** Call once at startup: lets every card show the 🔥 win streak after a player's name. */
export function initStreaks(store) { setStreakLookup((id) => store.peek(id)?.winStreak ?? 0); }

export function recordBet(ctx, game, coin, bet, payout) {
  const { store, market, user } = ctx;
  sendGambleNotice(store, user); // one-time "new buffed updates" DM on their first gamble
  if (freeGame(user.id, game)) {
    // Free play: no win, no loss, nothing saved (see freeplay.js).
    if (!usesOwnProtection(game)) releaseBet(store, user.id, coin, bet, game);
    settleFree(ctx, coin, bet, payout);
    store.dirty = true;
    return;
  }
  // This bet is finished, so its coins are no longer "in play" (crash protection, see inplay.js).
  if (!usesOwnProtection(game)) releaseBet(store, user.id, coin, bet, game);
  // Duels (and b4b) count toward Ranked.
  // Ranked: duels, plus Black Tea games with a buy-in (players' pot, no house).
  if (String(game).endsWith('duel') || game === 'blacktea') recordRanked(store, market, user.id, coin, bet, payout, game);
  settleWholeWallet(ctx, game, coin, bet, payout);
  // Vault interest: a win in a house game pays extra, a % of the profit, based on how much is in the player's vault.
  const pvp = String(game).endsWith('duel') || game === 'blacktea' || game === 'b4b';
  if (!pvp && payout > bet) {
    const boost = vaultBoost(store, market, user.id);
    const extra = boost ? Math.floor((payout - bet) * boost) : 0;
    if (extra > 0) { store.add(user.id, coin, extra); payout += extra; ctx.vaultBonus = (ctx.vaultBonus ?? 0) + market.usd(coin, extra); }
  }
  const u = store.user(user.id);
  // 🔥 Win streak badge (Dec 14): every win adds 1 (x1, x2, ...), a loss takes it away, a push changes nothing.
  if (payout > bet) u.winStreak = (u.winStreak ?? 0) + 1;
  else if (payout < bet) delete u.winStreak;
  lifetime(u); // make sure totals exist (backfilled) before adding this bet
  dailyOf(u);
  const h = (u.history ??= []);
  h.push({
    t: Date.now(),
    g: game,
    c: coin,
    b: bet,
    p: payout,
    usd: market.usd(coin, bet),
    net: market.usd(coin, payout - bet),
  });
  addToLifetime(u.lifetime, h[h.length - 1]);
  addToDaily(u.daily, h[h.length - 1]);
  const cutoff = Date.now() - HISTORY_KEEP_MS;
  while (h.length && (h[0].t < cutoff || h.length > HISTORY_MAX)) h.shift();

  // Gambling losses are not paid to anyone (the house account no longer receives them).
  store.dirty = true;
}

const signedUsd = (x) => (x > 0.004 ? `+${fmtUsd(x)}` : x < -0.004 ? `-${fmtUsd(-x)}` : fmtUsd(0));
const netMark = (x) => (x > 0.004 ? '✅' : x < -0.004 ? '❌' : '➖');

function stats(entries) {
  const s = { bets: entries.length, wins: 0, wagered: 0, net: 0, best: null };
  for (const e of entries) {
    s.wagered += e.usd;
    s.net += e.net;
    if (e.p > e.b) s.wins++;
    if (!s.best || e.net > s.best.net) s.best = e;
  }
  return s;
}

const betLine = (e) =>
  `${GAMES[e.g]?.icon ?? '🎲'} ${coinEmoji(e.c)} ${fmtUsd(e.usd)} → ${netMark(e.net)} ${signedUsd(e.net)} · ${discordTime(e.t, 'R')}`;

function overviewEmbed(user, all) {
  const now = Date.now();
  const lines = Object.values(PERIODS).map((p) => {
    const s = stats(all.filter((e) => e.t >= now - p.ms));
    return s.bets
      ? `**${p.label}** · ${s.bets} bet${s.bets === 1 ? '' : 's'} · ${fmtUsd(s.wagered)} wagered · ${netMark(s.net)} **${signedUsd(s.net)}**`
      : `**${p.label}** · no bets`;
  });
  const recent = all.slice(-5).reverse().map(betLine);
  return makeEmbed({
    user,
    title: '📜 Gambling history',
    color: COLORS.info,
    description: lines.join('\n') + (recent.length ? `\n\n**Recent**\n${recent.join('\n')}` : '\n\nNo bets yet. Try `!cf btc $1 heads`.'),
  });
}

function periodEmbed(user, all, key) {
  const p = PERIODS[key];
  const entries = all.filter((e) => e.t >= Date.now() - p.ms);
  const s = stats(entries);
  if (!s.bets) {
    return makeEmbed({ user, title: `📜 ${p.title}`, color: COLORS.info, description: 'No bets in this period.' });
  }

  const byGame = Object.entries(GAMES)
    .map(([id, g]) => ({ g, s: stats(entries.filter((e) => e.g === id)) }))
    .filter((x) => x.s.bets)
    .map(({ g, s: gs }) => `${g.icon} ${g.name} · ${gs.bets} · ${netMark(gs.net)} ${signedUsd(gs.net)}`);

  const lines = [
    `**${s.bets}** bets · **${s.wins}** won (${Math.round((s.wins / s.bets) * 100)}%) · ${fmtUsd(s.wagered)} wagered`,
    `Net: ${netMark(s.net)} **${signedUsd(s.net)}**`,
    s.best && s.best.net > 0 ? `Best win: **${signedUsd(s.best.net)}** on ${GAMES[s.best.g]?.name ?? s.best.g} ${coinEmoji(s.best.c)}` : null,
    '',
    byGame.join('\n'),
    '',
    '**Recent**',
    entries.slice(-8).reverse().map(betLine).join('\n'),
  ].filter((l) => l !== null);

  return makeEmbed({
    user,
    title: `📜 ${p.title}`,
    color: s.net > 0.004 ? COLORS.win : s.net < -0.004 ? COLORS.lose : COLORS.push,
    description: lines.join('\n'),
  });
}

const buttons = (view) => [
  new ActionRowBuilder().addComponents(
    ...[['overview', 'Overview'], ['1d', '24h'], ['7d', '7d'], ['14d', '14d']].map(([id, label]) =>
      new ButtonBuilder()
        .setCustomId(`hist_${id}`)
        .setLabel(label)
        .setStyle(view === id ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(view === id)),
  ),
];

export const historyCommand = {
  name: 'history', aliases: ['hist', 'bets'], category: 'wallet',
  usage: 'history [1d|7d|14d] [@user]', description: 'Your bets and profit over 24h, 7d and 14d',
  details: 'Shows how many bets you placed, how much you wagered and your net profit or loss. Use the buttons to see a breakdown by game and your recent bets. Dollar values are from the time of each bet.',
  async run(ctx) {
    let target = ctx.user;
    let view = 'overview';
    for (const arg of ctx.args) {
      const key = { '1d': '1d', '24h': '1d', day: '1d', '7d': '7d', week: '7d', '14d': '14d' }[arg.toLowerCase()];
      if (key) { view = key; continue; }
      const found = await ctx.resolveUser(arg);
      if (!found) return ctx.fail(`\`${arg}\` isn't a period or a user. Use \`1d\`, \`7d\` or \`14d\`.`);
      target = found;
    }
    const all = ctx.store.peek(target.id)?.history ?? [];
    const render = () => (view === 'overview' ? overviewEmbed(target, all) : periodEmbed(target, all, view));

    const reply = await ctx.reply({ embeds: [render()], components: buttons(view) });
    const collector = reply.createMessageComponentCollector({ time: 120_000 });
    collector.on('collect', safeHandler('history', async (i) => {
      if (i.user.id !== ctx.user.id) {
        return i.reply({ content: 'Use `!history` to see your own.', flags: MessageFlags.Ephemeral });
      }
      view = i.customId.replace('hist_', '');
      collector.resetTimer();
      await i.update({ embeds: [render()], components: buttons(view) });
    }));
    collector.on('end', () => reply.edit({ components: [] }).catch(() => {}));
  },
};

export const netCommand = {
  name: 'net', aliases: ['wagered', 'lifetime', 'gambled'], category: 'wallet',
  usage: 'net [@user]', description: 'How much you have ever gambled',
  details: 'A dashboard of all-time totals across every game, duel and sports bet: net profit or loss, amount wagered, win rate and rounds, a chart of your profit over time, and your daily results for each month (◀ ▶ to change month). Dollar values are from the time of each bet.',
  async run(ctx) {
    let target = ctx.user;
    if (ctx.args[0]) {
      target = await ctx.resolveUser(ctx.args[0]);
      if (!target) return ctx.fail("I couldn't find that user.");
    }
    const u = ctx.store.peek(target.id);
    if (!u) return ctx.fail(`**${target.displayName ?? target.username}** hasn't played yet.`);
    const lt = lifetime(u);
    const daily = dailyOf(u);
    ctx.store.dirty = true;
    const signed = (x) => (x > 0.004 ? `+${fmtUsd(x)}` : x < -0.004 ? `-${fmtUsd(-x)}` : fmtUsd(0));
    const rate = lt.bets ? Math.round((lt.wins / lt.bets) * 100) : 0;
    const now = new Date();
    let year = now.getUTCFullYear(), month = now.getUTCMonth();
    const first = Object.keys(daily).sort()[0];
    const firstYM = first ? Number(first.slice(0, 4)) * 12 + Number(first.slice(5, 7)) - 1 : year * 12 + month;
    const nowYM = year * 12 + month;
    const view = () => {
      const png = renderNet({ lt, daily, year, month });
      const e = makeEmbed({
        user: target,
        color: lt.net > 0.004 ? COLORS.win : lt.net < -0.004 ? COLORS.lose : COLORS.info,
        description: png ? `Best win ${signed(lt.best)} · Worst loss ${signed(lt.worst)} · tracking since ${discordTime(lt.since, 'D')}`
          : [
            `**${lt.bets.toLocaleString('en-US')}** bets · ${lt.wins.toLocaleString('en-US')} won · ${lt.losses.toLocaleString('en-US')} lost (${rate}% win rate)`,
            `Wagered **${fmtUsd(lt.wagered)}** · Net **${signed(lt.net)}**`,
            `Best win ${signed(lt.best)} · Worst loss ${signed(lt.worst)}`,
            `Tracking since ${discordTime(lt.since, 'D')}`,
          ].join('\n'),
      });
      if (png) e.setImage('attachment://net.png');
      const ym = year * 12 + month;
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('net_prev').setLabel('◀').setStyle(ButtonStyle.Secondary).setDisabled(ym <= firstYM),
        new ButtonBuilder().setCustomId('net_now').setLabel('This month').setStyle(ButtonStyle.Secondary).setDisabled(ym === nowYM),
        new ButtonBuilder().setCustomId('net_next').setLabel('▶').setStyle(ButtonStyle.Secondary).setDisabled(ym >= nowYM),
      );
      return { embeds: [e], components: png ? [row] : [], files: png ? [new AttachmentBuilder(png, { name: 'net.png' })] : [], attachments: [] };
    };
    const msg = await ctx.reply(view());
    if (!msg?.createMessageComponentCollector) return;
    const collector = msg.createMessageComponentCollector({ time: 3 * 60_000 });
    collector.on('collect', safeHandler('net', async (i) => {
      if (i.user.id !== ctx.user.id) return i.reply({ content: 'Run `!net` yourself.', flags: MessageFlags.Ephemeral });
      const ym = (i.customId === 'net_prev' ? -1 : i.customId === 'net_next' ? 1 : 0) + year * 12 + month;
      const to = i.customId === 'net_now' ? nowYM : Math.max(firstYM, Math.min(nowYM, ym));
      year = Math.floor(to / 12); month = to % 12;
      collector.resetTimer();
      await i.update(view());
    }));
    collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));
  },
};

