// Draws the wheel: coloured segments with dark gaps, a dark outer ring, a dark centre disc, a silver pointer
// at the top, the result box in the middle (green win / red 0×) and multiplier pills underneath.

import { canvas, roundRect } from './canvas.js';

const W = 800;
const H = 620;
const CX = 400;
const CY = 275;
const R_RING = 228; // outer dark ring
const R_OUT = 212;  // segments outer edge
const R_IN = 142;   // segments inner edge
const R_DISC = 138; // centre disc

// Colour for each multiplier (0× is grey). Anything not listed gets a colour from EXTRA.
const COLORS = { 0: '#3b4757', 1.2: '#ec4c9f', 1.5: '#f97316', 1.8: '#facc15', 2: '#22c55e', 3: '#3b82f6', 5: '#a855f7', 19.6: '#ef4444' };
const EXTRA = ['#14b8a6', '#eab308', '#6366f1', '#f43f5e'];
export const wheelColor = (m) => COLORS[m] ?? EXTRA[Math.abs(Math.round(m * 10)) % EXTRA.length];

const hexToRgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

/**
 * @param {object} o
 * @param {number[]} o.segs        multipliers in wheel order
 * @param {number} o.rotation      radians; segment k is centred at -90° + rotation + k·(360°/n)
 * @param {{mult:number, usd:string}|null} o.result  null while spinning
 * @returns {Buffer|null}
 */
export function renderWheel(o) {
  const c = drawWheelPic(o);
  return c ? c.toBuffer('image/png') : null;
}

/** Same picture as a canvas (for GIF frames). */
export function drawWheelPic({ segs, rotation, result }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0f1923';
  ctx.fillRect(0, 0, W, H);

  // Outer ring
  ctx.beginPath();
  ctx.arc(CX, CY, R_RING, 0, Math.PI * 2);
  ctx.fillStyle = '#13233a';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(CX, CY, R_OUT + 4, 0, Math.PI * 2);
  ctx.fillStyle = '#161b2e';
  ctx.fill();

  // Segments with gaps
  const n = segs.length;
  const size = (Math.PI * 2) / n;
  const gap = 0.035; // radians trimmed from each side
  segs.forEach((m, k) => {
    const mid = -Math.PI / 2 + rotation + k * size;
    const a0 = mid - size / 2 + gap;
    const a1 = mid + size / 2 - gap;
    ctx.beginPath();
    ctx.arc(CX, CY, R_OUT, a0, a1);
    ctx.arc(CX, CY, R_IN, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = wheelColor(m);
    ctx.fill();
  });

  // Centre disc
  const g = ctx.createRadialGradient(CX, CY - 30, 10, CX, CY, R_DISC);
  g.addColorStop(0, '#242544');
  g.addColorStop(1, '#16172a');
  ctx.beginPath();
  ctx.arc(CX, CY, R_DISC, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#262b44';
  ctx.stroke();

  if (!result) {
    ctx.beginPath();
    ctx.arc(CX, CY, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#3a3f5c';
    ctx.fill();
  } else {
    const won = result.mult > 0;
    const main = won ? '#4ade80' : '#f87171';
    // glow + box
    ctx.save();
    ctx.shadowColor = hexToRgba(main, 0.35);
    ctx.shadowBlur = 30;
    roundRect(ctx, CX - 100, CY - 66, 200, 132, 14);
    ctx.fillStyle = won ? 'rgba(38, 78, 62, 0.85)' : 'rgba(78, 36, 46, 0.85)';
    ctx.fill();
    ctx.restore();
    roundRect(ctx, CX - 100, CY - 66, 200, 132, 14);
    ctx.lineWidth = 2;
    ctx.strokeStyle = won ? '#4ade80' : '#d1495b';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = main;
    ctx.font = '800 44px CrashBold';
    ctx.fillText(`${result.mult.toFixed(2)}×`, CX, CY - 12);
    ctx.fillStyle = '#b1bad3';
    ctx.font = '600 17px CrashSemi';
    ctx.fillText(result.usd, CX, CY + 34);
  }

  // Pointer at the top
  const py = CY - R_RING + 4;
  ctx.save();
  ctx.shadowColor = 'rgba(255,255,255,0.35)';
  ctx.shadowBlur = 10;
  const pg = ctx.createLinearGradient(CX, py, CX, py + 54);
  pg.addColorStop(0, '#c7cde8');
  pg.addColorStop(1, '#ffffff');
  ctx.beginPath();
  ctx.moveTo(CX - 11, py);
  ctx.lineTo(CX + 11, py);
  ctx.lineTo(CX, py + 54);
  ctx.closePath();
  ctx.fillStyle = pg;
  ctx.fill();
  ctx.restore();

  // Multiplier pills (wins only, low to high)
  const wins = [...new Set(segs.filter((m) => m > 0))].sort((a, b) => a - b);
  ctx.font = '800 15px CrashBold';
  const widths = wins.map((m) => ctx.measureText(`${m}x`).width + 34);
  let x = CX - (widths.reduce((s, w) => s + w, 0) + (wins.length - 1) * 10) / 2;
  wins.forEach((m, k) => {
    const col = wheelColor(m);
    roundRect(ctx, x, 540, widths[k], 40, 10);
    ctx.fillStyle = hexToRgba(col, 0.14);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(col, 0.4);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${m}x`, x + widths[k] / 2, 561);
    x += widths[k] + 10;
  });

  return c;
}

// ── Live "video": the spin as a GIF ──
import { makePalette, encodeGif } from './gif.js';
/**
 * A GIF of the wheel spinning several turns and slowing down onto `finalRot` (the result under the pointer).
 * Only the wheel is re-sent after the first frame. Plays once. Returns { gif, ms }.
 */
export function renderWheelClip({ segs, finalRot, turns = 3.2, ms = 3300, fps = 15, scale = 0.7 }) {
  if (!canvas) return null;
  const GW = Math.round(W * scale), GH = Math.round(H * scale);
  const small = canvas.createCanvas(GW, GH);
  const g = small.getContext('2d');
  const start = finalRot + Math.PI * 2 * turns;
  const count = Math.round((ms / 1000) * fps);
  const frames = [];
  for (let k = 0; k <= count; k++) {
    const t = k / count, ease = 1 - (1 - t) ** 3; // fast, then slowing to a stop
    g.drawImage(drawWheelPic({ segs, rotation: start + (finalRot - start) * ease, result: null }), 0, 0, GW, GH);
    frames.push(new Uint8ClampedArray(g.getImageData(0, 0, GW, GH).data));
  }
  for (let k = 0; k < Math.round(fps * 0.3); k++) frames.push(frames[frames.length - 1]); // settle
  const r = R_RING + 4;
  const rect = { x: (CX - r) * scale, y: (CY - r) * scale, w: 2 * r * scale, h: 2 * r * scale };
  const palette = makePalette(frames[Math.floor(frames.length / 2)]);
  return { gif: encodeGif(GW, GH, frames, 1000 / fps, palette, rect), ms: (frames.length * 1000) / fps };
}

/** Rotation that puts segment `k` under the pointer, nudged a little so it doesn't always land dead centre. */
export function rotationFor(k, n, nudge = 0) {
  const size = (Math.PI * 2) / n;
  return -k * size + nudge * size * 0.35;
}
