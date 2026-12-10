// Draws Chicken Road: a dark road with dashed lanes, a sidewalk with a crosswalk on the left, a manhole and a
// multiplier pill per lane, top-down cars driving down the lanes, and the chicken on the lane it has reached.
// Shows 4 lanes at a time and scrolls along as the chicken crosses.

import { canvas, roundRect } from './canvas.js';

const W = 880;
const H = 640;
const PANEL = { x: 28, y: 50, w: 820, h: 594 - 50 };
const SIDEWALK_W = 175;
const LANE_W = 176;
const ROW_Y = 345;   // chicken row
const HOLE_Y = 395;  // manhole centre
const PILL_Y = 451;  // multiplier pill centre
const CAR_COLORS = ['#0b8a1a', '#6d28d9', '#c0262d', '#d4a514', '#1d6fd8', '#e0e0e0'];

const C = {
  bg: '#141b24',
  road: '#1c2533',
  edge: '#2a3546',
  dash: '#6b7a90',
  slab: '#1f2f3d',
  slabDark: '#172331',
  hole: '#16202c',
  holeRim: '#22303f',
  pill: '#2c3644',
  pillText: '#ffffff',
  passed: '#14532d',
  passedText: '#4ade80',
  current: '#ffffff',
  currentText: '#0f1923',
  lose: '#ef4444',
  win: '#22c55e',
};

// Small seeded random so a frame's traffic is stable for a given seed.
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function drawCar(ctx, cx, cy, color, scale = 1) {
  const w = 54 * scale;
  const h = 96 * scale;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  roundRect(ctx, -w / 2, -h / 2, w, h, 12 * scale);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.translate(cx, cy);
  // mirrors
  ctx.fillStyle = color;
  ctx.fillRect(-w / 2 - 4 * scale, -h * 0.1, 5 * scale, 7 * scale);
  ctx.fillRect(w / 2 - 1 * scale, -h * 0.1, 5 * scale, 7 * scale);
  // rear window (top) and roof
  roundRect(ctx, -w * 0.36, -h * 0.42, w * 0.72, h * 0.16, 5 * scale);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fill();
  roundRect(ctx, -w * 0.38, -h * 0.24, w * 0.76, h * 0.3, 6 * scale);
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fill();
  // windscreen (bottom = front, cars drive down)
  ctx.beginPath();
  ctx.moveTo(-w * 0.38, h * 0.06);
  ctx.quadraticCurveTo(0, -h * 0.02, w * 0.38, h * 0.06);
  ctx.lineTo(w * 0.33, h * 0.2);
  ctx.quadraticCurveTo(0, h * 0.16, -w * 0.33, h * 0.2);
  ctx.closePath();
  ctx.fillStyle = '#e9dfe6';
  ctx.fill();
  // bonnet + headlights + plate
  roundRect(ctx, -w * 0.42, h * 0.24, w * 0.84, h * 0.2, 6 * scale);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fill();
  ctx.fillStyle = '#fff7d6';
  ctx.fillRect(-w * 0.4, h * 0.42, w * 0.18, 4 * scale);
  ctx.fillRect(w * 0.22, h * 0.42, w * 0.18, 4 * scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-w * 0.12, h * 0.36, w * 0.24, 6 * scale);
  ctx.restore();
}

function drawChicken(ctx, cx, cy, dead = false) {
  ctx.save();
  ctx.translate(cx, cy);
  // legs
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 3;
  for (const dx of [-8, 8]) {
    ctx.beginPath();
    ctx.moveTo(dx, 22);
    ctx.lineTo(dx, 38);
    ctx.moveTo(dx - 6, 40);
    ctx.lineTo(dx + 6, 40);
    ctx.stroke();
  }
  ctx.fillStyle = '#ffffff';
  // tail puffs
  for (const [x, y, r] of [[-34, -6, 11], [-30, 8, 10], [-36, 2, 9]]) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // body
  ctx.beginPath();
  ctx.ellipse(-6, 8, 30, 24, 0, 0, Math.PI * 2);
  ctx.fill();
  // head
  ctx.beginPath();
  ctx.arc(14, -16, 18, 0, Math.PI * 2);
  ctx.fill();
  // shading
  ctx.fillStyle = 'rgba(0,0,0,0.06)';
  ctx.beginPath();
  ctx.ellipse(-10, 18, 22, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  // comb
  ctx.fillStyle = '#e11d48';
  for (const [x, y, r] of [[8, -35, 6], [15, -37, 7], [22, -33, 6]]) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // beak
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.moveTo(30, -18);
  ctx.lineTo(40, -14);
  ctx.lineTo(30, -10);
  ctx.closePath();
  ctx.fill();
  // wattle
  ctx.fillStyle = '#e11d48';
  ctx.beginPath();
  ctx.ellipse(29, -4, 3, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  // eye
  if (dead) {
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(17, -23); ctx.lineTo(23, -17);
    ctx.moveTo(23, -23); ctx.lineTo(17, -17);
    ctx.stroke();
  } else {
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(20, -19, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function burst(ctx, cx, cy) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  for (let k = 0; k < 24; k++) {
    const r = k % 2 ? 34 : 62;
    const a = (k / 24) * Math.PI * 2;
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(239,68,68,0.85)';
  ctx.fill();
  ctx.restore();
}

/**
 * @param {object} o
 * @param {number[]} o.mults   multiplier for each lane (lane 1 = mults[0])
 * @param {number} o.pos       lanes crossed so far (0 = still on the sidewalk)
 * @param {'playing'|'hit'|'cashed'} o.state
 * @param {number} [o.seed]    changes the traffic between frames
 * @returns {Buffer|null}
 */
export function renderChicken({ mults, pos, state, seed = 1 }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  roundRect(ctx, PANEL.x, PANEL.y, PANEL.w, PANEL.h, 14);
  ctx.fillStyle = C.road;
  ctx.fill();
  ctx.strokeStyle = C.edge;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.save();
  roundRect(ctx, PANEL.x, PANEL.y, PANEL.w, PANEL.h, 14);
  ctx.clip();

  // Which lanes are on screen: the chicken stays in the 1st or 2nd slot as it crosses.
  const first = Math.max(0, Math.min(pos - 1, mults.length - 4)); // lane index (0-based) in the first slot
  const showSidewalk = first === 0;
  const laneX0 = PANEL.x + (showSidewalk ? SIDEWALK_W : 0);
  const laneCenter = (lane) => laneX0 + (lane - first) * LANE_W + LANE_W / 2; // lane is 0-based

  // Sidewalk with slabs + crosswalk
  if (showSidewalk) {
    for (let y = PANEL.y - 10; y < PANEL.y + PANEL.h; y += 105) {
      roundRect(ctx, PANEL.x + 133, y, 30, 94, 3);
      ctx.fillStyle = C.slab;
      ctx.fill();
    }
    for (let k = 0; k < 5; k++) {
      roundRect(ctx, PANEL.x + 14 + k * 31, ROW_Y + 22, 25, 66, 3);
      ctx.fillStyle = C.slab;
      ctx.fill();
    }
  }

  // Dashed lane lines
  ctx.strokeStyle = C.dash;
  ctx.lineWidth = 2.5;
  ctx.setLineDash([18, 18]);
  for (let k = 0; k <= 5; k++) {
    const x = laneX0 + k * LANE_W;
    if (x <= PANEL.x + 4 || x >= PANEL.x + PANEL.w) continue;
    ctx.beginPath();
    ctx.moveTo(x, PANEL.y);
    ctx.lineTo(x, PANEL.y + PANEL.h);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Manholes + multiplier pills
  for (let lane = first; lane < Math.min(mults.length, first + 5); lane++) {
    const x = laneCenter(lane);
    if (x - LANE_W / 2 > PANEL.x + PANEL.w) break;
    ctx.beginPath();
    ctx.ellipse(x, HOLE_Y, 48, 26, 0, 0, Math.PI * 2);
    ctx.fillStyle = C.holeRim;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x, HOLE_Y, 38, 19, 0, 0, Math.PI * 2);
    ctx.fillStyle = C.hole;
    ctx.fill();
    ctx.strokeStyle = C.holeRim;
    ctx.lineWidth = 3;
    for (const dx of [-8, 0, 8]) {
      ctx.beginPath();
      ctx.moveTo(x + dx, HOLE_Y - 8);
      ctx.lineTo(x + dx, HOLE_Y + 8);
      ctx.stroke();
    }

    const label = `${mults[lane].toFixed(2).replace(/\.?0+$/, '')}x`;
    ctx.font = '800 15px CrashBold';
    const pw = Math.max(70, ctx.measureText(label).width + 30);
    const passed = lane < pos;
    const here = lane === pos - 1;
    let fill = C.pill;
    let text = C.pillText;
    if (passed) { fill = C.passed; text = C.passedText; }
    if (here && state === 'hit') { fill = C.lose; text = '#ffffff'; }
    else if (here && state === 'cashed') { fill = C.win; text = '#0f1923'; }
    else if (lane === pos && state === 'playing') { fill = C.current; text = C.currentText; }
    roundRect(ctx, x - pw / 2, PILL_Y - 20, pw, 40, 20);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.fillStyle = text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, PILL_Y + 1);
  }

  // Traffic: a few cars in lanes other than the chicken's (the crash car is drawn separately).
  const rand = rng(seed * 7919 + pos * 31);
  for (let lane = first; lane < first + 5; lane++) {
    if (lane === pos - 1 || lane >= mults.length) continue;
    if (rand() < 0.45) continue;
    // Above the chicken row, or below the multiplier pills, so labels are never covered.
    const top = [PANEL.y + 55, ROW_Y - 110];
    const bottom = [PILL_Y + 85, PANEL.y + PANEL.h - 55];
    const [a, b] = rand() < 0.65 ? top : bottom;
    const y = a + rand() * Math.max(0, b - a);
    drawCar(ctx, laneCenter(lane), y, CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)]);
  }

  // The chicken
  const chickX = pos === 0 ? PANEL.x + 90 : laneCenter(pos - 1);
  if (state === 'hit') {
    burst(ctx, chickX, ROW_Y + 10);
    drawChicken(ctx, chickX, ROW_Y, true);
    drawCar(ctx, chickX, ROW_Y - 40, CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)]);
  } else {
    drawChicken(ctx, chickX, ROW_Y);
  }
  ctx.restore();

  // Status line under the road
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 18px CrashBold';
  if (state === 'hit') { ctx.fillStyle = C.lose; ctx.fillText(`Hit on lane ${pos}`, W / 2, 25); }
  else if (state === 'cashed') { ctx.fillStyle = C.win; ctx.fillText(`Cashed out at ${pos ? mults[pos - 1] : 1}x`, W / 2, 25); }
  else { ctx.fillStyle = '#b1bad3'; ctx.font = '600 16px CrashSemi'; ctx.fillText(pos ? `Lane ${pos} of ${mults.length}` : 'Ready to cross', W / 2, 25); }

  return c.toBuffer('image/png');
}
