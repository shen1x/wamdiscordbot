// Draws a vault as a crypto wallet dashboard: a sidebar menu, a "Total balance" card with the change since
// money went in and a line chart of the vault's value over time, an "Asset allocation" table (price, share bar,
// amount, value per coin) and the latest deposits/withdrawals.
//
// Needs "@napi-rs/canvas" (already used for the other pictures). Without it renderVault returns null.

import { canvas, roundRect } from './canvas.js';

const W = 1000;
const C = {
  page: '#121216', side: '#18181d', card: '#1d1d23', line: '#2a2a31', text: '#ffffff', sub: '#8b8b96',
  dim: '#5f5f69', green: '#5fd28a', red: '#ff6b6b', blue: '#6f8bff', active: '#2a2a33',
};
const short = (x) => {
  const a = Math.abs(x), s = x < -0.004 ? '-' : '';
  if (a >= 1e12) return `${s}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(2)}K`;
  return `${s}$${a.toFixed(2)}`;
};
const money = (x) => (Math.abs(x) >= 1e6 ? short(x) : `${x < 0 ? '-' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const logoCache = new Map();
async function logo(url) {
  if (!url) return null;
  if (logoCache.has(url)) return logoCache.get(url);
  let img = null;
  try { const r = await fetch(url); if (r.ok) img = await canvas.loadImage(Buffer.from(await r.arrayBuffer())); } catch {}
  logoCache.set(url, img);
  return img;
}

function fitText(g, text, max) {
  let t = text;
  while (t.length > 1 && g.measureText(t).width > max) t = t.slice(0, -1);
  return t === text ? t : `${t.slice(0, -1)}…`;
}

// Little line icons for the sidebar
function menuIcon(g, kind, x, y, col) {
  g.save(); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1.6; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  if (kind === 'portfolio') { g.moveTo(x, y + 12); g.lineTo(x + 4, y + 6); g.lineTo(x + 8, y + 9); g.lineTo(x + 14, y + 2); g.moveTo(x, y); g.lineTo(x, y + 14); g.lineTo(x + 14, y + 14); }
  else if (kind === 'deposit') { g.moveTo(x + 7, y); g.lineTo(x + 7, y + 10); g.moveTo(x + 3, y + 6); g.lineTo(x + 7, y + 10); g.lineTo(x + 11, y + 6); g.moveTo(x + 1, y + 14); g.lineTo(x + 13, y + 14); }
  else if (kind === 'withdraw') { g.moveTo(x + 7, y + 12); g.lineTo(x + 7, y + 2); g.moveTo(x + 3, y + 6); g.lineTo(x + 7, y + 2); g.lineTo(x + 11, y + 6); g.moveTo(x + 1, y + 14); g.lineTo(x + 13, y + 14); }
  else if (kind === 'activity') { g.moveTo(x, y + 8); g.lineTo(x + 4, y + 8); g.lineTo(x + 6, y + 2); g.lineTo(x + 9, y + 13); g.lineTo(x + 11, y + 8); g.lineTo(x + 14, y + 8); }
  else if (kind === 'lock') { roundRect(g, x + 1, y + 6, 12, 9, 2); g.moveTo(x + 4, y + 6); g.lineTo(x + 4, y + 3); g.arc(x + 7, y + 3, 3, Math.PI, 0); g.lineTo(x + 10, y + 6); }
  g.stroke(); g.restore();
}

/**
 * @param {object} v
 * @param {string} v.id, v.name
 * @param {number} v.total                 value now (USD)
 * @param {number} v.netIn                 USD put in minus USD taken out
 * @param {{t:number, usd:number}[]} v.points   value over time (oldest first)
 * @param {{sym, name, color, price, units, amountText, usd, logo}[]} v.assets  biggest first
 * @param {{t, who, kind, text, usd}[]} v.activity  newest first
 */
export async function renderVault(v) {
  if (!canvas) return null;
  const rows = v.assets.length;
  const acts = Math.min(5, v.activity.length);
  const H = 520 + 70 + Math.max(1, rows) * 48 + 30 + (acts ? 70 + acts * 34 : 0);
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = C.page; g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';

  // ── window dots + sidebar ──
  const SW = 190;
  g.fillStyle = C.side; g.fillRect(0, 0, SW, H);
  [['#ff5f57', 20], ['#febc2e', 38], ['#28c840', 56]].forEach(([col, x]) => { g.beginPath(); g.arc(x, 22, 6, 0, Math.PI * 2); g.fillStyle = col; g.fill(); });
  g.font = '700 10px CrashSemi'; g.fillStyle = C.sub; g.fillText('M E N U', 20, 66);
  const menu = [['portfolio', 'Portfolio'], ['deposit', 'Deposit'], ['withdraw', 'Withdraw'], ['activity', 'Activity'], ['lock', 'Lock']];
  menu.forEach(([k, label], i) => {
    const y = 84 + i * 42;
    if (i === 0) { roundRect(g, 12, y, SW - 24, 34, 6); g.fillStyle = C.active; g.fill(); }
    menuIcon(g, k, 26, y + 10, i === 0 ? C.blue : C.sub);
    g.font = '600 13px CrashSemi'; g.fillStyle = i === 0 ? C.text : '#c8c8d0'; g.fillText(label, 52, y + 22);
  });
  g.font = '700 10px CrashSemi'; g.fillStyle = C.sub; g.fillText('V A U L T', 20, 330);
  roundRect(g, 14, 342, SW - 28, 64, 8); g.fillStyle = C.card; g.fill(); g.strokeStyle = C.line; g.lineWidth = 1; g.stroke();
  g.font = 'bold 18px CrashMono'; g.fillStyle = C.text; g.fillText(v.id, 26, 370);
  g.font = '600 11px CrashSemi'; g.fillStyle = C.sub; g.fillText(fitText(g, v.name || 'Locked wallet', SW - 52), 26, 392);

  // ── top bar ──
  const X = SW + 26, CW = W - X - 26;
  g.font = '600 13px CrashSemi'; g.textAlign = 'right';
  g.fillStyle = C.green; g.fillText('Unlocked', W - 40, 30);
  const uw = g.measureText('Unlocked').width;
  g.beginPath(); g.arc(W - 54 - uw, 25, 7, 0, Math.PI * 2); g.strokeStyle = C.green; g.lineWidth = 1.8; g.stroke();
  g.beginPath(); g.moveTo(W - 58 - uw, 25); g.lineTo(W - 55 - uw, 28); g.lineTo(W - 50 - uw, 22); g.stroke();
  g.textAlign = 'left';

  // ── balance card ──
  const by = 54, bh = 440;
  roundRect(g, X, by, CW, bh, 10); g.fillStyle = C.card; g.fill();
  g.font = '600 40px CrashSemi'; g.fillStyle = C.text; g.fillText(money(v.total), X + 30, by + 66);
  g.font = '600 13px CrashSemi'; g.fillStyle = C.sub; g.fillText('total balance', X + 30, by + 92);
  const change = v.total - v.netIn;
  const pct = v.netIn > 0 ? (change / v.netIn) * 100 : 0;
  const up = change >= -0.004;
  g.font = '600 20px CrashSemi'; g.fillStyle = up ? C.green : C.red;
  const arrow = up ? '↗' : '↘';
  g.fillText(`${arrow}  ${Math.abs(pct).toFixed(pct && Math.abs(pct) < 10 ? 2 : 0)} %  (${up ? '+' : '-'}${money(Math.abs(change))})`, X + 30, by + 138);
  // range pills (ALL)
  const pills = ['1D', '1W', '1M', '1Y', 'ALL'];
  let px = X + CW - 30;
  for (let i = pills.length - 1; i >= 0; i--) {
    g.font = '700 11px CrashSemi'; const w = Math.max(34, g.measureText(pills[i]).width + 22); px -= w;
    roundRect(g, px, by + 118, w, 26, 4);
    g.fillStyle = i === pills.length - 1 ? '#232a45' : C.card; g.fill();
    g.strokeStyle = i === pills.length - 1 ? C.blue : C.line; g.lineWidth = 1; g.stroke();
    g.fillStyle = i === pills.length - 1 ? C.blue : '#c8c8d0'; g.textAlign = 'center'; g.fillText(pills[i], px + w / 2, by + 135); g.textAlign = 'left';
    px -= 8;
  }
  // chart
  const cx0 = X + 70, cx1 = X + CW - 30, cy0 = by + 175, cy1 = by + bh - 50;
  const pts = v.points.length ? v.points : [{ t: Date.now(), usd: v.total }];
  const maxV = Math.max(1, ...pts.map((p) => p.usd)) * 1.15;
  const step = (() => { const raw = maxV / 3; const p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw); })();
  g.font = '600 11px CrashSemi';
  for (let k = 0; k * step <= maxV; k++) {
    const y = cy1 - ((k * step) / maxV) * (cy1 - cy0);
    g.strokeStyle = C.line; g.lineWidth = 1; g.beginPath(); g.moveTo(cx0, y); g.lineTo(cx1, y); g.stroke();
    g.fillStyle = C.sub; g.textAlign = 'right'; g.fillText(k ? short(k * step).replace('.00', '') : '0', cx0 - 12, y + 4); g.textAlign = 'left';
  }
  const t0 = pts[0].t, t1 = Math.max(pts[pts.length - 1].t, t0 + 60_000);
  const xOf = (t) => cx0 + ((t - t0) / (t1 - t0)) * (cx1 - cx0);
  const yOf = (u) => cy1 - (u / maxV) * (cy1 - cy0);
  const path = () => {
    g.beginPath();
    if (pts.length === 1) { g.moveTo(cx0, yOf(pts[0].usd)); g.lineTo(cx1, yOf(pts[0].usd)); return; }
    pts.forEach((p, i) => {
      const x = xOf(p.t), y = yOf(p.usd);
      if (!i) g.moveTo(x, y);
      else { const q = pts[i - 1]; const mx = (xOf(q.t) + x) / 2; g.bezierCurveTo(mx, yOf(q.usd), mx, y, x, y); }
    });
  };
  path(); g.lineTo(pts.length === 1 ? cx1 : xOf(pts[pts.length - 1].t), cy1); g.lineTo(cx0, cy1); g.closePath();
  const fill = g.createLinearGradient(0, cy0, 0, cy1); fill.addColorStop(0, 'rgba(111,139,255,0.30)'); fill.addColorStop(1, 'rgba(111,139,255,0)');
  g.fillStyle = fill; g.fill();
  path(); g.strokeStyle = C.blue; g.lineWidth = 2.5; g.stroke();
  // x labels: up to 5 dates
  g.fillStyle = C.sub; g.font = '600 11px CrashSemi'; g.textAlign = 'center';
  const span = t1 - t0;
  for (let k = 0; k < 5; k++) {
    const t = t0 + (span * k) / 4; const d = new Date(t);
    const label = span < 2 * 86_400_000 ? `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` : `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
    g.fillText(label, xOf(t), cy1 + 24);
  }
  g.textAlign = 'left';

  // ── asset allocation ──
  let y = by + bh + 26;
  const th = 70 + Math.max(1, rows) * 48;
  roundRect(g, X, y, CW, th, 10); g.fillStyle = C.card; g.fill();
  g.font = '600 15px CrashSemi'; g.fillStyle = C.text; g.fillText(`Asset allocation (${rows})`, X + 20, y + 30);
  g.strokeStyle = C.line; g.beginPath(); g.moveTo(X, y + 44); g.lineTo(X + CW, y + 44); g.stroke();
  const col = { asset: X + 20, price: X + 190, alloc: X + 330, amount: X + CW - 150, value: X + CW - 20 };
  g.font = '600 11px CrashSemi'; g.fillStyle = C.sub;
  g.fillText('Asset', col.asset, y + 62); g.fillText('Price', col.price, y + 62); g.fillText('Allocation', col.alloc, y + 62);
  g.textAlign = 'right'; g.fillText('Amount', col.amount, y + 62); g.fillText('Value', col.value, y + 62); g.textAlign = 'left';
  if (!rows) { g.font = '600 13px CrashSemi'; g.fillStyle = C.dim; g.fillText('Empty. Press Deposit to move coins in.', col.asset, y + 100); }
  const logos = await Promise.all(v.assets.map((a) => logo(a.logo)));
  v.assets.forEach((a, i) => {
    const ry = y + 70 + i * 48;
    g.strokeStyle = C.line; g.beginPath(); g.moveTo(X, ry); g.lineTo(X + CW, ry); g.stroke();
    const mid = ry + 29;
    if (logos[i]) g.drawImage(logos[i], col.asset, mid - 13, 18, 18);
    else { g.beginPath(); g.arc(col.asset + 9, mid - 4, 9, 0, Math.PI * 2); g.fillStyle = hex(a.color); g.fill(); }
    g.font = '600 13px CrashSemi'; g.fillStyle = C.text; g.fillText(a.name, col.asset + 28, mid);
    g.fillStyle = '#c8c8d0'; g.font = '600 12px CrashMono'; g.fillText(money(a.price), col.price, mid);
    const share = v.total > 0 ? a.usd / v.total : 0;
    g.font = '600 12px CrashSemi'; g.fillStyle = '#c8c8d0'; g.fillText(`${(share * 100).toFixed(2)}%`, col.alloc, mid);
    const bx = col.alloc + 62, bw = 80;
    roundRect(g, bx, mid - 8, bw, 5, 2.5); g.fillStyle = '#34343c'; g.fill();
    if (share > 0) { roundRect(g, bx, mid - 8, Math.max(5, bw * share), 5, 2.5); g.fillStyle = hex(a.color); g.fill(); }
    g.textAlign = 'right'; g.font = '600 12px CrashMono'; g.fillStyle = '#c8c8d0';
    g.fillText(fitText(g, a.amountText, col.amount - (bx + bw + 14)), col.amount, mid);
    g.font = '700 13px CrashSemi'; g.fillStyle = C.text; g.fillText(money(a.usd), col.value, mid);
    g.textAlign = 'left';
  });

  // ── activity ──
  if (acts) {
    y += th + 22;
    roundRect(g, X, y, CW, 56 + acts * 34, 10); g.fillStyle = C.card; g.fill();
    g.font = '600 15px CrashSemi'; g.fillStyle = C.text; g.fillText('Latest activity', X + 20, y + 30);
    v.activity.slice(0, acts).forEach((e, i) => {
      const ry = y + 46 + i * 34;
      g.strokeStyle = C.line; g.beginPath(); g.moveTo(X, ry); g.lineTo(X + CW, ry); g.stroke();
      const inn = e.kind === 'in';
      g.font = '700 13px CrashSemi'; g.fillStyle = inn ? C.green : C.red; g.fillText(inn ? '↓' : '↑', X + 22, ry + 23);
      g.font = '600 13px CrashSemi'; g.fillStyle = C.text;
      g.fillText(fitText(g, `${e.who} ${inn ? 'deposited' : 'withdrew'} ${e.text}`, CW - 260), X + 44, ry + 23);
      g.textAlign = 'right'; g.fillStyle = inn ? C.green : C.red; g.fillText(`${inn ? '+' : '-'}${money(e.usd)}`, X + CW - 130, ry + 23);
      const d = new Date(e.t); g.fillStyle = C.sub; g.font = '600 11px CrashSemi';
      g.fillText(`${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`, X + CW - 20, ry + 23);
      g.textAlign = 'left';
    });
  }
  return c.toBuffer('image/png');
}
