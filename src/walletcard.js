// The !bal wallet as a picture, in the "wam" wallet style (Dec 14, owner's design): sidebar with the wam logo,
// "Welcome back, <name>" with the player's badges, total balance with Send / Receive / Swap, a 7-day price chart,
// "Your Assets" and "Recent Activity". wallet.js sends it as the embed's image; the real buttons stay under it.
// Returns null if pictures are off (no @napi-rs/canvas), and wallet.js falls back to the text wallet.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvas, roundRect } from './canvas.js';
import { COINS } from './config.js';
import { fmtAmount, fmtUsd, fmtPrice, fmtShort, scale } from './util.js';
import { GAMES } from './history.js';
import { isVerified } from './verify.js';
import { isStarred } from './star.js';
import { isSupporter } from './supporter.js';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const W = 1400, H = 820;
const BOLD = 'CrashBold', SEMI = 'CrashSemi';
const C = {
  bg: '#0c0912', side: '#0f0b17', line: '#221a30', card: '#140f1d', card2: '#1a1228', btn: '#1d1629', btnLine: '#2c2340',
  text: '#f4f1fa', dim: '#a39db1', faint: '#7d778c', purple: '#a855f7', purple2: '#7c3aed', name: '#b77cff',
  green: '#34d27b', red: '#ff4d6a',
};

const images = new Map();
async function img(file) {
  if (!images.has(file)) {
    images.set(file, fs.existsSync(file) ? canvas.loadImage(file).catch(() => null) : Promise.resolve(null));
  }
  return images.get(file);
}
const coinImg = (sym) => img(path.join(ASSETS, 'coins', `${sym.toLowerCase()}.png`));
const iconImg = (key) => img(path.join(ASSETS, 'icons', `${key}.png`));
const avatars = new Map(); // url -> picture (kept so changing coins doesn't download it again)
async function avatar(url) {
  if (!url) return null;
  if (!avatars.has(url)) {
    if (avatars.size > 500) avatars.clear();
    avatars.set(url, fetch(url, { signal: AbortSignal.timeout(2500) }).then(async (r) => canvas.loadImage(Buffer.from(await r.arrayBuffer()))).catch(() => { avatars.delete(url); return null; }));
  }
  return avatars.get(url);
}

const ago = (t) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
// Coin amounts: full below 100k (at most 6 significant digits), short above it (475.14M).
const amt = (units, sym) => {
  const v = units / scale(sym);
  if (Math.abs(v) >= 100_000) return fmtShort(v);
  const d = Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 1 ? 4 : 6;
  return v.toLocaleString('en-US', { maximumFractionDigits: d });
};
// Dollars: full below $1M, short above it ($22.63M).
const money = (x) => (Math.abs(x) >= 1_000_000 ? `${x < 0 ? '-' : ''}$${fmtShort(Math.abs(x))}` : fmtUsd(x));
const pct = (x) => (Math.abs(x) < 0.005 ? '0.00%' : `${x > 0 ? '+' : ''}${x.toFixed(2)}%`);
/** The biggest font size (≤ size) at which `s` fits in `max` pixels. */
function sizeFor(ctx, s, font, size, max) {
  for (; size > 20; size -= 2) { ctx.font = `${size}px ${font}`; if (ctx.measureText(s).width <= max) break; }
  return size;
}

/** Shortens `text` with "…" until it fits in `max` pixels. */
function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}
function text(ctx, s, x, y, { font = SEMI, size = 20, color = C.text, align = 'left', max } = {}) {
  ctx.font = `${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  const t = max ? fit(ctx, s, max) : s;
  ctx.fillText(t, x, y);
  return ctx.measureText(t).width;
}
function card(ctx, x, y, w, h, r = 22) {
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, C.card2); g.addColorStop(1, C.card);
  roundRect(ctx, x, y, w, h, r); ctx.fillStyle = g; ctx.fill();
  ctx.lineWidth = 1.5; ctx.strokeStyle = C.line; ctx.stroke();
}

// The wam "W" mark: a chunky W with a purple gradient.
function logo(ctx, x, y, s) {
  const g = ctx.createLinearGradient(x, y, x + s, y + s);
  g.addColorStop(0, '#6d28d9'); g.addColorStop(0.55, '#a855f7'); g.addColorStop(1, '#e9d5ff');
  const p = [[0, 0.05], [0.22, 0.05], [0.33, 0.6], [0.43, 0.25], [0.57, 0.25], [0.67, 0.6], [0.78, 0.05], [1, 0.05], [0.78, 0.95], [0.6, 0.95], [0.5, 0.6], [0.4, 0.95], [0.22, 0.95]];
  ctx.beginPath();
  p.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * s, y + py * s) : ctx.moveTo(x + px * s, y + py * s)));
  ctx.closePath();
  ctx.fillStyle = g; ctx.fill();
}

// Small line icons for the sidebar and buttons.
function icon(ctx, kind, x, y, s, color) {
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = Math.max(2, s / 11); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const cx = x + s / 2, cy = y + s / 2;
  ctx.beginPath();
  if (kind === 'home') {
    ctx.moveTo(x + s * 0.12, y + s * 0.45); ctx.lineTo(cx, y + s * 0.1); ctx.lineTo(x + s * 0.88, y + s * 0.45);
    ctx.moveTo(x + s * 0.22, y + s * 0.38); ctx.lineTo(x + s * 0.22, y + s * 0.9); ctx.lineTo(x + s * 0.78, y + s * 0.9); ctx.lineTo(x + s * 0.78, y + s * 0.38);
  } else if (kind === 'send') {
    ctx.moveTo(x + s * 0.1, y + s * 0.45); ctx.lineTo(x + s * 0.9, y + s * 0.1); ctx.lineTo(x + s * 0.6, y + s * 0.9); ctx.lineTo(x + s * 0.45, y + s * 0.55); ctx.closePath();
    ctx.moveTo(x + s * 0.45, y + s * 0.55); ctx.lineTo(x + s * 0.9, y + s * 0.1);
  } else if (kind === 'receive') {
    for (const [ox, oy] of [[0.1, 0.1], [0.56, 0.1], [0.1, 0.56]]) ctx.rect(x + s * ox, y + s * oy, s * 0.34, s * 0.34);
    ctx.moveTo(x + s * 0.6, y + s * 0.6); ctx.lineTo(x + s * 0.9, y + s * 0.6); ctx.moveTo(x + s * 0.6, y + s * 0.9); ctx.lineTo(x + s * 0.9, y + s * 0.9);
  } else if (kind === 'swap') {
    ctx.moveTo(x + s * 0.1, y + s * 0.32); ctx.lineTo(x + s * 0.88, y + s * 0.32); ctx.moveTo(x + s * 0.7, y + s * 0.14); ctx.lineTo(x + s * 0.88, y + s * 0.32); ctx.lineTo(x + s * 0.7, y + s * 0.5);
    ctx.moveTo(x + s * 0.9, y + s * 0.7); ctx.lineTo(x + s * 0.12, y + s * 0.7); ctx.moveTo(x + s * 0.3, y + s * 0.52); ctx.lineTo(x + s * 0.12, y + s * 0.7); ctx.lineTo(x + s * 0.3, y + s * 0.88);
  } else if (kind === 'history') {
    ctx.arc(cx, cy, s * 0.4, 0, Math.PI * 2); ctx.moveTo(cx, y + s * 0.28); ctx.lineTo(cx, cy); ctx.lineTo(x + s * 0.66, y + s * 0.62);
  } else if (kind === 'down' || kind === 'up') {
    const d = kind === 'down' ? 1 : -1;
    ctx.moveTo(cx, cy - d * s * 0.35); ctx.lineTo(cx, cy + d * s * 0.35); ctx.moveTo(cx - s * 0.3, cy + d * s * 0.05); ctx.lineTo(cx, cy + d * s * 0.35); ctx.lineTo(cx + s * 0.3, cy + d * s * 0.05);
  } else if (kind === 'win' || kind === 'loss') {
    ctx.rect(x + s * 0.15, y + s * 0.15, s * 0.7, s * 0.7); ctx.stroke(); ctx.beginPath();
    for (const [ox, oy] of [[0.35, 0.35], [0.65, 0.65], [0.5, 0.5]]) { ctx.moveTo(x + s * ox + 2, y + s * oy); ctx.arc(x + s * ox, y + s * oy, 2.2, 0, Math.PI * 2); }
    ctx.fill(); ctx.restore(); return;
  }
  ctx.stroke();
  ctx.restore();
}

/** Recent activity across the wallet (or one coin): sends, receives, swaps, then bets. Newest first. */
function activityOf(store, client, uid, coin, limit) {
  const who = (id) => { const u = client?.users?.cache?.get(id); return u ? (u.globalName ?? u.username) : 'a player'; };
  const items = [];
  for (const e of store.data.activity ?? []) {
    if (e.type === 'swap' && e.user === uid && (!coin || e.from === coin || e.to === coin)) {
      items.push({ t: e.t, kind: 'swap', title: 'Swapped', sub: `${e.from} → ${e.to}`, amount: `+${amt(e.toAmt, e.to)} ${e.to}`, color: C.green });
    } else if (e.type === 'send' && e.user === uid && (!coin || e.coin === coin)) {
      items.push({ t: e.t, kind: 'up', title: 'Sent', sub: `To ${who(e.target)}`, amount: `-${amt(e.amt, e.coin)} ${e.coin}`, color: C.red });
    } else if (e.type === 'send' && e.target === uid && (!coin || e.coin === coin)) {
      items.push({ t: e.t, kind: 'down', title: 'Received', sub: `From ${who(e.user)}`, amount: `+${amt(e.amt, e.coin)} ${e.coin}`, color: C.green });
    }
  }
  for (const h of store.peek(uid)?.history ?? []) {
    if (coin && h.c !== coin) continue;
    const net = h.p - h.b;
    if (!net) continue;
    const g = GAMES[h.g]?.name ?? h.g;
    items.push({ t: h.t, kind: net > 0 ? 'win' : 'loss', title: net > 0 ? 'Won' : 'Lost', sub: g, amount: `${net > 0 ? '+' : '-'}${amt(Math.abs(net), h.c)} ${h.c}`, color: net > 0 ? C.green : C.red });
  }
  return items.sort((a, b) => b.t - a.t).slice(0, limit);
}

/**
 * Draws the wallet. `view` is 'portfolio' or a coin symbol (that coin's chart, balance and activity).
 * Returns a PNG Buffer, or null if pictures are off.
 */
export async function renderWalletCard({ store, market, user, client, view = 'portfolio', name, rankName }) {
  if (!canvas) return null;
  const uid = user.id;
  const syms = Object.keys(COINS);
  const bal = (c) => store.get(uid, c);
  const usd = (c) => market.usd(c, bal(c));
  const held = syms.filter((c) => bal(c) > 0).sort((a, b) => usd(b) - usd(a));
  const total = held.reduce((t, c) => t + usd(c), 0);
  const coinView = view !== 'portfolio' ? view : null;
  const chartCoin = coinView ?? held[0] ?? 'BTC';

  const cv = canvas.createCanvas(W, H);
  const ctx = cv.getContext('2d');
  ctx.textBaseline = 'alphabetic';

  // Background with a purple glow in the bottom-left corner.
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  let glow = ctx.createRadialGradient(120, H - 60, 10, 120, H - 60, 420);
  glow.addColorStop(0, 'rgba(124,58,237,0.35)'); glow.addColorStop(1, 'rgba(124,58,237,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

  // Sidebar: wam logo and the wallet's sections (Portfolio is the one open).
  ctx.fillStyle = 'rgba(15,11,23,0.85)'; ctx.fillRect(0, 0, 220, H);
  ctx.fillStyle = C.line; ctx.fillRect(220, 0, 1.5, H);
  logo(ctx, 28, 34, 44);
  text(ctx, 'wam', 84, 68, { font: BOLD, size: 32 });
  const nav = [['home', coinView ? COINS[coinView].name : 'Portfolio'], ['send', 'Send'], ['receive', 'Receive'], ['swap', 'Swap'], ['history', 'History']];
  nav.forEach(([k, label], i) => {
    const y = 122 + i * 58;
    if (i === 0) {
      const g = ctx.createLinearGradient(18, y, 202, y);
      g.addColorStop(0, '#4c1d95'); g.addColorStop(1, '#6d28d9');
      roundRect(ctx, 16, y, 188, 46, 12); ctx.fillStyle = g; ctx.fill();
    }
    icon(ctx, k, 34, y + 11, 24, i === 0 ? '#fff' : C.dim);
    text(ctx, label, 74, y + 31, { size: 19, color: i === 0 ? '#fff' : C.dim, max: 124 });
  });
  if (rankName) text(ctx, rankName, 30, H - 34, { size: 16, color: C.faint, max: 170 });

  // Header: "Welcome back, <name>" with badges, and the player's avatar on the right.
  const x0 = 250;
  let x = x0 + text(ctx, 'Welcome back, ', x0, 72, { font: BOLD, size: 38 });
  x += text(ctx, name, x, 72, { font: BOLD, size: 38, color: C.name, max: 620 }) + 10;
  const streak = store.peek(uid)?.winStreak ?? 0;
  const badges = [isVerified(store, uid) && 'verified', isStarred(store, uid) && 'star', isSupporter(store, uid) && 'supporter',
    streak > 0 && (streak >= 100 ? 'streak_purple' : streak >= 50 ? 'streak_red' : streak >= 25 ? 'streak_blue' : streak >= 10 ? 'streak_yellow' : 'streak_grey')].filter(Boolean);
  for (const b of badges) {
    const im = await iconImg(b);
    if (!im) continue;
    ctx.drawImage(im, x, 42, 34, 34); x += 38;
    if (b.startsWith('streak')) x += text(ctx, `x${streak}`, x, 70, { font: BOLD, size: 24 }) + 8;
  }
  text(ctx, coinView ? `Your ${COINS[coinView].name}, in one place.` : 'Your crypto, in one place.', x0, 106, { size: 20, color: C.dim });
  const av = await avatar(user.displayAvatarURL?.({ extension: 'png', size: 128 }) ?? '');
  ctx.save(); ctx.beginPath(); ctx.arc(W - 58, 62, 28, 0, Math.PI * 2); ctx.closePath();
  if (av) { ctx.clip(); ctx.drawImage(av, W - 86, 34, 56, 56); } else { ctx.fillStyle = C.btn; ctx.fill(); }
  ctx.restore();
  ctx.beginPath(); ctx.arc(W - 58, 62, 29, 0, Math.PI * 2); ctx.lineWidth = 2.5; ctx.strokeStyle = C.purple; ctx.stroke();

  // Balance card: total (or the open coin's balance), 24h change, Send / Receive / Swap.
  card(ctx, 250, 135, 560, 270);
  ctx.save(); roundRect(ctx, 250, 135, 560, 270, 22); ctx.clip();
  glow = ctx.createRadialGradient(700, 330, 10, 700, 330, 300);
  glow.addColorStop(0, 'rgba(124,58,237,0.28)'); glow.addColorStop(1, 'rgba(124,58,237,0)');
  ctx.fillStyle = glow; ctx.fillRect(250, 135, 560, 270);
  ctx.beginPath(); ctx.moveTo(420, 405); ctx.bezierCurveTo(560, 380, 600, 220, 810, 200);
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(168,85,247,0.45)'; ctx.stroke();
  ctx.restore();
  logo(ctx, 690, 165, 92);
  const shown = coinView ? usd(coinView) : total;
  const before = (coinView ? [coinView] : held).reduce((t, c) => t + usd(c) / (1 + market.change(c, '24h') / 100), 0);
  const chUsd = shown - before, chPct = before > 0 ? (chUsd / before) * 100 : 0;
  text(ctx, coinView ? `${COINS[coinView].name} Balance` : 'Total Balance', 284, 184, { size: 22, color: '#d8d2e4' });
  text(ctx, fmtUsd(shown), 284, 252, { font: BOLD, size: sizeFor(ctx, fmtUsd(shown), BOLD, 60, 400) });
  const up = chUsd >= 0;
  icon(ctx, up ? 'up' : 'down', 282, 272, 24, up ? C.green : C.red);
  x = 314 + text(ctx, `${pct(chPct)} (${up ? '+' : '-'}${money(Math.abs(chUsd))})`, 314, 292, { size: 21, color: up ? C.green : C.red, max: 360 });
  text(ctx, coinView ? `  ${amt(bal(coinView), coinView)} ${coinView}` : '  24h', x, 292, { size: 21, color: C.dim, max: 200 });
  const bw = 162;
  [['send', 'Send'], ['receive', 'Receive'], ['swap', 'Swap']].forEach(([k, label], i) => {
    const bx = 284 + i * (bw + 15), by = 326;
    if (i === 0) {
      const g = ctx.createLinearGradient(bx, by, bx + bw, by);
      g.addColorStop(0, '#7c3aed'); g.addColorStop(1, '#9333ea');
      roundRect(ctx, bx, by, bw, 52, 12); ctx.fillStyle = g; ctx.fill();
    } else {
      roundRect(ctx, bx, by, bw, 52, 12); ctx.fillStyle = C.btn; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = C.btnLine; ctx.stroke();
    }
    ctx.font = `20px ${SEMI}`;
    const tw = ctx.measureText(label).width, ix = bx + (bw - tw - 32) / 2;
    icon(ctx, k, ix, by + 15, 22, '#fff');
    text(ctx, label, ix + 32, by + 33, { size: 20 });
  });

  // Price card: the open coin (or the biggest holding) with its 7-day chart.
  card(ctx, 830, 135, 540, 270);
  const ci = await coinImg(chartCoin);
  if (ci) ctx.drawImage(ci, 856, 158, 46, 46);
  x = 914 + text(ctx, COINS[chartCoin].name, 914, 190, { font: BOLD, size: 25, max: 200 });
  text(ctx, ` (${chartCoin})`, x, 190, { size: 22, color: C.dim });
  const ch = market.change(chartCoin, '24h');
  text(ctx, fmtPrice(market.prices[chartCoin]), 1346, 182, { font: BOLD, size: 25, align: 'right' });
  text(ctx, `${pct(ch)} (24h)`, 1346, 208, { size: 17, color: ch >= 0 ? C.green : C.red, align: 'right' });
  const sp = market.spark(chartCoin);
  if (sp.length > 1) {
    const lo = Math.min(...sp), hi = Math.max(...sp), span = hi - lo || 1;
    const px = (i) => 832 + (i / (sp.length - 1)) * 536, py = (v) => 372 - ((v - lo) / span) * 130;
    ctx.save(); roundRect(ctx, 830, 135, 540, 270, 22); ctx.clip();
    ctx.beginPath(); sp.forEach((v, i) => (i ? ctx.lineTo(px(i), py(v)) : ctx.moveTo(px(i), py(v))));
    ctx.lineTo(px(sp.length - 1), 405); ctx.lineTo(px(0), 405); ctx.closePath();
    const fill = ctx.createLinearGradient(0, 230, 0, 405);
    fill.addColorStop(0, 'rgba(147,51,234,0.45)'); fill.addColorStop(1, 'rgba(147,51,234,0.02)');
    ctx.fillStyle = fill; ctx.fill();
    ctx.beginPath(); sp.forEach((v, i) => (i ? ctx.lineTo(px(i), py(v)) : ctx.moveTo(px(i), py(v))));
    ctx.lineWidth = 3; ctx.strokeStyle = C.purple; ctx.stroke();
    ctx.restore();
  }
  roundRect(ctx, 1296, 368, 52, 26, 13); ctx.fillStyle = C.purple2; ctx.fill();
  text(ctx, '7D', 1322, 387, { size: 15, align: 'center' });

  // Your Assets: every coin with a balance, biggest first (the open coin is highlighted).
  card(ctx, 250, 425, 640, 375);
  text(ctx, 'Your Assets', 278, 470, { font: BOLD, size: 26 });
  text(ctx, `Total: ${held.length} asset${held.length === 1 ? '' : 's'}`, 862, 468, { size: 17, color: C.dim, align: 'right' });
  [['Asset', 278, 'left'], ['Balance', 590, 'right'], ['Value', 730, 'right'], ['24h Change', 862, 'right']]
    .forEach(([t, tx, align]) => text(ctx, t, tx, 506, { size: 16, color: C.faint, align }));
  const rows = held.length > 6 ? held.slice(0, 5) : held; // 6 fit; with more, 5 and a "+N more" line
  if (!rows.length) text(ctx, 'Empty. Claim free coins with !daily.', 278, 560, { size: 20, color: C.dim });
  for (const [i, c] of rows.entries()) {
    const y = 518 + i * 46;
    if (c === coinView) { roundRect(ctx, 262, y + 2, 616, 44, 10); ctx.fillStyle = '#251a38'; ctx.fill(); }
    if (i) { ctx.fillStyle = C.line; ctx.fillRect(272, y, 596, 1); }
    const li = await coinImg(c);
    if (li) ctx.drawImage(li, 280, y + 8, 32, 32);
    text(ctx, COINS[c].name, 324, y + 23, { size: 18, max: 150 });
    text(ctx, c, 324, y + 41, { size: 13, color: C.faint });
    text(ctx, `${amt(bal(c), c)} ${c}`, 590, y + 30, { size: 17, align: 'right', max: 160 });
    text(ctx, money(usd(c)), 730, y + 30, { size: 17, align: 'right', max: 130 });
    const cc = market.change(c, '24h');
    text(ctx, pct(cc), 862, y + 30, { size: 17, align: 'right', color: Math.abs(cc) < 0.005 ? C.dim : cc > 0 ? C.green : C.red });
  }
  if (held.length > 6) text(ctx, `+${held.length - 5} more coins · pick one in the menu below`, 278, 778, { size: 16, color: C.faint });

  // Recent Activity: the last 4 sends, receives, swaps and bets.
  card(ctx, 910, 425, 460, 375);
  text(ctx, 'Recent Activity', 936, 470, { font: BOLD, size: 26 });
  const acts = activityOf(store, client, uid, coinView, 4);
  if (!acts.length) text(ctx, 'No activity yet.', 936, 530, { size: 19, color: C.dim });
  const tint = { down: ['#12261c', C.green], up: ['#2a1219', C.red], swap: ['#211736', C.purple], win: ['#12261c', C.green], loss: ['#2a1219', C.red] };
  for (const [i, a] of acts.entries()) {
    const y = 492 + i * 76;
    if (i) { ctx.fillStyle = C.line; ctx.fillRect(936, y - 6, 410, 1); }
    const [bg, fg] = tint[a.kind];
    roundRect(ctx, 936, y + 6, 50, 50, 12); ctx.fillStyle = bg; ctx.fill();
    icon(ctx, a.kind, 947, y + 17, 28, fg);
    text(ctx, a.title, 1002, y + 28, { size: 19 });
    text(ctx, a.sub, 1002, y + 52, { size: 15, color: C.dim, max: 150 });
    text(ctx, a.amount, 1346, y + 28, { size: 18, color: a.color, align: 'right', max: 190 });
    text(ctx, ago(a.t), 1346, y + 52, { size: 15, color: C.dim, align: 'right' });
  }

  return cv.encode('png');
}
