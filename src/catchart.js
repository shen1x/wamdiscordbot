// Draws Scared Cat collectible cards: a cat with an arched back and puffed tail on a coloured backdrop with
// faint symbols, a "#number" ribbon in the corner and a price pill. Also draws the 3×3 shop grid.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvas, roundRect } from './canvas.js';
import { kindName } from './ribits.js';

// The cat pictures (assets/cats/<name>.png, transparent background), loaded once at start-up.
const CAT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'cats');
// Xmas cats are numbered 01 → 010 (shown with a leading 0 so they never look like Mythics #1–#10). Inside the bot
// their number is XMAS_BASE + 1 … 10, which no other cat can ever reach.
export const XMAS_BASE = 10_000_000;
const isXmasNo = (n) => n > XMAS_BASE && n <= XMAS_BASE + 99;
// Mythic Ribits are numbered R1 → R15; inside the bot their number is RIBIT_MYTHIC_BASE + 1 … 15.
export const RIBIT_MYTHIC_BASE = 20_000_000;
const isRibitMythNo = (n) => n > RIBIT_MYTHIC_BASE && n <= RIBIT_MYTHIC_BASE + 999;
// Mythic Dolls are numbered -1 → -9; inside the bot their number is DOLL_MYTHIC_BASE + 1 … 9.
export const DOLL_MYTHIC_BASE = 30_000_000;
const isDollMythNo = (n) => n > DOLL_MYTHIC_BASE && n <= DOLL_MYTHIC_BASE + 999;
// Mythic Lubus are numbered L1 → L10; inside the bot their number is LUBU_MYTHIC_BASE + 1 … 10.
export const LUBU_MYTHIC_BASE = 40_000_000;
const isLubuMythNo = (n) => n > LUBU_MYTHIC_BASE && n <= LUBU_MYTHIC_BASE + 999;
// Mythic Swiss Watches are numbered W1 → W10; inside the bot their number is WATCH_MYTHIC_BASE + 1 … 10.
export const WATCH_MYTHIC_BASE = 50_000_000;
const isWatchMythNo = (n) => n > WATCH_MYTHIC_BASE && n <= WATCH_MYTHIC_BASE + 999;
/** A cat's number as players see it, without the # (1,264 · 01 · 010). */
export const catNo = (n) => (isXmasNo(n) ? `0${n - XMAS_BASE}` : isRibitMythNo(n) ? `R${n - RIBIT_MYTHIC_BASE}` : isDollMythNo(n) ? `-${n - DOLL_MYTHIC_BASE}` : isLubuMythNo(n) ? `L${n - LUBU_MYTHIC_BASE}` : isWatchMythNo(n) ? `W${n - WATCH_MYTHIC_BASE}` : Number(n).toLocaleString('en-US'));
/** A typed cat number ("#1264", "1,264", "01", "010") → the bot's number (NaN if it isn't one). */
export const parseCatNo = (raw) => {
  const t = String(raw ?? '').replace(/[#,\s]/g, '');
  if (/^0\d+$/.test(t)) return XMAS_BASE + Number(t.slice(1));
  if (/^r\d+$/i.test(t)) return RIBIT_MYTHIC_BASE + Number(t.slice(1));
  if (/^(d|-)\d+$/i.test(t)) return DOLL_MYTHIC_BASE + Number(t.slice(1)); // Mythic Dolls: -1 (or D1)
  if (/^l\d+$/i.test(t)) return LUBU_MYTHIC_BASE + Number(t.slice(1)); // Mythic Lubus: L1
  if (/^w\d+$/i.test(t)) return WATCH_MYTHIC_BASE + Number(t.slice(1)); // Mythic Swiss Watches: W1
  return /^\d+$/.test(t) ? Number(t) : NaN;
};
export const catSlug = (model) => String(model).toLowerCase().replace(/\s+/g, '');
const CAT_IMAGES = new Map();
if (canvas && fs.existsSync(CAT_DIR)) {
  for (const f of fs.readdirSync(CAT_DIR).filter((x) => x.endsWith('.png'))) {
    try { CAT_IMAGES.set(f.replace(/\.png$/, ''), await canvas.loadImage(path.join(CAT_DIR, f))); } catch {}
  }
}
export const hasCatImage = (model) => CAT_IMAGES.has(catSlug(model));

export const CARD_W = 230;
export const CARD_H = 300;

// ── Looks ──
// Each model: body colours + pattern. All original designs.
export const MODEL_LOOKS = {
  Ginger: { base: '#f08a24', dark: '#b85a10', pattern: 'stripes', eye: '#7cd34a' },
  Midnight: { base: '#25222b', dark: '#0f0e12', pattern: 'solid', eye: '#ffd23f' },
  Snow: { base: '#f4f4f6', dark: '#c9cbd3', pattern: 'solid', eye: '#4aa8ff' },
  Tabby: { base: '#8a8f99', dark: '#4f535b', pattern: 'stripes', eye: '#f5c542' },
  Calico: { base: '#f7f2ea', dark: '#2b2724', pattern: 'calico', eye: '#7cd34a' },
  Mint: { base: '#7fe0b4', dark: '#3fa57a', pattern: 'solid', eye: '#ffffff' },
  Cherry: { base: '#e02f3a', dark: '#8f121c', pattern: 'solid', eye: '#ffd23f' },
  Bubblegum: { base: '#ff8fc7', dark: '#d1508f', pattern: 'spots', eye: '#ffffff' },
  Ocean: { base: '#2f8cff', dark: '#123f8f', pattern: 'gradient', eye: '#ffffff' },
  Lava: { base: '#2b1a17', dark: '#ff5a1f', pattern: 'cracks', eye: '#ffb800' },
  Gold: { base: '#f5c542', dark: '#a8781a', pattern: 'metal', eye: '#ffffff' },
  Ghost: { base: 'rgba(240,244,255,0.55)', dark: 'rgba(170,180,210,0.6)', pattern: 'solid', eye: '#9fd0ff' },
  Neon: { base: '#b6ff3b', dark: '#4fae00', pattern: 'glow', eye: '#ffffff' },
  Rainbow: { base: '#ff4d4d', dark: '#7a3cff', pattern: 'rainbow', eye: '#ffffff' },
  Galaxy: { base: '#2a1250', dark: '#0b0420', pattern: 'galaxy', eye: '#7ff3ff' },
};
export const BACKDROP_LOOKS = {
  Mustard: '#b39a2e', Coral: '#d9614f', Rose: '#c9578f', Sage: '#6f8f5e', Teal: '#2f8f86', Indigo: '#4d4fc4',
  Cobalt: '#2f63c9', Slate: '#4f6470', Plum: '#7d3f8f', Mint: '#3fae86', Sunset: '#e07a3a', Midnight: '#1f2a4a',
  Grey: '#2e3136', // every mythic cat (dark grey)
  Xmas: '#2a2d32', // every Xmas cat (dark grey, with snowflakes instead of symbols)
};
// Darker edge colour for the thick outline.
const edgeOf = (look) => (look.base.startsWith('#') ? shade(look.pattern === 'rainbow' ? '#7a3cff' : look.dark, -0.18) : 'rgba(70,80,120,0.75)');
export const ACCESSORIES = ['Scarf', 'Bow tie', 'Headphones', 'Shades', 'Top hat', 'Crown'];

export const SYMBOLS = ['Stars', 'Hearts', 'Moons', 'Fish', 'Paws', 'Bones', 'Sparkles', 'Drops'];

const shade = (hex, amt) => {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(c + amt * 255)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};
// Mythic cats: the # ribbon takes the cat's own main colour (picked from its picture).
const MYTHIC_RIBBON = {
  'astrolubu': '#9aa3b5', 'solarlubu': '#d8a63c', 'dragonlubu': '#b3261e', 'goldlubu': '#d4a537', 'phantomlubu': '#7b2fd0', 'kinglubu': '#a0202a', 'nebulalubu': '#4c21b1', 'fallenlubu': '#3a3a44', 'cyberlubu': '#7a3cff', 'blackholelubu': '#c9962e',
  'diamondice': '#cfd6de', 'goldice': '#e0b000', 'roseice': '#e6a58c', 'blackice': '#4a4a50', 'sapphireice': '#1f6fe0', 'emeraldice': '#1f9a4a', 'rubyice': '#d32f3a', 'amethystmoon': '#9b3fd0', 'emeraldtourbillon': '#1f9a4a', 'rainbowice': '#e0399a',
  'rosehex': '#e0399a', 'sapphirehex': '#1f6fe0', 'ragdoll': '#c9c9c9', 'bumblehex': '#e0b800', 'shadowhex': '#3a3a40', 'duskhex': '#8a3ad0', 'jesterhex': '#b3201f', 'frozenhex': '#2aa8e0', 'invisiblehex': '#9aa0a8',
  'moonpearl': '#9ea3c6', 'iridia': '#c030d8', 'crystalline': '#203fbf', 'forestspirit': '#4f9a1f', 'templegolem': '#9d5a0d', 'lunarribit': '#9ea3c6', 'glacius': '#257bd8', 'jadeknight': '#1f9a4a', 'obsidianribit': '#aa0013', 'tempestribit': '#1c35a3', 'phantomribit': '#478bce', 'archmage': '#5a0aae', 'galaxia': '#270da2', 'goldenmonarch': '#c49a1c', 'phoenixribit': '#c72f0d',
  'lynx': '#b7b7bf', 'tomb': '#b9a176', 'tiger': '#c85005', 'plumblossom': '#d04f50', 'sakura': '#e17599', 'cumulus': '#6092d9',
  'snowflake': '#4492df', 'shackled': '#cab2b1', 'gilded': '#c39e57', 'iceshard': '#349edb', 'venom': '#50a805', 'ooze': '#4ead03',
  'acid': '#50b104', 'static': '#221c2c', 'shadowsmoke': '#430e7d', 'dryad': '#438e0f', 'kitsune': '#d44a53', 'thornrose': '#a22118',
  'riptide': '#3297cd', 'tidal': '#28b3d8', 'cyber': '#1dbdc7', 'x-ray': '#1d1d1f', 'hypno': '#ae1e1f', 'frostbite': '#2074d4',
  'storm': '#377ccf', 'voltage': '#5423af', 'soulfire': '#5179b5', 'pixel': '#12a9cc', 'volcano': '#a92d08', 'radioactive': '#b0cb0e',
  'jester': '#c98b15', 'boneking': '#cec1ae', 'steampunk': '#9a691c', 'treasure': '#b48511', 'hologram': '#28c3d0', 'opal': '#30c7e6',
  'neonwraith': '#099bc2', 'warp': '#941bd8', 'orbit': '#581cb7', 'eldritch': '#6c31c8', 'nebula': '#4c21b1', 'pharaoh': '#b2891b',
  'goldenhalo': '#d7aa54', 'guardian': '#d6a240', 'hellwing': '#af0e11', 'astral': '#1b2380', 'archangel': '#996dd6', 'emperor': '#401769',
  'phoenix': '#dd2501', 'eventhorizon': '#7413c4',
};
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
const rng = (seed) => { let s = (seed % 2147483646) + 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); };

function symbol(ctx, kind, x, y, r) {
  ctx.beginPath();
  switch (kind) {
    case 'Stars': for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5; const rr = k % 2 ? r * 0.45 : r; ctx[k ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rr, y + Math.sin(a) * rr); } ctx.closePath(); break;
    case 'Hearts': ctx.moveTo(x, y + r * 0.8); ctx.bezierCurveTo(x - r * 1.4, y - r * 0.2, x - r * 0.5, y - r * 1.2, x, y - r * 0.4); ctx.bezierCurveTo(x + r * 0.5, y - r * 1.2, x + r * 1.4, y - r * 0.2, x, y + r * 0.8); break;
    case 'Moons': ctx.arc(x, y, r, 0.3 * Math.PI, 1.7 * Math.PI, false); ctx.arc(x + r * 0.45, y - r * 0.1, r * 0.8, 1.6 * Math.PI, 0.4 * Math.PI, true); break;
    case 'Fish': ctx.ellipse(x, y, r, r * 0.55, 0, 0, Math.PI * 2); ctx.moveTo(x - r * 0.8, y); ctx.lineTo(x - r * 1.6, y - r * 0.6); ctx.lineTo(x - r * 1.6, y + r * 0.6); ctx.closePath(); break;
    case 'Paws': ctx.ellipse(x, y + r * 0.3, r * 0.6, r * 0.5, 0, 0, Math.PI * 2); for (const [dx, dy] of [[-0.7, -0.5], [-0.25, -0.9], [0.25, -0.9], [0.7, -0.5]]) { ctx.moveTo(x + dx * r + r * 0.22, y + dy * r); ctx.arc(x + dx * r, y + dy * r, r * 0.22, 0, Math.PI * 2); } break;
    case 'Bones': ctx.rect(x - r * 0.8, y - r * 0.18, r * 1.6, r * 0.36); for (const sx of [-1, 1]) for (const sy of [-1, 1]) { ctx.moveTo(x + sx * r * 0.8 + r * 0.25, y + sy * r * 0.22); ctx.arc(x + sx * r * 0.8, y + sy * r * 0.22, r * 0.25, 0, Math.PI * 2); } break;
    case 'Sparkles': ctx.moveTo(x, y - r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.quadraticCurveTo(x, y, x, y + r); ctx.quadraticCurveTo(x, y, x - r, y); ctx.quadraticCurveTo(x, y, x, y - r); break;
    default: ctx.moveTo(x, y - r); ctx.bezierCurveTo(x + r, y, x + r * 0.7, y + r, x, y + r); ctx.bezierCurveTo(x - r * 0.7, y + r, x - r, y, x, y - r);
  }
  ctx.fill();
}

/** The cat itself, drawn in a 200×200 box at (ox, oy) scaled by s. */
function drawCat(ctx, look, ox, oy, s, seed, extra = null) {
  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(s, s);
  const r = rng(seed);

  // Fill style for the body depending on pattern.
  const fillFor = () => {
    if (look.pattern === 'gradient' || look.pattern === 'metal') {
      const g = ctx.createLinearGradient(30, 40, 180, 180);
      g.addColorStop(0, look.pattern === 'metal' ? '#fff2b0' : shade(look.base, 0.15));
      g.addColorStop(0.5, look.base);
      g.addColorStop(1, look.dark);
      return g;
    }
    if (look.pattern === 'rainbow') {
      const g = ctx.createLinearGradient(30, 0, 180, 0);
      ['#ff4d4d', '#ff9f1c', '#ffe14d', '#4dd96b', '#3fa3ff', '#7a3cff', '#ff4dd2'].forEach((c, k, a) => g.addColorStop(k / (a.length - 1), c));
      return g;
    }
    return look.base;
  };

  // Head is drawn bigger: everything on the head goes through this transform.
  const HEAD = { cx: 156, cy: 84, k: 1.32 };
  const onHead = (fn) => { ctx.save(); ctx.translate(HEAD.cx, HEAD.cy); ctx.scale(HEAD.k, HEAD.k); ctx.translate(-152, -90); fn(); ctx.restore(); };

  const limbs = (width) => {
    ctx.lineCap = 'round';
    ctx.lineWidth = width;
    for (const [x1, x2] of [[58, 52], [70, 70], [134, 134], [144, 150]]) { ctx.beginPath(); ctx.moveTo(x1, 118); ctx.lineTo(x2, 166); ctx.stroke(); }
    ctx.lineWidth = width + 3;
    ctx.beginPath(); ctx.moveTo(52, 112); ctx.bezierCurveTo(26, 96, 20, 56, 36, 26); ctx.stroke(); // puffed tail up
  };
  const bodyPath = () => {
    ctx.moveTo(48, 134);
    ctx.bezierCurveTo(38, 92, 62, 44, 98, 42);   // rear up to the arched back
    ctx.bezierCurveTo(124, 40, 140, 62, 146, 86); // over the top to the shoulders
    ctx.bezierCurveTo(150, 104, 154, 120, 150, 132); // chest
    ctx.bezierCurveTo(136, 136, 128, 108, 100, 104); // belly pulled up
    ctx.bezierCurveTo(78, 102, 70, 128, 66, 136);
    ctx.bezierCurveTo(60, 140, 52, 140, 48, 134);
    ctx.closePath();
  };
  const headPath = () => onHead(() => {
    ctx.moveTo(178, 90);
    ctx.arc(152, 90, 26, 0, Math.PI * 2);
    ctx.moveTo(130, 78); ctx.lineTo(128, 48); ctx.lineTo(148, 68); ctx.closePath(); // ears
    ctx.moveTo(156, 68); ctx.lineTo(176, 50); ctx.lineTo(172, 80); ctx.closePath();
  });
  const shape = () => { ctx.beginPath(); bodyPath(); headPath(); };
  const limbColor = look.pattern === 'rainbow' ? '#7a3cff' : look.pattern === 'galaxy' ? '#3a1a70' : look.base;

  // 1) Outline pass: everything in the dark edge colour, a bit wider. Fills go on top, so the only line
  //    left is around the outside (no seam where the legs join the body).
  ctx.save();
  if (look.pattern === 'glow') { ctx.shadowColor = look.base; ctx.shadowBlur = 25; }
  ctx.strokeStyle = edgeOf(look);
  ctx.lineJoin = 'round';
  limbs(20);
  shape();
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.restore();

  // 2) Fill pass: legs + tail, then body and head on top.
  ctx.strokeStyle = limbColor;
  limbs(14);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; // shine down the legs and tail
  ctx.lineWidth = 3;
  for (const [x1, x2] of [[56, 50], [68, 68], [132, 132], [142, 148]]) { ctx.beginPath(); ctx.moveTo(x1, 132); ctx.lineTo(x2, 158); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(46, 104); ctx.bezierCurveTo(26, 90, 22, 60, 33, 36); ctx.stroke();
  // the tops of the legs blend into the body with the same colour
  shape();
  ctx.fillStyle = fillFor();
  ctx.fill('nonzero');

  // Pattern details, clipped to the body + head.
  ctx.save();
  shape();
  ctx.clip();
  ctx.fillStyle = look.dark;
  if (look.pattern === 'stripes') for (let k = 0; k < 7; k++) { ctx.beginPath(); ctx.ellipse(60 + k * 16, 70 + (k % 2) * 6, 4, 30, 0.35, 0, Math.PI * 2); ctx.fill(); }
  if (look.pattern === 'spots' || look.pattern === 'calico') {
    const cols = look.pattern === 'calico' ? ['#f08a24', '#2b2724'] : [look.dark];
    for (let k = 0; k < 7; k++) { ctx.fillStyle = cols[k % cols.length]; ctx.beginPath(); ctx.ellipse(55 + r() * 110, 55 + r() * 70, 8 + r() * 10, 6 + r() * 8, r() * 3, 0, Math.PI * 2); ctx.fill(); }
  }
  if (look.pattern === 'cracks') {
    ctx.strokeStyle = look.dark; ctx.lineWidth = 3; ctx.shadowColor = '#ff7a1f'; ctx.shadowBlur = 8;
    for (let k = 0; k < 9; k++) { ctx.beginPath(); let x = 50 + r() * 110, y = 50 + r() * 70; ctx.moveTo(x, y); for (let j = 0; j < 3; j++) { x += (r() - 0.5) * 30; y += (r() - 0.5) * 30; ctx.lineTo(x, y); } ctx.stroke(); }
  }
  if (look.pattern === 'galaxy') {
    const g = ctx.createRadialGradient(110, 80, 5, 110, 80, 90); g.addColorStop(0, 'rgba(160,80,255,0.7)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 200, 200);
    ctx.fillStyle = '#ffffff';
    for (let k = 0; k < 28; k++) { ctx.beginPath(); ctx.arc(45 + r() * 135, 45 + r() * 95, 0.6 + r() * 1.6, 0, Math.PI * 2); ctx.fill(); }
  }
  if (look.pattern === 'metal') { ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.beginPath(); ctx.ellipse(95, 70, 30, 7, -0.4, 0, Math.PI * 2); ctx.fill(); }
  // glossy 3D shine on the back, darker underneath
  const gloss = ctx.createRadialGradient(92, 52, 4, 92, 60, 75);
  gloss.addColorStop(0, 'rgba(255,255,255,0.55)');
  gloss.addColorStop(0.35, 'rgba(255,255,255,0.12)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(0, 0, 200, 200);
  const belly = ctx.createLinearGradient(0, 96, 0, 140);
  belly.addColorStop(0, 'rgba(0,0,0,0)');
  belly.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = belly;
  ctx.fillRect(0, 96, 200, 50);
  ctx.restore();

  // Head drawn again on top so it sits in front of the shoulders, with its own soft outline and shine.
  ctx.save();
  ctx.beginPath(); headPath();
  ctx.fillStyle = fillFor();
  ctx.fill();
  ctx.clip();
  if (look.pattern === 'stripes') { ctx.fillStyle = look.dark; onHead(() => { for (const x of [146, 152, 158]) { ctx.beginPath(); ctx.ellipse(x, 68, 1.8, 7, 0, 0, Math.PI * 2); ctx.fill(); } }); }
  if (look.pattern === 'galaxy') { ctx.fillStyle = '#fff'; for (let k = 0; k < 10; k++) { ctx.beginPath(); ctx.arc(126 + r() * 60, 52 + r() * 60, 0.6 + r() * 1.4, 0, Math.PI * 2); ctx.fill(); } }
  onHead(() => {
    const headGloss = ctx.createRadialGradient(144, 76, 2, 150, 86, 30);
    headGloss.addColorStop(0, 'rgba(255,255,255,0.5)');
    headGloss.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = headGloss;
    ctx.fillRect(110, 50, 80, 70);
  });
  ctx.restore();
  ctx.save();
  ctx.beginPath(); onHead(() => { ctx.moveTo(178, 90); ctx.arc(152, 90, 26, 0, Math.PI * 2); });
  ctx.strokeStyle = edgeOf(look);
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();

  // crisp shine streak along the arched back
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(62, 74); ctx.bezierCurveTo(74, 54, 96, 48, 114, 52); ctx.stroke();

  onHead(() => {
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(152, 90, 21, 3.7, 4.5); ctx.stroke();
    // Inner ears.
    ctx.fillStyle = 'rgba(255,150,170,0.55)';
    ctx.beginPath(); ctx.moveTo(133, 74); ctx.lineTo(131, 56); ctx.lineTo(143, 68); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(160, 69); ctx.lineTo(172, 57); ctx.lineTo(169, 76); ctx.closePath(); ctx.fill();

    // Big scared eyes + tiny mouth.
    if (extra !== 'Shades') for (const ex of [141, 164]) {
      ctx.save();
      ctx.shadowColor = look.eye; ctx.shadowBlur = 10;
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(ex, 89, 10, 11, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.ellipse(ex, 89, 10, 11, 0, 0, Math.PI * 2); ctx.stroke();
      const iris = ctx.createRadialGradient(ex, 92, 1, ex + 1, 90, 8);
      iris.addColorStop(0, shade(look.eye.startsWith('#') ? look.eye : '#9fd0ff', 0.25));
      iris.addColorStop(1, shade(look.eye.startsWith('#') ? look.eye : '#9fd0ff', -0.25));
      ctx.fillStyle = iris; ctx.beginPath(); ctx.arc(ex + 1, 90, 7.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(ex + 1, 90, 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex - 2, 86.5, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(ex + 3, 93, 1, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#3a1a1a';
    ctx.beginPath(); ctx.ellipse(151, 106, 3.5, 4.5, 0, 0, Math.PI * 2); ctx.fill();
    // whiskers
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1.2;
    for (const [x1, y1, x2, y2] of [[132, 101, 116, 97], [132, 105, 116, 107], [170, 101, 186, 97], [170, 105, 186, 107]]) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
    if (extra) accessory(ctx, extra);
  });
  ctx.restore();
}

/** Rare extras, drawn on top of the cat (same 200×200 box). */
function accessory(ctx, kind) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (kind === 'Scarf') {
    ctx.fillStyle = '#e8384f'; ctx.strokeStyle = '#8f1526'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.ellipse(146, 114, 22, 8, -0.15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(134, 116); ctx.lineTo(128, 142); ctx.lineTo(140, 140); ctx.lineTo(142, 118); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#fff3'; ctx.lineWidth = 3; for (const y of [124, 132]) { ctx.beginPath(); ctx.moveTo(130, y); ctx.lineTo(140, y - 1); ctx.stroke(); }
  } else if (kind === 'Bow tie') {
    ctx.fillStyle = '#2f63c9'; ctx.strokeStyle = '#132f6b'; ctx.lineWidth = 2.5;
    for (const sx of [-1, 1]) { ctx.beginPath(); ctx.moveTo(151, 117); ctx.lineTo(151 + sx * 16, 108); ctx.lineTo(151 + sx * 16, 126); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    ctx.beginPath(); ctx.arc(151, 117, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  } else if (kind === 'Headphones') {
    ctx.strokeStyle = '#2b2b33'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(152, 88, 31, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
    ctx.fillStyle = '#ff4d8d'; ctx.strokeStyle = '#2b2b33'; ctx.lineWidth = 2.5;
    for (const x of [122, 182]) { ctx.beginPath(); ctx.ellipse(x, 92, 7, 11, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  } else if (kind === 'Shades') {
    ctx.fillStyle = '#111'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
    for (const x of [141, 164]) { ctx.beginPath(); ctx.ellipse(x, 90, 11, 8, 0, 0, Math.PI * 2); ctx.fill(); }
    ctx.beginPath(); ctx.moveTo(150, 88); ctx.lineTo(155, 88); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 2;
    for (const x of [137, 160]) { ctx.beginPath(); ctx.moveTo(x, 87); ctx.lineTo(x + 5, 85); ctx.stroke(); }
  } else if (kind === 'Top hat') {
    ctx.fillStyle = '#1d1d24'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(152, 66, 24, 5, -0.1, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.rect(139, 34, 26, 32); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#c9302c'; ctx.fillRect(139, 56, 26, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(142, 37, 4, 18);
  } else if (kind === 'Crown') {
    const g = ctx.createLinearGradient(136, 40, 168, 66); g.addColorStop(0, '#fff2a8'); g.addColorStop(1, '#d19a12');
    ctx.fillStyle = g; ctx.strokeStyle = '#8a5a00'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(134, 66); ctx.lineTo(136, 44); ctx.lineTo(145, 56); ctx.lineTo(152, 40); ctx.lineTo(159, 56); ctx.lineTo(168, 44); ctx.lineTo(170, 66); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#e8384f'; ctx.beginPath(); ctx.arc(152, 60, 3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3fa3ff'; for (const x of [141, 163]) { ctx.beginPath(); ctx.arc(x, 61, 2.2, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.restore();
}

/** Xmas backdrop: falling snowflakes (six arms with little branches) and soft snow dots. */
function snowflake(ctx, cx, cy, rad, rot) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1, rad * 0.16);
  for (let a = 0; a < 6; a++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(0, -rad);
    ctx.moveTo(0, -rad * 0.55); ctx.lineTo(-rad * 0.28, -rad * 0.8);
    ctx.moveTo(0, -rad * 0.55); ctx.lineTo(rad * 0.28, -rad * 0.8);
    ctx.stroke();
  }
  ctx.restore();
}
function snowfall(ctx, x, y, w, h, r) {
  ctx.save();
  for (let k = 0; k < 40; k++) { // tiny snow dots
    ctx.fillStyle = `rgba(255,255,255,${0.12 + r() * 0.25})`;
    ctx.beginPath(); ctx.arc(x + r() * w, y + r() * h, (0.8 + r() * 1.6) * (w / 230), 0, Math.PI * 2); ctx.fill();
  }
  for (let k = 0; k < 18; k++) { // snowflakes, some big and faint, some small and bright
    const big = r() < 0.3;
    ctx.strokeStyle = `rgba(225,240,255,${big ? 0.14 + r() * 0.1 : 0.3 + r() * 0.3})`;
    snowflake(ctx, x + 10 + r() * (w - 20), y + 10 + r() * (h - 20), (big ? 11 + r() * 7 : 4 + r() * 4) * (w / 230), r() * Math.PI);
  }
  ctx.restore();
}

const usdShort = (usd) => (usd >= 1e9 ? `$${+(usd / 1e9).toFixed(2)}B` : usd >= 1e6 ? `$${+(usd / 1e6).toFixed(1)}M` : usd >= 1e3 ? `$${+(usd / 1e3).toFixed(1)}K` : `$${+(+usd).toFixed(2)}`);

/** One card at (x, y). `label` replaces the price pill text when given (e.g. "Owned"). */
export function drawCard(ctx, cat, x, y, w = CARD_W, h = CARD_H, label = null) {
  const bg = BACKDROP_LOOKS[cat.backdrop] ?? '#4f6470';
  ctx.save();
  roundRect(ctx, x, y, w, h, 18);
  ctx.clip();
  const g = ctx.createRadialGradient(x + w / 2, y + h * 0.42, 10, x + w / 2, y + h * 0.42, h * 0.75);
  g.addColorStop(0, shade(bg, 0.16));
  g.addColorStop(1, shade(bg, -0.12));
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  // symbols
  const r = rng((cat.number % 1_000_003) * 7 + 3);
  if (cat.backdrop === 'Xmas') snowfall(ctx, x, y, w, h, r);
  else {
    ctx.fillStyle = 'rgba(0,0,0,0.13)';
    for (let k = 0; k < 16; k++) symbol(ctx, cat.symbol, x + 14 + r() * (w - 28), y + 14 + r() * (h - 28), 6 + r() * 5);
  }
  // cat
  const img = CAT_IMAGES.get(catSlug(cat.model));
  if (img) {
    // fit the picture in the card above the price pill, with a soft shadow under the paws
    // Every cat stands on the same floor line (just above the price pill) at about the same size; halos, flames
    // and wings stick up above it instead of shrinking the cat.
    const k = w / 230;
    const maxW = 190 * k, maxH = 214 * k, floor = y + 230 * k;
    const sc = Math.min(maxW / img.width, maxH / img.height);
    const iw = img.width * sc, ih = img.height * sc;
    const ix = x + (w - iw) / 2, iy = floor - ih;
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath(); ctx.ellipse(x + w / 2, iy + ih - 4 * k, iw * 0.38, 7 * k, 0, 0, Math.PI * 2); ctx.fill();
    ctx.drawImage(img, ix, iy, iw, ih);
  } else {
    drawCat(ctx, MODEL_LOOKS[cat.model] ?? MODEL_LOOKS.Ginger, x + (w - 200 * (w / 230)) / 2 - 12 * (w / 230), y + 40 * (w / 230), w / 230, cat.number, cat.extra ?? null);
  }
  // ribbon (#number) across the top-right corner
  ctx.save();
  // (w-38, 38) is the middle of the part of the ribbon you can see (it runs from the top edge to the right edge)
  ctx.translate(x + w - 38, y + 38);
  ctx.rotate(Math.PI / 4);
  const ribbon = tierLookup(cat) === 'mythic' ? MYTHIC_RIBBON[catSlug(cat.model)] : tierLookup(cat) === 'xmas' ? '#9fdcff' : null; // Xmas: ice blue like the ring
  ctx.fillStyle = ribbon ?? shade(bg, -0.28);
  ctx.fillRect(-100, -12, 200, 24); // long enough that the card's edge trims it, so it meets the frame
  ctx.fillStyle = ribbon && lum(ribbon) > 0.62 ? (tierLookup(cat) === 'xmas' ? '#0b2a40' : '#1a1a1a') : '#ffffff';
  ctx.font = '800 13px CrashBold';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const numText = `#${catNo(cat.number)}`;
  const m = ctx.measureText(numText);
  // centre by the real ink of the text, not the font's line box
  ctx.fillText(numText, (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  ctx.restore();
  // price pill
  const text = label ?? usdShort(cat.price);
  ctx.font = '800 18px CrashBold';
  const pw = ctx.measureText(text).width + 34;
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  roundRect(ctx, x + (w - pw) / 2, y + h - 56, pw, 34, 17);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h - 38);
  ctx.restore();
  // Every cat: a glowing frame and a badge in its rarity's colors (common → mythic).
  const tier = tierLookup(cat);
  const look = FRAME_LOOKS[tier] ?? FRAME_LOOKS.common;
  const k = w / 230;
  ctx.save();
  let fg;
  if (look.colors.length > 1) {
    fg = ctx.createLinearGradient(x, y, x + w, y + h);
    look.colors.forEach((col, i) => fg.addColorStop(i / (look.colors.length - 1), col));
  } else fg = look.colors[0];
  if (look.ice) drawIceRing(ctx, x, y, w, h, k, cat.number);
  else {
    ctx.shadowColor = look.glow;
    ctx.shadowBlur = look.blur * k;
    ctx.strokeStyle = fg;
    ctx.lineWidth = 5 * k;
    roundRect(ctx, x + 2.5 * k, y + 2.5 * k, w - 5 * k, h - 5 * k, 16 * k);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  const badge = tier.toUpperCase();
  ctx.font = `800 ${Math.round(12 * k)}px CrashBold`;
  const bw = ctx.measureText(badge).width + 18 * k;
  ctx.fillStyle = fg;
  roundRect(ctx, x + 12 * k, y + 12 * k, bw, 22 * k, 11 * k);
  ctx.fill();
  ctx.fillStyle = look.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badge, x + 12 * k + bw / 2, y + 23.5 * k);
  ctx.restore();
}

/** Xmas cats: a frozen ring instead of a glowing one: a thick ice band, a white frost highlight, icicles hanging
 *  from the top edge, snow piled on the bottom edge and a few frost sparkles. */
function drawIceRing(ctx, x, y, w, h, k, seed) {
  ctx.save();
  const ice = ctx.createLinearGradient(x, y, x + w, y + h);
  ['#f2fbff', '#9fdcff', '#d8f3ff', '#5fb9ec', '#eaf8ff'].forEach((c, i, a) => ice.addColorStop(i / (a.length - 1), c));
  // glowing ice: two passes of a cold blue glow, then the band itself
  ctx.strokeStyle = ice;
  ctx.lineWidth = 8 * k;
  for (const [glow, blur] of [['rgba(120,210,255,0.95)', 22], ['rgba(200,240,255,0.9)', 10]]) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = blur * k;
    roundRect(ctx, x + 4 * k, y + 4 * k, w - 8 * k, h - 8 * k, 16 * k);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  // frosty edges: a bright line on the outside, a pale one on the inside
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 1.5 * k;
  roundRect(ctx, x + 1 * k, y + 1 * k, w - 2 * k, h - 2 * k, 18 * k);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(200,240,255,0.7)';
  roundRect(ctx, x + 8 * k, y + 8 * k, w - 16 * k, h - 16 * k, 12 * k);
  ctx.stroke();
  const r = rng(seed * 13 + 5);
  // icicles along the top (clear of the badge on the left and the ribbon on the right)
  const icicle = ctx.createLinearGradient(0, y + 6 * k, 0, y + 34 * k);
  icicle.addColorStop(0, 'rgba(235,250,255,0.98)');
  icicle.addColorStop(1, 'rgba(150,215,250,0.85)');
  ctx.fillStyle = icicle;
  ctx.strokeStyle = 'rgba(70,150,200,0.6)';
  ctx.lineWidth = 0.8 * k;
  ctx.shadowColor = 'rgba(150,225,255,0.9)'; // the icicles glow too
  ctx.shadowBlur = 6 * k;
  for (let ix = x + 84 * k; ix < x + w - 78 * k;) {
    const iw = (6 + r() * 6) * k, ih = (10 + r() * 18) * k;
    ctx.beginPath();
    ctx.moveTo(ix, y + 7 * k);
    ctx.lineTo(ix + iw, y + 7 * k);
    ctx.lineTo(ix + iw * (0.4 + r() * 0.2), y + 7 * k + ih);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ix += iw + r() * 3 * k;
  }
  // icicles down the sides, just under the top corners
  for (const side of [0, 1]) {
    for (let iy = y + 60 * k; iy < y + 120 * k; iy += (14 + r() * 10) * k) {
      const len = (6 + r() * 8) * k, th = (5 + r() * 3) * k;
      const ex = side ? x + w - 7 * k : x + 7 * k;
      ctx.beginPath();
      ctx.moveTo(ex, iy);
      ctx.lineTo(ex, iy + th);
      ctx.lineTo(ex + (side ? -len : len), iy + th * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.shadowBlur = 0;
  // snow piled along the bottom edge
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(120,190,230,0.8)';
  ctx.shadowBlur = 3 * k;
  for (let sx = x + 10 * k; sx < x + w - 10 * k; sx += (10 + r() * 8) * k) {
    ctx.beginPath();
    ctx.ellipse(sx, y + h - 6 * k, (7 + r() * 5) * k, (3 + r() * 3) * k, 0, Math.PI, 0);
    ctx.fill();
  }
  ctx.shadowBlur = 0;
  // frost sparkles, glowing
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(190,240,255,1)';
  ctx.shadowBlur = 8 * k;
  for (const [sx, sy, sz] of [[x + 6, y + h * 0.42, 5], [x + w - 6, y + h * 0.58, 6], [x + w * 0.5, y + 5, 4], [x + 6, y + h - 40 * k, 4], [x + w - 6, y + 30 * k, 4]]) {
    const z = sz * k;
    ctx.beginPath();
    ctx.moveTo(sx, sy - z); ctx.lineTo(sx + z * 0.25, sy - z * 0.25); ctx.lineTo(sx + z, sy); ctx.lineTo(sx + z * 0.25, sy + z * 0.25);
    ctx.lineTo(sx, sy + z); ctx.lineTo(sx - z * 0.25, sy + z * 0.25); ctx.lineTo(sx - z, sy); ctx.lineTo(sx - z * 0.25, sy - z * 0.25);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// Frame + badge look per rarity. cats.js tells us each cat's rarity (setCatTiers) to avoid a circular import.
const FRAME_LOOKS = {
  common: { colors: ['#b8c2cc'], glow: 'rgba(184,194,204,0.45)', blur: 6, text: '#1b232b' },
  uncommon: { colors: ['#4dd96b'], glow: 'rgba(77,217,107,0.6)', blur: 9, text: '#0d2414' },
  rare: { colors: ['#3fa3ff'], glow: 'rgba(63,163,255,0.65)', blur: 10, text: '#08192b' },
  epic: { colors: ['#c06bff', '#8a3dff'], glow: 'rgba(179,92,255,0.7)', blur: 12, text: '#ffffff' },
  legendary: { colors: ['#ffd34f', '#ff9a1f'], glow: 'rgba(255,176,32,0.8)', blur: 14, text: '#2a1700' },
  mythic: { colors: ['#ff4fd8', '#ffd34f', '#4fd8ff'], glow: 'rgba(255,79,216,0.8)', blur: 14, text: '#1a0f22' },
  xmas: { colors: ['#e8f8ff', '#8fd8ff'], glow: 'rgba(143,216,255,0.8)', blur: 0, text: '#0b2a40', ice: true }, // ice ring, see drawIceRing
};
let tierLookup = (cat) => (cat.price >= 1e9 ? 'mythic' : 'common');
export const setCatTiers = (fn) => { tierLookup = (cat) => fn(cat.model) ?? 'common'; };

/** Grid of up to 9 cards with a title bar. */
export function renderCatGrid({ title, subtitle, cats, labels = null }) {
  if (!canvas) return null;
  const cols = 3, gap = 16, top = 86;
  const rows = Math.max(1, Math.ceil(cats.length / cols));
  const W = cols * CARD_W + (cols + 1) * gap;
  const H = top + rows * CARD_H + (rows + 1) * gap - gap;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#17212b';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 26px CrashBold';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(title, gap + 4, 40);
  ctx.fillStyle = '#8d9ba8';
  ctx.font = '600 17px CrashSemi';
  ctx.fillText(subtitle, gap + 4, 66);
  cats.forEach((cat, k) => drawCard(ctx, cat, gap + (k % cols) * (CARD_W + gap), top + Math.floor(k / cols) * (CARD_H + gap), CARD_W, CARD_H, labels?.[k] ?? null));
  if (!cats.length) {
    ctx.fillStyle = '#8d9ba8';
    ctx.font = '600 20px CrashSemi';
    ctx.textAlign = 'center';
    ctx.fillText('Nothing here yet.', W / 2, top + CARD_H / 2);
  }
  return c.toBuffer('image/png');
}

/** One big card on its own (for buy confirmations and "you bought" posts). */
export function renderCatCard(cat, label = null) {
  if (!canvas) return null;
  const c = canvas.createCanvas(CARD_W * 1.5, CARD_H * 1.5);
  const ctx = c.getContext('2d');
  drawCard(ctx, cat, 0, 0, CARD_W * 1.5, CARD_H * 1.5, label);
  return c.toBuffer('image/png');
}

const TIER_COLORS = { common: '#9aa7b4', uncommon: '#4dd96b', rare: '#3fa3ff', epic: '#b35cff', legendary: '#ffb020', mythic: '#ff4fd8', xmas: '#8fd8ff' };
const cleanText = (t) => String(t ?? '').replace(/[^\p{L}\p{N}\s.,:$'!&()_#+\-/;]/gu, '').replace(/\s+/g, ' ').trim();

/**
 * Modern gift picture: "<from> sent you a gift" pill, the cat card glowing in the middle, its name, a rarity
 * badge and three info chips (model, backdrop, symbol).
 * @param {{ from: string, to?: string, cat: object, tier: string, value: string }} o
 */
export function renderCatGift({ from, to, cat, tier, value }) {
  if (!canvas) return null;
  const W = 620, H = 760;
  const c = canvas.createCanvas(W, H);
  const ctx = c.getContext('2d');
  const bd = BACKDROP_LOOKS[cat.backdrop] ?? '#4f6470';
  const tc = TIER_COLORS[tier] ?? TIER_COLORS.common;

  // background: deep navy with a soft glow in the cat's backdrop colour
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0e141b');
  bg.addColorStop(1, '#17212b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, 330, 20, W / 2, 330, 330);
  glow.addColorStop(0, `${shade(bd, 0.1).replace('rgb', 'rgba').replace(')', ',0.55)')}`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  // a few sparkles
  const r = rng((cat.number % 1_000_003) * 13 + 5);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  for (let k = 0; k < 18; k++) { const sx = 30 + r() * (W - 60), sy = 90 + r() * 400; if (sx > 150 && sx < 470) continue; symbol(ctx, 'Sparkles', sx, sy, 2 + r() * 4); }

  // top pill
  const who = cleanText(from) || 'Someone';
  const rest = to ? ` sent ${cleanText(to)} a gift` : ' sent you a gift';
  ctx.font = '800 21px CrashBold';
  const wName = ctx.measureText(who).width;
  ctx.font = '600 21px CrashSemi';
  const wRest = ctx.measureText(rest).width;
  const pw = wName + wRest + 70, px = (W - pw) / 2;
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  roundRect(ctx, px, 26, pw, 44, 22); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  // little gift icon
  { const gx = px + 18, gy = 37;
    ctx.fillStyle = '#ff4d5e'; roundRect(ctx, gx, gy + 6, 22, 17, 3); ctx.fill();
    ctx.fillStyle = '#ff6b7a'; roundRect(ctx, gx - 2, gy + 1, 26, 7, 2); ctx.fill();
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(gx + 9, gy + 1, 4, 22);
    ctx.beginPath(); ctx.ellipse(gx + 7, gy - 1, 5, 3, 0.5, 0, Math.PI * 2); ctx.ellipse(gx + 15, gy - 1, 5, 3, -0.5, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#ffffff'; ctx.font = '800 21px CrashBold'; ctx.fillText(who, px + 50, 49);
  ctx.fillStyle = '#b8c4d0'; ctx.font = '600 21px CrashSemi'; ctx.fillText(rest, px + 50 + wName, 49);

  // the card, with a drop shadow and a thin rarity-coloured ring
  const cw = 300, ch = 390, cx = (W - cw) / 2, cy = 96;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 14;
  ctx.fillStyle = bd; roundRect(ctx, cx, cy, cw, ch, 22); ctx.fill();
  ctx.restore();
  drawCard(ctx, cat, cx, cy, cw, ch, value);
  ctx.strokeStyle = tc; ctx.lineWidth = 3; ctx.globalAlpha = 0.9;
  roundRect(ctx, cx - 4, cy - 4, cw + 8, ch + 8, 25); ctx.stroke();
  ctx.globalAlpha = 1;

  // name + rarity badge
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff'; ctx.font = '800 34px CrashBold';
  ctx.fillText(`${kindName(cat)} #${catNo(cat.number)}`, W / 2, 540);
  ctx.font = '800 15px CrashBold';
  const label = tier.toUpperCase();
  const bw = ctx.measureText(label).width + 28;
  ctx.fillStyle = `${tc}33`; roundRect(ctx, (W - bw) / 2, 556, bw, 28, 14); ctx.fill();
  ctx.strokeStyle = tc; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = tc; ctx.textBaseline = 'middle'; ctx.fillText(label, W / 2, 571);

  // info chips
  const chips = [['MODEL', cat.model], ['BACKDROP', cat.backdrop], ['SYMBOL', cat.backdrop === 'Xmas' ? 'Snowflakes' : cat.symbol]];
  const gw = 172, gap = 14, gx = (W - (gw * 3 + gap * 2)) / 2, gy = 604;
  chips.forEach(([k, v], i) => {
    const x = gx + i * (gw + gap);
    ctx.fillStyle = 'rgba(255,255,255,0.06)'; roundRect(ctx, x, gy, gw, 70, 16); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#8796a5'; ctx.font = '700 13px CrashSemi'; ctx.fillText(k, x + gw / 2, gy + 22);
    ctx.fillStyle = '#ffffff'; ctx.font = '800 20px CrashBold'; ctx.fillText(cleanText(v), x + gw / 2, gy + 48);
  });
  ctx.fillStyle = '#6b7a89'; ctx.font = '600 14px CrashSemi';
  ctx.fillText('Note: this is fake crypto.', W / 2, 718);
  return c.toBuffer('image/png');
}
