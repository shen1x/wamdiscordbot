// Draws the crash graph as a PNG: dark panel, recent-crash pills, grid with × and seconds labels,
// a white curve with a filled area underneath, a dot at the tip and the big multiplier in the middle.
//
// Needs the "@napi-rs/canvas" package (npm install). If it isn't installed, chartsAvailable() is false
// and crash falls back to the text-only display, so the bot never breaks.

import { canvas, chartsAvailable, roundRect } from './canvas.js';

export { chartsAvailable };

const W = 846;
const H = 479;
const PAD = { left: 64, right: 60, top: 88, bottom: 150 }; // plot area inside the panel
const THEME = {
  bg: '#0f1923',
  grid: '#1b2a38',
  axis: '#3d5468',
  pill: '#1f2f3d',
  pillText: '#ffffff',
  pillHigh: '#3ddc84',
  line: '#ffffff',
  fill: 'rgba(120, 92, 34, 0.55)',
  base: 'rgba(160, 120, 40, 0.65)',
  text: '#ffffff',
  win: '#3ddc84',
  winFill: 'rgba(40, 130, 80, 0.45)',
  lose: '#ff4d5e',
  loseFill: 'rgba(150, 40, 50, 0.45)',
  sub: '#8ea2b5',
};

const fmtX = (x) => `${x >= 100 ? Math.round(x).toLocaleString('en-US') : x >= 10 ? x.toFixed(1) : x.toFixed(2)}×`;

/**
 * @param {object} o
 * @param {'countdown'|'live'|'crashed'|'cashed'} o.state
 * @param {number} o.speed     growth rate k in multiplier = e^(k·seconds)
 * @param {number} o.elapsed   seconds since launch (0 during countdown)
 * @param {number} o.mult      multiplier to show
 * @param {number} [o.count]   countdown number
 * @param {number} [o.crashAt] where it crashed (for the cashed-out caption)
 * @param {number[]} [o.recent] recent crash points, newest first
 * @returns {Buffer|null} PNG, or null if charts are unavailable
 */
export function renderCrash(o) {
  const c = drawCrash(o);
  return c ? c.toBuffer('image/png') : null;
}

/** The same picture as renderCrash, as a canvas (for building GIF frames). */
export function drawCrash({ state, speed, elapsed, mult, count, crashAt, recent = [] }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');

  ctx.fillStyle = THEME.bg;
  ctx.fillRect(0, 0, W, H);

  // Recent crash pills (top left).
  ctx.font = '600 14px CrashSemi';
  ctx.textBaseline = 'middle';
  let px = 26;
  for (const r of recent.slice(0, 6)) {
    const label = fmtX(r);
    const tw = ctx.measureText(label).width;
    roundRect(ctx, px, 28, tw + 26, 30, 15);
    ctx.fillStyle = THEME.pill;
    ctx.fill();
    ctx.fillStyle = r >= 2 ? THEME.pillHigh : THEME.pillText;
    ctx.fillText(label, px + 13, 43);
    px += tw + 26 + 10;
  }

  // Axes: at least 0–10 s and 1.0–2.4×, growing with the curve so it always fits (like the screenshot).
  const x0 = PAD.left;
  const x1 = W - PAD.right;
  const y0 = H - PAD.bottom; // 1.0× line
  const y1 = PAD.top;
  const tMax = Math.max(10, elapsed * 1.0);
  const mMax = Math.max(2.4, 1 + (mult - 1) * 1.3);
  const X = (t) => x0 + (t / tMax) * (x1 - x0);
  const Y = (m) => y0 - ((m - 1) / (mMax - 1)) * (y0 - y1);

  // Horizontal grid + × labels (6 rows, like 1.0× 1.3× 1.6× 1.8× 2.1× 2.4×).
  ctx.font = '12px CrashMono';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (let n = 0; n <= 5; n++) {
    const m = 1 + ((mMax - 1) * n) / 5;
    const y = Y(m);
    ctx.strokeStyle = THEME.grid;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
    ctx.fillStyle = THEME.axis;
    ctx.fillText(`${m >= 10 ? Math.round(m) : m.toFixed(1)}×`, x0 - 8, y);
  }
  // Seconds labels along the bottom.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let n = 0; n <= 6; n++) {
    const t = (tMax * n) / 6;
    ctx.fillStyle = THEME.axis;
    ctx.fillText(`${Math.round(t)}s`, X(t), y0 + 28);
  }

  const color = state === 'crashed' ? THEME.lose : state === 'cashed' ? THEME.win : THEME.text;
  const fill = state === 'crashed' ? THEME.loseFill : state === 'cashed' ? THEME.winFill : THEME.fill;

  // Curve m = e^(k·t) from launch to now, with the area under it filled.
  if (state !== 'countdown' && elapsed > 0) {
    const steps = 80;
    const pts = [];
    for (let s = 0; s <= steps; s++) {
      const t = (elapsed * s) / steps;
      pts.push([X(t), Y(Math.min(Math.exp(speed * t), mult))]);
    }
    ctx.beginPath();
    ctx.moveTo(pts[0][0], y0);
    for (const [x, y] of pts) ctx.lineTo(x, y);
    ctx.lineTo(pts[pts.length - 1][0], y0);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.strokeStyle = state === 'live' ? THEME.base : fill;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], y0);
    ctx.lineTo(pts[pts.length - 1][0], y0);
    ctx.stroke();

    ctx.strokeStyle = state === 'live' ? THEME.line : color;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();

    const [tx, ty] = pts[pts.length - 1];
    ctx.fillStyle = state === 'live' ? THEME.line : color;
    ctx.beginPath();
    ctx.arc(tx, ty, 7, 0, Math.PI * 2);
    ctx.fill();
  }

  // Big number in the middle of the plot.
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2 + 8;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 18;
  if (state === 'countdown') {
    ctx.fillStyle = THEME.sub;
    ctx.font = '600 22px CrashSemi';
    ctx.fillText('Launching in', cx, cy - 46);
    ctx.fillStyle = THEME.text;
    ctx.font = '800 64px CrashBold';
    ctx.fillText(`${count}`, cx, cy + 6);
  } else {
    ctx.fillStyle = color;
    ctx.font = '800 64px CrashBold';
    ctx.fillText(fmtX(mult), cx, cy);
    if (state !== 'live') {
      ctx.font = '600 20px CrashSemi';
      ctx.fillStyle = color;
      ctx.fillText(state === 'crashed' ? 'Crashed' : `Cashed out · crashed at ${fmtX(crashAt)}`, cx, cy + 50);
    }
  }
  ctx.shadowBlur = 0;

  return c;
}

// ── Live "video": a short GIF of the next few seconds of the climb ──
import { makePalette, encodeGif } from './gif.js';
const GW = 640, GH = Math.round((H * 640) / W); // GIF size (smaller than the PNG so it uploads fast)
let palette = null;
/**
 * A GIF clip of the live chart from second `from` to second `to` (at `fps`), never past `stopAt` seconds
 * (the crash), so the clip can't show the crash before it happens.
 */
export function renderCrashClip({ speed, from, to, stopAt, recent = [], fps = 12 }) {
  if (!canvas) return null;
  const small = canvas.createCanvas(GW, GH);
  const g = small.getContext('2d');
  const multAt = (t) => Math.floor(Math.exp(speed * t) * 100) / 100;
  const grab = (t) => {
    g.drawImage(drawCrash({ state: 'live', speed, elapsed: t, mult: multAt(t), recent }), 0, 0, GW, GH);
    return g.getImageData(0, 0, GW, GH).data;
  };
  if (!palette) palette = makePalette(grab(Math.min(4, to))); // colours of a live frame, built once
  const frames = [];
  const end = Math.min(to, stopAt);
  for (let t = from; t <= end + 1e-9; t += 1 / fps) frames.push(new Uint8ClampedArray(grab(t)));
  if (!frames.length) frames.push(new Uint8ClampedArray(grab(Math.min(from, stopAt))));
  return encodeGif(GW, GH, frames, 1000 / fps, palette);
}
