// Draws the !ranks overview: one column per rank family (III on top, I at the bottom, each with what it takes),
// the single top ranks (Divine with Infinity under it, Celestial), and a "RANKS" section explaining how to climb.
// Uses the rank icons in assets/icons/rank_<name>.png. The picture only changes when the icons do, so it's cached.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvas } from './canvas.js';

const ICONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'icons');
const W = 1180;
const H = 640;

let cached = null;
/** Forget the cached picture (when the ranks change). */
export const clearRanksChart = () => { cached = null; };

const short = (usd) => (usd >= 1e9 ? `$${+(usd / 1e9).toFixed(2)}B` : usd >= 1e6 ? `$${+(usd / 1e6).toFixed(1)}m` : usd >= 1e3 ? `$${Math.round(usd / 1000)}k` : `$${+(+usd).toFixed(2)}`);

async function icon(name) {
  const file = path.join(ICONS, `rank_${name.toLowerCase().replace(/\s+/g, '')}.png`);
  if (!fs.existsSync(file)) return null;
  try { return await canvas.loadImage(file); } catch { return null; }
}

/**
 * @param {{name:string, emoji:string, color:number, won:number, wagered?:number}[]} ranks  lowest first
 * @param {string[]} rules  lines for the RANKS section
 * @returns {Promise<Buffer|null>}
 */
export async function renderRanks(ranks, rules) {
  if (!canvas) return null;
  if (cached) return cached;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');

  // Background: deep blue-purple with a purple haze along the bottom.
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#1f2a78');
  g.addColorStop(0.55, '#2d2486');
  g.addColorStop(1, '#4a2496');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  for (const [x, y, r, a] of [[200, 560, 260, 0.35], [600, 600, 320, 0.3], [1000, 560, 280, 0.35], [880, 420, 180, 0.15]]) {
    const h = ctx.createRadialGradient(x, y, 10, x, y, r);
    h.addColorStop(0, `rgba(160, 90, 255, ${a})`);
    h.addColorStop(1, 'rgba(160, 90, 255, 0)');
    ctx.fillStyle = h;
    ctx.fillRect(0, 0, W, H);
  }

  // Columns: tiered families (Bronze … Diamond) then the single top ranks.
  const families = [];
  for (const r of ranks) {
    const [name0, tier] = r.name.split(' ');
    const base = r.column ?? name0; // a rank with `column` is drawn under that rank (e.g. Infinity under Divine)
    let f = families.find((x) => x.base === base);
    if (!f) families.push((f = { base, tiers: [] }));
    f.tiers.push({ ...r, tier: tier ? Number(tier) : null });
  }
  const colW = (W - 40) / families.length;
  const roman = { 1: 'I', 2: 'II', 3: 'III' };
  const rowY = { 3: 118, 2: 238, 1: 348 }; // icon centres
  const size = { 3: 78, 2: 66, 1: 54 };

  for (let k = 0; k < families.length; k++) {
    const f = families[k];
    const cx = 20 + colW * k + colW / 2;
    if (k > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      ctx.fillRect(20 + colW * k, 18, 1.5, 420);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const stacked = f.tiers.length > 1 && f.tiers.every((t) => t.tier == null); // e.g. Divine with Infinity under it
    const list = f.tiers; // Divine on top, Infinity under it
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 17px CrashBold';
    ctx.fillText(f.base.toUpperCase(), cx, 36);

    for (const [j, t] of list.entries()) {
      const single = t.tier == null; // Divine / Infinity / Celestial
      // Single ranks line up with the top row; a rank stacked under another sits one row down.
      const y = stacked ? [rowY[3], rowY[2] + 6][j] ?? rowY[1] : single ? rowY[3] : rowY[t.tier];
      const s = stacked ? 84 : single ? 92 : size[t.tier];
      const img = await icon(t.name);
      const hex = `#${t.color.toString(16).padStart(6, '0')}`;
      if (img) {
        ctx.save();
        ctx.shadowColor = hex;
        ctx.shadowBlur = 18;
        ctx.drawImage(img, cx - s / 2, y - s / 2, s, s);
        ctx.restore();
      } else {
        ctx.font = `${Math.round(s * 0.7)}px CrashMono`;
        ctx.fillText(t.emoji, cx, y);
      }
      // numeral + requirement
      const label = stacked && j > 0 ? t.name.toUpperCase() : single ? '' : roman[t.tier];
      const req = t.won === 0 ? '1st duel' : `${short(t.won)} won`;
      ctx.font = '800 15px CrashBold';
      ctx.fillStyle = stacked && j > 0 ? '#ffffff' : hex; // a stacked rank's name is white, like the column headers
      if (label) ctx.fillText(label, cx, y + s / 2 + 14);
      ctx.font = '600 12px CrashSemi';
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillText(req, cx, y + s / 2 + (label ? 31 : 16));
      if (t.wagered) {
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.fillText(`or ${short(t.wagered)} wagered`, cx, y + s / 2 + (label ? 46 : 31));
      }
    }
  }

  // RANKS section
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 26px CrashBold';
  ctx.fillText('RANKS', 36, 478);
  let y = 516;
  for (const line of rules) {
    ctx.fillStyle = '#b9b3d6';
    ctx.fillRect(38, y - 6, 11, 11);
    // **bold** parts in light blue, like the screenshot's highlights
    let x = 62;
    for (const [i, part] of line.split('**').entries()) {
      ctx.font = '600 17px CrashSemi';
      ctx.fillStyle = i % 2 ? '#8ecbff' : '#ffffff';
      ctx.fillText(part, x, y);
      x += ctx.measureText(part).width;
    }
    y += 30;
  }

  cached = c.toBuffer('image/png');
  return cached;
}
