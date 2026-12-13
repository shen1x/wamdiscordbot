// Draws Pump as a PNG, in the style of the casino screenshots: a dark panel, a pump at the bottom with a hose up
// to a red balloon that grows with every pump and shows the multiplier, and a row of multiplier pills along the
// bottom with the current step in red. When the balloon pops it bursts into pieces; when you cash out it turns green.
//
// Needs "@napi-rs/canvas" (already used for the other game pictures). Without it renderPump returns null.

import { canvas, roundRect } from './canvas.js';

const W = 950;
const H = 650;
const C = {
  page: '#0b1218',
  border: '#1f2a34',
  balloon: '#ef4444',
  balloonWin: '#22c55e',
  shine: 'rgba(255,255,255,0.32)',
  text: '#ffffff',
  pump: '#202a34',
  pumpBorder: '#2e3a46',
  pumpTop: '#2b3642',
  hole: '#0f161d',
  holeRing: '#3a4652',
  led: '#22c55e',
  hose: '#5a6876',
  pill: '#1c2731',
  pillBorder: '#2a3744',
  pillText: '#7d8a99',
  pillNow: '#ef4444',
  pillWin: '#22c55e',
};

const fmt = (x) => `${x >= 100 ? x.toFixed(2) : x.toFixed(2)}×`;

/** Egg-shaped balloon centred at (cx, cy), w wide. Returns the y of its knot (bottom). */
function balloonPath(g, cx, cy, w) {
  const h = w * 1.13;
  const top = cy - h * 0.52, bottom = cy + h * 0.48;
  g.beginPath();
  g.moveTo(cx, top);
  g.bezierCurveTo(cx + w * 0.42, top, cx + w * 0.52, cy - h * 0.12, cx + w * 0.5, cy + h * 0.06);
  g.bezierCurveTo(cx + w * 0.47, cy + h * 0.3, cx + w * 0.22, bottom, cx, bottom);
  g.bezierCurveTo(cx - w * 0.22, bottom, cx - w * 0.47, cy + h * 0.3, cx - w * 0.5, cy + h * 0.06);
  g.bezierCurveTo(cx - w * 0.52, cy - h * 0.12, cx - w * 0.42, top, cx, top);
  g.closePath();
  return bottom;
}

/**
 * @param {object} o
 * @param {number[]} o.mults   the whole ladder (index 0 = before any pump)
 * @param {number}   o.step    current index into mults
 * @param {'playing'|'popped'|'cashed'} [o.state]
 * @param {number}   [o.seed]  for the burst pieces
 */
export function renderPump({ mults, step, state = 'playing', seed = 1 }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');
  // background: soft teal glow in the middle, darker at the edges
  const bg = g.createRadialGradient(W / 2, H * 0.45, 40, W / 2, H * 0.45, W * 0.7);
  bg.addColorStop(0, '#10232a'); bg.addColorStop(1, '#0c1620');
  roundRect(g, 4, 4, W - 8, H - 8, 14); g.fillStyle = bg; g.fill();
  g.strokeStyle = C.border; g.lineWidth = 1.5; g.stroke();

  const cx = W / 2;
  // pump base, with three holes and a green light
  roundRect(g, cx - 122, 508, 244, 58, 29); g.fillStyle = C.pump; g.fill(); g.strokeStyle = C.pumpBorder; g.lineWidth = 1.5; g.stroke();
  for (const dx of [-56, -25, 6]) {
    g.beginPath(); g.arc(cx + dx, 537, 9, 0, Math.PI * 2); g.fillStyle = C.hole; g.fill(); g.strokeStyle = C.holeRing; g.lineWidth = 1.5; g.stroke();
  }
  g.beginPath(); g.arc(cx + 90, 537, 6, 0, Math.PI * 2); g.fillStyle = C.led; g.fill();
  // pump head and nozzle
  roundRect(g, cx - 22, 468, 44, 44, 5); g.fillStyle = C.pumpTop; g.fill();
  roundRect(g, cx - 5, 432, 10, 40, 4); g.fillStyle = C.pumpTop; g.fill();

  // balloon size grows with each pump
  const last = mults.length - 1;
  const w = 112 + (step / Math.max(1, last)) * 150;
  const knotY = 400;
  const cy = knotY - w * 1.13 * 0.48;
  // hose from the nozzle to the knot
  g.strokeStyle = C.hose; g.lineWidth = 2;
  g.beginPath(); g.moveTo(cx, 434); g.lineTo(cx, knotY + 8); g.stroke();

  const mult = mults[step];
  if (state === 'popped') {
    // burst: red pieces flying out from where the balloon was, and the knot left behind
    let s = seed >>> 0;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    g.fillStyle = C.balloon;
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2 + rnd() * 0.4;
      const d = w * (0.45 + rnd() * 0.35);
      const px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d * 0.9;
      const r = 6 + rnd() * 12;
      g.save(); g.translate(px, py); g.rotate(rnd() * 6.28);
      g.beginPath(); g.moveTo(-r, -r * 0.4); g.lineTo(r * 0.8, -r * 0.7); g.lineTo(r, r * 0.5); g.lineTo(-r * 0.5, r * 0.8); g.closePath(); g.fill();
      g.restore();
    }
    g.beginPath(); g.moveTo(cx - 8, knotY + 8); g.lineTo(cx + 8, knotY + 8); g.lineTo(cx, knotY - 4); g.closePath(); g.fill();
    g.save();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 8;
    g.font = '800 52px CrashBold'; g.fillStyle = C.balloon; g.fillText('POP!', cx, cy - 10);
    g.font = '800 26px CrashBold'; g.fillStyle = C.text; g.fillText('0.00×', cx, cy + 36);
    g.restore();
  } else {
    const color = state === 'cashed' ? C.balloonWin : C.balloon;
    // knot
    g.fillStyle = color;
    g.beginPath(); g.moveTo(cx - 7, knotY + 9); g.lineTo(cx + 7, knotY + 9); g.lineTo(cx, knotY - 4); g.closePath(); g.fill();
    balloonPath(g, cx, cy, w); g.fillStyle = color; g.fill();
    // shine
    g.save(); g.translate(cx + w * 0.22, cy - w * 0.3); g.rotate(-0.5);
    g.beginPath(); g.ellipse(0, 0, w * 0.12, w * 0.08, 0, 0, Math.PI * 2); g.fillStyle = C.shine; g.fill(); g.restore();
    // multiplier
    g.save();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 6; g.shadowOffsetY = 2;
    g.font = `800 ${Math.round(28 + w * 0.04)}px CrashBold`; g.fillStyle = C.text;
    g.fillText(fmt(mult), cx, cy + 4);
    g.restore();
  }

  // pills: a window of 16 steps around the current one
  const shown = 16;
  const from = Math.max(0, Math.min(step - 8, mults.length - shown));
  const pw = 53, gap = 3.2, total = shown * pw + (shown - 1) * gap, x0 = (W - total) / 2, py = 584;
  g.font = '800 13px CrashBold'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let k = 0; k < shown && from + k < mults.length; k++) {
    const i = from + k, x = x0 + k * (pw + gap);
    const now = i === step;
    roundRect(g, x, py, pw, 34, 6);
    g.fillStyle = now ? (state === 'cashed' ? C.pillWin : C.pillNow) : C.pill; g.fill();
    if (!now) { g.strokeStyle = C.pillBorder; g.lineWidth = 1; g.stroke(); }
    g.fillStyle = now ? C.text : C.pillText;
    g.fillText(fmt(mults[i]), x + pw / 2, py + 17);
  }
  return c.toBuffer('image/png');
}
