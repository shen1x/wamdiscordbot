// Draws !scan as a block-explorer style "Transactions" page: four stat cards, then a table of
// Txn Hash · Method · Age · From → To · Amount · Value, with a page indicator.

import crypto from 'node:crypto';
import { canvas, roundRect } from './canvas.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The verified badge, drawn after verified players' names (loaded once when the bot starts).
let BADGE = null;
canvas?.loadImage(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'icons', 'verified.png'))
  .then((img) => { BADGE = img; }).catch(() => {});
/** Draws `text` (shortened to fit) and, if `verified`, the badge right after it. */
function nameWithBadge(ctx, text, x, y, max, verified) {
  const room = verified && BADGE ? max - 24 : max;
  const t = fit(ctx, text, room);
  ctx.fillText(t, x, y);
  if (verified && BADGE) ctx.drawImage(BADGE, x + ctx.measureText(t).width + 5, y - 10, 19, 19);
}

const W = 1200;
const T = {
  bg: '#f8f9fa',
  card: '#ffffff',
  edge: '#e9ecef',
  text: '#212529',
  muted: '#6c757d',
  link: '#0784c3',
  up: '#00a186',
  down: '#dc3545',
  pillBg: '#ffffff',
  pillEdge: '#ced4da',
  arrowBg: '#e6f6f0',
  arrowEdge: '#9fd9c4',
  arrow: '#00a186',
  rule: '#e9ecef',
};

/** Shortens text with "…" so it fits in `max` pixels. */
function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}

export const txHash = (e) => `0x${crypto.createHash('sha256').update(`${e.t}:${e.type}:${e.user}:${e.target ?? ''}`).digest('hex')}`;

export function age(t, now = Date.now()) {
  const s = Math.max(1, Math.floor((now - t) / 1000));
  if (s < 60) return `${s} sec${s === 1 ? '' : 's'} ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${m === 1 ? '' : 's'} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hr${h === 1 ? '' : 's'} ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/**
 * @param {object} o
 * @param {{label:string, value:string, change?:number|null, note?:string}[]} o.stats  4 cards
 * @param {string} o.found        "More than 1,234 transactions found"
 * @param {string} o.sub          "(Showing the last 24 hours)"
 * @param {number} o.page, o.pages
 * @param {{hash:string, method:string, age:string, from:string, to:string, toIcon?:boolean, amount:string, value:string}[]} o.rows
 * @returns {Buffer|null}
 */
export function renderScan({ stats, found, sub, page, pages, rows }) {
  if (!canvas) return null;
  const rowH = 54;
  const tableTop = 330;
  const H = tableTop + 52 + Math.max(rows.length, 1) * rowH + 30;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = T.bg;
  ctx.fillRect(0, 0, W, H);

  // Title
  ctx.fillStyle = T.text;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = '800 26px CrashBold';
  ctx.fillText('Transactions', 36, 38);
  ctx.fillStyle = T.rule;
  ctx.fillRect(36, 72, W - 72, 1);

  // Stat cards
  const gap = 18;
  const cw = (W - 72 - gap * 3) / 4;
  stats.slice(0, 4).forEach((s, n) => {
    const x = 36 + n * (cw + gap);
    roundRect(ctx, x, 96, cw, 92, 12);
    ctx.fillStyle = T.card;
    ctx.fill();
    ctx.strokeStyle = T.edge;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = T.muted;
    ctx.font = '600 14px CrashSemi';
    ctx.fillText(fit(ctx, s.label.toUpperCase(), cw - 32), x + 16, 124);
    ctx.fillStyle = T.text;
    ctx.font = '600 24px CrashSemi';
    ctx.fillText(s.value, x + 16, 158);
    const vw = ctx.measureText(s.value).width;
    ctx.font = '600 15px CrashSemi';
    if (s.change != null && Number.isFinite(s.change)) {
      ctx.fillStyle = s.change >= 0 ? T.up : T.down;
      const pct = Math.abs(s.change) >= 1000 ? Math.round(s.change).toLocaleString('en-US') : s.change.toFixed(2);
      ctx.fillText(`(${s.change >= 0 ? '+' : ''}${pct}%)`, x + 16 + vw + 8, 160);
    } else if (s.note) {
      ctx.fillStyle = T.muted;
      ctx.fillText(`(${s.note})`, x + 16 + vw + 8, 160);
    }
  });

  // Table panel
  roundRect(ctx, 36, 212, W - 72, H - 212 - 18, 12);
  ctx.fillStyle = T.card;
  ctx.fill();
  ctx.strokeStyle = T.edge;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = T.text;
  ctx.font = '600 18px CrashSemi';
  ctx.fillText(found, 58, 246);
  ctx.fillStyle = T.muted;
  ctx.font = '600 14px CrashSemi';
  ctx.fillText(sub, 58, 272);

  // Pager (decorative; the real buttons are under the message)
  ctx.font = '600 14px CrashSemi';
  const pager = [['First', 0], ['‹', 0], [`Page ${page + 1} of ${pages}`, 1], ['›', 0], ['Last', 0]];
  let px = W - 58;
  for (const [label] of [...pager].reverse()) {
    const w = ctx.measureText(label).width + 24;
    px -= w;
    roundRect(ctx, px, 242, w, 34, 7);
    ctx.fillStyle = '#f1f3f5';
    ctx.fill();
    ctx.strokeStyle = T.edge;
    ctx.stroke();
    ctx.fillStyle = label.startsWith('Page') ? T.text : T.muted;
    ctx.textAlign = 'center';
    ctx.fillText(label, px + w / 2, 260);
    ctx.textAlign = 'left';
    px -= 6;
  }

  // Column layout
  const col = { hash: 58, method: 250, age: 392, from: 520, arrow: 710, to: 752, amount: 930, value: 1062 };
  const width = { hash: 170, method: 118, age: 120, from: 178, to: 178, amount: 124, value: 80 };
  ctx.fillStyle = T.text;
  ctx.font = '800 15px CrashBold';
  const head = [['Txn Hash', 'hash'], ['Method', 'method'], ['Age', 'age'], ['From', 'from'], ['To', 'to'], ['Amount', 'amount'], ['Value', 'value']];
  for (const [label, k] of head) {
    ctx.fillStyle = k === 'age' || k === 'amount' || k === 'value' ? T.link : T.text;
    ctx.fillText(label, col[k], tableTop + 22);
  }
  ctx.fillStyle = T.rule;
  ctx.fillRect(36, tableTop + 46, W - 72, 1.5);

  if (!rows.length) {
    ctx.fillStyle = T.muted;
    ctx.font = '600 17px CrashSemi';
    ctx.fillText('No transactions in this period.', 58, tableTop + 52 + rowH / 2);
  }

  rows.forEach((r, n) => {
    const y = tableTop + 52 + n * rowH + rowH / 2;
    ctx.font = '600 16px CrashSemi';
    ctx.fillStyle = T.link;
    ctx.fillText(fit(ctx, r.hash, width.hash), col.hash, y);

    // Method pill
    ctx.font = '600 13px CrashSemi';
    const m = fit(ctx, r.method, width.method - 18);
    roundRect(ctx, col.method, y - 14, width.method, 28, 6);
    ctx.fillStyle = T.pillBg;
    ctx.fill();
    ctx.strokeStyle = T.pillEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = T.text;
    ctx.textAlign = 'center';
    ctx.fillText(m, col.method + width.method / 2, y + 1);
    ctx.textAlign = 'left';

    ctx.font = '600 16px CrashSemi';
    ctx.fillStyle = T.text;
    ctx.fillText(r.age, col.age, y);
    ctx.fillStyle = T.link;
    nameWithBadge(ctx, r.from, col.from, y, width.from, r.fromV);

    // Green arrow bubble
    ctx.beginPath();
    ctx.arc(col.arrow + 14, y, 14, 0, Math.PI * 2);
    ctx.fillStyle = T.arrowBg;
    ctx.fill();
    ctx.strokeStyle = T.arrowEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = T.arrow;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(col.arrow + 7, y);
    ctx.lineTo(col.arrow + 21, y);
    ctx.moveTo(col.arrow + 16, y - 5);
    ctx.lineTo(col.arrow + 21, y);
    ctx.lineTo(col.arrow + 16, y + 5);
    ctx.stroke();

    // "To": a small document icon for swaps/contracts, like the screenshot
    let tx = col.to;
    if (r.toIcon) {
      ctx.strokeStyle = T.muted;
      ctx.lineWidth = 1.3;
      ctx.strokeRect(tx, y - 8, 11, 15);
      ctx.beginPath();
      for (const dy of [-3, 1, 4]) { ctx.moveTo(tx + 3, y + dy); ctx.lineTo(tx + 8, y + dy); }
      ctx.stroke();
      tx += 18;
    }
    ctx.fillStyle = T.link;
    nameWithBadge(ctx, r.to, tx, y, width.to - (tx - col.to), r.toV);

    ctx.fillStyle = T.text;
    ctx.fillText(fit(ctx, r.amount, width.amount), col.amount, y);
    ctx.fillStyle = T.muted;
    ctx.font = '600 15px CrashSemi';
    ctx.fillText(fit(ctx, r.value, W - 50 - col.value), col.value, y);

    if (n < rows.length - 1) {
      ctx.fillStyle = T.rule;
      ctx.fillRect(36, y + rowH / 2, W - 72, 1);
    }
  });

  return c.toBuffer('image/png');
}
