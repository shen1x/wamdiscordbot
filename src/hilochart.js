// Draws the hi-lo slider: recent-roll pills, a 0–100 scale, a red/green bar split at your target with a
// handle, the roll marker above the bar, and Multiplier / Roll Over (or Under) / Win Chance boxes.

import { canvas, roundRect } from './canvas.js';

const W = 806;
const H = 352;
const T = {
  bg: '#0f1923',
  panel: '#0f1b29',
  label: '#8ea2b5',
  scale: '#b1bad3',
  red: '#ef4444',
  green: '#00e701',
  handle: '#557086',
  handleEdge: '#7f97ab',
  handleLines: '#b1bad3',
  pill: '#1f2f3d',
  box: '#1a2c38',
  boxEdge: '#2f4553',
  text: '#ffffff',
  dark: '#0f1923',
};

/**
 * @param {object} o
 * @param {'over'|'under'} o.side
 * @param {number} o.target   0.01–99.99
 * @param {number} o.mult
 * @param {number} o.chance   percent
 * @param {number|null} o.roll  null while rolling
 * @param {boolean} [o.won]
 * @param {{roll:number, won:boolean}[]} [o.recent]  newest last
 * @returns {Buffer|null}
 */
export function renderHilo({ side, target, mult, chance, roll, won, recent = [] }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = T.bg;
  ctx.fillRect(0, 0, W, H);
  roundRect(ctx, 0, 0, W, H - 2, 0);
  ctx.fillStyle = T.panel;
  ctx.fill();

  // Recent rolls, newest on the right (green = win).
  ctx.font = '800 13px CrashBold';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  let rx = W - 38;
  for (const r of [...recent].reverse().slice(0, 5)) {
    const label = r.roll.toFixed(2);
    const w = ctx.measureText(label).width + 28;
    rx -= w;
    roundRect(ctx, rx, 52, w, 26, 13);
    ctx.fillStyle = r.won ? T.green : T.pill;
    ctx.fill();
    ctx.fillStyle = r.won ? T.dark : T.text;
    ctx.fillText(label, rx + w / 2, 65);
    rx -= 10;
  }

  // Scale + bar.
  const x0 = 32;
  const x1 = W - 46;
  const X = (v) => x0 + (v / 100) * (x1 - x0);
  const barY = 157;
  const barH = 22;
  ctx.font = '600 13px CrashSemi';
  ctx.fillStyle = T.label;
  for (const v of [0, 25, 50, 75, 100]) ctx.fillText(String(v), v === 0 ? X(0) + 8 : v === 100 ? X(100) - 15 : X(v), 120);

  const lose = T.red;
  const win = T.green;
  const split = X(target);
  // Left part then right part; over = red|green, under = green|red.
  roundRect(ctx, x0, barY, x1 - x0, barH, barH / 2);
  ctx.save();
  ctx.clip();
  ctx.fillStyle = side === 'over' ? lose : win;
  ctx.fillRect(x0, barY, split - x0, barH);
  ctx.fillStyle = side === 'over' ? win : lose;
  ctx.fillRect(split, barY, x1 - split, barH);
  ctx.restore();

  // Handle at the target.
  const hw = 34;
  const hh = 34;
  roundRect(ctx, split - hw / 2, barY + barH / 2 - hh / 2, hw, hh, 6);
  ctx.fillStyle = T.handle;
  ctx.fill();
  ctx.strokeStyle = T.handleEdge;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.strokeStyle = T.handleLines;
  ctx.lineWidth = 2;
  for (const dx of [-5, 0, 5]) {
    ctx.beginPath();
    ctx.moveTo(split + dx, barY + barH / 2 - 8);
    ctx.lineTo(split + dx, barY + barH / 2 + 8);
    ctx.stroke();
  }

  // Roll marker above the bar.
  if (roll != null) {
    const mx = Math.min(Math.max(X(roll), x0 + 26), x1 - 26);
    const label = roll.toFixed(2);
    ctx.font = '800 13px CrashBold';
    const w = ctx.measureText(label).width + 20;
    const color = won ? T.green : T.red;
    roundRect(ctx, mx - w / 2, 108, w, 26, 4);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillRect(mx - 1.5, 134, 3, 9);
    ctx.fillStyle = won ? T.dark : T.text;
    ctx.fillText(label, mx, 121);
  }

  // Bottom boxes.
  const boxes = [
    { label: 'Multiplier', value: mult.toFixed(4), unit: '×' },
    { label: side === 'over' ? 'Roll Over' : 'Roll Under', value: target.toFixed(2), unit: '↻' },
    { label: 'Win Chance', value: chance.toFixed(4), unit: '%' },
  ];
  const gap = 10;
  const bw = (W - 22 * 2 - gap * 2) / 3;
  boxes.forEach((b, n) => {
    const bx = 22 + n * (bw + gap);
    ctx.textAlign = 'left';
    ctx.font = '600 13px CrashSemi';
    ctx.fillStyle = T.label;
    ctx.fillText(b.label, bx, 230);
    roundRect(ctx, bx, 243, bw, 45, 6);
    ctx.fillStyle = T.box;
    ctx.fill();
    ctx.strokeStyle = T.boxEdge;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.font = '600 16px CrashSemi';
    ctx.fillStyle = T.text;
    ctx.fillText(b.value, bx + 14, 266);
    ctx.textAlign = 'right';
    ctx.fillStyle = T.label;
    ctx.font = '600 15px CrashSemi';
    ctx.fillText(b.unit, bx + bw - 14, 266);
  });

  return c.toBuffer('image/png');
}
