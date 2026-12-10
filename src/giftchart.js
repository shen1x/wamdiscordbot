// Draws the !gift card in the style of a Telegram gift message: a "X sent you a gift for $Y" pill on top,
// then a dark rounded card with a red gift box, the item name and a short description.

import { canvas, roundRect } from './canvas.js';

const W = 560;
const H = 580;

// Drop non-text characters (emoji etc.) the fonts can't draw.
const clean = (s) => String(s ?? '').replace(/[^\p{L}\p{N}\s.,:$'!&()_#+\-/]/gu, '').replace(/\s+/g, ' ').trim();

function fitText(ctx, text, maxW) {
  let t = text;
  while (ctx.measureText(t).width > maxW && t.length > 3) t = t.slice(0, -2);
  return t === text ? t : `${t.trimEnd()}…`;
}

// Wraps `text` into at most `maxLines` centered lines.
function wrap(ctx, text, maxW, maxLines) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > maxW && line) { lines.push(line); line = w; } else line = next;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = fitText(ctx, `${lines[maxLines - 1]}…`, maxW); }
  return lines;
}

// Small scattered doodles in the background, like Telegram's chat wallpaper.
function wallpaper(ctx) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 2;
  let s = 13;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 46; k++) {
    const x = rnd() * W, y = rnd() * H, r = 6 + rnd() * 10;
    ctx.beginPath();
    if (k % 3 === 0) ctx.arc(x, y, r, 0, Math.PI * 2);
    else if (k % 3 === 1) { ctx.moveTo(x - r, y); ctx.lineTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.closePath(); }
    else { ctx.moveTo(x - r, y - r / 2); ctx.lineTo(x + r, y - r / 2); ctx.moveTo(x, y - r); ctx.lineTo(x, y + r); }
    ctx.stroke();
  }
  ctx.restore();
}

// Red present with a gold ribbon and bow, a lid tilted open and a few sweets peeking out.
function giftBox(ctx, cx, cy, size) {
  const w = size, h = size * 0.72;
  const x = cx - w / 2, y = cy - h / 2 + size * 0.12;
  ctx.save();
  // glow
  const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, size);
  glow.addColorStop(0, 'rgba(255,190,80,0.28)');
  glow.addColorStop(1, 'rgba(255,190,80,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - size, cy - size, size * 2, size * 2);

  // sweets inside
  const sweets = [['#3ddc84', -0.22], ['#ff5ea8', 0.05], ['#45b5ff', 0.26], ['#ffd23f', -0.05]];
  for (const [col, dx] of sweets) {
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(cx + dx * w, y + 4, size * 0.085, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath(); ctx.arc(cx + dx * w - size * 0.025, y - size * 0.02, size * 0.025, 0, Math.PI * 2); ctx.fill();
  }

  // box body
  let g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#ff3b3b');
  g.addColorStop(1, '#c4161c');
  ctx.fillStyle = g;
  roundRect(ctx, x, y, w, h, 10); ctx.fill();
  // stripes on the side
  ctx.save();
  roundRect(ctx, x, y, w, h, 10); ctx.clip();
  ctx.fillStyle = 'rgba(255,214,90,0.9)';
  for (let k = -2; k < 6; k++) {
    ctx.beginPath();
    ctx.moveTo(x + k * w * 0.22, y + h); ctx.lineTo(x + k * w * 0.22 + w * 0.09, y + h);
    ctx.lineTo(x + k * w * 0.22 + w * 0.09 + h * 0.6, y); ctx.lineTo(x + k * w * 0.22 + h * 0.6, y);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(cx, y, w / 2, h);
  ctx.restore();
  // vertical ribbon
  ctx.fillStyle = '#ffcf3a';
  ctx.fillRect(cx - w * 0.07, y, w * 0.14, h);

  // lid, tilted open
  ctx.save();
  ctx.translate(cx - w * 0.04, y - size * 0.06);
  ctx.rotate(-0.16);
  const lw = w * 1.1, lh = size * 0.2;
  g = ctx.createLinearGradient(-lw / 2, -lh, lw / 2, 0);
  g.addColorStop(0, '#ff5050');
  g.addColorStop(1, '#d01d22');
  ctx.fillStyle = g;
  roundRect(ctx, -lw / 2, -lh, lw, lh, 8); ctx.fill();
  ctx.fillStyle = '#ffcf3a';
  ctx.fillRect(-w * 0.075, -lh, w * 0.15, lh);
  // bow
  ctx.fillStyle = '#ffcf3a';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * size * 0.15, -lh - size * 0.08, size * 0.16, size * 0.09, side * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#e8a812';
  ctx.beginPath(); ctx.arc(0, -lh - size * 0.04, size * 0.06, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.restore();
}

/**
 * @param {object} o
 * @param {string} o.from      who sent it
 * @param {string} o.price     e.g. "$100,000.00"
 * @param {string} o.title     e.g. "Tier 3 Miner"
 * @param {string} o.subtitle  one short line about it
 * @returns {Buffer|null}
 */
export function renderGift({ from, price, title, subtitle }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');

  // chat wallpaper
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#101820');
  bg.addColorStop(1, '#0b1117');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  wallpaper(ctx);

  // "X sent you a gift for $Y" pill
  ctx.font = '600 20px CrashSemi';
  const name = fitText(ctx, clean(from) || 'Someone', 220);
  ctx.font = '800 20px CrashBold';
  const nameW = ctx.measureText(name).width;
  ctx.font = '600 20px CrashSemi';
  const mid = ' sent you a gift for ';
  const midW = ctx.measureText(mid).width;
  ctx.font = '800 20px CrashBold';
  const priceW = ctx.measureText(price).width;
  const pillW = nameW + midW + priceW + 36;
  const px = (W - pillW) / 2;
  ctx.fillStyle = 'rgba(40,50,60,0.85)';
  roundRect(ctx, px, 26, pillW, 40, 20); ctx.fill();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  let tx = px + 18;
  ctx.fillStyle = '#ffffff'; ctx.font = '800 20px CrashBold'; ctx.fillText(name, tx, 47); tx += nameW;
  ctx.fillStyle = '#c9d3dd'; ctx.font = '600 20px CrashSemi'; ctx.fillText(mid, tx, 47); tx += midW;
  ctx.fillStyle = '#ffffff'; ctx.font = '800 20px CrashBold'; ctx.fillText(price, tx, 47);

  // the card
  const cx0 = 70, cy0 = 92, cw = W - 140, ch = H - 130;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#212b35';
  roundRect(ctx, cx0, cy0, cw, ch, 26); ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, cx0, cy0, cw, ch, 26); ctx.clip(); // keep the glow inside the card
  giftBox(ctx, W / 2, cy0 + 150, 190);
  ctx.restore();

  // title + subtitle
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 32px CrashBold';
  ctx.fillText(fitText(ctx, clean(title), cw - 50), W / 2, cy0 + 318);
  ctx.fillStyle = '#c9d3dd';
  ctx.font = '600 21px CrashSemi';
  wrap(ctx, clean(subtitle), cw - 60, 2).forEach((l, k) => ctx.fillText(l, W / 2, cy0 + 360 + k * 28));

  return c.toBuffer('image/png');
}
