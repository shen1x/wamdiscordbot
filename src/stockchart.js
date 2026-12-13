// Draws the !stocks market overview as a picture: a header (title, live dot, the viewer's portfolio worth), a grid of
// stock tiles (logo, ticker, name, sparkline, price and a green/red change pill) and a "Latest news" card.
// Same dark style as !stats (statschart.js). Without "@napi-rs/canvas" renderMarket returns null.

import { canvas, roundRect } from './canvas.js';

const W = 940;
const C = {
  page: '#0b0b0d', card: '#17171a', cardHi: '#1d1d21', border: '#2a2a2e', text: '#ffffff', sub: '#8e8e93',
  green: '#22e06b', red: '#ff5c5c', greenBg: 'rgba(34,224,107,0.14)', redBg: 'rgba(255,92,92,0.14)',
};

const money = (p) => `$${p >= 1000 ? p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : p.toFixed(2)}`;
const short = (x) => {
  const a = Math.abs(x);
  if (a >= 1e12) return `$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(a / 1e3).toFixed(1)}K`;
  return `$${a.toFixed(2)}`;
};
const ago = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60_000)); return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`; };

function card(g, x, y, w, h, r = 18, fill = C.card) {
  roundRect(g, x, y, w, h, r); g.fillStyle = fill; g.fill();
  g.strokeStyle = C.border; g.lineWidth = 1; g.stroke();
}

function fitText(g, text, maxW) {
  if (g.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

function spark(g, pts, x, y, w, h, color) {
  if (!pts || pts.length < 2) return;
  const ys = pts.map((p) => p.p);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (hi - lo < hi * 0.002) { const mid = (hi + lo) / 2; lo = mid * 0.999; hi = mid * 1.001; }
  const t0 = pts[0].t, t1 = pts.at(-1).t || t0 + 1;
  const X = (t) => x + ((t - t0) / (t1 - t0 || 1)) * w;
  const Y = (p) => y + (1 - (p - lo) / (hi - lo)) * h;
  const path = () => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p.t), Y(p.p)) : g.moveTo(X(p.t), Y(p.p)))); };
  path(); g.lineTo(X(t1), y + h); g.lineTo(X(t0), y + h); g.closePath();
  const gr = g.createLinearGradient(0, y, 0, y + h);
  gr.addColorStop(0, color === C.green ? 'rgba(34,224,107,0.28)' : 'rgba(255,92,92,0.28)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fill();
  path(); g.strokeStyle = color; g.lineWidth = 2.5; g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke();
  g.beginPath(); g.arc(X(t1), Y(pts.at(-1).p), 4, 0, Math.PI * 2); g.fillStyle = color; g.fill();
}

function pill(g, text, xRight, yMid, up) {
  g.font = '700 15px CrashSemi';
  const w = g.measureText(text).width + 22;
  roundRect(g, xRight - w, yMid - 14, w, 28, 14); g.fillStyle = up ? C.greenBg : C.redBg; g.fill();
  g.fillStyle = up ? C.green : C.red; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, xRight - w / 2, yMid + 1);
}

/**
 * stocks: [{ sym, name, color, price, change, pts, owned, activity }]  (change = fraction, owned = USD or 0)
 * news:   [{ t, sym, text, up, move }]
 */
export function renderMarket({ stocks, news, portfolio }) {
  if (!canvas) return null;
  const PAD = 24, GAP = 14, COLS = 2;
  const tileW = (W - PAD * 2 - GAP) / COLS, tileH = 104;
  const rows = Math.ceil(stocks.length / COLS);
  const headH = 92;
  const newsShown = news.slice(0, 3);
  const newsH = newsShown.length ? 58 + newsShown.length * 40 : 0;
  const H = PAD + headH + GAP + rows * (tileH + GAP) + (newsH ? newsH + GAP : 0) + PAD - GAP;
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = C.page; g.fillRect(0, 0, W, H);

  // header
  const hg = g.createLinearGradient(PAD, PAD, W - PAD, PAD + headH);
  hg.addColorStop(0, '#1b2a22'); hg.addColorStop(1, C.card);
  roundRect(g, PAD, PAD, W - PAD * 2, headH, 20); g.fillStyle = hg; g.fill(); g.strokeStyle = C.border; g.lineWidth = 1; g.stroke();
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillStyle = C.text; g.font = '800 30px CrashBold'; g.fillText('Stock Market', PAD + 26, PAD + 44);
  g.beginPath(); g.arc(PAD + 32, PAD + 67, 5, 0, Math.PI * 2); g.fillStyle = C.green; g.fill();
  g.fillStyle = C.sub; g.font = '600 15px CrashSemi'; g.fillText('LIVE  ·  updates every 30 seconds', PAD + 44, PAD + 72);
  const up = stocks.filter((s) => s.change >= 0).length;
  g.textAlign = 'right';
  if (portfolio > 0) {
    g.fillStyle = C.sub; g.font = '600 14px CrashSemi'; g.fillText('YOUR STOCKS', W - PAD - 26, PAD + 36);
    g.fillStyle = C.text; g.font = '800 28px CrashBold'; g.fillText(short(portfolio), W - PAD - 26, PAD + 68);
  } else {
    g.fillStyle = C.sub; g.font = '600 14px CrashSemi'; g.fillText('TODAY', W - PAD - 26, PAD + 36);
    g.font = '800 24px CrashBold';
    const dn = `${stocks.length - up} down`;
    g.fillStyle = C.red; g.fillText(dn, W - PAD - 26, PAD + 68);
    const dw = g.measureText(dn).width;
    g.fillStyle = C.sub; g.fillText('·', W - PAD - 26 - dw - 12, PAD + 68);
    g.fillStyle = C.green; g.fillText(`${up} up`, W - PAD - 26 - dw - 26, PAD + 68);
  }

  // tiles
  stocks.forEach((s, i) => {
    const x = PAD + (i % COLS) * (tileW + GAP);
    const y = PAD + headH + GAP + Math.floor(i / COLS) * (tileH + GAP);
    const isUp = s.change >= 0;
    const col = isUp ? C.green : C.red;
    card(g, x, y, tileW, tileH, 18, s.owned > 0 ? C.cardHi : C.card);
    // logo
    const lx = x + 18, ly = y + 18, ls = 44;
    roundRect(g, lx, ly, ls, ls, 12); g.fillStyle = s.color; g.fill();
    const logo = s.logo ?? s.sym;
    let fs = 17; g.font = `800 ${fs}px CrashBold`;
    while (fs > 9 && g.measureText(logo).width > ls - 10) { fs--; g.font = `800 ${fs}px CrashBold`; }
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(logo, lx + ls / 2, ly + ls / 2 + 1);
    // ticker + name
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = C.text; g.font = '800 19px CrashBold'; g.fillText(s.sym, lx + ls + 14, ly + 19);
    g.fillStyle = C.sub; g.font = '600 14px CrashSemi'; g.fillText(fitText(g, s.name, 150), lx + ls + 14, ly + 40);
    // price + change
    g.textAlign = 'right';
    g.fillStyle = C.text; g.font = '800 21px CrashBold'; g.fillText(money(s.price), x + tileW - 18, ly + 20);
    pill(g, `${isUp ? '▲' : '▼'} ${Math.abs(s.change * 100).toFixed(2)}%`, x + tileW - 18, ly + 44, isUp);
    // sparkline in the middle
    spark(g, s.pts, x + 210, y + 22, tileW - 210 - 150, 40, col);
    // bottom line: activity / owned
    const foot = [s.activity, s.owned > 0 ? `You own ${short(s.owned)}` : null].filter(Boolean).join('  ·  ');
    if (foot) {
      g.textAlign = 'left'; g.fillStyle = s.owned > 0 && !s.activity ? '#c7c7cc' : C.sub; g.font = '600 13px CrashSemi';
      g.fillText(fitText(g, foot, tileW - 36), x + 18, y + tileH - 14);
    }
  });

  // news
  if (newsH) {
    const y0 = PAD + headH + GAP + rows * (tileH + GAP);
    card(g, PAD, y0, W - PAD * 2, newsH, 18);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = C.text; g.font = '800 18px CrashBold'; g.fillText('Latest news', PAD + 22, y0 + 34);
    newsShown.forEach((n, k) => {
      const y = y0 + 58 + k * 40;
      const col = n.up ? C.green : C.red;
      roundRect(g, PAD + 22, y, 62, 26, 8); g.fillStyle = n.up ? C.greenBg : C.redBg; g.fill();
      g.fillStyle = col; g.font = '700 14px CrashSemi'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(`${n.up ? '+' : '−'}${(n.move * 100).toFixed(0)}%`, PAD + 53, y + 14);
      g.textAlign = 'left'; g.fillStyle = C.text; g.font = '700 16px CrashSemi';
      g.fillText(n.sym, PAD + 98, y + 14);
      const sw = g.measureText(n.sym).width;
      g.fillStyle = '#c7c7cc'; g.font = '600 15px CrashSemi';
      g.fillText(fitText(g, n.text, W - PAD * 2 - 240 - sw), PAD + 108 + sw, y + 14);
      g.textAlign = 'right'; g.fillStyle = C.sub; g.font = '600 14px CrashSemi';
      g.fillText(ago(n.t), W - PAD - 22, y + 14);
    });
  }
  return c.toBuffer('image/png');
}
