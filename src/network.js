// !network (!nw): a shared live price that everyone trades at once. Long only — buy in at the current price,
// the line ticks every couple of seconds, and you Sell to lock in bet × the price move (minus a small fee).
// A single live board per channel shows every active player's marker and live P&L on the same line.
//
// The price is one global random walk (drifts back toward a base), persisted in store.data.network so it
// survives restarts. Open positions are persisted too; the bet is taken up front (no in-play hold, so a
// restart can't refund it) and the position is the only record, so it can never be double-paid.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags } from 'discord.js';
import { canvas, roundRect } from './canvas.js';
import { COLORS, makeEmbed, fmtUsd, fmtUsdShort } from './util.js';
import { needCoin, betArgs, takeBet } from './gamekit.js';
import { releaseBet } from './inplay.js';
import { recordBet } from './history.js';

const NET = {
  tickMs: 1500,        // the price moves this often
  stepVol: 0.0019,     // size of each random step (geometric)
  pullBack: 0.03,      // how strongly the price drifts back toward base each tick
  base: 1000,          // the price reverts toward here
  historyLen: 360,     // points kept for the chart (~9 min)
  boardEveryMs: 2500,  // the live board redraws this often
  boardMaxMs: 6 * 60_000,
  posMaxMs: 180_000,   // a position auto-sells after 3 min if its owner never closes it
  fee: 0.015,          // 1.5% taken on cash-out (the house edge)
};

const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const fmtP = (p) => p.toFixed(2);

const net = (store) => (store.data.network ??= { price: NET.base, base: NET.base, positions: {} });
let history = [];
let started = false;

/** What selling right now would pay, and the live P&L in coin units. */
function quote(d, pos) {
  const gross = pos.bet * (d.price / pos.entry);
  const payout = Math.max(0, Math.floor(gross * (1 - NET.fee)));
  return { payout, pnl: payout - pos.bet };
}

/** Close a player's position at the current price: pay out, record it, remove it. Returns the result or null. */
function closePosition(store, market, uid, reason = 'sold') {
  const d = net(store);
  const pos = d.positions[uid];
  if (!pos) return null;
  const { payout } = quote(d, pos);
  if (payout > 0) store.add(uid, pos.coin, payout);
  recordBet({ store, market, user: { id: uid } }, 'trench', pos.coin, pos.bet, payout);
  delete d.positions[uid];
  store.dirty = true;
  return { pos, price: d.price, payout, reason };
}

function seedHistory(store) {
  const d = net(store);
  const now = Date.now();
  history = [];
  let p = d.price;
  for (let i = 0; i < NET.historyLen; i++) { history.unshift({ t: now - i * NET.tickMs, p }); p /= Math.exp(NET.stepVol * gauss()); }
}

function tick({ store, market }) {
  const d = net(store);
  const now = Date.now();
  d.price = Math.max(1, d.price * Math.exp(NET.stepVol * gauss()) + NET.pullBack * (d.base - d.price));
  history.push({ t: now, p: d.price });
  while (history.length > NET.historyLen) history.shift();
  // Auto-sell anyone who's been holding too long.
  for (const uid of Object.keys(d.positions)) {
    if (now - (d.positions[uid].opened ?? now) >= NET.posMaxMs) closePosition(store, market, uid, 'auto');
  }
  store.dirty = true;
}

/** Starts the price feed. Call once when the bot is ready. */
export function startNetwork({ store, market }) {
  if (started) return;
  started = true;
  net(store);
  seedHistory(store);
  setInterval(() => { try { tick({ store, market }); } catch (err) { console.error('[network] tick error:', err); } }, NET.tickMs).unref?.();
}

// ───────────── Chart ─────────────

const tierColor = (pnl) => (pnl > 0 ? '#3ddc84' : pnl < 0 ? '#ff5d6c' : '#9db0c2');

/** Draws the shared board: price line + area, right-side price ladder, a green current-price tag, and a
 *  stacked marker (name + P&L) for each active player. `players` = [{ name, pnlUsd }], newest last. */
function renderBoard({ price, players }) {
  if (!canvas) return null;
  const W = 900, H = 320, L = 16, R = 150, T = 44, B = 40;
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#0e1116'; g.fillRect(0, 0, W, H);
  const pts = history.slice(-Math.min(history.length, 180));
  if (pts.length < 2) return c.toBuffer('image/png');
  const ys = pts.map((x) => x.p);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const span = hi - lo || hi * 0.004;
  lo -= span * 0.25; hi += span * 0.25;
  const t0 = pts[0].t, t1 = pts.at(-1).t;
  const x = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (p) => T + (1 - (p - lo) / (hi - lo)) * (H - T - B);

  // Right-side price ladder (dotted lines + labels).
  g.font = '600 15px CrashSemi'; g.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const p = lo + ((hi - lo) * i) / 4;
    const yy = y(p);
    g.setLineDash([2, 6]); g.strokeStyle = '#20262f'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#5b6b7d'; g.textAlign = 'left'; g.fillText(fmtP(p), W - R + 12, yy);
  }

  // Area fill under the line.
  g.beginPath();
  pts.forEach((pt, i) => (i ? g.lineTo(x(pt.t), y(pt.p)) : g.moveTo(x(pt.t), y(pt.p))));
  g.lineTo(x(t1), H - B); g.lineTo(x(t0), H - B); g.closePath();
  const grad = g.createLinearGradient(0, T, 0, H - B);
  grad.addColorStop(0, 'rgba(124,77,255,0.33)'); grad.addColorStop(1, 'rgba(124,77,255,0.02)');
  g.fillStyle = grad; g.fill();
  // The line.
  g.beginPath();
  pts.forEach((pt, i) => (i ? g.lineTo(x(pt.t), y(pt.p)) : g.moveTo(x(pt.t), y(pt.p))));
  g.strokeStyle = '#8a5cff'; g.lineWidth = 3; g.lineJoin = 'round'; g.stroke();

  // Current price: dot + green tag on the right.
  const cy = y(price);
  g.setLineDash([5, 6]); g.strokeStyle = '#2b333d'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(L, cy); g.lineTo(W - R, cy); g.stroke(); g.setLineDash([]);
  g.beginPath(); g.arc(x(t1), cy, 7, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
  const tagW = 118, tagX = W - R + 4;
  roundRect(g, tagX, cy - 19, tagW, 38, 10); g.fillStyle = '#3ddc84'; g.fill();
  g.font = '800 20px CrashBold'; g.textAlign = 'center'; g.fillStyle = '#0c2a18';
  g.fillText(fmtP(price), tagX + tagW / 2, cy);

  // Player markers: stacked pills near the current price (name + P&L), newest nearest the line.
  const shown = players.slice(-6);
  let my = cy - 8 - (shown.length - 1) * 16;
  for (const pl of shown) {
    const name = pl.name.length > 12 ? pl.name.slice(0, 11) + '…' : pl.name;
    const pnlTxt = (pl.pnlUsd >= 0 ? '+' : '') + fmtUsdShort(pl.pnlUsd);
    g.font = '600 15px CrashSemi';
    const nameW = g.measureText(name).width;
    g.font = '700 15px CrashBold';
    const pnlW = g.measureText(pnlTxt).width;
    const pw = 16 + nameW + 10 + pnlW + 16, px = x(t1) - pw - 16, py = Math.max(T + 10, Math.min(H - B - 14, my));
    roundRect(g, px, py - 15, pw, 30, 15); g.fillStyle = 'rgba(30,37,46,0.92)'; g.fill();
    g.beginPath(); g.arc(px + 12, py, 4, 0, Math.PI * 2); g.fillStyle = '#8a5cff'; g.fill();
    g.textAlign = 'left'; g.textBaseline = 'middle';
    g.font = '600 15px CrashSemi'; g.fillStyle = '#e7edf3'; g.fillText(name, px + 22, py);
    g.font = '700 15px CrashBold'; g.fillStyle = tierColor(pl.pnlUsd); g.fillText(pnlTxt, px + 22 + nameW + 10, py);
    my += 32;
  }
  return c.toBuffer('image/png');
}

// ───────────── Live board (per channel) ───────────── //
const boards = new Map(); // channelId -> { msg, timer, endAt }

const sellRow = () => [new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('net_sell').setLabel('Sell').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId('net_refresh').setLabel('↻').setStyle(ButtonStyle.Secondary),
)];

function channelPlayers(store, market, channelId) {
  const d = net(store);
  return Object.entries(d.positions)
    .filter(([, p]) => p.channelId === channelId)
    .map(([, p]) => ({ name: p.name ?? 'player', pnlUsd: market.usd(p.coin, quote(d, p).pnl) }));
}

function boardView(store, market, channelId) {
  const d = net(store);
  const players = channelPlayers(store, market, channelId);
  const png = renderBoard({ price: d.price, players });
  const up = history.length >= 2 && d.price >= history[Math.max(0, history.length - 60)].p;
  const embed = makeEmbed({
    color: up ? COLORS.win : COLORS.lose,
    title: `${up ? '📈' : '📉'} Trench · ${fmtP(d.price)}`,
    description: players.length
      ? `${players.length} player${players.length === 1 ? '' : 's'} in. Press **Sell** to cash out your position.`
      : 'No one is in right now. Open a position with `!trench <coin> <amount>`.',
    footer: 'Long only · updates every few seconds · 1.5% fee on cash-out',
  });
  if (png) embed.setImage('attachment://network.png');
  return { embeds: [embed], components: sellRow(), ...(png ? { files: [new AttachmentBuilder(png, { name: 'network.png' })], attachments: [] } : {}) };
}

function endBoard(channelId) {
  const b = boards.get(channelId);
  if (!b) return;
  clearInterval(b.timer);
  boards.delete(channelId);
  b.msg?.edit({ components: [] }).catch(() => {});
}

async function createBoard(ctx) {
  const { store, market } = ctx;
  const channelId = ctx.message.channelId;
  const msg = await ctx.reply(boardView(store, market, channelId));
  const b = { msg, endAt: Date.now() + NET.boardMaxMs };
  boards.set(channelId, b);
  b.timer = setInterval(() => {
    const d = net(store);
    const any = Object.values(d.positions).some((p) => p.channelId === channelId);
    if (!any || Date.now() > b.endAt) return endBoard(channelId);
    b.msg.edit(boardView(store, market, channelId)).catch(() => {});
  }, NET.boardEveryMs);
  const collector = msg.createMessageComponentCollector({ time: NET.boardMaxMs });
  collector.on('collect', async (i) => {
    if (i.customId === 'net_refresh') return i.update(boardView(store, market, channelId)).catch(() => {});
    if (i.customId !== 'net_sell') return;
    const d = net(store);
    if (!d.positions[i.user.id]) return i.reply({ content: "You're not in — open a position with `!trench <coin> <amount>`.", flags: MessageFlags.Ephemeral }).catch(() => {});
    const res = closePosition(store, market, i.user.id, 'sold');
    await i.update(boardView(store, market, channelId)).catch(() => {});
    const usd = market.usd(res.pos.coin, res.payout - res.pos.bet);
    return i.followUp({ content: `💸 Sold at **${fmtP(res.price)}** — ${res.payout > 0 ? `paid out ${fmtUsd(market.usd(res.pos.coin, res.payout))}` : 'nothing'} (${usd >= 0 ? '+' : ''}${fmtUsdShort(usd)}).`, flags: MessageFlags.Ephemeral }).catch(() => {});
  });
  collector.on('end', () => endBoard(channelId));
  return b;
}

export const _internals = { NET, net, seedHistory, tick, closePosition, quote, renderBoard, history: () => history };

// ───────────── Command ───────────── //

export const networkCommand = {
  name: 'trench', aliases: ['tren'], category: 'originals',
  usage: 'trench <coin> <amount>  ·  trench sell', description: 'Trade the shared live price (long only)',
  details: 'Everyone trades one live price line. `!trench <coin> <amount>` buys in at the current price; the line ticks '
    + 'every couple of seconds and a live board shows everyone in the channel with their P&L. Press **Sell** (or `!trench sell`) '
    + 'to cash out **bet × the price move**, minus a 1.5% fee. Long only — you profit when the line is above where you bought. '
    + 'Positions auto-sell after 3 minutes.',
  async run(ctx) {
    const { store, market } = ctx;
    const d = net(store);
    const sub = (ctx.args[0] ?? '').toLowerCase();

    if (['sell', 'close', 'cashout', 'cash'].includes(sub)) {
      if (!d.positions[ctx.user.id]) return ctx.fail("You don't have a position open. Start one with `!trench <coin> <amount>`.");
      const res = closePosition(store, market, ctx.user.id, 'sold');
      const usd = market.usd(res.pos.coin, res.payout - res.pos.bet);
      const b = boards.get(ctx.message.channelId); if (b) b.msg.edit(boardView(store, market, ctx.message.channelId)).catch(() => {});
      return ctx.reply({ embeds: [makeEmbed({
        user: ctx.user, color: usd >= 0 ? COLORS.win : COLORS.lose, title: `${usd >= 0 ? '📈' : '📉'} Sold at ${fmtP(res.price)}`,
        description: `Opened at **${fmtP(res.pos.entry)}**, sold at **${fmtP(res.price)}**.\nPaid out **${fmtUsd(market.usd(res.pos.coin, res.payout))}** · P&L **${usd >= 0 ? '+' : ''}${fmtUsd(usd)}**.`,
      })] });
    }

    const [coinArg, amountArg] = betArgs(ctx.args);
    const coin = await needCoin(ctx, coinArg);
    if (!coin) return;
    if (d.positions[ctx.user.id]) return ctx.fail('You already have a position open. `!trench sell` to close it first.');
    const bet = await takeBet(ctx, coin, amountArg);
    if (!bet) return;
    releaseBet(store, ctx.user.id, coin, bet, 'trench'); // drop the in-play hold — the position below is the record
    d.positions[ctx.user.id] = { coin, bet, entry: d.price, opened: Date.now(), channelId: ctx.message.channelId, name: ctx.user.username };
    store.dirty = true;

    const existing = boards.get(ctx.message.channelId);
    if (existing && existing.msg) {
      await existing.msg.edit(boardView(store, market, ctx.message.channelId)).catch(() => {});
      return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, color: COLORS.info, title: '📈 You\'re in', description: `Bought in at **${fmtP(d.price)}**. Watch the board and hit **Sell** to cash out.` })] });
    }
    return createBoard(ctx);
  },
};
