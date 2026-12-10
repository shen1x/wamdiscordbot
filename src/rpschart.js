// Draws Rock Paper Scissors (streak mode) as a picture: the house's cards on top, your picks underneath,
// multiplier pills for each round, face-down cards for rounds still to come, a TIE popup, and the three
// hand buttons at the bottom with your last pick highlighted.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvas, roundRect } from './canvas.js';
import { CARD_BACK_TEXT } from './bjchart.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'rps');
const HANDS = {};
if (canvas) {
  for (const h of ['rock', 'paper', 'scissors']) {
    const f = path.join(DIR, `${h}.png`);
    if (fs.existsSync(f)) { try { HANDS[h] = await canvas.loadImage(f); } catch {} }
  }
}
const EMOJI = { rock: '✊', paper: '✋', scissors: '✌' };

const W = 880, H = 660;
const CW = 96, CH = 140, GAP = 12;
const TOP = 60, BOT = 270;
const COL = { win: '#35d39a', lose: '#ff6b6b', tie: '#ffc21a', none: '#3b5b86' };
const SLOTS = 7, CUR_SLOT = 2; // seven columns, the current round sits in the third

function hand(ctx, h, cx, cy, size) {
  const img = HANDS[h];
  if (img) {
    const s = size / Math.max(img.width, img.height);
    ctx.drawImage(img, cx - (img.width * s) / 2, cy - (img.height * s) / 2, img.width * s, img.height * s);
  } else {
    ctx.fillStyle = '#f3ead8'; ctx.font = `${size}px CrashMono`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(EMOJI[h] ?? '?', cx, cy);
  }
}

function stripes(ctx, x, y, w, h) {
  ctx.save();
  roundRect(ctx, x, y, w, h, 12); ctx.clip();
  ctx.fillStyle = '#1b2a3f'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.045)'; ctx.lineWidth = 7;
  for (let k = -h; k < w + h; k += 16) { ctx.beginPath(); ctx.moveTo(x + k, y); ctx.lineTo(x + k - h, y + h); ctx.stroke(); }
  ctx.restore();
}

function slotEmpty(ctx, x, y) {
  ctx.strokeStyle = 'rgba(80,110,150,0.25)'; ctx.lineWidth = 1.2;
  roundRect(ctx, x, y, CW, CH, 12); ctx.stroke();
}

function faceDown(ctx, x, y) {
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#1b2a3f'; roundRect(ctx, x, y, CW, CH, 12); ctx.fill(); ctx.restore();
  stripes(ctx, x, y, CW, CH);
  ctx.strokeStyle = '#3b5b86'; ctx.lineWidth = 1.5; roundRect(ctx, x, y, CW, CH, 12); ctx.stroke();
  ctx.save(); ctx.translate(x + CW / 2, y + CH / 2); ctx.rotate(-0.28);
  ctx.fillStyle = 'rgba(190,205,225,0.55)'; ctx.font = 'italic 800 15px CrashBold'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(CARD_BACK_TEXT, 0, 0); ctx.restore();
}

function faceUp(ctx, x, y, h, result, dim) {
  ctx.save();
  ctx.globalAlpha = dim ? 0.55 : 1;
  if (!dim && result) { ctx.shadowColor = COL[result]; ctx.shadowBlur = 16; }
  ctx.fillStyle = '#1b2a3f'; roundRect(ctx, x, y, CW, CH, 12); ctx.fill();
  ctx.restore();
  ctx.save(); ctx.globalAlpha = dim ? 0.55 : 1;
  stripes(ctx, x, y, CW, CH);
  ctx.strokeStyle = COL[result] ?? COL.none; ctx.lineWidth = 2.5; roundRect(ctx, x, y, CW, CH, 12); ctx.stroke();
  hand(ctx, h, x + CW / 2, y + CH / 2, 50);
  ctx.restore();
}

function pill(ctx, cx, cy, text, state) {
  ctx.font = '800 14px CrashBold';
  const w = ctx.measureText(text).width + 30, h = 28;
  const col = state === 'win' ? COL.win : state === 'lose' ? COL.lose : state === 'next' ? '#cfe2ff' : '#8796a8';
  ctx.fillStyle = state === 'win' ? 'rgba(53,211,154,0.16)' : state === 'lose' ? 'rgba(255,107,107,0.16)' : state === 'next' ? 'rgba(60,110,190,0.25)' : 'rgba(40,55,75,0.9)';
  roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 14); ctx.fill();
  if (state === 'win' || state === 'lose' || state === 'next') { ctx.strokeStyle = state === 'next' ? '#4a86d8' : col; ctx.lineWidth = 1.2; roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 14); ctx.stroke(); }
  ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 1);
}

/**
 * @param {object} o
 * @param {string[]} o.mults     multiplier for winning each round, e.g. ['1.96x', '3.92x', ...]
 * @param {{house:string, you:string, result:'win'}[]} o.won   rounds already won
 * @param {{house:string, you:string, result:'win'|'lose'|'tie'}|null} o.current  the round just played (null = waiting)
 * @param {string|null} o.picked  highlighted button
 */
export function renderRps({ mults, won, current = null, picked = null }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#111b28'; ctx.fillRect(0, 0, W, H);
  // guide lines
  const x0 = (W - (SLOTS * CW + (SLOTS - 1) * GAP)) / 2;
  const colX = (s) => x0 + s * (CW + GAP);
  ctx.strokeStyle = 'rgba(80,120,170,0.18)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(colX(CUR_SLOT) + CW + GAP / 2 + 52, 0); ctx.lineTo(colX(CUR_SLOT) + CW + GAP / 2 + 52, H); ctx.stroke();

  const cur = won.length; // index of the round being played
  for (let s = 0; s < SLOTS; s++) {
    const r = cur + (s - CUR_SLOT); // round shown in this column
    const x = colX(s);
    if (r < 0) { slotEmpty(ctx, x, TOP); slotEmpty(ctx, x, BOT); continue; }
    if (r < cur) { // already won
      faceUp(ctx, x, TOP, won[r].house, 'win', true);
      faceUp(ctx, x, BOT, won[r].you, 'win', true);
      continue;
    }
    if (r === cur) {
      if (current) { faceUp(ctx, x, TOP, current.house, current.result); faceUp(ctx, x, BOT, current.you, current.result); }
      else { faceDown(ctx, x, TOP); slotEmpty(ctx, x, BOT); }
      if (mults[r]) pill(ctx, x + CW / 2, TOP + CH + 32, mults[r], current ? (current.result === 'tie' ? 'next' : current.result) : 'next');
      continue;
    }
    if (r < mults.length) { faceDown(ctx, x, TOP); pill(ctx, x + CW / 2, TOP + CH + 32, mults[r], 'later'); }
  }

  // TIE popup next to your card
  if (current?.result === 'tie') {
    const px = colX(CUR_SLOT) + CW - 22, py = BOT - 6, pw = 158, ph = 140;
    ctx.save(); ctx.shadowColor = 'rgba(255,194,26,0.55)'; ctx.shadowBlur = 24;
    ctx.fillStyle = '#26281f'; roundRect(ctx, px, py, pw, ph, 14); ctx.fill(); ctx.restore();
    ctx.strokeStyle = COL.tie; ctx.lineWidth = 2; roundRect(ctx, px, py, pw, ph, 14); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = COL.tie; ctx.font = '800 36px CrashBold'; ctx.fillText('TIE', px + pw / 2, py + 56);
    ctx.fillStyle = '#b8c0c8'; ctx.font = '600 15px CrashSemi'; ctx.fillText('Pick again', px + pw / 2, py + 94);
  }

  // button panel
  const pw = 430, ph = 162, px = (W - pw) / 2, py = H - ph - 24;
  ctx.strokeStyle = 'rgba(74,134,216,0.45)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(16, py + ph * 0.5); ctx.lineTo(px, py + ph * 0.5); ctx.moveTo(px + pw, py + ph * 0.5); ctx.lineTo(W - 16, py + ph * 0.5); ctx.stroke();
  ctx.save(); ctx.shadowColor = 'rgba(74,134,216,0.35)'; ctx.shadowBlur = 26;
  ctx.fillStyle = '#16223a'; roundRect(ctx, px, py, pw, ph, 18); ctx.fill(); ctx.restore();
  ctx.strokeStyle = 'rgba(74,134,216,0.45)'; roundRect(ctx, px, py, pw, ph, 18); ctx.stroke();
  ['rock', 'paper', 'scissors'].forEach((h, k) => {
    const bw = 110, bx = px + 32 + k * (bw + 17), by = py + 26;
    const on = h === picked;
    ctx.save();
    if (on) { ctx.shadowColor = 'rgba(90,150,240,0.7)'; ctx.shadowBlur = 20; }
    ctx.fillStyle = on ? '#4d7fd0' : '#243450';
    roundRect(ctx, on ? bx - 4 : bx, on ? by - 4 : by, on ? bw + 8 : bw, on ? bw + 8 : bw, 12); ctx.fill();
    ctx.restore();
    hand(ctx, h, bx + bw / 2, by + bw / 2, on ? 56 : 48);
  });
  return c.toBuffer('image/png');
}

/**
 * RPS duel, drawn like solo RPS: player A's cards on top, player B's underneath. Tied rounds sit to the left
 * (dimmed, yellow), the current round in the middle: face down once a player has picked (hidden), then flipped
 * when both have. The same three hand buttons are at the bottom.
 * @param {object} o
 * @param {string} o.a  top player's name
 * @param {string} o.b  bottom player's name
 * @param {{a:string, b:string}[]} o.ties   earlier rounds that tied
 * @param {{a:string, b:string, result:'a'|'b'|'tie'}|null} o.current  the round just revealed (null = still picking)
 * @param {{a:boolean, b:boolean}} o.picked  who has picked this round
 * @param {string} o.status  text in the pill under the current round
 */
export function renderRpsDuel({ a, b, ties = [], current = null, picked = { a: false, b: false }, status = '' }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#111b28'; ctx.fillRect(0, 0, W, H);
  const x0 = (W - (SLOTS * CW + (SLOTS - 1) * GAP)) / 2;
  const colX = (s) => x0 + s * (CW + GAP);
  const CUR = 3; // the current round sits in the middle column
  ctx.strokeStyle = 'rgba(80,120,170,0.18)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(colX(CUR) + CW + GAP / 2 + 52, 0); ctx.lineTo(colX(CUR) + CW + GAP / 2 + 52, H); ctx.stroke();

  // player names (top player above the cards, bottom player below them)
  const clip = (t) => { let s = String(t ?? ''); while (s.length > 1 && ctx.measureText(s).width > 260) s = s.slice(0, -1); return s === String(t ?? '') ? s : `${s}…`; };
  ctx.font = '800 18px CrashBold'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
  const nameCol = (who) => (current ? (current.result === who ? COL.win : current.result === 'tie' ? COL.tie : COL.lose) : '#cfe2ff');
  ctx.fillStyle = nameCol('a'); ctx.fillText(clip(a), colX(CUR) + CW / 2, TOP - 26);
  ctx.fillStyle = nameCol('b'); ctx.fillText(clip(b), colX(CUR) + CW / 2, BOT + CH + 24);

  const shown = ties.slice(-CUR); // the last few ties, oldest on the left
  for (let s = 0; s < SLOTS; s++) {
    const x = colX(s);
    if (s < CUR) {
      const t = shown[s - (CUR - shown.length)];
      if (t) { faceUp(ctx, x, TOP, t.a, 'tie', true); faceUp(ctx, x, BOT, t.b, 'tie', true); }
      else { slotEmpty(ctx, x, TOP); slotEmpty(ctx, x, BOT); }
      continue;
    }
    if (s === CUR) {
      if (current) {
        const res = (who) => (current.result === 'tie' ? 'tie' : current.result === who ? 'win' : 'lose');
        faceUp(ctx, x, TOP, current.a, res('a'));
        faceUp(ctx, x, BOT, current.b, res('b'));
      } else {
        if (picked.a) faceDown(ctx, x, TOP); else slotEmpty(ctx, x, TOP);
        if (picked.b) faceDown(ctx, x, BOT); else slotEmpty(ctx, x, BOT);
      }
      if (status) pill(ctx, x + CW / 2, TOP + CH + 32, status, current ? (current.result === 'tie' ? 'next' : 'win') : 'next');
      continue;
    }
    slotEmpty(ctx, x, TOP); slotEmpty(ctx, x, BOT);
  }

  // "picked" ticks next to the current cards while waiting
  if (!current) {
    ctx.font = '700 15px CrashSemi'; ctx.textAlign = 'left';
    for (const [who, y] of [['a', TOP + CH / 2], ['b', BOT + CH / 2]]) {
      ctx.fillStyle = picked[who] ? COL.win : '#8796a8';
      ctx.fillText(picked[who] ? '✓ Picked' : 'Choosing…', colX(CUR) + CW + 14, y);
    }
  }

  // the same button panel as solo RPS
  const pw = 430, ph = 162, px = (W - pw) / 2, py = H - ph - 24;
  ctx.strokeStyle = 'rgba(74,134,216,0.45)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(16, py + ph * 0.5); ctx.lineTo(px, py + ph * 0.5); ctx.moveTo(px + pw, py + ph * 0.5); ctx.lineTo(W - 16, py + ph * 0.5); ctx.stroke();
  ctx.save(); ctx.shadowColor = 'rgba(74,134,216,0.35)'; ctx.shadowBlur = 26;
  ctx.fillStyle = '#16223a'; roundRect(ctx, px, py, pw, ph, 18); ctx.fill(); ctx.restore();
  ctx.strokeStyle = 'rgba(74,134,216,0.45)'; roundRect(ctx, px, py, pw, ph, 18); ctx.stroke();
  ['rock', 'paper', 'scissors'].forEach((h, k) => {
    const bw = 110, bx = px + 32 + k * (bw + 17), by = py + 26;
    ctx.fillStyle = '#243450';
    roundRect(ctx, bx, by, bw, bw, 12); ctx.fill();
    hand(ctx, h, bx + bw / 2, by + bw / 2, 48);
  });
  return c.toBuffer('image/png');
}
