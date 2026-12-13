// Draws !stats as a dashboard picture, in the style of the screenshot: a header card with the player's avatar and
// name and a rank progress bar (current rank → next rank), a Profit & Loss card, four tiles (Balance, Profit,
// Rounds, Streak) and a Records card (Biggest win, Best multiplier).
//
// Needs "@napi-rs/canvas" (already used for the other pictures). Without it renderStats returns null.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvas, roundRect } from './canvas.js';

const ICONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'icons');
const W = 690;
const H = 800;
const C = {
  page: '#000000', card: '#1c1c1e', border: '#2c2c2f', text: '#ffffff', sub: '#8e8e93', label: '#9a9aa0',
  green: '#22e06b', red: '#ff6b6b', orange: '#ff9f43', track: '#2e2e31',
};
const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;

const short = (x) => {
  const a = Math.abs(x), s = x < -0.004 ? '-' : '';
  if (a >= 1e12) return `${s}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(2)}K`;
  return `${s}$${a.toFixed(2)}`;
};

function card(g, x, y, w, h, tint = null, border = C.border) {
  roundRect(g, x, y, w, h, 16);
  if (tint) { const gr = g.createLinearGradient(x, y, x + w, y + h); gr.addColorStop(0, tint); gr.addColorStop(1, C.card); g.fillStyle = gr; }
  else g.fillStyle = C.card;
  g.fill(); g.strokeStyle = border; g.lineWidth = 1; g.stroke();
}
const spaced = (s) => s.split('').join(String.fromCharCode(8202));

// Little drawn icons (no emoji font needed)
function icon(g, kind, x, y) {
  g.save(); g.translate(x, y);
  const circle = (cx, cy, r, c) => { g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fillStyle = c; g.fill(); };
  if (kind === 'bag') {
    circle(14, 18, 11, '#c58a3a'); g.fillStyle = '#c58a3a'; g.fillRect(9, 3, 10, 6);
    g.fillStyle = '#ffd36b'; g.font = '800 13px CrashBold'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('$', 14, 19);
  } else if (kind === 'target') {
    [[13, '#ef4444'], [9, '#ffffff'], [5.5, '#ef4444'], [2.5, '#ffffff']].forEach(([r, c]) => circle(13, 15, r, c));
    g.strokeStyle = '#60a5fa'; g.lineWidth = 3; g.beginPath(); g.moveTo(13, 15); g.lineTo(26, 2); g.stroke();
  } else if (kind === 'slot') {
    roundRect(g, 0, 4, 24, 22, 5); g.fillStyle = '#a78bfa'; g.fill();
    roundRect(g, 3, 9, 18, 10, 3); g.fillStyle = '#ffffff'; g.fill();
    g.fillStyle = '#ef4444'; g.font = '800 8px CrashBold'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('777', 12, 14.5);
  } else if (kind === 'fire') {
    g.beginPath(); g.moveTo(12, 28); g.bezierCurveTo(0, 26, 0, 12, 8, 4); g.bezierCurveTo(8, 12, 14, 12, 14, 2); g.bezierCurveTo(26, 10, 26, 26, 12, 28); g.fillStyle = '#ff6a1f'; g.fill();
    g.beginPath(); g.moveTo(12, 28); g.bezierCurveTo(6, 26, 6, 18, 11, 14); g.bezierCurveTo(12, 19, 16, 18, 16, 15); g.bezierCurveTo(20, 20, 18, 27, 12, 28); g.fillStyle = '#ffd34a'; g.fill();
  } else if (kind === 'chart') {
    roundRect(g, 0, 0, 28, 28, 6); g.fillStyle = '#e9eef5'; g.fill();
    g.strokeStyle = '#3b82f6'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(4, 22); g.lineTo(11, 14); g.lineTo(16, 18); g.lineTo(24, 7); g.stroke();
  } else if (kind === 'boom') {
    g.beginPath(); for (let k = 0; k < 16; k++) { const r = k % 2 ? 6 : 14, a = (k / 16) * Math.PI * 2; g.lineTo(14 + Math.cos(a) * r, 14 + Math.sin(a) * r); } g.closePath(); g.fillStyle = '#ff2d55'; g.fill();
    circle(14, 14, 4, '#ffd34a');
  } else if (kind === 'rocket') {
    g.translate(14, 14); g.rotate(Math.PI / 4);
    g.beginPath(); g.ellipse(0, 0, 6, 13, 0, 0, Math.PI * 2); g.fillStyle = '#e5e7eb'; g.fill();
    circle(0, -3, 2.8, '#60a5fa');
    g.fillStyle = '#ef4444'; g.beginPath(); g.moveTo(-6, 6); g.lineTo(-10, 12); g.lineTo(-3, 10); g.fill(); g.beginPath(); g.moveTo(6, 6); g.lineTo(10, 12); g.lineTo(3, 10); g.fill();
    g.fillStyle = '#ff9f43'; g.beginPath(); g.moveTo(-3, 12); g.lineTo(0, 19); g.lineTo(3, 12); g.fill();
  } else if (kind === 'bars') {
    [['#f472b6', 2, 10], ['#60a5fa', 8, 16], ['#a78bfa', 14, 12]].forEach(([c, bx, bh]) => { g.fillStyle = c; g.fillRect(bx, 18 - bh, 5, bh); });
  }
  g.restore();
}

function tile(g, x, y, w, h, ic, label, value, color, sub, tint) {
  card(g, x, y, w, h, tint);
  icon(g, ic, x + 20, y + 22);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.font = '700 11px CrashSemi'; g.fillStyle = C.label; g.fillText(spaced(label), x + 20, y + 74);
  let size = 22; g.font = `bold ${size}px CrashMono`;
  while (g.measureText(value).width > w - 32 && size > 13) { size -= 1; g.font = `bold ${size}px CrashMono`; }
  g.fillStyle = color; g.fillText(value, x + 20, y + 104);
  if (sub) { g.font = '600 11px CrashSemi'; g.fillStyle = C.sub; g.fillText(sub, x + 20, y + 128); }
}

async function loadAvatar(url) {
  if (!url) return null;
  try { const r = await fetch(url); if (!r.ok) return null; return await canvas.loadImage(Buffer.from(await r.arrayBuffer())); } catch { return null; }
}
async function rankIcon(name) {
  const n = String(name).toLowerCase();
  for (const f of [n.replace(/\s+/g, ''), n.split(' ')[0]]) {
    const file = path.join(ICONS, `rank_${f}.png`);
    if (fs.existsSync(file)) { try { return await canvas.loadImage(file); } catch {} }
  }
  return null;
}

/**
 * @param {object} o
 * @param {string} o.name          player name
 * @param {string} [o.avatar]      avatar URL
 * @param {string} o.subtitle
 * @param {{name:string,color:number}|null} o.rank    current rank (null = unranked)
 * @param {{name:string,color:number}|null} o.next    next rank (null = top)
 * @param {number} o.progress      0..1
 * @param {string} o.need          line under the bar
 * @param {number} o.balance, o.net, o.rounds, o.streak, o.best, o.bestMult
 */
export async function renderStats(o) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = C.page; g.fillRect(0, 0, W, H);
  const X = 18, CW = W - 2 * X;

  // ── header ──
  card(g, X, 4, CW, 240);
  const av = await loadAvatar(o.avatar);
  g.save(); g.beginPath(); g.arc(X + 50, 50, 28, 0, Math.PI * 2); g.closePath();
  if (av) { g.clip(); g.drawImage(av, X + 22, 22, 56, 56); }
  else { g.fillStyle = '#1f5c2a'; g.fill(); g.fillStyle = C.green; g.font = '800 20px CrashBold'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', X + 50, 51); }
  g.restore();
  g.beginPath(); g.arc(X + 50, 50, 28, 0, Math.PI * 2); g.strokeStyle = 'rgba(34,224,107,0.45)'; g.lineWidth = 1.5; g.stroke();
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.font = '700 24px CrashSemi'; g.fillStyle = C.text;
  let nm = o.name; while (g.measureText(nm).width > CW - 120 && nm.length > 3) nm = nm.slice(0, -1);
  g.fillText(nm === o.name ? nm : `${nm}…`, X + 94, 52);
  g.font = '600 13px CrashSemi'; g.fillStyle = C.sub; g.fillText(o.subtitle, X + 94, 74);
  // rank progress box
  card(g, X + 22, 100, CW - 44, 122, null, '#333336');
  g.font = '700 13px CrashSemi'; g.fillStyle = C.text; g.fillText('Rank Progress', X + 42, 132);
  g.textAlign = 'right'; g.font = 'bold 13px CrashMono'; g.fillText(`${(o.progress * 100).toFixed(2)}%`, X + CW - 42, 132);
  const bx = X + 42, bw = CW - 84;
  roundRect(g, bx, 148, bw, 6, 3); g.fillStyle = C.track; g.fill();
  if (o.progress > 0) {
    const gr = g.createLinearGradient(bx, 0, bx + bw * o.progress, 0);
    const col = o.rank ? hex(o.rank.color) : '#888888';
    gr.addColorStop(0, col); gr.addColorStop(1, '#f0e0c8');
    roundRect(g, bx, 148, Math.max(6, bw * o.progress), 6, 3); g.fillStyle = gr; g.fill();
  }
  const [ri, ni] = await Promise.all([o.rank ? rankIcon(o.rank.name) : null, o.next ? rankIcon(o.next.name) : null]);
  g.font = '600 12px CrashSemi'; g.textAlign = 'left';
  g.fillStyle = o.rank ? hex(o.rank.color) : C.sub;
  if (ri) g.drawImage(ri, bx, 159, 24, 24);
  g.fillText(o.rank ? o.rank.name : 'Unranked', bx + (ri ? 30 : 0), 176);
  if (o.next) {
    g.textAlign = 'right'; g.fillStyle = hex(o.next.color);
    if (ni) g.drawImage(ni, bx + bw - 24, 159, 24, 24);
    g.fillText(o.next.name, bx + bw - (ni ? 30 : 0), 176);
  }
  g.textAlign = 'center'; g.font = '600 11px CrashSemi'; g.fillStyle = C.sub; g.fillText(o.need, X + CW / 2, 204);

  // ── profit & loss ──
  const py = 266;
  const up = o.net > 0.004, down = o.net < -0.004;
  card(g, X, py, CW, 78, up ? '#123821' : down ? '#3a1818' : null, up ? '#1f5a35' : down ? '#5a2525' : C.border);
  icon(g, 'chart', X + 22, py + 22);
  g.textAlign = 'left'; g.font = '700 16px CrashSemi'; g.fillStyle = C.text; g.fillText('Profit & Loss', X + 66, py + 36);
  g.font = '600 11px CrashSemi'; g.fillStyle = C.sub; g.fillText('Equity curve & daily breakdown · all games', X + 66, py + 54);
  g.textAlign = 'right'; g.font = 'bold 26px CrashMono'; g.fillStyle = up ? C.green : down ? C.red : C.text;
  g.fillText(short(o.net), X + CW - 22, py + 42);
  g.font = '600 11px CrashSemi'; g.fillStyle = C.sub; g.fillText('View details: !net →', X + CW - 22, py + 62);

  // ── tiles ──
  const ty = 366, tw = (CW - 3 * 14) / 4, th = 152;
  tile(g, X, ty, tw, th, 'bag', 'BALANCE', short(o.balance), C.green, null, '#163a22');
  tile(g, X + (tw + 14), ty, tw, th, 'target', 'PROFIT', short(o.net), up ? C.green : down ? C.red : C.text, null, up ? '#163a22' : down ? '#3a1d1d' : null);
  tile(g, X + 2 * (tw + 14), ty, tw, th, 'slot', 'ROUNDS', o.rounds.toLocaleString('en-US'), C.text, null);
  tile(g, X + 3 * (tw + 14), ty, tw, th, 'fire', 'STREAK', String(o.streak), C.text, o.streak === 1 ? 'day' : 'days');

  // ── records ──
  const ry = 540, rh = H - ry - 12;
  card(g, X, ry, CW, rh);
  icon(g, 'bars', X + 22, ry + 24);
  g.textAlign = 'left'; g.font = '700 16px CrashSemi'; g.fillStyle = C.text; g.fillText('Records', X + 50, ry + 40);
  g.font = '600 11px CrashSemi'; g.fillStyle = C.sub; g.fillText('Your all-time best round. Beat your own numbers.', X + 22, ry + 62);
  const cw2 = (CW - 44 - 14) / 2, cy2 = ry + 80, ch2 = rh - 100;
  card(g, X + 22, cy2, cw2, ch2, '#163a22');
  icon(g, 'boom', X + 42, cy2 + 20);
  g.font = '700 11px CrashSemi'; g.fillStyle = C.label; g.fillText(spaced('BIGGEST WIN'), X + 42, cy2 + 78);
  g.font = 'bold 26px CrashMono'; g.fillStyle = C.green; g.fillText(o.best > 0 ? short(o.best) : '—', X + 42, cy2 + 114);
  card(g, X + 22 + cw2 + 14, cy2, cw2, ch2, '#3a2716');
  icon(g, 'rocket', X + 42 + cw2 + 14, cy2 + 20);
  g.font = '700 11px CrashSemi'; g.fillStyle = C.label; g.fillText(spaced('BEST MULTIPLIER'), X + 42 + cw2 + 14, cy2 + 78);
  g.font = 'bold 26px CrashMono'; g.fillStyle = C.orange; g.fillText(o.bestMult > 0 ? `${o.bestMult.toFixed(2)}×` : '—', X + 42 + cw2 + 14, cy2 + 114);

  return c.toBuffer('image/png');
}
