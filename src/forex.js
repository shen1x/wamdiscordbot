// !fx: forex trading with play money (open to everyone).
//
// Prices: the real exchange rate is fetched a few times a day (open.er-api.com, free, no key). Between fetches the
// bot moves each price a little every few seconds in a realistic way (a random walk that drifts back toward the real
// rate), so trades play out in minutes instead of days. Players are told the prices are simulated.
//
// Trading: long (bet it goes up) or short (bet it goes down) with leverage. Your stake ("margin") is taken from your
// wallet, plus a small fee. Profit/loss = margin x leverage x % price move. If the loss reaches your whole margin the
// position is liquidated (you lose the margin). Closing pays margin + profit back as USDT.
//
//   !fx                              prices for every pair
//   !fx eurusd                       live chart for one pair
//   !fx long eurusd $1m 100x         open a position (leverage 1-100x, default 10x)
//   !fx short usdjpy 500k 50x
//   !fx positions                    your open positions
//   !fx close 3   |   !fx close all
//   !fx tp 3 1.0900   !fx sl 3 1.0800   (take profit / stop loss; "off" to remove)

import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, scale } from './util.js';
import { charge, walletUsd } from './usernames.js';
import { canvas } from './canvas.js';

export const FX = {
  tickMs: 5_000,            // prices move every 5 seconds
  stepVol: 6e-5,            // size of each random move (about 0.8% a day)
  pullBack: 0.0005,         // how strongly prices drift back toward the real rate each tick
  refetchMs: 6 * 3600_000,  // get the real rates every 6 hours
  maxLev: 100,
  defaultLev: 10,
  feeRate: 0.00005,         // 0.005% of the position's full size (margin x leverage)
  minMargin: 1_000,
  maxPositions: 10,
  historyLen: 720,          // 1 hour of 5-second points for the chart
  liveMs: 60_000,           // a chart/position card updates itself for 1 minute
  liveEveryMs: 10_000,
};

// base/quote, and how to get the pair from USD-based rates (r = units of currency per 1 USD)
export const PAIRS = {
  eurusd: { name: 'EUR/USD', dp: 5, fallback: 1.08, from: (r) => 1 / r.EUR },
  gbpusd: { name: 'GBP/USD', dp: 5, fallback: 1.27, from: (r) => 1 / r.GBP },
  usdjpy: { name: 'USD/JPY', dp: 3, fallback: 150, from: (r) => r.JPY },
  audusd: { name: 'AUD/USD', dp: 5, fallback: 0.66, from: (r) => 1 / r.AUD },
  usdcad: { name: 'USD/CAD', dp: 5, fallback: 1.37, from: (r) => r.CAD },
};
const PAIR_IDS = Object.keys(PAIRS);

const history = {}; // pair -> [{ t, p }]  (in memory; rebuilt after a restart)
let started = false;

const fx = (store) => {
  const d = (store.data.fx ??= {});
  d.price ??= {}; d.anchor ??= {}; d.open ??= {}; d.positions ??= {}; d.nextId ??= 1; d.closed ??= [];
  for (const id of PAIR_IDS) {
    d.anchor[id] ??= PAIRS[id].fallback;
    d.price[id] ??= d.anchor[id];
    d.open[id] ??= d.price[id];
  }
  return d;
};

const fmtP = (pair, p) => p.toFixed(PAIRS[pair].dp);
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const sign = (pos) => (pos.side === 'long' ? 1 : -1);
const pnlOf = (pos, price) => pos.margin * pos.lev * sign(pos) * (price / pos.entry - 1);
const liqPrice = (pos) => pos.entry * (1 - sign(pos) / pos.lev);
const findPair = (t) => {
  const k = String(t ?? '').toLowerCase().replace(/[^a-z]/g, '');
  return PAIRS[k] ? k : null;
};
function parseMoney(text) {
  const m = String(text ?? '').trim().toLowerCase().replace(/[,$]/g, '').match(/^(\d+\.?\d*|\.\d+)(k|m|b)?$/);
  return m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]] ?? 1) * 100) / 100 : null;
}
const parseLev = (t) => { const m = String(t ?? '').toLowerCase().match(/^(\d{1,3})x?$/); return m ? Number(m[1]) : null; };
const signedUsd = (x) => `${x >= 0 ? '+' : '-'}${fmtUsd(Math.abs(x))}`;

/** Pays `usd` to a player as USDT. */
function payUsd(store, market, uid, usd) {
  if (usd <= 0) return;
  const units = Math.round((usd / (market.prices.USDT || 1)) * scale('USDT'));
  if (units > 0) store.add(uid, 'USDT', units);
}

// ───────────── Prices ─────────────

async function fetchRates(store) {
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD');
    const j = await res.json();
    if (j?.result !== 'success' || !j.rates) throw new Error('bad response');
    const d = fx(store);
    for (const id of PAIR_IDS) {
      const p = PAIRS[id].from(j.rates);
      if (Number.isFinite(p) && p > 0) d.anchor[id] = p;
    }
    d.fetchedAt = Date.now();
    store.dirty = true;
  } catch (err) {
    console.warn('[fx] could not get exchange rates, using the last ones:', err.message);
  }
}

function seedHistory(store) {
  const d = fx(store);
  for (const id of PAIR_IDS) {
    // walk backwards from the current price so the chart isn't empty after a restart
    const pts = [];
    let p = d.price[id];
    const now = Date.now();
    for (let i = 0; i < 240; i++) {
      pts.unshift({ t: now - i * FX.tickMs, p });
      p = p / Math.exp(FX.stepVol * gauss());
    }
    history[id] = pts;
  }
}

function tick({ store, market, client }) {
  const d = fx(store);
  const now = Date.now();
  // new day (UTC): today's change starts from here
  const day = new Date(now).toISOString().slice(0, 10);
  if (d.day !== day) { d.day = day; for (const id of PAIR_IDS) d.open[id] = d.price[id]; }
  for (const id of PAIR_IDS) {
    let p = d.price[id];
    p = p * Math.exp(FX.stepVol * gauss()) + FX.pullBack * (d.anchor[id] - p);
    d.price[id] = p;
    (history[id] ??= []).push({ t: now, p });
    if (history[id].length > FX.historyLen) history[id].shift();
  }
  // liquidations, take profits and stop losses
  for (const [uid, list] of Object.entries(d.positions)) {
    for (const pos of [...list]) {
      const price = d.price[pos.pair];
      const pnl = pnlOf(pos, price);
      let why = null;
      if (pnl <= -pos.margin) why = 'liquidated';
      else if (pos.tp && sign(pos) * (price - pos.tp) >= 0) why = 'take profit';
      else if (pos.sl && sign(pos) * (price - pos.sl) <= 0) why = 'stop loss';
      if (!why) continue;
      const res = closePosition(store, market, uid, pos, why);
      announce(client, pos, res).catch(() => {});
    }
  }
  store.dirty = true;
}

/** Starts the price feed. Call once when the bot is ready. */
export function startForex({ store, market, client }) {
  if (started) return;
  started = true;
  fx(store);
  seedHistory(store);
  fetchRates(store);
  setInterval(() => fetchRates(store), FX.refetchMs).unref?.();
  setInterval(() => { try { tick({ store, market, client }); } catch (err) { console.error('[fx] tick error:', err); } }, FX.tickMs);
}

// ───────────── Positions ─────────────

function closePosition(store, market, uid, pos, why = 'closed') {
  const d = fx(store);
  const price = d.price[pos.pair];
  const pnl = Math.max(-pos.margin, pnlOf(pos, price));
  const back = Math.max(0, pos.margin + pnl);
  payUsd(store, market, uid, back);
  d.positions[uid] = (d.positions[uid] ?? []).filter((x) => x.id !== pos.id);
  if (!d.positions[uid].length) delete d.positions[uid];
  d.closed.push({ uid, id: pos.id, pair: pos.pair, side: pos.side, lev: pos.lev, margin: pos.margin, entry: pos.entry, exit: price, pnl, why, at: Date.now() });
  if (d.closed.length > 500) d.closed.splice(0, d.closed.length - 500);
  store.dirty = true;
  return { price, pnl, back, why };
}

async function announce(client, pos, res) {
  if (!client || !pos.channelId) return;
  const ch = await client.channels.fetch(pos.channelId).catch(() => null);
  if (!ch?.send) return;
  const title = res.why === 'liquidated' ? '💥 Position liquidated' : res.why === 'take profit' ? '🎯 Take profit hit' : '🛑 Stop loss hit';
  const e = makeEmbed({
    title,
    color: res.pnl >= 0 ? COLORS.win : COLORS.lose,
    description: `<@${pos.uid}> your **#${pos.id} ${PAIRS[pos.pair].name} ${pos.side} ${pos.lev}x** closed at **${fmtP(pos.pair, res.price)}**.\nP/L **${signedUsd(res.pnl)}** · ${fmtUsd(res.back)} paid back as USDT.`,
  });
  await ch.send({ content: `<@${pos.uid}>`, embeds: [e], allowedMentions: { users: [pos.uid] } });
}

// ───────────── Chart ─────────────

const RANGES = [{ id: '5m', ms: 5 * 60_000 }, { id: '15m', ms: 15 * 60_000 }, { id: '1h', ms: 60 * 60_000 }];

/** Line chart in the style of a Discord embed: dark background, one line, dashed entry, dotted red liquidation. */
function renderChart(pair, pos, rangeMs = 15 * 60_000) {
  if (!canvas) return null;
  const all = history[pair] ?? [];
  const pts = all.filter((x) => x.t >= Date.now() - rangeMs);
  if (pts.length < 2) return null;
  const W = 900, H = 300, L = 14, R = 30, T = 40, B = 40;
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#2b2d31'; g.fillRect(0, 0, W, H); // same grey as a Discord embed
  const liq = pos ? liqPrice(pos) : null;
  // zoom on the price action (and entry); far-away lines are pinned to the edge instead of squashing the chart
  const ys = pts.map((x) => x.p);
  if (pos) ys.push(pos.entry);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const base = Math.max(hi - lo, hi * 0.0003);
  for (const p of [liq, pos?.tp, pos?.sl]) if (p && p > lo - base * 1.5 && p < hi + base * 1.5) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
  const span = hi - lo || hi * 0.0005;
  lo -= span * 0.18; hi += span * 0.18;
  const t0 = pts[0].t, t1 = pts.at(-1).t;
  const x = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (p) => T + (1 - (p - lo) / (hi - lo)) * (H - T - B);
  const line = (p, color, dash, label) => {
    if (!p) return;
    const off = p < lo ? '  ↓' : p > hi ? '  ↑' : '';
    const yy = p < lo ? H - 6 : p > hi ? 22 : y(p);
    g.setLineDash(dash); g.lineWidth = 2; g.strokeStyle = color;
    g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke(); g.setLineDash([]);
    g.font = '500 17px CrashSemi'; g.textBaseline = 'bottom'; g.fillStyle = '#dbdee1';
    g.fillText(label + off, L + 4, yy - 6);
  };
  if (pos) {
    line(pos.entry, '#80848e', [8, 6], `entry ${fmtP(pair, pos.entry)}`);
    line(liq, '#f23f43', [3, 6], `liquidation ${fmtP(pair, liq)}`);
    line(pos.tp, '#23a55a', [8, 6], `take profit ${fmtP(pair, pos.tp ?? 0)}`);
    line(pos.sl, '#f0b232', [8, 6], `stop loss ${fmtP(pair, pos.sl ?? 0)}`);
  }
  const col = '#1d9e75';
  g.beginPath();
  pts.forEach((pt, i) => (i ? g.lineTo(x(pt.t), y(pt.p)) : g.moveTo(x(pt.t), y(pt.p))));
  g.strokeStyle = col; g.lineWidth = 3; g.lineJoin = 'round'; g.stroke();
  // blue dot where the trade was opened (if it's on the chart), green dot at the current price
  if (pos && pos.opened >= t0) {
    g.beginPath(); g.arc(x(pos.opened), y(pos.entry), 7, 0, Math.PI * 2); g.fillStyle = '#378add'; g.fill();
  }
  g.beginPath(); g.arc(x(t1), y(pts.at(-1).p), 7, 0, Math.PI * 2); g.fillStyle = col; g.fill();
  return c.toBuffer('image/png');
}

// ───────────── Cards ─────────────

const short = (usd) => { const a = Math.abs(usd); const s = a >= 1e9 ? `${+(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${+(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${+(a / 1e3).toFixed(1)}k` : a.toFixed(0); return `${usd < 0 ? '-' : ''}$${s}`; };
const signedShort = (usd) => (usd >= 0 ? `+${short(usd)}` : `−${short(-usd)}`);

function chartCard(store, user, pair, pos, range = RANGES[1]) {
  const d = fx(store);
  const price = d.price[pair];
  const day = (price / d.open[pair] - 1) * 100;
  const png = renderChart(pair, pos, range.ms);
  const files = png ? [new AttachmentBuilder(png, { name: 'fx.png' })] : [];
  const today = `${day >= 0 ? '▲' : '▼'} ${Math.abs(day).toFixed(2)}% today`;
  let title = `${PAIRS[pair].name}`;
  let color = 0x1d9e75;
  const e = makeEmbed({ title, color });
  if (pos) {
    const pnl = pnlOf(pos, price);
    color = pnl >= 0 ? 0x1d9e75 : 0xf23f43;
    title = `${PAIRS[pair].name} · ${pos.side === 'long' ? 'Long' : 'Short'} ${pos.lev}x  ·  ${pnl >= 0 ? '🟢' : '🔴'} ${signedUsd(pnl)} (${pnl >= 0 ? '+' : ''}${((pnl / pos.margin) * 100).toFixed(1)}%)`;
    e.setTitle(title).setColor(color);
    e.setDescription(`# ${fmtP(pair, price)}\n${today}`);
    e.addFields(
      { name: 'Size', value: short(pos.margin), inline: true },
      { name: 'Exposure', value: short(pos.margin * pos.lev), inline: true },
      { name: 'Fee', value: fmtUsd(pos.fee ?? pos.margin * pos.lev * FX.feeRate).replace('.00', ''), inline: true },
      { name: 'Entry', value: fmtP(pair, pos.entry), inline: true },
      { name: 'Now', value: fmtP(pair, price), inline: true },
      { name: 'Liquidates at', value: `\`${fmtP(pair, liqPrice(pos))}\``, inline: true },
    );
    if (pos.tp || pos.sl) e.addFields(
      { name: 'Take profit', value: pos.tp ? fmtP(pair, pos.tp) : 'off', inline: true },
      { name: 'Stop loss', value: pos.sl ? fmtP(pair, pos.sl) : 'off', inline: true },
      { name: '​', value: '​', inline: true },
    );
  } else {
    e.setDescription(`# ${fmtP(pair, price)}\n${today}`);
  }
  e.setFooter({ text: `Updates every 5 seconds · Simulated from today's real rate · ${range.id} chart` });
  if (png) e.setImage('attachment://fx.png');
  return { embeds: [e], files };
}

function buttons(pos, range) {
  const row = new ActionRowBuilder();
  if (pos) row.addComponents(
    new ButtonBuilder().setCustomId('fx_close').setLabel('Close position').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('fx_tp').setLabel('Take profit').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('fx_sl').setLabel('Stop loss').setStyle(ButtonStyle.Secondary),
  );
  row.addComponents(
    new ButtonBuilder().setCustomId('fx_refresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('fx_range').setLabel(RANGES.map((r) => (r.id === range.id ? `[${r.id}]` : r.id)).join(' · ')).setStyle(ButtonStyle.Secondary),
  );
  return [row];
}

/** Asks for a take-profit or stop-loss price in a pop-up and sets it. Returns an error text or null. */
async function askLevel(i, store, pos, key) {
  const d = fx(store);
  const id = `fx_${key}_${pos.id}_${Date.now()}`;
  const now = d.price[pos.pair];
  await i.showModal(new ModalBuilder().setCustomId(id).setTitle(`${key === 'tp' ? 'Take profit' : 'Stop loss'} for #${pos.id}`).addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('price').setLabel(`Price (now ${fmtP(pos.pair, now)}), or "off"`)
      .setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder(fmtP(pos.pair, now * (1 + (key === 'tp' ? 1 : -1) * sign(pos) * 0.002)))),
  ));
  const sub = await i.awaitModalSubmit({ time: 120_000, filter: (m) => m.customId === id && m.user.id === i.user.id }).catch(() => null);
  if (!sub) return null;
  const text = sub.fields.getTextInputValue('price').trim().toLowerCase();
  const err = setLevel(store, pos, key, text);
  await sub.reply({ content: err ?? (text === 'off' ? `${key === 'tp' ? 'Take profit' : 'Stop loss'} removed from #${pos.id}.` : `${key === 'tp' ? '🎯 Take profit' : '🛑 Stop loss'} for #${pos.id} set at **${fmtP(pos.pair, pos[key])}**.`), ephemeral: true }).catch(() => {});
  return err;
}

/** Sets pos.tp / pos.sl from text. Returns an error message, or null when it worked. */
function setLevel(store, pos, key, text) {
  const d = fx(store);
  if (text === 'off') { delete pos[key]; store.dirty = true; return null; }
  const price = Number(text);
  const now = d.price[pos.pair];
  if (!Number.isFinite(price) || price <= 0) return `Give a price, e.g. ${fmtP(pos.pair, now)}.`;
  const ok = key === 'tp' ? sign(pos) * (price - now) > 0 : sign(pos) * (price - now) < 0 && sign(pos) * (price - liqPrice(pos)) > 0;
  if (!ok) return key === 'tp' ? `Take profit has to be ${pos.side === 'long' ? 'above' : 'below'} the current price (${fmtP(pos.pair, now)}).` : `Stop loss has to be between the current price (${fmtP(pos.pair, now)}) and your liquidation price (${fmtP(pos.pair, liqPrice(pos))}).`;
  pos[key] = price; store.dirty = true;
  return null;
}

function closedEmbed(user, pos, res) {
  return makeEmbed({ user, color: res.pnl >= 0 ? COLORS.win : COLORS.lose, title: `#${pos.id} ${PAIRS[pos.pair].name} closed`,
    description: `Closed at **${fmtP(pos.pair, res.price)}**.\nP/L **${signedUsd(res.pnl)}** · ${fmtUsd(res.back)} paid back as USDT.` });
}

/** Sends a card that updates itself for a minute, with Close / Take profit / Stop loss / Refresh / range buttons. */
async function liveCard(ctx, pair, posId, existing = null) {
  const { store, market, user } = ctx;
  const current = () => (posId ? (fx(store).positions[user.id] ?? []).find((x) => x.id === posId) : null);
  let range = RANGES[1];
  const view = () => ({ ...chartCard(store, user, pair, current(), range), attachments: [], components: buttons(current(), range) });
  const msg = existing ?? await ctx.reply({ ...chartCard(store, user, pair, current(), range), components: buttons(current(), range) });
  if (existing) await existing.edit(view()).catch(() => {});
  let done = false;
  const stop = () => { done = true; clearInterval(timer); };
  const timer = setInterval(async () => {
    if (done) return;
    if (posId && !current()) return stop();
    await msg.edit(view()).catch(() => {});
  }, FX.liveEveryMs);
  setTimeout(() => clearInterval(timer), FX.liveMs);
  const collector = msg.createMessageComponentCollector({ time: 5 * 60_000 });
  collector.on('collect', async (i) => {
    if (i.user.id !== user.id) return i.reply({ content: "That's not your trade.", ephemeral: true }).catch(() => {});
    const pos = current();
    if (['fx_close', 'fx_tp', 'fx_sl'].includes(i.customId) && !pos) return i.reply({ content: 'That position is already closed.', ephemeral: true }).catch(() => {});
    if (i.customId === 'fx_close') {
      stop();
      const res = closePosition(store, market, user.id, pos);
      return i.update({ embeds: [closedEmbed(user, pos, res)], files: [], attachments: [], components: [] }).catch(() => {});
    }
    if (i.customId === 'fx_tp' || i.customId === 'fx_sl') {
      await askLevel(i, store, pos, i.customId === 'fx_tp' ? 'tp' : 'sl');
      return msg.edit(view()).catch(() => {});
    }
    if (i.customId === 'fx_range') range = RANGES[(RANGES.indexOf(range) + 1) % RANGES.length];
    return i.update(view()).catch(() => {});
  });
  collector.on('end', () => { stop(); msg.edit({ components: [] }).catch(() => {}); });
}

function overview(store, user) {
  const d = fx(store);
  const lines = PAIR_IDS.map((id) => {
    const ch = (d.price[id] / d.open[id] - 1) * 100;
    return `**${PAIRS[id].name}** \`${fmtP(id, d.price[id])}\` ${ch >= 0 ? '🟢 ▲' : '🔴 ▼'} ${Math.abs(ch).toFixed(2)}%`;
  });
  return makeEmbed({ user, title: '💱 Forex', description: [
    ...lines, '',
    `\`${P}fx eurusd\` live chart`,
    `\`${P}fx long eurusd $1m 100x\` / \`${P}fx short usdjpy 500k 50x\` open a trade (1-${FX.maxLev}x)`,
    `\`${P}fx positions\` · \`${P}fx close 3\` · \`${P}fx close all\``,
    `\`${P}fx tp 3 1.0900\` · \`${P}fx sl 3 1.0800\` take profit / stop loss`,
  ].join('\n'), footer: 'Play money only · prices are simulated around the real exchange rate' });
}

/** "Your open positions" as a 4-column table (Pair · Side · Size · P/L), with Close all and a position picker. */
function positionsView(store, user) {
  const d = fx(store);
  const list = d.positions[user.id] ?? [];
  if (!list.length) return { embeds: [makeEmbed({ user, title: 'Your open positions · 0', description: `No open positions. Open one with \`${P}fx long eurusd $1m 10x\`.` })], components: [] };
  let total = 0;
  const pnls = list.map((pos) => { const p = pnlOf(pos, d.price[pos.pair]); total += p; return p; });
  const e = makeEmbed({ user, color: 0x378add, title: `Your open positions · ${list.length}` });
  e.addFields(
    { name: 'Pair', value: list.map((p) => `#${p.id} ${PAIRS[p.pair].name}`).join('\n'), inline: true },
    { name: 'Side · Size', value: list.map((p) => `${p.side === 'long' ? 'Long' : 'Short'} ${p.lev}x · ${short(p.margin)}`).join('\n'), inline: true },
    { name: 'P/L', value: pnls.map((p) => `${p >= 0 ? '🟢' : '🔴'} ${signedShort(p)}`).join('\n'), inline: true },
  );
  e.setDescription(`Total P/L **${total >= 0 ? '🟢' : '🔴'} ${signedShort(total)}**`);
  const rows = [
    new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('fx_pick').setPlaceholder('Pick a position')
      .addOptions(list.slice(0, 25).map((p, i) => ({ label: `#${p.id} ${PAIRS[p.pair].name} ${p.side} ${p.lev}x`, description: `${short(p.margin)} · P/L ${signedShort(pnls[i])}`, value: String(p.id) })))),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('fx_closeall').setLabel('Close all').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('fx_prefresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
    ),
  ];
  return { embeds: [e], components: rows };
}

async function positionsCard(ctx) {
  const { store, market, user } = ctx;
  const msg = await ctx.reply(positionsView(store, user));
  const collector = msg.createMessageComponentCollector({ time: 5 * 60_000 });
  collector.on('collect', async (i) => {
    if (i.user.id !== user.id) return i.reply({ content: "Those aren't your positions.", ephemeral: true }).catch(() => {});
    if (i.customId === 'fx_closeall') {
      const list = [...(fx(store).positions[user.id] ?? [])];
      let total = 0, back = 0;
      for (const pos of list) { const r = closePosition(store, market, user.id, pos); total += r.pnl; back += r.back; }
      return i.update({ embeds: [makeEmbed({ user, color: total >= 0 ? COLORS.win : COLORS.lose, title: `Closed ${list.length} position${list.length === 1 ? '' : 's'}`,
        description: `Total **${signedUsd(total)}** · ${fmtUsd(back)} paid back as USDT.` })], components: [] }).catch(() => {});
    }
    if (i.customId === 'fx_pick') {
      const pos = (fx(store).positions[user.id] ?? []).find((x) => String(x.id) === i.values[0]);
      if (!pos) return i.update(positionsView(store, user)).catch(() => {});
      collector.stop('picked');
      await i.deferUpdate().catch(() => {});
      return liveCard(ctx, pos.pair, pos.id, msg);
    }
    return i.update(positionsView(store, user)).catch(() => {});
  });
  collector.on('end', (_, why) => { if (why !== 'picked') msg.edit({ components: [] }).catch(() => {}); });
}

// ───────────── Command ─────────────

export const fxCommand = {
  name: 'fx', aliases: ['forex'], category: 'games',
  usage: 'fx [pair] | fx long|short <pair> <amount> [leverage] | fx positions | fx close <#|all>',
  description: 'Trade currencies with leverage (EUR/USD, GBP/USD…)',
  details: `Trade currency pairs (${Object.values(PAIRS).map((p) => p.name).join(', ')}) with play money. Go **long** if you think the price goes up, **short** if down. Leverage multiplies wins and losses; if your loss reaches your whole stake you're liquidated. A ${FX.feeRate * 100}% fee on the position size is charged when you open. Prices are simulated around the real exchange rate and move every 5 seconds.`,
  async run(ctx) {
    const { store, market, user, args } = ctx;
    if (!started) startForex({ store, market, client: ctx.client });
    const d = fx(store);
    const sub = args[0]?.toLowerCase();

    if (!sub) return ctx.reply({ embeds: [overview(store, user)] });
    if (findPair(sub)) return liveCard(ctx, findPair(sub));
    if (['positions', 'pos', 'p'].includes(sub)) return positionsCard(ctx);

    if (sub === 'long' || sub === 'short' || sub === 'buy' || sub === 'sell') {
      const side = sub === 'long' || sub === 'buy' ? 'long' : 'short';
      const pair = findPair(args[1]);
      if (!pair) return ctx.fail(`Which pair? ${PAIR_IDS.map((id) => `\`${id}\``).join(', ')}`);
      const bal = walletUsd(store, market, user.id);
      const margin = ['all', 'max'].includes(args[2]?.toLowerCase()) ? Math.floor(bal / (1 + FX.feeRate * FX.maxLev)) : parseMoney(args[2]);
      if (!margin) return ctx.fail(`How much? e.g. \`${P}fx ${side} ${pair} $1m 50x\``);
      if (margin < FX.minMargin) return ctx.fail(`The smallest trade is ${fmtUsd(FX.minMargin)}.`);
      const lev = args[3] ? parseLev(args[3]) : FX.defaultLev;
      if (!lev || lev < 1 || lev > FX.maxLev) return ctx.fail(`Leverage is 1x to ${FX.maxLev}x, e.g. \`50x\`.`);
      if ((d.positions[user.id]?.length ?? 0) >= FX.maxPositions) return ctx.fail(`You can have ${FX.maxPositions} positions open at once. Close one first.`);
      const fee = Math.round(margin * lev * FX.feeRate * 100) / 100;
      if (bal < margin + fee - 0.005) return ctx.fail(`That needs **${fmtUsd(margin + fee)}** (${fmtUsd(margin)} + ${fmtUsd(fee)} fee) and your wallet is worth ${fmtUsd(bal)}.`);
      if (!charge(store, market, user.id, margin + fee)) return ctx.fail(`You don't have ${fmtUsd(margin + fee)}.`);
      const pos = { id: d.nextId++, uid: user.id, pair, side, lev, margin, entry: d.price[pair], fee, opened: Date.now(), channelId: ctx.message?.channelId };
      (d.positions[user.id] ??= []).push(pos);
      store.dirty = true;
      return liveCard(ctx, pair, pos.id);
    }

    if (sub === 'close') {
      const list = d.positions[user.id] ?? [];
      if (!list.length) return ctx.fail('You have no open positions.');
      const which = args[1]?.toLowerCase().replace('#', '');
      const targets = which === 'all' ? [...list] : list.filter((x) => String(x.id) === which);
      if (!targets.length) return ctx.fail(`Which one? \`${P}fx close ${list[0].id}\` or \`${P}fx close all\`. See \`${P}fx positions\`.`);
      let total = 0, back = 0;
      const rows = targets.map((pos) => {
        const r = closePosition(store, market, user.id, pos); total += r.pnl; back += r.back;
        return `#${pos.id} ${PAIRS[pos.pair].name} ${pos.side} ${pos.lev}x at ${fmtP(pos.pair, r.price)} · **${signedUsd(r.pnl)}**`;
      });
      return ctx.reply({ embeds: [makeEmbed({ user, color: total >= 0 ? COLORS.win : COLORS.lose, title: `💱 Closed ${targets.length} position${targets.length > 1 ? 's' : ''}`,
        description: `${rows.join('\n')}\n\nTotal **${signedUsd(total)}** · ${fmtUsd(back)} paid back as USDT.` })] });
    }

    if (sub === 'tp' || sub === 'sl') {
      const pos = (d.positions[user.id] ?? []).find((x) => String(x.id) === args[1]?.replace('#', ''));
      if (!pos) return ctx.fail(`Which position? e.g. \`${P}fx ${sub} 3 1.0900\`. See \`${P}fx positions\`.`);
      const key = sub === 'tp' ? 'tp' : 'sl';
      const text = String(args[2] ?? '').toLowerCase();
      const err = setLevel(store, pos, key, text);
      if (err) return ctx.fail(err);
      return ctx.reply({ content: text === 'off' ? `${key === 'tp' ? 'Take profit' : 'Stop loss'} removed from #${pos.id}.` : `${key === 'tp' ? '🎯 Take profit' : '🛑 Stop loss'} for #${pos.id} set at **${fmtP(pos.pair, pos[key])}**.` });
    }

    return ctx.fail(`Try \`${P}fx\`, \`${P}fx eurusd\`, \`${P}fx long eurusd $1m 50x\` or \`${P}fx positions\`.`);
  },
};
