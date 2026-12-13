// Draws the Plinko board as a picture: dark navy background, white pegs in a widening triangle,
// a red ball, and a row of coloured multiplier boxes (red edges → orange → grey middle).

import { canvas, roundRect } from './canvas.js';

const BG = '#0f1923';
const PEG = '#ffffff';
const BALL = '#ff1f1f';

// Box colour by position, like Stake's board: red at the edges, through orange, to yellow in the middle (no grey).
const BOX_STOPS = [[255, 0, 63], [255, 80, 40], [255, 140, 20], [255, 192, 0]];
function boxColor(i, n) {
  const d = Math.abs(i - (n - 1) / 2) / ((n - 1) / 2); // 0 = middle, 1 = edge
  const t = (1 - d) * (BOX_STOPS.length - 1), k = Math.min(BOX_STOPS.length - 2, Math.floor(t)), f = t - k;
  const c = BOX_STOPS[k].map((v, j) => Math.round(v + (BOX_STOPS[k + 1][j] - v) * f));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
const shade = (hex, amt) => {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(c + amt * 255)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};
const label = (m) => String(+m.toFixed(2));

/**
 * @param {object} o
 * @param {number[]} o.table   multipliers, one per bucket (rows + 1)
 * @param {number}  o.rows     peg rows
 * @param {number|null} o.depth  how many rows the ball has fallen (null = no ball)
 * @param {number}  o.rights   right bounces so far (ball x position)
 * @param {number|null} o.landed  bucket the ball landed in (highlighted)
 */
export function renderPlinko(o) {
  const c = drawPlinko(o);
  return c ? c.toBuffer('image/png') : null;
}

/** Board geometry for a given number of rows (shared by the picture and the clip). */
function geom(rows, n) {
  const dx = Math.min(64, 760 / (rows + 2));
  const dy = dx;
  const W = Math.round(dx * (rows + 2) + 60);
  const top = 40;
  const H = Math.round(top + dy * (rows - 1) + 26 + 46 + 30);
  const pegR = Math.max(5, dx * 0.12);
  const ballR = Math.max(8, dx * 0.16);
  const boxY = top + (rows - 1) * dy + 26;
  return { dx, dy, W, H, top, pegR, ballR, boxY, cx: W / 2 };
}

/** Same picture as a canvas. `ball` ({x, y}) places the ball anywhere (for the clip frames). */
export function drawPlinko({ table, rows, depth = null, rights = 0, landed = null, ball = null, balls = null, landedSet = null }) {
  if (!canvas) return null;
  const n = table.length;              // buckets
  const dx = Math.min(64, 760 / (rows + 2));
  const dy = dx;
  const W = Math.round(dx * (rows + 2) + 60);
  const top = 40;
  const H = Math.round(top + dy * (rows - 1) + 26 + 46 + 30);
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  const cx = W / 2;

  // pegs: row r has r + 3 pegs
  const pegR = Math.max(5, dx * 0.12);
  for (let r = 0; r < rows; r++) {
    const count = r + 3;
    const y = top + r * dy;
    for (let k = 0; k < count; k++) {
      const x = cx + (k - (count - 1) / 2) * dx;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.arc(x, y + 1.5, pegR, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = PEG;
      ctx.beginPath(); ctx.arc(x, y, pegR, 0, Math.PI * 2); ctx.fill();
    }
  }

  // multiplier boxes under the last row
  const boxY = top + (rows - 1) * dy + 26;
  const bw = dx - 8, bh = 30;
  for (let i = 0; i < n; i++) {
    const x = cx + (i - (n - 1) / 2) * dx - bw / 2;
    const hit = i === landed || Boolean(landedSet?.has(i));
    const y = boxY + (hit ? 6 : 0);
    const col = boxColor(i, n);
    ctx.fillStyle = shade(col, -0.22);
    roundRect(ctx, x, y + 4, bw, bh, 5); ctx.fill();
    ctx.fillStyle = hit ? shade(col, 0.12) : col;
    roundRect(ctx, x, y, bw, bh, 5); ctx.fill();
    if (hit) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.5; roundRect(ctx, x - 1, y - 1, bw + 2, bh + 2, 6); ctx.stroke(); }
    ctx.fillStyle = '#111a22';
    ctx.font = `800 ${bw < 44 ? 12 : 14}px CrashBold`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label(table[i]), x + bw / 2, y + bh / 2 + 1);
  }

  for (const b of balls ?? (ball ? [ball] : [])) {
    const ballR = Math.max(8, dx * 0.16);
    ctx.save(); ctx.shadowColor = 'rgba(255,40,40,0.55)'; ctx.shadowBlur = 12; ctx.fillStyle = BALL;
    ctx.beginPath(); ctx.arc(b.x, b.y, ballR, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
  // the ball: just below/between pegs at its depth, or sitting in its bucket
  if (depth != null && !ball && !balls) {
    const ballR = Math.max(8, dx * 0.16);
    // At depth d (d bounces done) the ball sits on top of a peg in row d; past the last row it's in its bucket.
    const bx = cx + (rights - Math.min(depth, rows) / 2) * dx;
    const by = depth >= rows ? boxY - ballR - 3 : top + depth * dy - pegR - ballR - 1;
    ctx.save();
    ctx.shadowColor = 'rgba(255,40,40,0.55)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = BALL;
    ctx.beginPath(); ctx.arc(bx, by, ballR, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  return c;
}

// ── Live "video": one ball's whole fall as a GIF ──
import { makePalette, encodeGif } from './gif.js';
/**
 * A GIF of the ball hopping off each peg and falling row by row into its bucket. `rightsAt[d]` is how many
 * right bounces it has made after d rows (from the game's path). Plays once. Returns { gif, ms }.
 */
export function renderPlinkoClip({ table, rows, rightsAt, paths = null, gap = 0.22, fps = 20, scale = 0.72 }) {
  if (!canvas) return null;
  const all = paths ?? [rightsAt]; // one ball, or several dropped one after another (`gap` seconds apart)
  const G = geom(rows, table.length);
  const GW = Math.round(G.W * scale), GH = Math.round(G.H * scale);
  const small = canvas.createCanvas(GW, GH);
  const g = small.getContext('2d');
  // Every ball's position for each frame of its own fall.
  const track = (ra) => {
    const rest = (d) => ({
      x: G.cx + (ra[Math.min(d, rows)] - Math.min(d, rows) / 2) * G.dx,
      y: d >= rows ? G.boxY - G.ballR - 3 : G.top + d * G.dy - G.pegR - G.ballR - 1,
    });
    const pts = [{ x: G.cx, y: G.ballR + 2 }]; // dropped in from the top edge, above the first peg
    const per = (d) => Math.max(2, Math.round(fps * (d === 0 ? 0.22 : 0.17 - d * 0.004))); // a little faster as it falls
    for (let d = 0; d < rows; d++) {
      const a = d === 0 ? pts[0] : rest(d), b = rest(d + 1);
      const steps = per(d), hop = d === 0 ? 0 : G.dy * 0.28;
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t * t - hop * 4 * t * (1 - t) });
      }
    }
    return pts;
  };
  const tracks = all.map(track);
  const delay = Math.max(1, Math.round(gap * fps));
  const total = Math.max(...tracks.map((t, k) => k * delay + t.length));
  const frames = [], rects = [];
  let prev = null, prevPts = [], prevLanded = 0;
  const pad = G.ballR + 14; // ball + its glow
  for (let f = 0; f < total; f++) {
    const pts = [], landed = new Set();
    tracks.forEach((t, k) => {
      const i = f - k * delay;
      if (i < 0) return;
      pts.push(t[Math.min(i, t.length - 1)]);
      if (i >= t.length - 1) landed.add(all[k][rows]); // light up a bucket once a ball is in it
    });
    g.drawImage(drawPlinko({ table, rows, balls: pts, landedSet: all.length > 1 ? landed : null }), 0, 0, GW, GH);
    frames.push(new Uint8ClampedArray(g.getImageData(0, 0, GW, GH).data));
    if (all.length > 1) {
      // several balls: send just the box around every ball (now and last frame), plus the buckets when one lights up
      const box = [...pts, ...prevPts];
      let x0 = Math.min(...box.map((p) => p.x)) - pad, x1 = Math.max(...box.map((p) => p.x)) + pad;
      let y0 = Math.min(...box.map((p) => p.y)) - pad, y1 = Math.max(...box.map((p) => p.y)) + pad;
      if (landed.size !== prevLanded) { x0 = 0; x1 = G.W; y1 = Math.max(y1, G.boxY + 46); }
      rects.push(f === 0 ? null : { x: x0 * scale, y: Math.max(0, y0) * scale, w: (x1 - x0) * scale, h: (y1 - Math.max(0, y0)) * scale });
      prevPts = pts; prevLanded = landed.size;
      continue;
    }
    const p = pts[0];
    const x0 = Math.min(p.x, prev?.x ?? p.x) - pad, x1 = Math.max(p.x, prev?.x ?? p.x) + pad;
    const y0 = Math.min(p.y, prev?.y ?? p.y) - pad, y1 = Math.max(p.y, prev?.y ?? p.y) + pad;
    rects.push(prev ? { x: x0 * scale, y: y0 * scale, w: (x1 - x0) * scale, h: (y1 - y0) * scale } : null);
    prev = p;
  }
  const palette = makePalette(frames[0]);
  return { gif: encodeGif(GW, GH, frames, 1000 / fps, palette, rects), ms: (frames.length * 1000) / fps };
}

/** The board after several balls: every ball sitting in its bucket, those buckets lit up. */
export function renderPlinkoMany({ table, rows, paths }) {
  if (!canvas) return null;
  const G = geom(rows, table.length);
  const count = new Map();
  const balls = paths.map((ra) => {
    const b = ra[rows]; const k = count.get(b) ?? 0; count.set(b, k + 1);
    return { x: G.cx + (b - rows / 2) * G.dx + (k % 3 - 1) * G.ballR * 0.9, y: G.boxY - G.ballR - 3 - Math.floor(k / 3) * G.ballR * 1.6 };
  });
  return drawPlinko({ table, rows, balls, landedSet: new Set(paths.map((ra) => ra[rows])) }).toBuffer('image/png');
}
