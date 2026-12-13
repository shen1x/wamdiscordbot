// Draws !net as a dashboard picture, in the style of the screenshot: four stat tiles (Net P&L, Wagered, Win rate,
// Rounds), a "Cumulative P&L" line chart by day since the player started, and a "Daily P&L" card for one month
// with a bar per day.
//
// Needs "@napi-rs/canvas" (already used for the other game pictures). Without it renderNet returns null.

import { canvas, roundRect } from './canvas.js';

const W = 850;
const H = 900;
const C = {
  page: '#000000',
  card: '#1c1c1e',
  cardBorder: '#2c2c2f',
  label: '#8e8e93',
  text: '#ffffff',
  sub: '#8e8e93',
  red: '#ff6b6b',
  green: '#4ade80',
  grid: '#3a3a3d',
  zero: '#5a5a5e',
};

const short = (x) => {
  const a = Math.abs(x), s = x < -0.004 ? '-' : '';
  if (a >= 1e12) return `${s}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(2)}K`;
  return `${s}$${a.toFixed(2)}`;
};
const signed = (x) => (x > 0.004 ? `+${short(x)}` : short(x));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function card(g, x, y, w, h, tint = null) {
  roundRect(g, x, y, w, h, 16);
  if (tint) {
    const gr = g.createLinearGradient(x, y, x + w, y + h);
    gr.addColorStop(0, tint); gr.addColorStop(1, C.card);
    g.fillStyle = gr;
  } else g.fillStyle = C.card;
  g.fill();
  g.strokeStyle = C.cardBorder; g.lineWidth = 1; g.stroke();
}

// Small flat icons for the tiles (drawn, so no emoji font is needed).
function icon(g, kind, x, y) {
  g.save(); g.translate(x, y);
  if (kind === 'chart') {
    roundRect(g, 0, 0, 30, 30, 6); g.fillStyle = '#e9eef5'; g.fill();
    [['#f472b6', 6, 14], ['#60a5fa', 13, 8], ['#a78bfa', 20, 18]].forEach(([c, bx, bh]) => { g.fillStyle = c; g.fillRect(bx, 26 - bh, 5, bh); });
  } else if (kind === 'target') {
    [[15, '#ef4444'], [11, '#ffffff'], [7, '#ef4444'], [3, '#ffffff']].forEach(([r, c]) => { g.beginPath(); g.arc(15, 16, r, 0, Math.PI * 2); g.fillStyle = c; g.fill(); });
    g.strokeStyle = '#60a5fa'; g.lineWidth = 3; g.beginPath(); g.moveTo(15, 16); g.lineTo(29, 2); g.stroke();
  } else if (kind === 'check') {
    roundRect(g, 0, 0, 30, 30, 6); g.fillStyle = '#22c55e'; g.fill();
    g.strokeStyle = '#ffffff'; g.lineWidth = 4; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(7, 16); g.lineTo(13, 22); g.lineTo(24, 9); g.stroke();
  } else if (kind === 'slot') {
    roundRect(g, 0, 4, 26, 24, 5); g.fillStyle = '#a78bfa'; g.fill();
    roundRect(g, 3, 9, 20, 11, 3); g.fillStyle = '#ffffff'; g.fill();
    g.fillStyle = '#ef4444'; g.font = '800 9px CrashBold'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('777', 13, 15);
    g.strokeStyle = '#d1d5db'; g.lineWidth = 2; g.beginPath(); g.moveTo(28, 6); g.lineTo(28, 18); g.stroke();
    g.beginPath(); g.arc(28, 5, 3, 0, Math.PI * 2); g.fillStyle = '#ef4444'; g.fill();
  }
  g.restore();
}

function tile(g, x, y, w, h, ic, label, value, sub, color = C.text, tint = null) {
  card(g, x, y, w, h, tint);
  icon(g, ic, x + 26, y + 24);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.font = '700 12px CrashSemi'; g.fillStyle = C.label;
  g.fillText(label.split('').join(String.fromCharCode(8202)), x + 26, y + 90);
  g.font = 'bold 28px CrashMono'; g.fillStyle = color;
  let size = 28;
  while (g.measureText(value).width > w - 40 && size > 16) { size -= 2; g.font = `bold ${size}px CrashMono`; }
  g.fillText(value, x + 26, y + 128);
  if (sub) { g.font = '600 12px CrashSemi'; g.fillStyle = C.sub; g.fillText(sub, x + 26, y + 158); }
}

const dayKey = (t) => new Date(t).toISOString().slice(0, 10); // UTC day

/**
 * @param {object} o
 * @param {{net:number, wagered:number, bets:number, wins:number}} o.lt   lifetime totals
 * @param {Record<string, {n:number}>} o.daily  net per UTC day ("YYYY-MM-DD")
 * @param {number} o.year
 * @param {number} o.month   0-11, the month shown in Daily P&L
 */
export function renderNet({ lt, daily, year, month }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = C.page; g.fillRect(0, 0, W, H);

  // ── tiles ──
  const tw = 190, th = 182, gap = 16, x0 = 18, y0 = 6;
  const netColor = lt.net > 0.004 ? C.green : lt.net < -0.004 ? C.red : C.text;
  const tint = lt.net > 0.004 ? '#1e3527' : lt.net < -0.004 ? '#3a1f1f' : null;
  const rate = lt.bets ? (lt.wins / lt.bets) * 100 : 0;
  tile(g, x0, y0, tw, th, 'chart', 'NET P&L', short(lt.net), null, netColor, tint);
  tile(g, x0 + (tw + gap), y0, tw, th, 'target', 'WAGERED', short(lt.wagered), null);
  tile(g, x0 + 2 * (tw + gap), y0, tw, th, 'check', 'WIN RATE', `${rate.toFixed(1)}%`, `${lt.wins.toLocaleString('en-US')}/${lt.bets.toLocaleString('en-US')}`);
  tile(g, x0 + 3 * (tw + gap), y0, tw, th, 'slot', 'ROUNDS', lt.bets.toLocaleString('en-US'), null);

  // ── cumulative P&L ──
  const cy0 = 216, ch = 326;
  card(g, x0, cy0, W - 2 * x0, ch);
  g.textAlign = 'left'; g.font = '700 18px CrashSemi'; g.fillStyle = C.text; g.fillText('Cumulative P&L', x0 + 26, cy0 + 48);
  g.textAlign = 'right'; g.font = '600 13px CrashSemi'; g.fillStyle = C.sub; g.fillText('by day · since launch', W - x0 - 26, cy0 + 48);
  const days = Object.keys(daily).sort();
  const sumDaily = days.reduce((t, k) => t + daily[k].n, 0);
  let run = lt.net - sumDaily; // net from before daily totals were kept
  const pts = [{ k: null, v: run }];
  for (const k of days) { run += daily[k].n; pts.push({ k, v: run }); }
  const px0 = x0 + 34, px1 = W - x0 - 36, py0 = cy0 + 82, py1 = cy0 + ch - 60;
  const lo = Math.min(0, ...pts.map((p) => p.v)), hi = Math.max(0, ...pts.map((p) => p.v));
  const span = hi - lo || 1;
  const X = (i) => px0 + (pts.length > 1 ? (i / (pts.length - 1)) * (px1 - px0) : (px1 - px0) / 2);
  const Y = (v) => py0 + ((hi - v) / span) * (py1 - py0);
  // month grid lines + labels
  g.font = '600 12px CrashSemi'; g.fillStyle = C.sub; g.textAlign = 'left';
  let lastM = null;
  pts.forEach((p, i) => {
    if (!p.k) return;
    const m = p.k.slice(0, 7);
    if (m === lastM) return;
    lastM = m;
    const x = X(i);
    g.strokeStyle = '#2a2a2d'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, py0); g.lineTo(x, py1); g.stroke();
    g.fillText(MONTHS[Number(p.k.slice(5, 7)) - 1], x - 8, py1 + 32);
  });
  // zero line
  g.setLineDash([5, 5]); g.strokeStyle = C.zero; g.beginPath(); g.moveTo(px0, Y(0)); g.lineTo(px1, Y(0)); g.stroke(); g.setLineDash([]);
  g.textAlign = 'right'; g.font = '11px CrashMono'; g.fillStyle = C.sub; g.fillText('$0', px1 + 30, Y(0) + 4);
  // area + line
  const lineColor = lt.net >= 0 ? C.green : C.red;
  g.beginPath(); g.moveTo(X(0), Y(0));
  pts.forEach((p, i) => g.lineTo(X(i), Y(p.v)));
  g.lineTo(X(pts.length - 1), Y(0)); g.closePath();
  const area = g.createLinearGradient(0, py0, 0, py1);
  area.addColorStop(0, lt.net >= 0 ? 'rgba(74,222,128,0.25)' : 'rgba(255,107,107,0.05)');
  area.addColorStop(1, lt.net >= 0 ? 'rgba(74,222,128,0.04)' : 'rgba(255,107,107,0.28)');
  g.fillStyle = area; g.fill();
  g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(i), Y(p.v)) : g.moveTo(X(i), Y(p.v))));
  g.strokeStyle = lineColor; g.lineWidth = 2.5; g.stroke();
  const last = pts[pts.length - 1];
  g.beginPath(); g.arc(X(pts.length - 1), Y(last.v), 4.5, 0, Math.PI * 2); g.fillStyle = lineColor; g.fill();
  g.textAlign = 'right'; g.font = '11px CrashMono'; g.fillStyle = C.sub; g.fillText(short(last.v), px1 + 30, Y(last.v) + (Y(last.v) < Y(0) ? -10 : 16));

  // ── daily P&L for the month ──
  const dy0 = cy0 + ch + 26, dh = H - dy0 - 10;
  card(g, x0, dy0, W - 2 * x0, dh);
  const monthDays = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const keyOf = (d) => `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  let mTotal = 0, played = 0;
  const vals = [];
  for (let d = 1; d <= monthDays; d++) { const e = daily[keyOf(d)]; const v = e ? e.n : null; vals.push(v); if (e) { mTotal += e.n; played++; } }
  g.textAlign = 'left'; g.font = '700 18px CrashSemi'; g.fillStyle = C.text; g.fillText('Daily P&L', x0 + 26, dy0 + 46);
  g.font = 'bold 26px CrashMono'; g.fillStyle = mTotal > 0.004 ? C.green : mTotal < -0.004 ? C.red : C.text;
  g.fillText(signed(mTotal), x0 + 26, dy0 + 86);
  g.font = '600 13px CrashSemi'; g.fillStyle = C.sub;
  g.fillText(`${MONTHS_LONG[month]} ${year} · ${played} day${played === 1 ? '' : 's'} played · UTC days`, x0 + 26, dy0 + 114);
  // bars
  const bx0 = x0 + 34, bx1 = W - x0 - 34, by0 = dy0 + 140, by1 = dy0 + dh - 36;
  const mx = Math.max(1, ...vals.map((v) => Math.abs(v ?? 0)));
  const mid = (by0 + by1) / 2, half = (by1 - by0) / 2 - 4;
  const bw = (bx1 - bx0) / monthDays;
  g.strokeStyle = '#2a2a2d'; g.lineWidth = 1; g.beginPath(); g.moveTo(bx0, mid); g.lineTo(bx1, mid); g.stroke();
  g.font = '600 10px CrashSemi'; g.textAlign = 'center';
  vals.forEach((v, i) => {
    const x = bx0 + i * bw;
    if (v != null && Math.abs(v) > 0.004) {
      const h = Math.max(3, (Math.abs(v) / mx) * half);
      roundRect(g, x + bw * 0.18, v > 0 ? mid - h : mid, bw * 0.64, h, 3);
      g.fillStyle = v > 0 ? C.green : C.red; g.fill();
    } else if (v != null) {
      g.fillStyle = C.sub; g.fillRect(x + bw * 0.18, mid - 1, bw * 0.64, 2);
    }
    if ((i + 1) % 5 === 1 || i + 1 === monthDays) { g.fillStyle = C.sub; g.fillText(String(i + 1), x + bw / 2, by1 + 22); }
  });
  return c.toBuffer('image/png');
}

/** UTC day key for a time. */
export { dayKey };
