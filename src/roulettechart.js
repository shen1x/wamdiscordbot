// Draws roulette: the European wheel (numbers ring, red/black pockets, dark-red centre with a gold turret
// and the white ball) on top, and the betting table underneath with a chip on your bet and the winning
// number lit up.

import { canvas, roundRect } from './canvas.js';

const W = 807;
const H = 806;
export const WHEEL_ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const C = {
  page: '#111820',
  panel: '#1e2635',
  red: '#e02424',
  darkRed: '#7f1010',
  black: '#0d0d0d',
  pocketBlack: '#000000',
  green: '#15803d',
  cellBlack: '#1e2733',
  cellEdge: '#3a4553',
  outside: '#374151',
  text: '#ffffff',
  gold: '#d4a514',
  win: '#22c55e',
  lose: '#f87171',
};
const colorOf = (n) => (n === 0 ? C.green : RED.has(n) ? C.red : C.black);

// ───────────── Wheel ─────────────

function drawWheel(ctx, cx, cy, ballAngle, ballR = null) {
  const R1 = 160; // outer edge of the numbers
  const R2 = 128; // numbers → pockets
  const R3 = 100; // pockets → centre
  const n = WHEEL_ORDER.length;
  const size = (Math.PI * 2) / n;

  ctx.beginPath();
  ctx.arc(cx, cy, R1 + 3, 0, Math.PI * 2);
  ctx.fillStyle = '#111';
  ctx.fill();

  WHEEL_ORDER.forEach((num, k) => {
    const mid = -Math.PI / 2 + k * size;
    const a0 = mid - size / 2;
    const a1 = mid + size / 2;
    // number ring
    ctx.beginPath();
    ctx.arc(cx, cy, R1, a0, a1);
    ctx.arc(cx, cy, R2, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = colorOf(num);
    ctx.fill();
    // pocket ring (darker)
    ctx.beginPath();
    ctx.arc(cx, cy, R2, a0, a1);
    ctx.arc(cx, cy, R3, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = num === 0 ? '#0b4d24' : RED.has(num) ? C.darkRed : C.pocketBlack;
    ctx.fill();
    // number, reading outward
    ctx.save();
    ctx.translate(cx + Math.cos(mid) * (R1 + R2) / 2, cy + Math.sin(mid) * (R1 + R2) / 2);
    ctx.rotate(mid + Math.PI / 2);
    ctx.fillStyle = C.text;
    ctx.font = '700 14px CrashBold';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num), 0, 1);
    ctx.restore();
  });

  // silver rim around the centre
  ctx.beginPath();
  ctx.arc(cx, cy, R3, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#8b8f99';
  ctx.stroke();
  const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, R3);
  g.addColorStop(0, '#7a2a08');
  g.addColorStop(0.7, '#4a1305');
  g.addColorStop(1, '#2a0904');
  ctx.beginPath();
  ctx.arc(cx, cy, R3 - 2, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();

  // gold turret
  const gold = (x, y, r) => {
    const gg = ctx.createRadialGradient(x - r / 3, y - r / 3, 1, x, y, r);
    gg.addColorStop(0, '#fde68a');
    gg.addColorStop(0.5, '#d4a514');
    gg.addColorStop(1, '#7c5a05');
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = gg;
    ctx.fill();
  };
  ctx.fillStyle = '#b8901a';
  ctx.fillRect(cx - 55, cy - 5, 110, 10);
  gold(cx - 56, cy, 13);
  gold(cx + 56, cy, 13);
  gold(cx, cy, 24);

  // ball
  if (ballAngle != null) {
    const br = ballR ?? R2 - 14;
    const bx = cx + Math.cos(ballAngle) * br;
    const by = cy + Math.sin(ballAngle) * br;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.arc(bx, by, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  }
}

/** Angle of a number's pocket (for putting the ball there). */
export function pocketAngle(num) {
  const k = WHEEL_ORDER.indexOf(num);
  return -Math.PI / 2 + k * ((Math.PI * 2) / WHEEL_ORDER.length);
}

// ───────────── Table ─────────────

const OUTSIDE = [['low', '1 to 18'], ['even', 'Even'], ['red', 'Red'], ['black', 'Black'], ['odd', 'Odd'], ['high', '19 to 36']];
const DOZENS = ['1 to 12', '13 to 24', '25 to 36'];

function cell(ctx, x, y, w, h, fill, label, opts = {}) {
  roundRect(ctx, x, y, w, h, 4);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = C.cellEdge;
  ctx.lineWidth = 1;
  ctx.stroke();
  if (opts.win) {
    ctx.save();
    ctx.shadowColor = 'rgba(255,255,255,0.9)';
    ctx.shadowBlur = 14;
    roundRect(ctx, x - 1, y - 1, w + 2, h + 2, 5);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = C.text;
  ctx.font = `700 ${opts.size ?? 15}px CrashBold`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  if (opts.chip) chip(ctx, x + w - 12, y + 12);
}

function chip(ctx, x, y) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 5;
  ctx.beginPath();
  ctx.arc(x, y, 11, 0, Math.PI * 2);
  ctx.fillStyle = C.gold;
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = '#fff6cc';
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.arc(x, y, 8, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawTable(ctx, top, pick, result) {
  const x0 = 52;
  const zeroW = 53;
  const cw = 46;
  const ch = 44;
  const gap = 5;
  const nx = x0 + zeroW + 4;
  const isNum = /^\d+$/.test(String(pick));

  cell(ctx, x0, top, zeroW, ch * 3 + gap * 2, C.green, '0', { size: 18, chip: isNum && Number(pick) === 0, win: result === 0 });
  for (let col = 0; col < 12; col++) {
    for (let row = 0; row < 3; row++) {
      const num = col * 3 + (3 - row);
      const x = nx + col * (cw + gap);
      const y = top + row * (ch + gap);
      cell(ctx, x, y, cw, ch, RED.has(num) ? C.red : C.cellBlack, String(num), {
        chip: isNum && Number(pick) === num, win: result === num,
      });
    }
  }
  for (let row = 0; row < 3; row++) cell(ctx, nx + 12 * (cw + gap), top + row * (ch + gap), cw - 2, ch, C.outside, '2:1', { size: 13 });

  const dy = top + 3 * (ch + gap) + 3;
  DOZENS.forEach((label, k) => cell(ctx, nx + k * 4 * (cw + gap), dy, 4 * cw + 3 * gap, 50, C.outside, label));
  const oy = dy + 50 + gap + 3;
  OUTSIDE.forEach(([id, label], k) => {
    const fill = id === 'red' ? C.red : id === 'black' ? '#0f1620' : C.outside;
    cell(ctx, nx + k * 2 * (cw + gap), oy, 2 * cw + gap, 52, fill, label, { chip: pick === id });
  });
}

/**
 * @param {object} o
 * @param {string} o.pick          'red' | 'black' | 'odd' | 'even' | 'low' | 'high' | '0'..'36'
 * @param {number|null} o.result   null while spinning
 * @param {number|null} o.ballAngle
 * @param {{text:string, won:boolean}|null} o.outcome
 * @returns {Buffer|null}
 */
export function renderRoulette(o) {
  const c = drawRoulette(o);
  return c ? c.toBuffer('image/png') : null;
}

/** Same picture as a canvas. `wheelAngle` turns the wheel (the ball angle is where it is on screen);
 *  `ballR` is how far out the ball is (it starts on the outer track and drops into the pocket). */
export function drawRoulette({ pick, result, ballAngle, outcome, wheelAngle = 0, ballR = null }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = C.page;
  ctx.fillRect(0, 0, W, H);

  roundRect(ctx, 8, 8, W - 16, 438, 10);
  ctx.fillStyle = C.panel;
  ctx.fill();
  if (wheelAngle) {
    ctx.save(); ctx.translate(W / 2, 228); ctx.rotate(wheelAngle); ctx.translate(-W / 2, -228);
    drawWheel(ctx, W / 2, 228, ballAngle == null ? null : ballAngle - wheelAngle, ballR);
    ctx.restore();
  } else drawWheel(ctx, W / 2, 228, ballAngle, ballR);

  // Result badge (top left) once the ball has landed
  if (result != null) {
    ctx.beginPath();
    ctx.arc(58, 58, 28, 0, Math.PI * 2);
    ctx.fillStyle = colorOf(result);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = C.text;
    ctx.font = '800 22px CrashBold';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(result), 58, 59);
    if (outcome) {
      ctx.textAlign = 'left';
      ctx.fillStyle = outcome.won ? C.win : C.lose;
      ctx.font = '800 18px CrashBold';
      ctx.fillText(outcome.text, 98, 59);
    }
  }

  roundRect(ctx, 8, 474, W - 16, H - 482, 10);
  ctx.fillStyle = '#141b24';
  ctx.fill();
  roundRect(ctx, 26, 492, W - 52, H - 518, 10);
  ctx.fillStyle = C.panel;
  ctx.fill();
  drawTable(ctx, 518, String(pick), result);

  return c;
}

// ── Live "video": the spin as a GIF ──
import { makePalette, encodeGif } from './gif.js';
const GW = 560, GH = Math.round((H * 560) / W);
/**
 * A GIF of the wheel turning one way and the ball the other, slowing down, the ball dropping in and landing in
 * number `n`. Plays once. Returns { gif, ms, wheelEnd } (wheelEnd: the wheel's final turn, for the result picture).
 */
export function renderRouletteClip({ pick, n, ms = 3400, fps = 13, seed = Math.random() }) {
  if (!canvas) return null;
  const small = canvas.createCanvas(GW, GH);
  const g = small.getContext('2d');
  const TAU = Math.PI * 2;
  const wheelEnd = seed * TAU;                       // where the wheel stops
  const wheelStart = wheelEnd - TAU * 1.2;           // turns clockwise ~1.2 times
  const ballEnd = pocketAngle(n) + wheelEnd;         // on screen: the pocket, after the wheel's turn
  const ballStart = ballEnd + TAU * 3.4;             // ball runs the other way ~3.4 times
  const frames = [];
  const count = Math.round((ms / 1000) * fps);
  for (let k = 0; k <= count; k++) {
    const t = k / count;
    const ease = 1 - (1 - t) ** 3;                   // fast, then slowing down
    const drop = Math.max(0, Math.min(1, (t - 0.62) / 0.3)); // ball drops from the outer track into the pocket
    g.drawImage(drawRoulette({
      pick, result: null, outcome: null,
      wheelAngle: wheelStart + (wheelEnd - wheelStart) * (1 - (1 - t) ** 2),
      ballAngle: ballStart + (ballEnd - ballStart) * ease,
      ballR: 152 - drop * (152 - 114) + (drop > 0 && drop < 1 ? Math.sin(drop * Math.PI * 3) * 4 : 0), // a little bounce
    }), 0, 0, GW, GH);
    frames.push(new Uint8ClampedArray(g.getImageData(0, 0, GW, GH).data));
  }
  for (let k = 0; k < Math.round(fps * 0.3); k++) frames.push(frames[frames.length - 1]); // settle
  const palette = makePalette(frames[Math.floor(frames.length / 2)]);
  // only the wheel moves: after the first frame just that square is sent
  const sc = GW / W, r = 172;
  const rect = { x: Math.floor((W / 2 - r) * sc), y: Math.floor((228 - r) * sc), w: Math.ceil(2 * r * sc), h: Math.ceil(2 * r * sc) };
  return { gif: encodeGif(GW, GH, frames, 1000 / fps, palette, rect), ms: (frames.length * 1000) / fps, wheelEnd };
}
