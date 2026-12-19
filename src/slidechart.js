// Draws the Slide reel as a PNG (and an animated GIF): a dark panel, recent-result pills along the top,
// a horizontal row of multiplier cards, and a fixed needle. The GIF scrolls a long strip of cards that
// decelerates so the result lands under the needle (a case-opener style spin).
//
// Needs the "@napi-rs/canvas" package (npm install). If it isn't installed, chartsAvailable() is false
// and Slide falls back to the text-only display, so the bot never breaks.

import { canvas, chartsAvailable, roundRect } from './canvas.js';
import { makePalette, encodeGif } from './gif.js';

export { chartsAvailable };

const W = 846;
const H = 358;
const CARD_W = 118, GAP = 14, CARD_H = 150, ROW_Y = 96;
const PITCH = CARD_W + GAP;
const THEME = {
  bg: '#0e1116',
  card: '#1a2029',
  cardEdge: '#273140',
  text: '#ffffff',
  sub: '#8ea2b5',
  needle: '#ffffff',
};

// Colour tier for a multiplier (used for pills and card accents), matching the in-game feel.
function tier(m) {
  if (m < 1) return { accent: '#3a4656', pill: '#1b2531', text: '#9db0c2' };
  if (m < 2) return { accent: '#9aa7b5', pill: '#223040', text: '#e7edf3' };
  if (m < 10) return { accent: '#4a86ff', pill: '#1d2d4d', text: '#bcd3ff' };
  if (m < 50) return { accent: '#f5c518', pill: '#3a3410', text: '#ffe27a' };
  return { accent: '#ff6a3d', pill: '#3d1c12', text: '#ffb199' };
}

const fmtX = (x) => `${x >= 100 ? Math.round(x).toLocaleString('en-US') : x >= 10 ? x.toFixed(1) : x.toFixed(2)}x`;

/** Recent-result pills across the top. */
function drawPills(ctx, recent) {
  ctx.font = '600 15px CrashSemi';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  let px = 26;
  for (const r of recent.slice(0, 6)) {
    const label = fmtX(r);
    const tw = ctx.measureText(label).width;
    const t = tier(r);
    roundRect(ctx, px, 24, tw + 28, 32, 16);
    ctx.fillStyle = t.pill; ctx.fill();
    ctx.fillStyle = t.text; ctx.fillText(label, px + 14, 41);
    px += tw + 28 + 10;
  }
}

/** One reel card at (x, ROW_Y). `highlight` draws the landed card (filled accent + inner badge). */
function slideCard(ctx, x, m, { highlight = false, alpha = 1 } = {}) {
  const t = tier(m);
  ctx.globalAlpha = alpha;
  if (highlight) {
    roundRect(ctx, x, ROW_Y, CARD_W, CARD_H, 16);
    ctx.fillStyle = t.accent; ctx.fill();
    roundRect(ctx, x + 10, ROW_Y + 54, CARD_W - 20, CARD_H - 64, 12);
    ctx.fillStyle = 'rgba(0,0,0,0.30)'; ctx.fill();
    roundRect(ctx, x + 18, ROW_Y + 16, CARD_W - 36, 30, 8);
    ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fill();
    ctx.font = '800 26px CrashBold';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#10141a';
    ctx.fillText(fmtX(m), x + CARD_W / 2, ROW_Y + 32);
  } else {
    roundRect(ctx, x, ROW_Y, CARD_W, CARD_H, 16);
    ctx.fillStyle = THEME.card; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = THEME.cardEdge; ctx.stroke();
    roundRect(ctx, x + 14, ROW_Y + 12, CARD_W - 28, 6, 3);
    ctx.fillStyle = t.accent; ctx.fill();
    ctx.font = '700 22px CrashSemi';
    ctx.textAlign = 'center';
    ctx.fillStyle = t.text;
    ctx.fillText(fmtX(m), x + CARD_W / 2, ROW_Y + CARD_H / 2 + 6);
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';
}

/** The fixed needle under the centre of the row (always drawn), plus caption when settled. */
function drawNeedle(ctx, { settled = false, result = null, win = false, payoutUsd = null } = {}) {
  const cx = W / 2;
  const topY = ROW_Y + CARD_H + 6;
  const dotY = topY + 56;
  ctx.strokeStyle = THEME.needle; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(cx, topY); ctx.lineTo(cx, dotY - 12); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, dotY, 11, 0, Math.PI * 2);
  ctx.fillStyle = THEME.bg; ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = THEME.needle; ctx.stroke();
  if (settled) {
    ctx.font = '800 22px CrashBold';
    ctx.textAlign = 'center';
    ctx.fillStyle = win ? '#3ddc84' : '#ff6a6a';
    const cap = win ? `${fmtX(result)} — won ${payoutUsd ?? ''}`.trim() : `${fmtX(result)}`;
    ctx.fillText(cap, cx, dotY + 34);
    ctx.textAlign = 'left';
  }
}

// ── Static result picture ──

/**
 * @param {object} o
 * @param {number[]} o.reel       the multipliers shown across the row (odd length; middle is the result)
 * @param {number} o.result       the landed multiplier (the middle card)
 * @param {number[]} [o.recent]   recent results, newest first (for the top pills)
 * @param {boolean} [o.done]      true for the settled picture (highlights the result + needle)
 * @param {boolean} [o.win]       whether this spin paid more than the bet
 * @param {string} [o.payoutUsd]  payout in dollars, shown in the caption when done
 * @returns {Buffer|null} PNG, or null if charts are unavailable
 */
export function renderSlide(o) {
  const c = drawSlide(o);
  return c ? c.toBuffer('image/png') : null;
}

export function drawSlide({ reel, result, recent = [], done = false, win = false, payoutUsd = null }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = THEME.bg; ctx.fillRect(0, 0, W, H);
  drawPills(ctx, recent);
  const n = reel.length, mid = (n - 1) / 2;
  const totalW = n * CARD_W + (n - 1) * GAP;
  const startX = (W - totalW) / 2;
  for (let i = 0; i < n; i++) {
    const isResult = done && i === mid;
    const dist = Math.abs(i - mid);
    const alpha = done ? (isResult ? 1 : Math.max(0.35, 1 - dist * 0.26)) : Math.max(0.5, 1 - dist * 0.16);
    slideCard(ctx, startX + i * PITCH, reel[i], { highlight: isResult, alpha });
  }
  if (done) drawNeedle(ctx, { settled: true, result, win, payoutUsd });
  else { ctx.font = '700 18px CrashSemi'; ctx.textAlign = 'center'; ctx.fillStyle = THEME.sub; ctx.fillText('spinning…', W / 2, ROW_Y + CARD_H + 44); ctx.textAlign = 'left'; }
  return c;
}

// ── Animated spin (GIF) ──

/** One full-size frame of the scrolling strip. `pos` is the strip index currently under the needle. */
function drawStripFrame({ recent, strip, pos, settled, result, win, payoutUsd }) {
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = THEME.bg; ctx.fillRect(0, 0, W, H);
  drawPills(ctx, recent);
  const centerI = Math.round(pos);
  for (let i = Math.floor(pos) - 5; i <= Math.ceil(pos) + 5; i++) {
    if (i < 0 || i >= strip.length) continue;
    const x = W / 2 + (i - pos) * PITCH - CARD_W / 2;
    if (x + CARD_W < -10 || x > W + 10) continue;
    const dist = Math.abs(i - pos);
    const alpha = Math.max(0.3, 1 - dist * 0.18);
    slideCard(ctx, x, strip[i], { highlight: settled && i === centerI, alpha: settled && i === centerI ? 1 : alpha });
  }
  drawNeedle(ctx, { settled, result, win, payoutUsd });
  return c;
}

/**
 * A GIF of the reel scrolling and decelerating so `strip[resultIndex]` lands under the needle. Plays once.
 * @returns {{gif: Buffer, ms: number}|null}
 */
export function renderSlideClip({ recent = [], strip, resultIndex, result, win = false, payoutUsd = null, travel = 10, ms = 2600, fps = 15, scale = 0.82 }) {
  if (!canvas) return null;
  const GW = Math.round(W * scale), GH = Math.round(H * scale);
  const small = canvas.createCanvas(GW, GH);
  const g = small.getContext('2d');
  const startPos = resultIndex - Math.min(resultIndex, travel);
  const count = Math.round((ms / 1000) * fps);
  const frames = [];
  for (let k = 0; k <= count; k++) {
    const t = k / count, ease = 1 - (1 - t) ** 3; // fast, then slowing to a stop
    const pos = startPos + (resultIndex - startPos) * ease;
    g.drawImage(drawStripFrame({ recent, strip, pos, settled: false }), 0, 0, GW, GH);
    frames.push(new Uint8ClampedArray(g.getImageData(0, 0, GW, GH).data));
  }
  g.drawImage(drawStripFrame({ recent, strip, pos: resultIndex, settled: true, result, win, payoutUsd }), 0, 0, GW, GH);
  const settled = new Uint8ClampedArray(g.getImageData(0, 0, GW, GH).data);
  for (let k = 0; k < Math.round(fps * 0.6); k++) frames.push(settled); // hold on the result
  const palette = makePalette(frames[frames.length - 1]);
  const rect = { x: 0, y: Math.round((ROW_Y - 8) * scale), w: GW, h: Math.round((CARD_H + 130) * scale) };
  return { gif: encodeGif(GW, GH, frames, 1000 / fps, palette, rect), ms: (frames.length * 1000) / fps };
}
