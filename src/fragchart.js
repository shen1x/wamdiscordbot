// Draws the !frag market as a picture in the style of Telegram's Fragment "Top Auctions" table:
// black page, title + two pill dropdowns at the top, a table with Username / price / time columns,
// the price with a grey "~" line under it (no gem), black background, and a chevron at the end of every row.
//
// Needs "@napi-rs/canvas" (already used for the game pictures). Without it renderFragBoard returns null
// and !frag falls back to its text list.

import { canvas, roundRect } from './canvas.js';

const W = 750;
const PAD = 15;               // outer padding around the table
const TOP = 78;               // height of the title bar
const HEAD = 38;              // table header row
const ROW = 59;               // one username row
const C = {
  bg: '#000000',              // page: black, like the screenshot
  table: '#0b0b0c',           // table body
  head: '#141415',            // table header row
  line: '#232325',            // row separators
  pill: '#1a1a1c',
  text: '#ffffff',
  sub: '#a3a3a8',             // grey second lines and headers
  link: '#2aa9e6',            // cyan seller line
  tag: '#2a2a2d',
  tagText: '#e6e6e8',
  chevron: '#d9d9dc',
  empty: '#8a8a8f',
};

const font = (size, weight = 'semi') => `${weight === 'bold' ? '800' : '600'} ${size}px ${weight === 'bold' ? 'CrashBold' : 'CrashSemi'}`;

function chevronDown(g, x, y, color) {
  g.strokeStyle = color; g.lineWidth = 2; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(x - 5, y - 2.5); g.lineTo(x, y + 2.5); g.lineTo(x + 5, y - 2.5); g.stroke();
}
function chevronRight(g, x, y, color) {
  g.strokeStyle = color; g.lineWidth = 2; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(x - 3, y - 6); g.lineTo(x + 3, y); g.lineTo(x - 3, y + 6); g.stroke();
}
function pill(g, xRight, y, label) {
  g.font = font(15);
  const w = g.measureText(label).width + 44;
  const x = xRight - w;
  roundRect(g, x, y, w, 36, 9); g.fillStyle = C.pill; g.fill();
  g.fillStyle = C.text; g.textBaseline = 'middle'; g.fillText(label, x + 14, y + 18);
  chevronDown(g, x + w - 16, y + 18, C.text);
  return x;
}
function fit(g, text, maxW) {
  if (g.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

/**
 * @param {object} o
 * @param {string} o.title        "Top Auctions"
 * @param {string} o.filterLabel  "On auction"
 * @param {string} o.sortLabel    "Price high to low"
 * @param {string[]} o.columns    three header labels
 * @param {Array<{name:string, tag?:string, sub:string, price:string, priceSub?:string, time:string, timeSub?:string}>} o.rows
 * @param {string} [o.empty]      text when there are no rows
 * @param {string} [o.footer]     small grey line under the table (page number)
 * @returns {Buffer|null}
 */
export function renderFragBoard({ title, filterLabel, sortLabel, columns, rows, empty = 'Nothing here yet.', footer }) {
  if (!canvas) return null;
  const bodyRows = Math.max(rows.length, 1);
  const H = TOP + HEAD + bodyRows * ROW + PAD + (footer ? 26 : 0);
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');

  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);

  // title + pills
  g.fillStyle = C.text; g.font = font(24, 'bold'); g.textBaseline = 'middle';
  g.fillText(title, 28, 21 + 18);
  const sortX = pill(g, W - PAD, 21, sortLabel);
  pill(g, sortX - 12, 21, filterLabel);

  // table
  const tx = PAD, tw = W - PAD * 2, ty = TOP;
  const th = HEAD + bodyRows * ROW;
  roundRect(g, tx, ty, tw, th, 10); g.fillStyle = C.table; g.fill();
  g.save(); roundRect(g, tx, ty, tw, th, 10); g.clip();
  g.fillStyle = C.head; g.fillRect(tx, ty, tw, HEAD);
  g.restore();

  const col = [tx + 19, tx + 247, tx + 413];
  g.fillStyle = C.sub; g.font = font(14);
  columns.forEach((label, i) => g.fillText(label, col[i], ty + HEAD / 2));

  if (!rows.length) {
    g.fillStyle = C.empty; g.font = font(15);
    g.fillText(empty, col[0], ty + HEAD + ROW / 2);
  }

  rows.forEach((r, i) => {
    const y = ty + HEAD + i * ROW;
    if (i > 0) { g.fillStyle = C.line; g.fillRect(tx, y, tw, 1); }
    const top = y + 20, bottom = y + 40;

    // username (+ grey tag such as "Resale") and the blue line under it
    g.font = font(15); g.fillStyle = C.text;
    const nameText = fit(g, `@${r.name}`, col[1] - col[0] - (r.tag ? 70 : 12));
    g.fillText(nameText, col[0], top);
    if (r.tag) {
      const nx = col[0] + g.measureText(nameText).width + 6;
      g.font = font(12);
      const tw2 = g.measureText(r.tag).width + 12;
      roundRect(g, nx, top - 9, tw2, 18, 4); g.fillStyle = C.tag; g.fill();
      g.fillStyle = C.tagText; g.fillText(r.tag, nx + 6, top + 1);
    }
    g.font = font(13); g.fillStyle = C.link;
    g.fillText(fit(g, r.sub, col[1] - col[0] - 12), col[0], bottom);

    // price, grey "~" line under it
    g.font = font(15); g.fillStyle = C.text;
    g.fillText(fit(g, r.price, col[2] - col[1] - 12), col[1], top);
    if (r.priceSub) { g.font = font(13); g.fillStyle = C.sub; g.fillText(fit(g, r.priceSub, col[2] - col[1] - 12), col[1], bottom); }

    // time, date under it, chevron
    g.font = font(14); g.fillStyle = C.text;
    g.fillText(fit(g, r.time, tx + tw - 50 - col[2]), col[2], top);
    if (r.timeSub) { g.font = font(13); g.fillStyle = C.sub; g.fillText(fit(g, r.timeSub, tx + tw - 50 - col[2]), col[2], bottom); }
    chevronRight(g, tx + tw - 26, y + ROW / 2, C.chevron);
  });

  if (footer) {
    g.fillStyle = C.sub; g.font = font(13);
    g.fillText(footer, tx + 4, ty + th + 16);
  }
  return c.toBuffer('image/png');
}
