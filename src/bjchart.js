// Draws the blackjack table: status line, DEALER and YOU rows with value bubbles, white cards
// (rank + suit in the corners, big suit in the middle) and a green card back for the dealer's hidden card.

import { canvas, roundRect } from './canvas.js';

export const CARD_BACK_TEXT = 'FakeStake'; // text on the back of the dealer's hidden card

const T = {
  bg: '#0f1b29',
  status: '#d5dceb',
  label: '#b1bad3',
  pill: '#213743',
  pillText: '#ffffff',
  win: '#1fff20',
  lose: '#ef4444',
  push: '#b1bad3',
  card: '#ffffff',
  cardEdge: '#d0d7e1',
  red: '#e9113c',
  black: '#1a2c38',
  back: '#11c711',
};
const CW = 104; // card size
const CH = 156;
const GAP = 10;
const LEFT = 48;
const RED_SUITS = new Set(['♥', '♦']);

function drawCard(ctx, x, y, card) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  roundRect(ctx, x, y, CW, CH, 8);
  ctx.fillStyle = T.card;
  ctx.fill();
  ctx.restore();
  roundRect(ctx, x, y, CW, CH, 8);
  ctx.strokeStyle = T.cardEdge;
  ctx.lineWidth = 2;
  ctx.stroke();

  const rank = card.slice(0, -1);
  const suit = card.slice(-1);
  ctx.fillStyle = RED_SUITS.has(suit) ? T.red : T.black;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = '800 17px CrashBold';
  ctx.fillText(rank, x + 11, y + 10);
  ctx.font = '18px CrashMono';
  ctx.fillText(suit, x + 10, y + 31);
  // Big suit in the middle.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '40px CrashMono';
  ctx.fillText(suit, x + CW / 2, y + CH / 2 + 2);
  // Upside-down corner.
  ctx.save();
  ctx.translate(x + CW - 11, y + CH - 10);
  ctx.rotate(Math.PI);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = '800 17px CrashBold';
  ctx.fillText(rank, 0, 0);
  ctx.font = '18px CrashMono';
  ctx.fillText(suit, -1, 21);
  ctx.restore();
}

function drawBack(ctx, x, y) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  roundRect(ctx, x, y, CW, CH, 8);
  ctx.fillStyle = T.back;
  ctx.fill();
  ctx.restore();
  // Thin white edge on the right, like a card under the top one.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x + CW - 3, y + 8, 3, CH - 16);
  // Diamond outline with the slanted text inside it, both along the card's diagonal.
  const cx = x + CW / 2;
  const cy = y + CH / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI / 3);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-62, 0);
  ctx.lineTo(0, -22);
  ctx.lineTo(62, 0);
  ctx.lineTo(0, 22);
  ctx.closePath();
  ctx.stroke();
  ctx.transform(1, 0, -0.3, 1, 0, 0); // lean the letters like handwriting
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 16px CrashBold';
  ctx.fillText(CARD_BACK_TEXT, 0, 1);
  ctx.restore();
}

function pill(ctx, x, y, text, color) {
  ctx.font = '800 14px CrashBold';
  const w = Math.max(34, ctx.measureText(text).width + 22);
  roundRect(ctx, x, y - 14, w, 28, 14);
  ctx.fillStyle = color ?? T.pill;
  ctx.fill();
  ctx.fillStyle = color && color !== T.pill ? '#0f1b29' : T.pillText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + 1);
}

/** Cards spread out, overlapping when the hand gets long so it always fits. */
function drawHand(ctx, cards, y, hideHole, maxWidth, startX = LEFT) {
  const n = cards.length;
  const step = Math.min(CW + GAP, n > 1 ? (maxWidth - CW) / (n - 1) : CW);
  cards.forEach((c, k) => {
    const x = startX + k * step;
    if (hideHole && k === 1) drawBack(ctx, x, y);
    else drawCard(ctx, x, y, c);
  });
}

/**
 * @param {object} o
 * @param {string[]} o.dealer       e.g. ['2♣', 'K♥']
 * @param {string[]} o.player
 * @param {boolean}  o.hideHole     hide the dealer's second card
 * @param {string}   o.dealerValue  text in the dealer's bubble
 * @param {string}   o.playerValue
 * @param {string}   o.status       line at the top
 * @param {'win'|'lose'|'push'|null} o.outcome
 * @returns {Buffer|null}
 */
export function renderBlackjack({ dealer, player, hideHole, dealerValue, playerValue, status, outcome, hands }) {
  // One hand normally; two after a split: [{ cards, value, active, outcome }]
  hands ??= [{ cards: player, value: playerValue, active: false, outcome }];
  if (!canvas) return null;
  const W = 809;
  const H = 580;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = T.bg;
  ctx.fillRect(0, 0, W, H);

  const color = outcome === 'win' ? T.win : outcome === 'lose' ? T.lose : outcome === 'push' ? T.push : T.status;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${outcome ? '800 17px CrashBold' : '600 15px CrashSemi'}`;
  ctx.fillText(status, W / 2, 30);

  const row = (label, value, y, bubble) => {
    ctx.fillStyle = T.label;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '600 15px CrashSemi';
    ctx.fillText(label, LEFT - 10, y);
    pill(ctx, LEFT - 10 + ctx.measureText(label).width + 12, y, value, bubble);
  };
  const bubbleFor = (o) => (o === 'win' ? T.win : o === 'lose' ? T.lose : null);
  const dealerBubble = outcome === 'lose' ? T.win : outcome === 'win' ? T.lose : null;
  row('DEALER', dealerValue, 74, dealerBubble);
  drawHand(ctx, dealer, 112, hideHole, W - LEFT * 2);

  if (hands.length === 1) {
    row('YOU', hands[0].value, 355, bubbleFor(hands[0].outcome));
    drawHand(ctx, hands[0].cards, 393, false, W - LEFT * 2);
  } else {
    // Split: two hands side by side, the one being played is underlined.
    const half = (W - LEFT * 2) / 2;
    hands.forEach((h, k) => {
      const x = LEFT + k * (half + 10);
      ctx.fillStyle = T.label;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '600 15px CrashSemi';
      const label = `HAND ${k + 1}`;
      ctx.fillText(label, x - 10, 355);
      pill(ctx, x - 10 + ctx.measureText(label).width + 12, 355, h.value, bubbleFor(h.outcome));
      drawHand(ctx, h.cards, 393, false, half - 20, x);
      if (h.active) {
        ctx.fillStyle = '#1fff20';
        roundRect(ctx, x, 393 + CH + 10, Math.min(half - 20, CW + (h.cards.length - 1) * Math.min(CW + GAP, h.cards.length > 1 ? (half - 20 - CW) / (h.cards.length - 1) : CW)), 4, 2);
        ctx.fill();
      }
    });
  }

  return c.toBuffer('image/png');
}

/**
 * Blackjack duel table: the two players' hands, one above the other, in the same style as solo blackjack.
 * @param {object} o
 * @param {{name:string, cards:string[], value:string, active:boolean, outcome:'win'|'lose'|'push'|null}[]} o.players  top, bottom
 * @param {string} o.status   line at the top
 * @param {'win'|'push'|null} o.outcome  colours the status line once the duel is over
 * @returns {Buffer|null}
 */
export function renderBjDuel({ players, status, outcome }) {
  if (!canvas) return null;
  const W = 809;
  const H = 600;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = T.bg;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = outcome === 'win' ? T.win : outcome === 'push' ? T.push : T.status;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = outcome ? '800 17px CrashBold' : '600 15px CrashSemi';
  ctx.fillText(status.replace(/[^\p{L}\p{N}\s.,:$'!-]/gu, '').replace(/\s+/g, ' ').replace(/ '/g, "'").trim(), W / 2, 30);

  const clean = (s) => s.replace(/[^\p{L}\p{N}\s._-]/gu, '').trim().toUpperCase().slice(0, 24) || 'PLAYER';
  const bubbleFor = (o) => (o === 'win' ? T.win : o === 'lose' ? T.lose : null);
  players.forEach((p, k) => {
    const y = k === 0 ? 74 : 355;
    ctx.fillStyle = p.active ? '#ffffff' : T.label;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '600 15px CrashSemi';
    const label = clean(p.name);
    ctx.fillText(label, LEFT - 10, y);
    pill(ctx, LEFT - 10 + ctx.measureText(label).width + 12, y, p.value, bubbleFor(p.outcome));
    drawHand(ctx, p.cards, y + 38, false, W - LEFT * 2);
    if (p.active) { // green bar under the hand whose turn it is
      const n = p.cards.length;
      const step = Math.min(CW + GAP, n > 1 ? (W - LEFT * 2 - CW) / (n - 1) : CW);
      ctx.fillStyle = '#1fff20';
      roundRect(ctx, LEFT, y + 38 + CH + 10, CW + (n - 1) * step, 4, 2);
      ctx.fill();
    }
  });
  return c.toBuffer('image/png');
}
