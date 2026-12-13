// Draws Limbo as a PNG, in the style of the casino screenshot: dark panel, a row of recent-result pills at the
// top (green for 2× and up), the rolled multiplier huge in the middle ("1.23X"), and once the round is over a
// glass card over the middle of the number: green with the target and payout on a win, red with 0.00× / $0.00
// on a loss. The number behind the card is blurred.
//
// Needs "@napi-rs/canvas" (already used for the other game pictures). Without it renderLimbo returns null and
// Limbo falls back to text.

import { canvas, roundRect } from './canvas.js';

const W = 820;
const H = 560;
const C = {
  page: '#0e151c',
  panel: '#141e27',
  border: '#26323d',
  pill: '#3a3a3c',
  pillText: '#ffffff',
  pillHigh: '#00e000',
  pillHighText: '#0a0a0a',
  text: '#ffffff',
  win: '#4ade80',
  winFill: 'rgba(20, 70, 45, 0.55)',
  winGlow: 'rgba(74, 222, 128, 0.45)',
  lose: '#e5737a',
  loseFill: 'rgba(80, 25, 32, 0.55)',
  loseGlow: 'rgba(229, 115, 122, 0.35)',
  sub: '#c2cad3',
};

const pillText = (x) => (x >= 1000 ? `${Math.round(x / 100) / 10}k` : x >= 100 ? Math.round(x).toString() : x.toFixed(2));
const bigText = (x) => `${x >= 100000 ? Math.round(x).toLocaleString('en-US') : x >= 100 ? Math.round(x).toString() : x.toFixed(2)}X`;

/**
 * @param {object} o
 * @param {number[]} o.recent      recent results, newest first (pills)
 * @param {number}   o.shown       the multiplier to draw big
 * @param {boolean}  [o.done]      true once the round is over: draws the result card
 * @param {boolean}  [o.win]
 * @param {number}   [o.target]    the player's target (shown on a win)
 * @param {string}   [o.payout]    payout as text, e.g. "$20.00"
 */
export function renderLimbo(o) {
  const c = drawLimbo(o);
  return c ? c.toBuffer('image/png') : null;
}

/** The same picture as renderLimbo, as a canvas (for GIF frames). */
export function drawLimbo({ recent = [], shown, done = false, win = false, target = 0, payout = '$0.00' }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = C.page; g.fillRect(0, 0, W, H);
  // panel
  roundRect(g, 8, 8, W - 16, H - 16, 14); g.fillStyle = C.panel; g.fill();
  g.strokeStyle = C.border; g.lineWidth = 1.5; g.stroke();

  // recent pills, newest on the left; the row is cut off at the right edge like the screenshot
  g.save();
  g.beginPath(); g.rect(30, 30, W - 70, 50); g.clip();
  g.font = '800 15px CrashBold'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let x = 40;
  for (const r of recent.slice(0, 14)) {
    const label = pillText(r);
    const w = Math.max(54, g.measureText(label).width + 26);
    roundRect(g, x, 38, w, 36, 18); g.fillStyle = r >= 2 ? C.pillHigh : C.pill; g.fill();
    g.fillStyle = r >= 2 ? C.pillHighText : C.pillText; g.fillText(label, x + w / 2, 57);
    x += w + 10;
  }
  g.restore();

  // the big number, on its own layer so the part under the card can be blurred
  const text = bigText(shown);
  const layer = canvas.createCanvas(W, H);
  const l = layer.getContext('2d');
  let size = 150;
  l.font = `800 ${size}px CrashBold`;
  while (l.measureText(text).width > W - 120 && size > 60) { size -= 6; l.font = `800 ${size}px CrashBold`; }
  l.fillStyle = C.text; l.textAlign = 'center'; l.textBaseline = 'middle';
  const cy = 330;
  l.fillText(text, W / 2, cy);
  g.drawImage(layer, 0, 0);

  if (done) {
    const bw = 200, bh = 130, bx = W / 2 - bw / 2, by = cy - bh / 2 + 4;
    // blurred copy of the number inside the card area
    g.save();
    roundRect(g, bx, by, bw, bh, 16); g.clip();
    g.fillStyle = C.panel; g.fillRect(bx, by, bw, bh);
    g.filter = 'blur(7px)';
    g.drawImage(layer, 0, 0);
    g.filter = 'none';
    g.fillStyle = win ? C.winFill : C.loseFill; g.fillRect(bx, by, bw, bh);
    g.restore();
    // glow + border
    g.save();
    g.shadowColor = win ? C.winGlow : C.loseGlow; g.shadowBlur = 28;
    roundRect(g, bx, by, bw, bh, 16); g.strokeStyle = win ? C.win : C.lose; g.lineWidth = 2; g.stroke();
    g.restore();
    // multiplier + payout
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '800 38px CrashBold'; g.fillStyle = win ? C.win : C.lose;
    g.fillText(win ? `${target >= 100 ? Math.round(target) : target.toFixed(2)}×` : '0.00×', W / 2, by + bh / 2 - 14);
    g.font = '600 17px CrashSemi'; g.fillStyle = C.sub;
    g.fillText(win ? payout : '$0.00', W / 2, by + bh / 2 + 28);
  }
  return c;
}

// ── Live "video": the roll as a GIF that counts up from 1.00X and lands on the result ──
import { makePalette, encodeGif } from './gif.js';
const GW = 640, GH = Math.round((H * 640) / W);
/** A GIF of the number climbing from 1.00X to `result` over about `ms` (eased: fast, then slowing to land),
 *  holding on the result for a moment. Plays once. Returns { gif, ms } (ms = how long it plays). */
export function renderLimboClip({ recent = [], result, ms = 1400, fps = 15 }) {
  if (!canvas) return null;
  const small = canvas.createCanvas(GW, GH);
  const g = small.getContext('2d');
  const grab = (x) => { g.drawImage(drawLimbo({ recent, shown: x }), 0, 0, GW, GH); return new Uint8ClampedArray(g.getImageData(0, 0, GW, GH).data); };
  const n = Math.max(6, Math.round((ms / 1000) * fps));
  const frames = [];
  const top = Math.log(Math.max(1.0001, result));
  for (let k = 0; k <= n; k++) {
    const t = k / n, ease = 1 - (1 - t) ** 3; // fast start, slow landing
    frames.push(grab(k === n ? result : Math.min(result, Math.floor(Math.exp(top * ease) * 100) / 100)));
  }
  for (let k = 0; k < Math.round(fps * 0.25); k++) frames.push(frames[frames.length - 1]); // hold on the result
  const palette = makePalette(frames[Math.floor(frames.length / 2)]);
  return { gif: encodeGif(GW, GH, frames, 1000 / fps, palette), ms: (frames.length * 1000) / fps };
}
