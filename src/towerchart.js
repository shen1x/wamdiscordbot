// Draws Tower: a stone wall with glowing green cracks and a dragon head on top, the dollar value of each level
// down the left, and the tile grid. The row you're on glows green; picked tiles show an egg; when the round ends
// every safe tile shows an egg and every trap shows a skull on red.

import { canvas, roundRect } from './canvas.js';

const C = {
  bg: '#0f1923',
  frame: '#5b6b80',
  inner: '#0f1923',
  tile: '#213743',
  tileEdge: '#4a5d70',
  active: '#1fa64a',
  bomb: '#b91c1c',
  label: '#8a97a8',
  labelNow: '#facc15',
  stone: '#6f8299',
  stoneDark: '#56677c',
  crack: '#3b4a5d',
  glow: '#18f0a0',
};
const ROW_H = 62;
const TOP = 120;    // where the grid starts (below the wall)
const W = 700;

function drawEgg(ctx, cx, cy, s = 1, dim = false) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = dim ? 0.8 : 1;
  ctx.beginPath();
  ctx.ellipse(0, 0, 15 * s, 20 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#f6a14b';
  ctx.fill();
  ctx.lineWidth = 2 * s;
  ctx.strokeStyle = '#c96f1c';
  ctx.stroke();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = '#3b4a9a';
  for (const [x, y, rx, ry] of [[-7, -8, 6, 5], [6, -2, 7, 6], [-5, 9, 7, 5], [8, 12, 4, 4], [2, -15, 4, 3]]) {
    ctx.beginPath();
    ctx.ellipse(x * s, y * s, rx * s, ry * s, 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.restore();
}

function drawSkull(ctx, cx, cy, s = 1) {
  ctx.save();
  ctx.translate(cx, cy - 4 * s);
  ctx.fillStyle = '#f3efe6';
  ctx.beginPath();
  ctx.arc(0, -2 * s, 17 * s, Math.PI, 0);
  ctx.lineTo(17 * s, 6 * s);
  ctx.lineTo(9 * s, 12 * s);
  ctx.lineTo(9 * s, 18 * s);
  ctx.lineTo(-9 * s, 18 * s);
  ctx.lineTo(-9 * s, 12 * s);
  ctx.lineTo(-17 * s, 6 * s);
  ctx.closePath();
  ctx.fill();
  // eyes
  ctx.fillStyle = '#1a0b0b';
  for (const dx of [-7, 7]) {
    ctx.beginPath();
    ctx.ellipse(dx * s, 1 * s, 5.5 * s, 5 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#ef4444';
  for (const dx of [-7, 7]) {
    ctx.beginPath();
    ctx.arc(dx * s, 1.5 * s, 1.6 * s, 0, Math.PI * 2);
    ctx.fill();
  }
  // nose + teeth
  ctx.fillStyle = '#1a0b0b';
  ctx.beginPath();
  ctx.moveTo(0, 6 * s); ctx.lineTo(-2.5 * s, 10 * s); ctx.lineTo(2.5 * s, 10 * s);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#8c8577';
  ctx.lineWidth = 1.2 * s;
  for (const dx of [-4.5, 0, 4.5]) {
    ctx.beginPath();
    ctx.moveTo(dx * s, 13 * s);
    ctx.lineTo(dx * s, 18 * s);
    ctx.stroke();
  }
  // crack
  ctx.strokeStyle = '#b8b2a6';
  ctx.beginPath();
  ctx.moveTo(-3 * s, -18 * s); ctx.lineTo(1 * s, -12 * s); ctx.lineTo(-2 * s, -8 * s);
  ctx.stroke();
  ctx.restore();
}

function drawWall(ctx, x, w) {
  // stones
  const stones = [[0, 26, 70, 46], [70, 20, 78, 52], [148, 32, 74, 40], [222, 26, 66, 46], [288, 30, 64, 42], [352, 32, 70, 40], [422, 28, 74, 44], [496, 32, 70, 40], [566, 30, w - 566, 42]];
  for (const [sx, sy, sw, sh] of stones) {
    if (sx >= w) break;
    roundRect(ctx, x + sx + 2, sy + 8, Math.min(sw, w - sx) - 4, sh, 6);
    ctx.fillStyle = C.stone;
    ctx.fill();
  }
  roundRect(ctx, x, 62, w, 46, 4);
  ctx.fillStyle = C.stoneDark;
  ctx.fill();
  // seams + dark cracks
  ctx.strokeStyle = C.crack;
  ctx.lineWidth = 2;
  for (let sx = 70; sx < w; sx += 78) {
    ctx.beginPath();
    ctx.moveTo(x + sx, 62);
    ctx.lineTo(x + sx, 108);
    ctx.stroke();
  }
  // glowing cracks
  ctx.save();
  ctx.strokeStyle = C.glow;
  ctx.shadowColor = C.glow;
  ctx.shadowBlur = 8;
  ctx.lineWidth = 2;
  for (const pts of [[[72, 40], [90, 52], [110, 58], [122, 70]], [[180, 38], [182, 60], [176, 74]], [[400, 40], [404, 58], [420, 62]], [[450, 34], [470, 46], [474, 60]], [[540, 54], [560, 44], [w - 12, 40]]]) {
    if (pts[0][0] > w) continue;
    ctx.beginPath();
    pts.forEach(([px, py], k) => (k ? ctx.lineTo(x + Math.min(px, w), py) : ctx.moveTo(x + Math.min(px, w), py)));
    ctx.stroke();
  }
  ctx.restore();
}

function drawDragon(ctx, cx) {
  ctx.save();
  ctx.translate(cx, 64);
  // horns
  ctx.fillStyle = '#8a9bb2';
  for (const d of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(d * 14, -30);
    ctx.lineTo(d * 34, -50);
    ctx.lineTo(d * 24, -22);
    ctx.closePath();
    ctx.fill();
  }
  // crest
  ctx.beginPath();
  ctx.moveTo(-6, -40); ctx.lineTo(0, -56); ctx.lineTo(6, -40);
  ctx.closePath();
  ctx.fill();
  // head
  ctx.fillStyle = '#6f8299';
  ctx.beginPath();
  ctx.moveTo(-30, -34);
  ctx.quadraticCurveTo(0, -50, 30, -34);
  ctx.lineTo(26, 4);
  ctx.lineTo(14, 30);
  ctx.lineTo(0, 40);
  ctx.lineTo(-14, 30);
  ctx.lineTo(-26, 4);
  ctx.closePath();
  ctx.fill();
  // cheek spikes
  ctx.fillStyle = '#56677c';
  for (const d of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(d * 26, -6); ctx.lineTo(d * 40, 2); ctx.lineTo(d * 24, 10);
    ctx.closePath();
    ctx.fill();
  }
  // glowing eyes
  ctx.save();
  ctx.fillStyle = C.glow;
  ctx.shadowColor = C.glow;
  ctx.shadowBlur = 12;
  for (const d of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(d * 8, -14); ctx.lineTo(d * 20, -20); ctx.lineTo(d * 18, -10);
    ctx.closePath();
    ctx.fill();
  }
  // mouth glow
  ctx.beginPath();
  ctx.ellipse(0, 24, 7, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // snout + teeth
  ctx.fillStyle = '#56677c';
  ctx.beginPath();
  ctx.moveTo(-10, 8); ctx.lineTo(10, 8); ctx.lineTo(6, 16); ctx.lineTo(-6, 16);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e5e7eb';
  for (const dx of [-8, 8]) {
    ctx.beginPath();
    ctx.moveTo(dx, 18); ctx.lineTo(dx + (dx < 0 ? 4 : -4), 18); ctx.lineTo(dx + (dx < 0 ? 2 : -2), 26);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * @param {object} o
 * @param {number} o.tiles            tiles per level
 * @param {string[]} o.values         dollar label per level, bottom (level 1) first
 * @param {number[]} o.picks          tile picked on each cleared level
 * @param {Set<number>[]} o.layout    safe tiles per level
 * @param {boolean} o.reveal          round over: show every egg and skull
 * @param {number} [o.failedAt]       level where a trap was hit (-1 if none)
 * @param {number} [o.failedPick]
 * @returns {Buffer|null}
 */
export function renderTower({ tiles, values, picks, layout, reveal, failedAt = -1, failedPick = -1 }) {
  if (!canvas) return null;
  const levels = values.length;
  const H = TOP + levels * ROW_H + 30;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  // frame
  const fx = 38;
  const fw = W - 76;
  roundRect(ctx, fx, 40, fw, H - 52, 12);
  ctx.fillStyle = C.frame;
  ctx.fill();
  roundRect(ctx, fx + 8, 104, fw - 16, H - 52 - 72, 4);
  ctx.fillStyle = C.inner;
  ctx.fill();
  drawWall(ctx, fx, fw);
  drawDragon(ctx, W / 2);

  // grid
  const labelW = 98;
  const gx = fx + 8 + labelW;
  const gw = fw - 16 - labelW - 18;
  const gap = 9;
  const tw = (gw - gap * (tiles - 1)) / tiles;
  const current = picks.length;
  for (let lvl = 0; lvl < levels; lvl++) {
    const y = TOP + (levels - 1 - lvl) * ROW_H + 6;
    const th = ROW_H - 9;
    const isNow = !reveal && lvl === current;
    // label
    ctx.font = '600 14px CrashMono';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isNow ? C.labelNow : C.label;
    ctx.fillText(values[lvl], gx - 16, y + th / 2);

    for (let t = 0; t < tiles; t++) {
      const x = gx + t * (tw + gap);
      const safe = layout[lvl].has(t);
      const picked = picks[lvl] === t;
      const boom = lvl === failedAt && t === failedPick;
      const showAll = reveal; // end of round: show every tile
      let fill = C.tile;
      let edge = null;
      if (isNow) fill = C.active;
      if (showAll && !safe) fill = C.bomb;
      if (!showAll && picked) { fill = '#1a2c38'; edge = C.tileEdge; }
      if (showAll && safe) { fill = C.inner; edge = C.tileEdge; }
      roundRect(ctx, x, y, tw, th, 8);
      ctx.fillStyle = fill;
      ctx.fill();
      if (edge || picked) {
        ctx.lineWidth = picked ? 2.5 : 1.5;
        ctx.strokeStyle = picked ? '#9fb3c8' : edge;
        ctx.stroke();
      }
      const cx = x + tw / 2;
      const cy = y + th / 2;
      if (showAll && !safe) drawSkull(ctx, cx, cy - (boom ? 0 : 0), boom ? 1.05 : 0.95);
      else if (picked || (showAll && safe)) drawEgg(ctx, cx, cy, 1, showAll && !picked);
    }
  }
  return c.toBuffer('image/png');
}
