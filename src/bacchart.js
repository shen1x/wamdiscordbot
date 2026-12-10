// Draws Baccarat as a picture: green felt table, PLAYER and BANKER hands with their totals, a result box in the
// middle (multiplier + profit), and the three bet boxes (Player / Tie / Banker) with the player's bet chip.

import { canvas, roundRect } from './canvas.js';

const W = 800;
const H = 500;
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const RED_SUITS = new Set(['♥', '♦']);
const GREEN = '#22e05a';
const RED = '#ff6b6b';

function felt(ctx) {
  const g = ctx.createRadialGradient(W / 2, H * 0.45, 40, W / 2, H * 0.45, W * 0.7);
  g.addColorStop(0, '#0f3d22');
  g.addColorStop(1, '#06200f');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.035)'; // dotted felt texture
  for (let y = 6; y < H; y += 12) for (let x = 6 + ((y / 12) % 2) * 6; x < W; x += 12) ctx.fillRect(x, y, 1.5, 1.5);
}

function card(ctx, x, y, c, w = 70, h = 104) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, x, y, w, h, 8); ctx.fill();
  ctx.restore();
  if (!c) { // face down
    ctx.fillStyle = '#1d6b3a'; roundRect(ctx, x + 5, y + 5, w - 10, h - 10, 5); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5;
    for (let k = -h; k < w; k += 9) { ctx.beginPath(); ctx.moveTo(x + 5 + k, y + 5); ctx.lineTo(x + 5 + k + h, y + h - 5); ctx.stroke(); }
    return;
  }
  const col = RED_SUITS.has(c.suit) ? '#d62828' : '#151515';
  const rank = RANKS[c.rank - 1];
  ctx.fillStyle = col;
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.font = '800 19px CrashBold'; ctx.fillText(rank, x + 7, y + 6);
  ctx.font = '20px CrashMono'; ctx.fillText(c.suit, x + 6, y + 28);
  // bottom-right, upside down
  ctx.save();
  ctx.translate(x + w - 7, y + h - 6);
  ctx.rotate(Math.PI);
  ctx.font = '800 19px CrashBold'; ctx.fillText(rank, 0, 0);
  ctx.font = '20px CrashMono'; ctx.fillText(c.suit, -1, 22);
  ctx.restore();
}

function spaced(ctx, text, x, y, spacing) { // letter-spaced label, centred on x
  const widths = [...text].map((ch) => ctx.measureText(ch).width);
  let cx = x - (widths.reduce((a, b) => a + b, 0) + spacing * (text.length - 1)) / 2;
  ctx.textAlign = 'left';
  [...text].forEach((ch, i) => { ctx.fillText(ch, cx, y); cx += widths[i] + spacing; });
}

/**
 * @param {object} o
 * @param {{rank:number,suit:string}[]} o.player
 * @param {{rank:number,suit:string}[]} o.banker
 * @param {number|null} o.pt  player total (null = hidden)
 * @param {number|null} o.bt  banker total
 * @param {'player'|'banker'|'tie'} o.side   what was bet on
 * @param {string} o.betText   e.g. "$10.00"
 * @param {'player'|'banker'|'tie'|null} o.winner  null while dealing
 * @param {string|null} o.mult  e.g. "2.00×"
 * @param {string|null} o.profit e.g. "+$10.00"
 */
export function renderBaccarat({ player, banker, pt, bt, side, betText, winner = null, mult = null, profit = null }) {
  if (!canvas) return null;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  felt(ctx);

  // hands
  const hands = [
    { name: 'PLAYER', cards: player, total: pt, cx: 200, label: '#7cc4ff' },
    { name: 'BANKER', cards: banker, total: bt, cx: 600, label: '#ffd23f' },
  ];
  for (const h of hands) {
    const won = winner && (winner === h.name.toLowerCase() || winner === 'tie');
    ctx.fillStyle = h.label;
    ctx.font = '800 15px CrashBold';
    ctx.textBaseline = 'middle';
    spaced(ctx, h.name, h.cx - 18, 52, 4);
    ctx.font = '800 40px CrashBold';
    ctx.fillStyle = !winner ? '#ffffff' : won ? GREEN : RED;
    ctx.textAlign = 'left';
    ctx.fillText(h.total == null ? '?' : String(h.total), h.cx + 46, 54);
    const n = Math.max(2, h.cards.length);
    const gap = 10, cw = 70;
    const total = n * cw + (n - 1) * gap;
    h.cards.forEach((cd, i) => card(ctx, h.cx - total / 2 + i * (cw + gap), 88, cd));
  }

  // result box
  const rx = W / 2 - 60, ry = 220, rw = 120, rh = 70;
  const outCol = !winner ? '#9fb3a6' : profit?.startsWith('+') ? GREEN : profit?.startsWith('-') ? RED : '#cfd8d3';
  ctx.save();
  ctx.shadowColor = outCol; ctx.shadowBlur = winner ? 22 : 0;
  ctx.fillStyle = '#04190c'; roundRect(ctx, rx, ry, rw, rh, 10); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = outCol; ctx.lineWidth = 2; roundRect(ctx, rx, ry, rw, rh, 10); ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = outCol; ctx.font = winner ? '800 26px CrashBold' : '800 19px CrashBold';
  ctx.fillText(winner ? mult : 'Dealing', W / 2, ry + 27);
  ctx.fillStyle = '#e8efe9'; ctx.font = '600 14px CrashSemi';
  ctx.fillText(winner ? profit : '...', W / 2, ry + 52);

  // "PLACE YOUR BETS" + bet boxes
  ctx.fillStyle = 'rgba(220,235,225,0.75)'; ctx.font = '700 13px CrashSemi';
  spaced(ctx, 'PLACE YOUR BETS', W / 2, 326, 4);
  const boxes = [['player', 'PLAYER', 'pays 1 : 1'], ['tie', 'TIE', 'pays 8 : 1'], ['banker', 'BANKER', 'pays 0.95 : 1']];
  const bw = 242, bh = 104, by = 348, gapX = 14, bx0 = (W - (bw * 3 + gapX * 2)) / 2;
  boxes.forEach(([key, name, pays], i) => {
    const x = bx0 + i * (bw + gapX);
    const mine = key === side;
    const good = winner ? winner === key : mine;
    const col = good ? GREEN : RED;
    ctx.save();
    ctx.globalAlpha = mine ? 1 : 0.45;
    if (mine) { ctx.shadowColor = col; ctx.shadowBlur = 18; }
    ctx.fillStyle = good ? 'rgba(34,224,90,0.14)' : 'rgba(255,107,107,0.08)';
    roundRect(ctx, x, by, bw, bh, 8); ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = mine ? 1 : 0.45;
    ctx.strokeStyle = col; ctx.lineWidth = mine ? 3 : 1.5; roundRect(ctx, x, by, bw, bh, 8); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = col; ctx.font = '800 16px CrashBold'; ctx.fillText(name, x + bw / 2, by + 30);
    ctx.fillStyle = '#e8efe9'; ctx.font = '700 14px CrashSemi'; ctx.fillText(mine ? betText : '$0.00', x + bw / 2, by + 55);
    ctx.fillStyle = 'rgba(232,239,233,0.6)'; ctx.font = '600 11px CrashSemi'; ctx.fillText(pays, x + bw / 2, by + 77);
    ctx.restore();
    if (mine) { // bet chip in the corner
      const chx = x + bw - 8, chy = by + 6;
      const cg = ctx.createRadialGradient(chx - 4, chy - 4, 2, chx, chy, 17);
      cg.addColorStop(0, '#ffe680'); cg.addColorStop(1, '#e0a800');
      ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(chx, chy, 16, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#a87900'; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(chx, chy, 10, 0, Math.PI * 2); ctx.setLineDash([3, 3]); ctx.stroke(); ctx.setLineDash([]);
    }
  });
  return c.toBuffer('image/png');
}
