import { isDoll } from './dolls.js';
import { isDog } from './dogs.js';
import { isLubu } from './lubus.js';
// Ribits: collectible frogs sold in !shop next to the Scared Cats, paid with play-money coins.
// 54 designs ranked plainest → best looking, $95M (Camo Hop) to $750M (Void Ribit), with the same rarity tiers
// as the cats. They work exactly like cats (shop, !cats, gift, trade, packs, !qs); only the name on them differs.
// Pictures: assets/cats/<slug>.png (the owner's own designs).
export const RIBIT_MODELS = [
  'Camo Hop', 'Leopard Hop', 'Tiger Ribit', 'Checkered', 'Moo Hop', 'Patches', 'Sweater', 'Brickhop', 'Sprinkles',
  'Strawberry', 'Cotton Fluff', 'Pastel', 'Sakura Hop', 'Sailor', 'Sundae Hop', 'Slimy', 'Mossback', 'Jungle',
  'Hibiscus', 'Sunset', 'Dreamy', 'Sky Hop', 'Snowdrift', 'Splash', 'Yin Yang Hop', 'Bonehop', 'Boulder',
  'Reef Hop', 'Hazmat Hop', 'Count Croak', 'Witchy', 'Robo Hop', 'Rose Gold', 'Chrome', 'Rainbow Hop', 'Prism Hop',
  'Magma Hop', 'Wireframe', 'Amethyst Hop', 'Emerald Hop', 'Glacier Hop', 'Opaline', 'Pearlescent', 'Glitch Hop', 'Shades',
  'Starry Night', 'Astro Hop', 'Cosmo Hop', 'Stardust Hop', 'Aurora Ribit', 'Frostfire', 'Angel Hop', 'King Ribit', 'Void Ribit',
];
// The second set of 50 (added Dec 11), also ranked plainest → best looking, on the same $95M → $750M curve and tiers.
export const RIBIT_MODELS_2 = [
  'Pink Camo', 'Blue Camo', 'Red Camo', 'Snow Camo', 'Night Camo', 'Purple Camo', 'Gold Camo', 'Dairy Hop', 'Slime Drip', 'Shark Hop',
  'Snow Day', 'Reindeer Hop', 'Frosty Hop', 'Jack Ribit', 'Blossom Hop', 'Bloom Hop', 'Hex Hop', 'Santa Ribit', 'Cosmic Goo', 'Lava Rock',
  'Ember Hop', 'Ninja Ribit', 'Toxic Hood', 'Hot Wire', 'Cyber Croak', 'Spacewalker', 'Bling Hop', 'Silver Ribit', 'Reaper Ribit', 'Tidal Hop',
  'Storm Croak', 'Blaze Ribit', 'Spirit Flame', 'Shadow Volt', 'Holo Ribit', 'Boss Ribit', 'Samurai Ribit', 'Saturn Hop', 'Frost Spike', 'Frost Giant',
  'Jade Croak', 'Ruby Ribit', 'Sapphire Ribit', 'Gold Ribit', 'Nebula Hop', 'Spectrum Hop', 'Devil Ribit', 'Cherub Hop', 'Seraph Hop', 'Emperor Ribit',
];
// The first 50 designs (drawn ones, replaced Dec 11 by the owner's own art). Owned ones move to the new design
// at the same spot in the ranking, so they keep about the same rarity and price.
export const OLD_RIBIT_MODELS = [
  'Lilypad', 'Pondweed', 'Puddle', 'Mudskip', 'Pebblefrog', 'Fernleaf', 'Cloverhop', 'Sprout', 'Bluebell', 'Peachy',
  'Lemonade', 'Berry Hop', 'Polka', 'Tadpole', 'Bog', 'Toadstool', 'Leapfrog', 'Bullfrog', 'Treefrog', 'Marsh',
  'Raincoat', 'Duckweed', 'Bubblegum Frog', 'Minty Hop', 'Camo Croak', 'Tiger Hop', 'Zebra Hop', 'Dart', 'Golden Eye', 'Firefly',
  'Glowtoad', 'Ice Pond', 'Lava Hop', 'Neon Croak', 'Toxic Dart', 'Starry', 'Royal Toad', 'Croaker', 'Rainbow Leap', 'Galaxy Hop',
  'Crystal Croak', 'Inferno Toad', 'Aurora Hop', 'Holo Hop', 'Midas', 'Thunderfrog', 'Nebula Leap', 'Frog Prince', 'Cosmic Croak', 'Celestial Ribit',
];
export const RIBIT_MIN = 95_000_000, RIBIT_MAX = 750_000_000;
// Mythic Ribits (added Dec 11): 15 one-of-one frogs, ranked least → most cool, priced $1B → $5B like the Mythic
// cats, with the grey backdrop and the glowing mythic frame. Numbered #R15 (least cool) to #R1 (coolest).
export const MYTHIC_RIBITS = [
  'Moonpearl', 'Iridia', 'Crystalline', 'Forest Spirit', 'Temple Golem', 'Lunar Ribit', 'Glacius', 'Jade Knight', 'Obsidian Ribit', 'Tempest Ribit', 'Phantom Ribit', 'Archmage', 'Galaxia', 'Golden Monarch', 'Phoenix Ribit',
];
const SET = new Set([...RIBIT_MODELS, ...RIBIT_MODELS_2, ...OLD_RIBIT_MODELS, ...MYTHIC_RIBITS]);
/** Old design name → the new design at the same rank. */
export const RIBIT_RENAME = Object.fromEntries(OLD_RIBIT_MODELS.map((m, j) => [m, RIBIT_MODELS[Math.round((j * (RIBIT_MODELS.length - 1)) / (OLD_RIBIT_MODELS.length - 1))]]));
export const isRibit = (cat) => SET.has(cat?.model ?? cat);
/** 'Ribit' for frogs, 'Doll' for dolls, 'Scared Cat' for everything else. */
export const kindName = (cat) => (isRibit(cat) ? 'Ribit' : isDoll(cat) ? 'Doll' : isDog(cat) ? 'Calm Dog' : isLubu(cat) ? 'Lubu' : 'Scared Cat');
