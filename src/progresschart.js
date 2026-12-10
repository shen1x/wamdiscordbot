// Draws the !progress card: the player's rank icon inside a ring that fills up toward the next rank,
// the percentage, the next rank, the current rank name big underneath, and two stats on the sides.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvas } from './canvas.js';

const ICONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'icons');
const W = 1280;
const H = 720;
const ROMAN = { 1: 'I', 2: 'II', 3: 'III' };

const iconCache = new Map();
async function icon(name) {
  if (iconCache.has(name)) return iconCache.get(name);
  const file = path.join(ICONS, `rank_${name.toLowerCase().replace(/\s+/g, '')}.png`);
  let img = null;
  if (fs.existsSync(file)) { try { img = await canvas.loadImage(file); } catch { img = null; } }
  iconCache.set(name, img);
  return img;
}

/** "Silver 1" → "SILVER I" */
export const bigName = (name) => name.replace(/ (\d)$/, (_, d) => ` ${ROMAN[d]}`).toUpperCase();
const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;

// Light italic look like the screenshot: skew the text instead of needing an italic font.
function italic(ctx, text, x, y, font, fill, skew = -0.18) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = fill;
  ctx.textAlign = 'center';
  ctx.translate(x, y);
  ctx.transform(1, 0, skew, 1, 0, 0);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

// Small glassy triangles drifting out from the ring, like the shards in the screenshot.
function shards(ctx, seed) {
  let s = seed || 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 70; k++) {
    const side = rnd() < 0.5 ? -1 : 1;
    const x = W / 2 + side * (150 + rnd() * 330);
    const y = 290 + (rnd() - 0.5) * 70;
    const r = 3 + rnd() * 8;
    const a = rnd() * Math.PI * 2;
    ctx.fillStyle = `rgba(${200 + rnd() * 55 | 0}, ${210 + rnd() * 45 | 0}, 255, ${0.15 + rnd() * 0.45})`;
    ctx.beginPath();
    for (let p = 0; p < 3; p++) {
      const ang = a + p * 2.1 + rnd() * 0.4;
      ctx[p ? 'lineTo' : 'moveTo'](x + Math.cos(ang) * r, y + Math.sin(ang) * r);
    }
    ctx.closePath();
    ctx.fill();
  }
}

/**
 * @param {object} o
 * @param {{name:string,color:number,emoji:string}|null} o.rank  current rank (null = unranked)
 * @param {{name:string,color:number}|null} o.next              next rank (null = top rank)
 * @param {number} o.progress   0–1 toward the next rank
 * @param {string} o.need       line under the name, e.g. "$420k more won in duels"
 * @param {[string,string]} o.left   [value, label]
 * @param {[string,string]} o.right  [value, label]
 * @param {string} o.player     player's name for the corner box
 * @returns {Promise<Buffer|null>}
 */
export async function renderProgress(o) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  const p = Math.max(0, Math.min(1, o.progress));
  const accent = o.rank ? hex(o.rank.color) : '#9ca3af';

  // Background: deep blue, darker in the middle behind the ring, soft vignette.
  ctx.fillStyle = '#0a2a7a';
  ctx.fillRect(0, 0, W, H);
  let g = ctx.createRadialGradient(W / 2, 290, 40, W / 2, 290, 560);
  g.addColorStop(0, '#061433');
  g.addColorStop(0.45, '#0a2464');
  g.addColorStop(1, '#0d3a9a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0.25)');
  g.addColorStop(0.5, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.3)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  shards(ctx, [...o.player].reduce((a, ch) => a + ch.charCodeAt(0), 11));

  // Side stats.
  for (const [x, [val, label]] of [[315, o.left], [965, o.right]]) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f2f5ff';
    ctx.font = '64px CrashBold';
    ctx.fillText(val, x, 308);
    ctx.fillStyle = '#b9c6e6';
    ctx.font = '21px CrashBold';
    ctx.fillText(label.toUpperCase(), x, 348);
  }

  const cx = W / 2, cy = 278, R = 118;
  if (o.spot) return infinityCard(c, ctx, o, cx, cy, accent);

  // Ring: dark disc, faint track, bright arc from the top clockwise.
  ctx.save();
  ctx.shadowColor = 'rgba(190, 210, 255, 0.55)';
  ctx.shadowBlur = 40;
  ctx.fillStyle = '#050d24';
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.lineWidth = 15;
  ctx.strokeStyle = 'rgba(160, 180, 230, 0.18)';
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  if (p > 0) {
    ctx.save();
    ctx.shadowColor = 'rgba(220, 230, 255, 0.9)';
    ctx.shadowBlur = 18;
    ctx.lineCap = 'butt';
    const arc = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    arc.addColorStop(0, '#ffffff');
    arc.addColorStop(1, '#c8d2f5');
    ctx.strokeStyle = arc;
    ctx.beginPath();
    ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
    ctx.stroke();
    ctx.restore();
  }

  // Rank icon inside, with a glow in the rank colour.
  const img = o.rank ? await icon(o.rank.name) : null;
  ctx.save();
  const glow = ctx.createRadialGradient(cx, cy, 5, cx, cy, R - 10);
  glow.addColorStop(0, `${accent}55`);
  glow.addColorStop(1, `${accent}00`);
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(cx, cy, R - 8, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  if (img) {
    const s = 150;
    ctx.drawImage(img, cx - s / 2, cy - s / 2, s, s);
  } else {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = o.rank ? '96px sans-serif' : '110px CrashBold';
    ctx.fillStyle = '#8a94ad';
    ctx.fillText(o.rank ? o.rank.emoji : '?', cx, cy + 4);
    ctx.textBaseline = 'alphabetic';
  }

  // Percentage, next rank, current rank.
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '40px CrashBold';
  ctx.fillText(`${Math.floor(p * 100)}%`, cx, 470);
  italic(ctx, o.next ? `NEXT: ${bigName(o.next.name)}` : 'MAX RANK!', cx, 515, '32px CrashBold', '#2aa8ff');
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowOffsetY = 4;
  ctx.shadowBlur = 10;
  italic(ctx, o.rank ? bigName(o.rank.name) : 'UNRANKED', cx, 590, '68px CrashBold', '#ffffff');
  ctx.restore();
  ctx.font = '22px CrashSemi';
  ctx.fillStyle = '#c3cff0';
  ctx.fillText(o.need, cx, 632);

  // Player box, bottom right (like the CONTINUE button).
  ctx.font = '20px CrashBold';
  let name = o.player.toUpperCase();
  while (ctx.measureText(name).width > 300 && name.length > 3) name = name.slice(0, -2);
  if (name !== o.player.toUpperCase()) name += '…';
  const bw = ctx.measureText(name).width + 34;
  const bx = W - 26 - bw, by = H - 62;
  ctx.fillStyle = 'rgba(30, 60, 140, 0.55)';
  ctx.fillRect(bx, by, bw, 40);
  ctx.strokeStyle = 'rgba(190, 205, 245, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(bx, by, bw, 40);
  ctx.fillStyle = '#eef2ff';
  ctx.textAlign = 'center';
  ctx.fillText(name, bx + bw / 2, by + 27);

  return c.toBuffer('image/png');
}

// At the top rank there is no next rank, so the card shows where you stand among top-rank players instead.
async function infinityCard(c, ctx, o, cx, cy, accent) {
  const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, 175);
  glow.addColorStop(0, `${accent}66`);
  glow.addColorStop(1, `${accent}00`);
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(cx, cy, 175, 0, Math.PI * 2); ctx.fill();
  const img = await icon(o.rank.name);
  if (img) {
    ctx.save();
    ctx.shadowColor = 'rgba(255,255,255,0.35)';
    ctx.shadowBlur = 25;
    ctx.drawImage(img, cx - 140, cy - 140, 280, 280);
    ctx.restore();
  } else {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '170px sans-serif';
    ctx.fillText(o.rank.emoji, cx, cy);
    ctx.textBaseline = 'alphabetic';
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f0a8ff';
  ctx.font = '40px CrashBold';
  ctx.fillText(`#${o.spot}`, cx, 470);
  italic(ctx, `OF ${o.of} INFINITY PLAYER${o.of === 1 ? '' : 'S'}`, cx, 515, '30px CrashBold', '#2aa8ff');
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowOffsetY = 4; ctx.shadowBlur = 10;
  italic(ctx, bigName(o.rank.name), cx, 590, '68px CrashBold', '#ffffff');
  ctx.restore();
  ctx.font = '22px CrashSemi';
  ctx.fillStyle = '#c3cff0';
  ctx.fillText(o.need, cx, 632);
  playerBox(ctx, o.player);
  return c.toBuffer('image/png');
}

function playerBox(ctx, player) {
  ctx.font = '20px CrashBold';
  let name = player.toUpperCase();
  while (ctx.measureText(name).width > 300 && name.length > 3) name = name.slice(0, -2);
  if (name !== player.toUpperCase()) name += '…';
  const bw = ctx.measureText(name).width + 34;
  const bx = W - 26 - bw, by = H - 62;
  ctx.fillStyle = 'rgba(30, 60, 140, 0.55)';
  ctx.fillRect(bx, by, bw, 40);
  ctx.strokeStyle = 'rgba(190, 205, 245, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(bx, by, bw, 40);
  ctx.fillStyle = '#eef2ff';
  ctx.textAlign = 'center';
  ctx.fillText(name, bx + bw / 2, by + 27);
}

/**
 * Rank-up picture: the new rank's icon big in the middle with shards flying out, "RANK UP!" and the rank name.
 * @param {{name:string,color:number,emoji:string}} rank
 * @param {string} player
 * @param {boolean} first  first duel (just got ranked)
 */
export async function renderRankUp(rank, player, first = false) {
  if (!canvas) return null;
  const RW = 1000, RH = 500;
  const c = canvas.createCanvas(RW, RH);
  const ctx = c.getContext('2d');
  const accent = hex(rank.color);

  // Background: dark centre spotlight on blue, with faint big triangles like the screenshot.
  ctx.fillStyle = '#0c2f8f';
  ctx.fillRect(0, 0, RW, RH);
  for (const [pts, a] of [[[[0, 0], [260, 0], [0, 230]], 0.08], [[[RW, 40], [RW, 330], [760, 160]], 0.07], [[[40, RH], [300, 330], [380, RH]], 0.06], [[[RW - 60, RH], [RW, 300], [RW, RH]], 0.09]]) {
    ctx.fillStyle = `rgba(120, 170, 255, ${a})`;
    ctx.beginPath(); pts.forEach(([x, y], k) => ctx[k ? 'lineTo' : 'moveTo'](x, y)); ctx.closePath(); ctx.fill();
  }
  const g = ctx.createRadialGradient(RW / 2, 190, 30, RW / 2, 190, 430);
  g.addColorStop(0, 'rgba(3, 8, 28, 0.95)');
  g.addColorStop(0.5, 'rgba(6, 18, 60, 0.6)');
  g.addColorStop(1, 'rgba(6, 18, 60, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, RW, RH);

  // Shards streaming out sideways from the icon.
  let s = [...player].reduce((a, ch) => a + ch.charCodeAt(0), 5);
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 90; k++) {
    const side = rnd() < 0.5 ? -1 : 1;
    const d = 110 + rnd() ** 1.4 * 300;
    const x = RW / 2 + side * d, y = 175 + (rnd() - 0.5) * 50 * (1 - d / 500);
    const r = 2 + rnd() * 7;
    const a = rnd() * Math.PI * 2;
    ctx.fillStyle = `rgba(225, 235, 255, ${(0.2 + rnd() * 0.6) * (1 - d / 480)})`;
    ctx.beginPath();
    for (let p = 0; p < 3; p++) { const ang = a + p * 2.1; ctx[p ? 'lineTo' : 'moveTo'](x + Math.cos(ang) * r, y + Math.sin(ang) * r); }
    ctx.closePath(); ctx.fill();
  }

  // Icon with a glow in the rank colour.
  const cx = RW / 2, cy = 175;
  const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, 150);
  glow.addColorStop(0, `${accent}66`);
  glow.addColorStop(1, `${accent}00`);
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(cx, cy, 150, 0, Math.PI * 2); ctx.fill();
  const img = await icon(rank.name);
  if (img) {
    ctx.save();
    ctx.shadowColor = 'rgba(255,255,255,0.35)';
    ctx.shadowBlur = 25;
    ctx.drawImage(img, cx - 115, cy - 115, 230, 230);
    ctx.restore();
  } else {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '150px sans-serif';
    ctx.fillText(rank.emoji, cx, cy);
    ctx.textBaseline = 'alphabetic';
  }

  italic(ctx, first ? 'RANKED!' : 'RANK UP!', cx, 355, '30px CrashBold', '#2aa8ff');
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowOffsetY = 4; ctx.shadowBlur = 10;
  italic(ctx, bigName(rank.name), cx, 425, '64px CrashBold', '#ffffff');
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.font = '22px CrashSemi';
  ctx.fillStyle = '#c3cff0';
  let name = player;
  while (ctx.measureText(name).width > 600 && name.length > 3) name = name.slice(0, -2);
  ctx.fillText(name !== player ? `${name}…` : name, cx, 468);
  return c.toBuffer('image/png');
}
