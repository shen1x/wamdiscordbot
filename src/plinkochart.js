// Draws the Plinko board as a picture: dark navy background, white pegs in a widening triangle,
// a red ball, and a row of coloured multiplier boxes (red edges → orange → grey middle).

import { canvas, roundRect } from './canvas.js';

const BG = '#0f1923';
const PEG = '#ffffff';
const BALL = '#ff1f1f';

// Box colour by multiplier: big payouts red, then orange, then greys.
const boxColor = (m) => (m >= 10 ? '#e05561' : m >= 2.5 ? '#e5b154' : m >= 1 ? '#aab6c1' : m >= 0.5 ? '#8a9bab' : '#6b7f92');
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
export function renderPlinko({ table, rows, depth = null, rights = 0, landed = null }) {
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
    const hit = i === landed;
    const y = boxY + (hit ? 6 : 0);
    const col = boxColor(table[i]);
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

  // the ball: just below/between pegs at its depth, or sitting in its bucket
  if (depth != null) {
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
  return c.toBuffer('image/png');
}
