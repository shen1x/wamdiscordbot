// Scared Cats: collectible cats sold in !shop, paid with play-money coins. $60M (plainest) to $500M (best looking).
// Mythic cats: 50 one-of-one designs, numbered #1 (Event Horizon, the coolest) to #50 (Lynx). Each 2-hour drop has a
// 35% chance to include one that isn't sold yet, priced $1B to $5B. Every other cat is numbered in order from #51.
//
//   !shop            browse the listings (6 per page), sort by price, pick one to buy (you confirm first)
//   !cats [@user]    see the cats someone owns
//
// Every cat has a number (mythics #1–#50, the rest from #51 in order), one of 50 designs (common → legendary) or 50 mythic designs, a backdrop and a symbol.
// Rarer ones cost more. Every design exists once. The item shop shows 50 items (cats, Ribits, Dolls and Calm Dogs) and is replaced with 50 new ones every hour.
// store.data.cats = { minted, used: [numbers], listings: [Cat], owned: [Cat & { owner, t, paidUsd }] }

import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder, UserSelectMenuBuilder } from 'discord.js';
import { PREFIX as P, NO_BUY_IDS } from './config.js';
import { COLORS, makeEmbed, fmtUsd, coinAmount, safeHandler } from './util.js';
import { charge, walletUsd , spendableUsd } from './usernames.js';
import { renderCatGrid, renderCatCard, renderCatGift, BACKDROP_LOOKS, SYMBOLS, hasCatImage, catSlug, setCatTiers, catNo, parseCatNo, XMAS_BASE, RIBIT_MYTHIC_BASE, DOLL_MYTHIC_BASE, LUBU_MYTHIC_BASE, WATCH_MYTHIC_BASE } from './catchart.js';
import { canvas as canvasReady } from './canvas.js';
import { logActivity } from './activity.js';
import { createGift, closedGift } from './giftopen.js';
import { dec10, onDec10 } from './live.js';
import { DOLL_MODELS, DOLL_MIN, DOLL_MAX, MYTHIC_DOLLS, isDoll } from './dolls.js';
import { DOG_MODELS, DOG_MIN, DOG_MAX, isDog } from './dogs.js';
import { LUBU_MODELS, LUBU_MIN, LUBU_MAX, MYTHIC_LUBUS, isLubu } from './lubus.js';
import { WATCH_MODELS, WATCH_MIN, WATCH_MAX, MYTHIC_WATCHES, isWatch } from './watches.js';
import { RIBIT_MODELS, RIBIT_MODELS_2, MYTHIC_RIBITS, RIBIT_MIN, RIBIT_MAX, RIBIT_RENAME, isRibit, kindName } from './ribits.js';
export { RIBIT_MODELS, isRibit, kindName };

export const CATS = {
  name: 'Scared Cat',
  baseUsd: 60_000_000,  // the cheapest cat (Tabby); the best looking is $500M
  perPage: 6,
  // The shop: everyone sees the same 12 cats. Every hour the whole shop is replaced with 12 new cats.
  // Every design exists once: when it's bought it's gone for good.
  dropMs: 60 * 60 * 1000, // a new drop every hour (every 2 hours until the Dec 10 update is released)
  perDrop: 50,  // items per shop (cats, Ribits, Dolls and Calm Dogs, picked at random)
  dropsShown: 1,        // only the newest drop is for sale
  mythicDropChance: 0.35, // chance a drop includes one Mythic cat
  mythicRibitDropChance: 0.30, // chance a drop includes one Mythic Ribit (on top of the Mythic cat chance)
  mythicDollDropChance: 0.25,  // chance a drop includes one Mythic Doll (on top of the others)
  mythicLubuDropChance: 0.25,  // chance a drop includes one Mythic Lubu (on top of the others)
  mythicWatchDropChance: 0.25, // chance a drop includes one Mythic Swiss Watch (on top of the others)
  xmasDropChance: 0.10,   // chance a drop includes one Xmas cat (on top of the Mythic chance)
};

// The 50 designs ranked from plainest to best looking. Price climbs smoothly from $60M (first) to $500M (last);
// the better looking, the rarer it is in the shop too.
export const RANKED_MODELS = [
  'Tabby', 'Silver Tabby', 'Calico', 'Tuxedo', 'Siamese', 'Cocoa', 'Leopard', 'Snow Leopard', 'Pearl', 'Stone',
  'Amethyst', 'Nightshade', 'Frost', 'Crimson', 'Toxic', 'Sweetheart', 'Cherry Splash', 'Mummy', 'Cloud', 'Cactus',
  'Garden', 'Mushroom', 'Rose', 'Voodoo', 'Ninja', 'Skeleton', 'Slime', 'Robot', 'Magma', 'Lava',
  'Ghost', 'Angler', 'Circuit', 'Glitch', 'Crystal', 'Glacier', 'Inferno', 'Phantom', 'Thunder', 'Psychedelic',
  'Prism', 'Devil', 'Angel', 'Wildfire', 'Cosmic', 'Demon Lord', 'Seraph', 'Saturn', 'Void', 'Black Hole',
];
// The second set of 49 regular designs, also ranked plainest → best looking, fitted onto the same $60M → $500M
// curve and the same rarity tiers as the first 50 (so a mid-ranked one costs about what a mid-ranked original does).
export const RANKED_MODELS_2 = [
  'Mocha', 'Cow', 'Camo', 'Cotton', 'Cozy', 'Lavender', 'Seafoam', 'Blossom', 'Porcelain', 'Glaze',
  'Lovebug', 'Peppermint', 'Shark', 'Gamer', 'Agent', 'Punk', 'Emerald', 'Swamp', 'Splatter', 'Bramble',
  'Starlight', 'Mainframe', 'Scarlet', 'Ember', 'Grape', 'Violet', 'Quartz', 'Icewing', 'Calavera', 'Marrow',
  'Witch', 'Scanline', 'Shade', 'Molten', 'Specter', 'Wisp', 'Bluefire', 'Hexfire', 'Vampire', 'Batwing',
  'Butterfly', 'Shadowwing', 'Saint', 'Sunburst', 'Wraith', 'Nine Tails', 'Orbiter', 'Royal', 'Cherub',
];
// The third set of 50 regular designs (added Dec 2026), ranked plainest → best looking on the same curve and tiers.
export const RANKED_MODELS_3 = [
  'Checkers', 'Moss', 'Ruins', 'Fossil', 'Amber', 'Daydream', 'Pumpkin', 'Gingerbread', 'Petal', 'Rosebush',
  'Mosaic', 'Filigree', 'Yin Yang', 'Skelly', 'Goo', 'Reindeer', 'Santa', 'Spectrum', 'Shimmer', 'Smog',
  'Gale', 'Tsunami', 'Crescent', 'Reef', 'Biohazard', 'Bloodstain', 'Wizard', 'Icicle', 'Blizzard', 'Knight',
  'Iceberg', 'Geode', 'Cinder', 'Surge', 'Datamosh', 'Aurora', 'Constellation', 'Brimstone', 'Kraken', 'Samurai',
  'Eruption', 'Planet', 'Solar', 'Nightfire', 'Umbra', 'Dragon', 'Vortex', 'Regalia', 'Halo', 'Monarch',
];
// Dec 10 update (held until !release all): hourly drops and the Xmas cats.
onDec10(() => { CATS.dropMs = 60 * 60 * 1000; }); // a new shop every hour
const everyDrop = () => (CATS.dropMs === 60 * 60 * 1000 ? 'every hour' : 'every 2 hours');
// The fourth set of 100 regular designs (added Dec 10), ranked plainest → best looking on the same curve and tiers.
export const RANKED_MODELS_4 = [
  'Panda', 'Koi', 'Citrus', 'Blueberry', 'Gumball', 'Pudding', 'Sundae', 'Ice Cream', 'Shortcake', 'Biscuit',
  'Cotton Candy', 'Strawberry Swirl', 'Candy Stripe', 'Bubbles', 'Gloop', 'Lilac', 'Wisteria', 'Bloom', 'Pink Blossom', 'Meadow',
  'Sunflower', 'Overgrown', 'Rose Garden', 'Autumn', 'Honeybee', 'Harvest', 'Hallow', 'Overcast', 'Zephyr', 'Flurry',
  'Ugly Sweater', 'Snow Globe', 'Racer', 'Crater', 'Oasis', 'Bonsai', 'Seashell', 'Coral', 'Mermaid', 'Octo',
  'Jellyfish', 'Glowshroom', 'Fungi', 'Relic', 'Lunar', 'Moonlit', 'Rose Quartz', 'Aquamarine', 'Muerte', 'Sorcerer',
  'Astronaut', 'Lamplight', 'Alpine', 'Winter Stag', 'Permafrost', 'Diamond Dust', 'Frostswirl', 'Breaker', 'Blackout', 'Tempest',
  'Hazmat', 'Necro', 'Reaper', 'Neon Grid', 'Bitcrush', 'Cyborg', 'Clockwork', 'Crystalback', 'Shard', 'Rainbow Gem',
  'Iridescent', 'Rainbow Cloud', 'Peacock', 'Spirit', 'Goldwing', 'Goldvein', 'Pixie', 'Shogun', 'Anubis', 'Obsidian',
  'Caldera', 'Meteor', 'Firestorm', 'Frostflame', 'Heartfire', 'Duality', 'Abyss', 'Twilight', 'Stardust', 'Atomic',
  'Ringworld', 'Solar System', 'Sunflare', 'Leviathan', 'Wyvern', 'Crown Jewel', 'Heavenly', 'Divine', 'Singularity', 'Northern Lights',
];
const MIN_USD = 60, MAX_USD = 500;
// Mythic designs ranked from least to most cool. Each 2-hour drop has a 35% chance to include one of these;
// the cooler ones are rarer among mythics and cost more ($1B → $5B).
export const MYTHIC_MODELS = [
  'Lynx', 'Tomb', 'Tiger', 'Plum Blossom', 'Sakura', 'Cumulus', 'Snowflake', 'Shackled', 'Gilded', 'Ice Shard',
  'Venom', 'Ooze', 'Acid', 'Static', 'Shadow Smoke', 'Dryad', 'Kitsune', 'Thornrose', 'Riptide', 'Tidal',
  'Cyber', 'X-Ray', 'Hypno', 'Frostbite', 'Storm', 'Voltage', 'Soulfire', 'Pixel', 'Volcano', 'Radioactive',
  'Jester', 'Bone King', 'Steampunk', 'Treasure', 'Hologram', 'Opal', 'Neon Wraith', 'Warp', 'Orbit', 'Eldritch',
  'Nebula', 'Pharaoh', 'Golden Halo', 'Guardian', 'Hellwing', 'Astral', 'Archangel', 'Emperor', 'Phoenix', 'Event Horizon',
];
export const MYTHIC_CHANCE = 0.10;
const MYTHIC_MIN = 1000, MYTHIC_MAX = 5000;
const mythicPrice = (i) => Math.round((MYTHIC_MIN * (MYTHIC_MAX / MYTHIC_MIN) ** (i / (MYTHIC_MODELS.length - 1))) / 10) * 10;
// MYTHICS[name] = [weight among mythics, price]: weight falls from 3 (least cool) to 0.5 (coolest)
const MYTHICS = Object.fromEntries(MYTHIC_MODELS.map((m, i) => [m, [3 - 2.5 * (i / (MYTHIC_MODELS.length - 1)), mythicPrice(i)]]));
// Mythic Ribits join the same pool (same $1B → $5B curve and the same 3 → 0.5 weights, so they come up about as
// often as a Mythic cat of the same rank).
const ribitMythPrice = (i) => Math.round((MYTHIC_MIN * (MYTHIC_MAX / MYTHIC_MIN) ** (i / (MYTHIC_RIBITS.length - 1))) / 10) * 10;
MYTHIC_RIBITS.forEach((m, i) => { MYTHICS[m] = [3 - 2.5 * (i / (MYTHIC_RIBITS.length - 1)), ribitMythPrice(i)]; });
// Mythic Dolls: same $1B → $5B curve and 3 → 0.5 weights.
const dollMythPrice = (i) => Math.round((MYTHIC_MIN * (MYTHIC_MAX / MYTHIC_MIN) ** (i / (MYTHIC_DOLLS.length - 1))) / 10) * 10;
MYTHIC_DOLLS.forEach((m, i) => { MYTHICS[m] = [3 - 2.5 * (i / (MYTHIC_DOLLS.length - 1)), dollMythPrice(i)]; });
// Mythic Lubus (lubus.js): same $1B → $5B curve and 3 → 0.5 weights.
const lubuMythPrice = (i) => Math.round((MYTHIC_MIN * (MYTHIC_MAX / MYTHIC_MIN) ** (i / (MYTHIC_LUBUS.length - 1))) / 10) * 10;
MYTHIC_LUBUS.forEach((m, i) => { MYTHICS[m] = [3 - 2.5 * (i / (MYTHIC_LUBUS.length - 1)), lubuMythPrice(i)]; });
// Mythic Swiss Watches (watches.js): same $1B → $5B curve and 3 → 0.5 weights.
const watchMythPrice = (i) => Math.round((MYTHIC_MIN * (MYTHIC_MAX / MYTHIC_MIN) ** (i / (MYTHIC_WATCHES.length - 1))) / 10) * 10;
MYTHIC_WATCHES.forEach((m, i) => { MYTHICS[m] = [3 - 2.5 * (i / (MYTHIC_WATCHES.length - 1)), watchMythPrice(i)]; });
/** Every mythic design (cats, then Ribits). */
const ALL_MYTHIC_MODELS = [...MYTHIC_MODELS, ...MYTHIC_RIBITS, ...MYTHIC_DOLLS, ...MYTHIC_LUBUS, ...MYTHIC_WATCHES];
// The two mythic pools: Mythic cats (the shop's 35% Mythic spot, Legendary/Mythic/Celestial packs) and Mythic Ribits
// (their own 30% shop spot, Mythic and Celestial packs only).
const MYTHIC_CATS = Object.fromEntries(MYTHIC_MODELS.map((m) => [m, MYTHICS[m]]));
const MYTHIC_RIBIT_TABLE = Object.fromEntries(MYTHIC_RIBITS.map((m) => [m, MYTHICS[m]]));
// Mythic Dolls: their own 25% shop spot, Celestial packs only.
const MYTHIC_DOLL_TABLE = Object.fromEntries(MYTHIC_DOLLS.map((m) => [m, MYTHICS[m]]));
// Mythic Lubus: their own 25% shop spot (shop only, not in packs).
const MYTHIC_LUBU_TABLE = Object.fromEntries(MYTHIC_LUBUS.map((m) => [m, MYTHICS[m]]));
// Mythic Swiss Watches: their own 25% shop spot (shop only, not in packs).
const MYTHIC_WATCH_TABLE = Object.fromEntries(MYTHIC_WATCHES.map((m) => [m, MYTHICS[m]]));
export const isMythic = (cat) => Boolean(MYTHICS[cat?.model ?? cat]);
// Xmas cats (added Dec 2026): 10 one-of-one holiday designs with their own 'xmas' rarity, ranked least → most cool.
// Like Mythics: each drop has a chance to include one that isn't sold yet, and once bought it never comes back.
// Priced $1B → $2.5B; the cooler ones are rarer. They get the next free number and the green Xmas backdrop.
export const XMAS_MODELS = ['Cookie', 'Candy Cane', 'Wreath', 'Present', 'Elf', 'Snowman', 'Red Nose', 'Xmas Tree', 'Jack Frost', 'Saint Nick'];
const XMAS_MIN = 1000, XMAS_MAX = 2500;
const xmasPrice = (i) => Math.round((XMAS_MIN * (XMAS_MAX / XMAS_MIN) ** (i / (XMAS_MODELS.length - 1))) / 10) * 10;
const XMAS = Object.fromEntries(XMAS_MODELS.map((m, i) => [m, [3 - 2.5 * (i / (XMAS_MODELS.length - 1)), xmasPrice(i)]]));
export const isXmas = (cat) => Boolean(XMAS[cat?.model ?? cat]);
const XMAS_BACKDROP = 'Xmas';
/** An Xmas cat's fixed number: 01 is the coolest (Saint Nick), 010 the least cool (Cookie). Shown as 01 … 010. */
export const xmasNumber = (m) => XMAS_BASE + XMAS_MODELS.length - XMAS_MODELS.indexOf(m);
/** One-of-one designs that never get new editions (Mythics and Xmas cats). */
const SPECIAL = (m) => Boolean(MYTHICS[m] || XMAS[m]);
/** A mythic's fixed number: #1 is the coolest (last in MYTHIC_MODELS), #50 the least cool. */
export const mythicNumber = (m) => (MYTHIC_WATCHES.includes(m) ? WATCH_MYTHIC_BASE + MYTHIC_WATCHES.length - MYTHIC_WATCHES.indexOf(m) : MYTHIC_LUBUS.includes(m) ? LUBU_MYTHIC_BASE + MYTHIC_LUBUS.length - MYTHIC_LUBUS.indexOf(m) : MYTHIC_DOLLS.includes(m) ? DOLL_MYTHIC_BASE + MYTHIC_DOLLS.length - MYTHIC_DOLLS.indexOf(m) : MYTHIC_RIBITS.includes(m) ? RIBIT_MYTHIC_BASE + MYTHIC_RIBITS.length - MYTHIC_RIBITS.indexOf(m) : MYTHIC_MODELS.length - MYTHIC_MODELS.indexOf(m));
const FIRST_NUMBER = MYTHIC_MODELS.length + 1; // regular cats start at #51
const MYTHIC_BACKDROP = 'Grey'; // every mythic cat has the grey backdrop
const modelPrice = (i) => (i === 0 ? MIN_USD : i === RANKED_MODELS.length - 1 ? MAX_USD
  : Math.round((MIN_USD * (MAX_USD / MIN_USD) ** (i / (RANKED_MODELS.length - 1))) / 1) * 1);
const tierFor = (i) => (i < 15 ? 'common' : i < 27 ? 'uncommon' : i < 38 ? 'rare' : i < 47 ? 'epic' : 'legendary');
// Second set: its position (0 → 1) is mapped onto the first set's price curve and tier cut-offs.
const pos2 = (j) => (j / (RANKED_MODELS_2.length - 1)) * (RANKED_MODELS.length - 1);
const modelPrice2 = (j) => Math.round((MIN_USD * (MAX_USD / MIN_USD) ** (pos2(j) / (RANKED_MODELS.length - 1))) / 1) * 1;
const tierFor2 = (j) => tierFor(Math.round(pos2(j)));
const pos3 = (j) => (j / (RANKED_MODELS_3.length - 1)) * (RANKED_MODELS.length - 1);
const modelPrice3 = (j) => Math.round((MIN_USD * (MAX_USD / MIN_USD) ** (pos3(j) / (RANKED_MODELS.length - 1))) / 1) * 1;
const tierFor3 = (j) => tierFor(Math.round(pos3(j)));
const pos4 = (j) => (j / (RANKED_MODELS_4.length - 1)) * (RANKED_MODELS.length - 1);
const modelPrice4 = (j) => Math.round((MIN_USD * (MAX_USD / MIN_USD) ** (pos4(j) / (RANKED_MODELS.length - 1))) / 1) * 1;
const tierFor4 = (j) => tierFor(Math.round(pos4(j)));
// Ribits (frogs, ribits.js): 54 designs on their own curve, $95M → $750M, with the same tier cut-offs.
const posR = (j) => (j / (RIBIT_MODELS.length - 1)) * (RANKED_MODELS.length - 1);
const ribitPrice = (j) => Math.round((RIBIT_MIN * (RIBIT_MAX / RIBIT_MIN) ** (j / (RIBIT_MODELS.length - 1))) / 1) * 1;
const tierForR = (j) => tierFor(Math.round(posR(j)));
const posR2 = (j) => (j / (RIBIT_MODELS_2.length - 1)) * (RANKED_MODELS.length - 1);
const ribitPrice2 = (j) => Math.round((RIBIT_MIN * (RIBIT_MAX / RIBIT_MIN) ** (j / (RIBIT_MODELS_2.length - 1))) / 1) * 1;
const tierForR2 = (j) => tierFor(Math.round(posR2(j)));
// Dolls (dolls.js): 33 designs, $95M → $750M, same tier cut-offs.
const posD = (j) => (j / (DOLL_MODELS.length - 1)) * (RANKED_MODELS.length - 1);
const dollPrice = (j) => Math.round((DOLL_MIN * (DOLL_MAX / DOLL_MIN) ** (j / (DOLL_MODELS.length - 1))) / 1) * 1;
const tierForD = (j) => tierFor(Math.round(posD(j)));
// Calm Dogs (dogs.js): 46 designs, $95M → $750M, same tier cut-offs.
const posG = (j) => (j / (DOG_MODELS.length - 1)) * (RANKED_MODELS.length - 1);
const dogPrice = (j) => Math.round((DOG_MIN * (DOG_MAX / DOG_MIN) ** (j / (DOG_MODELS.length - 1))) / 1) * 1;
const tierForG = (j) => tierFor(Math.round(posG(j)));
// Lubus (lubus.js): 40 designs, $95M → $750M, same tier cut-offs.
const posL = (j) => (j / (LUBU_MODELS.length - 1)) * (RANKED_MODELS.length - 1);
const lubuPrice = (j) => Math.round((LUBU_MIN * (LUBU_MAX / LUBU_MIN) ** (j / (LUBU_MODELS.length - 1))) / 1) * 1;
const tierForL = (j) => tierFor(Math.round(posL(j)));
// Swiss Watches (watches.js): 18 common designs, $95M → $750M, same tier cut-offs.
const posW = (j) => (j / (WATCH_MODELS.length - 1)) * (RANKED_MODELS.length - 1);
const watchPrice = (j) => Math.round((WATCH_MIN * (WATCH_MAX / WATCH_MIN) ** (j / (WATCH_MODELS.length - 1))) / 1) * 1;
const tierForW = (j) => tierFor(Math.round(posW(j)));
const TIER_WEIGHT = { common: 6, uncommon: 4, rare: 3, epic: 2, legendary: 0.8 };
// MODELS[name] = [weight in the shop, price in USD]
const MODELS = Object.fromEntries([
  ...RANKED_MODELS.map((m, i) => [m, [TIER_WEIGHT[tierFor(i)], modelPrice(i)]]),
  ...RANKED_MODELS_2.map((m, j) => [m, [TIER_WEIGHT[tierFor2(j)], modelPrice2(j)]]),
  ...RANKED_MODELS_3.map((m, j) => [m, [TIER_WEIGHT[tierFor3(j)], modelPrice3(j)]]),
  ...RANKED_MODELS_4.map((m, j) => [m, [TIER_WEIGHT[tierFor4(j)], modelPrice4(j)]]),
  ...RIBIT_MODELS.map((m, j) => [m, [TIER_WEIGHT[tierForR(j)], ribitPrice(j)]]),
  ...RIBIT_MODELS_2.map((m, j) => [m, [TIER_WEIGHT[tierForR2(j)], ribitPrice2(j)]]),
  ...DOLL_MODELS.map((m, j) => [m, [TIER_WEIGHT[tierForD(j)], dollPrice(j)]]),
  ...DOG_MODELS.map((m, j) => [m, [TIER_WEIGHT[tierForG(j)], dogPrice(j)]]),
  ...LUBU_MODELS.map((m, j) => [m, [TIER_WEIGHT[tierForL(j)], lubuPrice(j)]]),
  ...WATCH_MODELS.map((m, j) => [m, [TIER_WEIGHT[tierForW(j)], watchPrice(j)]]),
]);
// Designs taken out of the shop for good (owners keep theirs): the second set, drawn with a hump on the back.
const RETIRED = new Set(RANKED_MODELS_2);
/** The regular designs that can still be in the shop. */
const SHOP_MODELS = Object.fromEntries(Object.entries(MODELS).filter(([m]) => !RETIRED.has(m)));
const SHOP_RIBITS = Object.fromEntries(Object.entries(SHOP_MODELS).filter(([m]) => isRibit(m)));
const SHOP_DOLLS = Object.fromEntries(Object.entries(SHOP_MODELS).filter(([m]) => isDoll(m)));
const SHOP_DOGS = Object.fromEntries(Object.entries(SHOP_MODELS).filter(([m]) => isDog(m)));
const SHOP_LUBUS = Object.fromEntries(Object.entries(SHOP_MODELS).filter(([m]) => isLubu(m)));
const SHOP_WATCHES = Object.fromEntries(Object.entries(SHOP_MODELS).filter(([m]) => isWatch(m)));
const SHOP_CATS = Object.fromEntries(Object.entries(SHOP_MODELS).filter(([m]) => !isRibit(m) && !isDoll(m) && !isDog(m) && !isLubu(m) && !isWatch(m)));
// Swiss Watches are held back (not live yet): keep all watch data so any existing watch still renders,
// but don't drop or sell new ones. Flip WATCHES_LIVE to true to release them.
const WATCHES_LIVE = true;
const SHOP_NONWATCH = Object.fromEntries(Object.entries(SHOP_MODELS).filter(([m]) => !isWatch(m)));
const MODEL_TIERS = {};
RANKED_MODELS.forEach((m, i) => (MODEL_TIERS[tierFor(i)] ??= []).push(m));
RANKED_MODELS_2.forEach((m, j) => (MODEL_TIERS[tierFor2(j)] ??= []).push(m));
RANKED_MODELS_3.forEach((m, j) => (MODEL_TIERS[tierFor3(j)] ??= []).push(m));
RANKED_MODELS_4.forEach((m, j) => (MODEL_TIERS[tierFor4(j)] ??= []).push(m));
RIBIT_MODELS.forEach((m, j) => (MODEL_TIERS[tierForR(j)] ??= []).push(m));
RIBIT_MODELS_2.forEach((m, j) => (MODEL_TIERS[tierForR2(j)] ??= []).push(m));
DOLL_MODELS.forEach((m, j) => (MODEL_TIERS[tierForD(j)] ??= []).push(m));
DOG_MODELS.forEach((m, j) => (MODEL_TIERS[tierForG(j)] ??= []).push(m));
LUBU_MODELS.forEach((m, j) => (MODEL_TIERS[tierForL(j)] ??= []).push(m));
WATCH_MODELS.forEach((m, j) => (MODEL_TIERS[tierForW(j)] ??= []).push(m));
const TIER_OF = Object.fromEntries([...RANKED_MODELS.map((m, i) => [m, tierFor(i)]), ...RANKED_MODELS_2.map((m, j) => [m, tierFor2(j)]), ...RANKED_MODELS_3.map((m, j) => [m, tierFor3(j)]), ...RANKED_MODELS_4.map((m, j) => [m, tierFor4(j)]), ...RIBIT_MODELS.map((m, j) => [m, tierForR(j)]), ...RIBIT_MODELS_2.map((m, j) => [m, tierForR2(j)]), ...DOLL_MODELS.map((m, j) => [m, tierForD(j)]), ...DOG_MODELS.map((m, j) => [m, tierForG(j)]), ...LUBU_MODELS.map((m, j) => [m, tierForL(j)]), ...WATCH_MODELS.map((m, j) => [m, tierForW(j)])]);
export const tierOfModel = (m) => (MYTHICS[m] ? 'mythic' : XMAS[m] ? 'xmas' : TIER_OF[m] ?? 'common');
setCatTiers(tierOfModel); // the shop pictures show each cat's rarity badge and frame
// Older cat designs → the new picture that replaces them.
const OLD_MODELS = { Ginger: 'Tabby', Midnight: 'Tuxedo', Snow: 'Pearl', Mint: 'Toxic', Cherry: 'Crimson', Bubblegum: 'Sweetheart', Ocean: 'Frost', Gold: 'Thunder', Neon: 'Slime', Rainbow: 'Prism', Galaxy: 'Cosmic' };
const BACKDROPS = { Mustard: [10, 1], Coral: [10, 1], Rose: [10, 1], Sage: [10, 1], Teal: [10, 1], Cobalt: [10, 1], Slate: [10, 1], Mint: [10, 1], Indigo: [6, 1.05], Plum: [6, 1.05], Sunset: [4, 1.1], Midnight: [4, 1.1] };
// Rare extras from the older designs (no longer made; kept so old prices still work).
const EXTRAS = { None: [70, 1], Scarf: [8, 1.05], 'Bow tie': [7, 1.05], Headphones: [6, 1.1], Shades: [5, 1.1], 'Top hat': [3, 1.2], Crown: [1, 1.4] };
const SYMBOL_W = { Stars: [8, 1.03], Hearts: [10, 1], Moons: [10, 1], Fish: [10, 1], Paws: [10, 1], Bones: [10, 1], Sparkles: [6, 1.05], Drops: [10, 1] };
for (const m of [...Object.keys(MODELS), ...ALL_MYTHIC_MODELS, ...XMAS_MODELS]) if (canvasReady && !hasCatImage(m)) console.warn(`[cats] no picture for ${m} (assets/cats/${catSlug(m)}.png)`);
for (const b of Object.keys(BACKDROPS)) if (!BACKDROP_LOOKS[b]) throw new Error(`cats: no look for backdrop ${b}`);
void SYMBOLS;

const pct = (table, key) => {
  const total = Object.values(table).reduce((s, [w]) => s + w, 0);
  return (table[key][0] / total) * 100;
};
const pick = (table) => {
  const entries = Object.entries(table);
  let r = Math.random() * entries.reduce((s, [, [w]]) => s + w, 0);
  for (const [k, [w]] of entries) { if ((r -= w) <= 0) return k; }
  return entries[0][0];
};
// The price is set by the design alone ($60M plainest → $500M best looking).
export const priceOf = (cat) => (MYTHICS[cat.model] ?? XMAS[cat.model] ?? MODELS[cat.model] ?? MODELS.Tabby)[1];
export const short = (usd) => (usd >= 1e9 ? `$${+(usd / 1e9).toFixed(2)}B` : usd >= 1e6 ? `$${+(usd / 1e6).toFixed(1)}M` : usd >= 1e3 ? `$${+(usd / 1e3).toFixed(1)}k` : `$${+(+usd).toFixed(2)}`);
const num = (n) => `#${catNo(n)}`;
const modelPct = (m) => (MYTHICS[m] ? pct(MYTHICS, m) * MYTHIC_CHANCE : XMAS[m] ? pct(XMAS, m) * MYTHIC_CHANCE : pct(MODELS, m) * (1 - MYTHIC_CHANCE));
const rarityText = (cat) => `${cat.model} (${tierOfModel(cat.model)}) ${modelPct(cat.model) < 0.1 ? modelPct(cat.model).toFixed(2) : modelPct(cat.model).toFixed(1)}% · ${cat.backdrop} ${BACKDROPS[cat.backdrop] ? `${pct(BACKDROPS, cat.backdrop).toFixed(1)}%` : cat.backdrop === XMAS_BACKDROP ? '(xmas)' : '(mythic)'} · ${cat.symbol} ${pct(SYMBOL_W, cat.symbol).toFixed(1)}%${cat.extra ? ` · ${cat.extra} ${pct(EXTRAS, cat.extra).toFixed(1)}%` : ''}`;
const extraText = (cat) => (cat.extra ? ` · ${cat.extra}` : '');

function state(store) {
  const s = (store.data.cats ??= {});
  s.minted ??= 0;
  s.used ??= [];
  s.listings ??= [];
  s.owned ??= [];
  if (!s.ribitArt2) {
    // Dec 11: the Ribits got the owner's own designs (new names). Every old Ribit moves to the new design at the
    // same rank; ones still in the shop also take the new price.
    for (const c of [...s.listings, ...s.owned, ...(s.dropped ?? [])]) if (RIBIT_RENAME[c.model]) c.model = RIBIT_RENAME[c.model];
    for (const c of s.listings) if (MODELS[c.model]) c.price = priceOf(c);
    for (const g of Object.values(store.data.giftReveals ?? {})) if (g.cat && RIBIT_RENAME[g.cat.model]) g.cat.model = RIBIT_RENAME[g.cat.model];
    s.ribitArt2 = true;
    store.dirty = true;
  }
  if ((s.version ?? 1) < 2) {
    // v2: new cat pictures. Unsold listings are replaced; owned cats move to the matching new design.
    s.used = s.used.filter((n) => !s.listings.some((c) => c.number === n));
    s.minted -= s.listings.length;
    s.listings = [];
    for (const c of s.owned) { if (!MODELS[c.model]) c.model = OLD_MODELS[c.model] ?? 'Tabby'; delete c.extra; }
    s.version = 2;
    store.dirty = true;
  }
  if (s.version < 3) {
    // v3: prices by looks ($60M → $500M). Listings get the new price; owned cats keep what was paid.
    for (const c of s.listings) c.price = priceOf(c);
    s.version = 3;
    store.dirty = true;
  }
  if (s.version < 4) {
    // v4: mythic cats. Each current listing (except the cheapest-price floor) gets the same 10% chance new ones have.
    for (const c of s.listings) {
      if (c.price === CATS.baseUsd || Math.random() >= MYTHIC_CHANCE) continue;
      c.model = pick(MYTHICS);
      c.price = priceOf(c);
    }
    s.version = 4;
    store.dirty = true;
  }
  if (s.version < 5) renumber(store, s);
  if (s.version < 6) {
    // v6: every mythic cat (owned or listed, and their gift pictures) gets the grey backdrop.
    for (const c of [...s.owned, ...s.listings]) if (MYTHICS[c.model]) c.backdrop = MYTHIC_BACKDROP;
    for (const g of Object.values(store.data.giftReveals ?? {})) if (g.cat && MYTHICS[g.cat.model]) g.cat.backdrop = MYTHIC_BACKDROP;
    s.version = 6;
    store.dirty = true;
  }
  if (s.version < 7) {
    // v7: mythics can only be bought once. Remember every one that's been bought, and swap any shop copy of a
    // mythic that's already owned/sold (or listed twice) for a regular cat.
    s.mythicsSold = [...new Set(s.owned.filter((c) => MYTHICS[c.model]).map((c) => c.model))];
    const seen = new Set(s.mythicsSold);
    s.listings = s.listings.filter((c) => {
      if (!MYTHICS[c.model]) return true;
      if (seen.has(c.model)) { s.used = s.used.filter((n) => n !== c.number); s.minted -= 1; return false; }
      seen.add(c.model);
      return true;
    });
    s.version = 7;
    store.dirty = true;
  }
  if (s.version < 10 && s.version >= 9) {
    // v10: the owner asked for a Mythic in the next shop.
    s.forceMythic = true;
    s.version = 10;
    store.dirty = true;
  }
  if (s.version < 8) {
    // v8: rotating shop + every design is one-of-one. Owned designs are sold for good; the old 45 listings are cleared
    // and the shop starts with two fresh drops (12 cats).
    s.sold = [...new Set([...(s.mythicsSold ?? []), ...s.owned.map((c) => c.model)])];
    s.designs = {};
    for (const c of s.owned) s.designs[c.model] ??= { number: c.number, backdrop: c.backdrop, symbol: c.symbol };
    s.listings = [];
    s.lastDrop = null;
    s.version = 8;
    store.dirty = true;
  }
  if (s.version < 9) {
    // v9: drops are now 12 cats that replace the whole shop. Clear the old half-drops (unsold cats go back in the pool).
    s.listings = [];
    s.lastDrop = null;
    s.version = 9;
    store.dirty = true;
  }
  if (s.version < 11) {
    // v11: 50 new designs, the hump designs leave the shop, no more refills. Reroll the current drop once.
    s.listings = [];
    s.lastDrop = null;
    s.version = 11;
    store.dirty = true;
  }
  if (s.version < 12) {
    // v12: the owner asked for a Mythic in the shop on the next start: reroll the current drop with one guaranteed.
    s.listings = [];
    s.lastDrop = null;
    s.forceMythic = true;
    s.version = 12;
    store.dirty = true;
  }
  if (s.version < 13 && dec10()) { // waits for the Dec 10 release
    // v13 (Dec 10): the owner asked again: refill the shop on the next start with a guaranteed Mythic.
    // If the 100-cat shop is still up, it stays and a Mythic is added to it instead.
    if (s.bigDropUntil > Date.now()) {
      const myth = available(s, MYTHICS);
      if (Object.keys(myth).length) s.listings.unshift(listingFor(s, pick(myth), s.lastDrop));
    } else {
      s.listings = [];
      s.lastDrop = null;
      s.forceMythic = true;
    }
    s.version = 13;
    store.dirty = true;
  }
  if (s.version === 13) {
    // v14: Xmas cats get their own fixed numbers 01 → 010 (any made before this are renumbered everywhere).
    const map = new Map();
    for (const c of [...s.owned, ...s.listings]) if (XMAS[c.model] && c.number !== xmasNumber(c.model)) { map.set(c.number, xmasNumber(c.model)); c.number = xmasNumber(c.model); }
    for (const m of XMAS_MODELS) if (s.designs?.[m]) s.designs[m].number = xmasNumber(m);
    for (const g of Object.values(store.data.giftReveals ?? {})) if (g.cat && map.has(g.cat.number)) { g.cat.number = map.get(g.cat.number); g.title = `${kindName(g.cat)} ${num(g.cat.number)}`; }
    for (const e of store.data.activity ?? []) if (e.type === 'cat' && XMAS[e.model] && map.has(e.number)) e.number = map.get(e.number);
    s.version = 14;
    store.dirty = true;
  }
  return s;
}

/** v5: mythics become one-of-one (#1–#50) and every other cat is numbered in order from #51 (owned first, oldest first,
 *  then the shop listings). Gift pictures and the activity log are updated to the new numbers. */
function renumber(store, s) {
  const map = new Map(); // old number -> new number
  const taken = new Set();
  // mythics: keep one of each design; extra copies in the shop become a different design that isn't out yet
  const all = [...[...s.owned].sort((a, b) => (a.t ?? 0) - (b.t ?? 0)), ...s.listings];
  for (const c of all) {
    if (!MYTHICS[c.model]) continue;
    if (taken.has(c.model)) {
      const left = Object.fromEntries(Object.entries(MYTHICS).filter(([m]) => !taken.has(m)));
      if (!s.owned.includes(c) && Object.keys(left).length) { c.model = pick(left); c.price = priceOf(c); }
    }
    taken.add(c.model);
    map.set(c.number, mythicNumber(c.model));
    c.number = mythicNumber(c.model);
  }
  let next = FIRST_NUMBER;
  for (const c of all) {
    if (MYTHICS[c.model]) continue;
    map.set(c.number, next);
    c.number = next++;
  }
  s.nextNumber = next;
  s.used = all.map((c) => c.number);
  for (const g of Object.values(store.data.giftReveals ?? {})) if (g.cat && map.has(g.cat.number)) { g.cat.number = map.get(g.cat.number); g.title = `${kindName(g.cat)} ${num(g.cat.number)}`; }
  for (const e of store.data.activity ?? []) if (e.type === 'cat' && map.has(e.number)) e.number = map.get(e.number);
  s.version = 5;
  store.dirty = true;
}

const dropOf = (t = Date.now()) => Math.floor(t / CATS.dropMs);
/** When the next 2-hour drop happens (ms timestamp). */
export const nextDropAt = () => (dropOf() + 1) * CATS.dropMs;
/** When the shop next changes: the end of the 100-cat shop while it's up, else the next drop. */
const shopChangesAt = (s) => (s.bigDropUntil > Date.now() ? Math.max(s.bigDropUntil, nextDropAt()) : nextDropAt());

// Editions: every numbered cat is one-of-one. When all regular designs of the current edition have been bought,
// a new edition starts: the same designs again, each with a new number and a new random backdrop and symbol.
// Mythics never come back (they stay one-of-one forever).
/** The key a design is tracked by: "Tabby" in edition 1, "Tabby · Ed 2" in edition 2, and so on. */
const designKey = (model, ed) => (!ed || ed <= 1 || SPECIAL(model) ? model : `${model} · Ed ${ed}`);
const keyOfCat = (c) => designKey(c.model, c.ed);
const edOf = (s) => s.edition ?? 1;
/** A design's own edition: designs added after Edition 1 started (s.joined) count their editions from then. */
const modelEd = (s, m) => (SPECIAL(m) ? 1 : edOf(s) - (s.joined?.[m] ?? 1) + 1);
/** New designs added while a later edition is on sale start at their own Edition 1. */
function joinNewDesigns(s) {
  if (edOf(s) <= 1) return;
  const seen = new Set([...Object.keys(s.designs ?? {}), ...(s.sold ?? []), ...s.owned.map((c) => c.model), ...s.listings.map((c) => c.model)].map((k) => k.split(' · Ed ')[0]));
  for (const m of Object.keys(SHOP_MODELS)) if (!seen.has(m) && !(s.joined ??= {})[m]) s.joined[m] = edOf(s);
}

/** Designs that can go in a drop: never sold, not owned, not already in the shop (this edition). */
function available(s, table) {
  const out = new Set([...s.owned, ...s.listings].map(keyOfCat).concat(s.sold ?? []));
  joinNewDesigns(s);
  return Object.fromEntries(Object.entries(table).filter(([m]) => !out.has(designKey(m, modelEd(s, m)))));
}

/** Every regular design of this edition has an owner: start the next edition. */
function nextEditionIfSoldOut(s) {
  const out = new Set(s.owned.map(keyOfCat).concat(s.sold ?? []));
  if (Object.keys(SHOP_MODELS).every((m) => out.has(designKey(m, modelEd(s, m))))) {
    s.edition = edOf(s) + 1;
    console.log(`[cats] every regular cat is sold: Edition ${s.edition} starts.`);
    return true;
  }
  return false;
}

/** A design as a shop listing. Each design keeps the same number, backdrop and symbol every time it's listed. */
function listingFor(s, model, drop, edition = null) {
  s.designs ??= {};
  const ed = edition ?? modelEd(s, model);
  const key = designKey(model, ed);
  let d = s.designs[key];
  if (!d) {
    s.nextNumber ??= FIRST_NUMBER;
    d = s.designs[key] = MYTHICS[model]
      ? { number: mythicNumber(model), backdrop: MYTHIC_BACKDROP, symbol: pick(SYMBOL_W) }
      : XMAS[model]
      ? { number: xmasNumber(model), backdrop: XMAS_BACKDROP, symbol: pick(SYMBOL_W) }
      : { number: s.nextNumber++, backdrop: pick(BACKDROPS), symbol: pick(SYMBOL_W) };
  }
  const cat = { number: d.number, model, backdrop: d.backdrop, symbol: d.symbol, drop, ...(ed > 1 ? { ed } : {}) };
  cat.price = priceOf(cat);
  return cat;
}

/** A listing of one design from `table` in a later edition (1–5 ahead), for a kind that has sold out in this one. */
function aheadListing(s, table, drop, pending, skip) {
  const out = new Set([...s.owned, ...s.listings, ...pending].map(keyOfCat).concat(s.sold ?? []));
  for (let k = 1; k <= 5; k++) {
    let left = Object.fromEntries(Object.entries(table).filter(([m]) => !out.has(designKey(m, modelEd(s, m) + k))));
    const noRepeat = Object.fromEntries(Object.entries(left).filter(([m]) => !skip.has(m)));
    if (Object.keys(noRepeat).length) left = noRepeat;
    if (Object.keys(left).length) { const m = pick(left); return listingFor(s, m, drop, modelEd(s, m) + k); }
  }
  return null;
}

/** One drop: 50 items (cats, Ribits, Dolls and Calm Dogs), with a 35% chance one of them is a Mythic. */
function makeDrop(s, drop, skip = new Set(), count = CATS.perDrop) {
  const cats = [];
  // cats from the drop that just ended sit this one out, so every drop is 50 new items (unless there aren't enough left)
  const fresh = (table) => { const all = available({ ...s, listings: [...s.listings, ...cats] }, table); const f = Object.fromEntries(Object.entries(all).filter(([m]) => !skip.has(m))); return Object.keys(f).length ? f : all; };
  const myth = fresh(MYTHIC_CATS);
  // s.forceMythic (set by an owner request) guarantees the next drop has one
  if (Object.keys(myth).length && (s.forceMythic || Math.random() < CATS.mythicDropChance)) { cats.push(listingFor(s, pick(myth), drop)); delete s.forceMythic; }
  const mythRibit = fresh(MYTHIC_RIBIT_TABLE);
  if (Object.keys(mythRibit).length && Math.random() < CATS.mythicRibitDropChance) cats.push(listingFor(s, pick(mythRibit), drop));
  const mythDoll = fresh(MYTHIC_DOLL_TABLE);
  if (Object.keys(mythDoll).length && Math.random() < CATS.mythicDollDropChance) cats.push(listingFor(s, pick(mythDoll), drop));
  const mythLubu = fresh(MYTHIC_LUBU_TABLE);
  if (Object.keys(mythLubu).length && (s.forceLubuMythic || Math.random() < CATS.mythicLubuDropChance)) { cats.push(listingFor(s, pick(mythLubu), drop)); delete s.forceLubuMythic; }
  const mythWatch = fresh(MYTHIC_WATCH_TABLE);
  if (WATCHES_LIVE && Object.keys(mythWatch).length && (s.forceWatchMythic || Math.random() < CATS.mythicWatchDropChance)) { cats.push(listingFor(s, pick(mythWatch), drop)); delete s.forceWatchMythic; }
  const xmas = dec10() ? fresh(XMAS) : {}; // Xmas cats come with the Dec 10 update
  if (Object.keys(xmas).length && (s.forceXmas || Math.random() < CATS.xmasDropChance)) { cats.push(listingFor(s, pick(xmas), drop)); delete s.forceXmas; }
  while (cats.length < count) {
    // Item shop: each spot is a random pick between a Scared Cat, a Ribit and a Doll (whichever still has designs left).
    // If that kind has sold out in this edition, it's listed from its next edition (new numbers, backdrops and
    // symbols), so the shop stays a mix even when one kind sells out first.
    const KINDS = [SHOP_CATS, SHOP_RIBITS, SHOP_DOLLS, SHOP_DOGS, SHOP_LUBUS, ...(WATCHES_LIVE ? [SHOP_WATCHES] : [])];
    const kind = KINDS[Math.floor(Math.random() * KINDS.length)]; // a sixth each: cats, Ribits, Dolls, Calm Dogs, Lubus, Swiss Watches
    if (!Object.keys(fresh(kind)).length) {
      const ahead = aheadListing(s, kind, drop, [...cats], skip);
      if (ahead) { cats.push(ahead); continue; }
    }
    let left = fresh(kind);
    for (const other of KINDS) if (!Object.keys(left).length && other !== kind) left = fresh(other);
    if (!Object.keys(left).length) left = fresh(WATCHES_LIVE ? SHOP_MODELS : SHOP_NONWATCH);
    if (!Object.keys(left).length && nextEditionIfSoldOut(s)) left = fresh(WATCHES_LIVE ? SHOP_MODELS : SHOP_NONWATCH);
    if (!Object.keys(left).length) break;
    cats.push(listingFor(s, pick(left), drop));
  }
  // Shuffled, and each item gets a random spot so the shop opens in a random order.
  for (const c of cats) c.r = Math.random();
  return cats;
}

/** Brings the shop up to date: every hour the whole shop is replaced by a new drop of 12 cats (unsold ones can
 *  come back later). A cat that's bought is NOT replaced until the next drop (no refills). */
// One-time (on the next start): the shop is cleared and refilled with 100 cats, kept up for BIG_DROP.keepMs before
// the normal drops of 12 come back.
const BIG_DROP = { id: 'big-drop-100-2026-12-10', count: 100, keepMs: 2 * 60 * 60 * 1000 };
// One-time (on the next start): the shop is replaced by the 100 new designs (one of each), kept up for 2 hours.
const NEW_DESIGNS_DROP = { id: 'new-designs-100-2026-12-10', keepMs: 2 * 60 * 60 * 1000 };
export function restock(store) {
  const s = state(store);
  const before = JSON.stringify(s.joined ?? {});
  joinNewDesigns(s);
  if (JSON.stringify(s.joined ?? {}) !== before) store.dirty = true;
  const cur = dropOf();
  if (!s.itemShop20) {
    // Dec 11: the item shop (20 cats & Ribits every hour) starts right away instead of at the next hour.
    s.itemShop20 = true;
    if (s.bigDrop === BIG_DROP.id && s.newDesignsDrop === NEW_DESIGNS_DROP.id) {
      s.listings = [];
      s.bigDropUntil = 0;
      s.lastDrop = cur - 1;
      store.dirty = true;
    }
  }
  if (!s.itemShop35) {
    // Dec 11: the item shop grows to 35 items: a fresh shop of 35 right away on the next start.
    s.itemShop35 = true;
    s.listings = [];
    s.bigDropUntil = 0;
    s.lastDrop = cur - 1;
    store.dirty = true;
  }
  if (!s.itemShop50) {
    // Dec 11: the item shop grows to 50 items: a fresh, random shop of 50 right away on the next start.
    s.itemShop50 = true;
    s.calmDogs = true;
    s.listings = [];
    s.bigDropUntil = 0;
    s.lastDrop = cur - 1;
    store.dirty = true;
  }
  if (!s.calmDogs) {
    // Dec 11: Calm Dogs join the item shop: a fresh shop of 35 (cats, Ribits, Dolls & Calm Dogs) on the next start.
    s.calmDogs = true;
    s.listings = [];
    s.bigDropUntil = 0;
    s.lastDrop = cur - 1;
    store.dirty = true;
  }
  if (!s.lubus) {
    // Dec 14 (owner request): Lubus join the item shop: on the next start the shop is replaced by a fresh, random
    // shop from every kind (cats, Ribits, Dolls, Calm Dogs and Lubus), with Mythic Lubu #L10 (Astro Lubu) in it.
    // Astro takes one of this hour's 50 spots; the other 49 are picked at random as usual.
    s.lubus = true;
    s.listings = [];
    s.bigDropUntil = 0;
    s.lastDrop = cur - 1;
    if (Object.keys(available(s, { 'Astro Lubu': MYTHICS['Astro Lubu'] })).length) {
      const c = listingFor(s, 'Astro Lubu', cur); c.r = Math.random();
      s.listings.push(c);
      console.log('[cats] Shop randomized; Mythic Lubu #L10 Astro Lubu added to the shop.');
    }
    store.dirty = true;
  }
  if (!s.addedD2) {
    // One time (owner request, Dec 11): Mythic Doll #-2 (Frozen Hex) goes in the shop when the bot starts, if
    // nobody has it yet. It takes one of the shop's spots in this hour's shop.
    s.addedD2 = true;
    if (Object.keys(available(s, { 'Frozen Hex': MYTHICS['Frozen Hex'] })).length) {
      const c = listingFor(s, 'Frozen Hex', cur); c.r = Math.random();
      s.listings.push(c);
      console.log('[cats] Mythic Doll #-2 Frozen Hex added to the shop.');
    }
    store.dirty = true;
  }
  if (!s.addedR15) {
    // One time (owner request, Dec 11): Mythic Ribit #R15 (Moonpearl) goes in the shop when the bot starts, if
    // nobody has it yet. It stays for this hour's shop like any other listing.
    s.addedR15 = true;
    if (Object.keys(available(s, { Moonpearl: MYTHICS.Moonpearl })).length) {
      { const c = listingFor(s, 'Moonpearl', cur); c.r = Math.random(); s.listings.push(c); }
      console.log('[cats] Mythic Ribit #R15 Moonpearl added to the shop.');
    }
    store.dirty = true;
  }
  if (s.bigDrop === BIG_DROP.id && s.newDesignsDrop !== NEW_DESIGNS_DROP.id) {
    s.newDesignsDrop = NEW_DESIGNS_DROP.id;
    const out = new Set([...s.owned].map(keyOfCat).concat(s.sold ?? []));
    s.listings = RANKED_MODELS_4.filter((m) => !out.has(designKey(m, modelEd(s, m)))).map((m) => listingFor(s, m, cur));
    s.lastDrop = cur;
    s.bigDropUntil = Date.now() + NEW_DESIGNS_DROP.keepMs;
    store.dirty = true;
    console.log(`[cats] new designs: ${s.listings.length} cats listed until ${new Date(s.bigDropUntil).toLocaleTimeString()}.`);
    return;
  }
  if (s.bigDrop !== BIG_DROP.id) {
    s.bigDrop = BIG_DROP.id;
    s.listings = [];
    s.listings.push(...makeDrop(s, cur, new Set(), BIG_DROP.count));
    // Not enough designs left in this edition for 100: top up with cats from the next edition(s) (new numbers,
    // backdrops and symbols, like any new edition).
    for (let k = 1; s.listings.length < BIG_DROP.count && k <= 5; k++) {
      const out = new Set([...s.owned, ...s.listings].map(keyOfCat).concat(s.sold ?? []));
      const left = Object.fromEntries(Object.entries(SHOP_MODELS).filter(([m]) => !out.has(designKey(m, modelEd(s, m) + k))));
      while (s.listings.length < BIG_DROP.count && Object.keys(left).length) {
        const m = pick(left);
        delete left[m];
        s.listings.push(listingFor(s, m, cur, modelEd(s, m) + k));
      }
    }
    s.lastDrop = cur;
    s.bigDropUntil = Date.now() + BIG_DROP.keepMs;
    store.dirty = true;
    console.log(`[cats] shop reset: ${s.listings.length} cats listed until ${new Date(s.bigDropUntil).toLocaleTimeString()}.`);
    return;
  }
  if (s.lastDrop === cur || s.bigDropUntil > Date.now()) { // the 100-cat shop stays up until it runs out of time
    // Retired designs leave the shop; a bought (or removed) spot stays empty until the next drop.
    const n = s.listings.length;
    s.listings = s.listings.filter((c) => !RETIRED.has(c.model));
    if (s.listings.length !== n) store.dirty = true;
    return;
  }
  const previous = new Set(s.listings.map((c) => c.model));
  s.listings = s.listings.filter((c) => (c.drop ?? -Infinity) > cur - CATS.dropsShown);
  // First run (or the bot was off for a while): fill every drop that should be showing.
  const from = s.lastDrop == null ? cur - CATS.dropsShown + 1 : Math.max(s.lastDrop + 1, cur - CATS.dropsShown + 1);
  // Items already added for a drop (e.g. a one-time owner pick) count toward its 50.
  for (let d = from; d <= cur; d++) s.listings.push(...makeDrop(s, d, previous, Math.max(0, CATS.perDrop - s.listings.filter((c) => c.drop === d).length)));
  s.lastDrop = cur;
  store.dirty = true;
}

/** Buys listing `number`, paid by `uid`, for `forUid` (themselves by default). Returns { cat, paid } or { error }. */
export function buyCat(store, market, uid, number, forUid = uid) {
  if (NO_BUY_IDS.has(uid)) return { error: "You're not allowed to buy from the shop." };
  restock(store); // a cat whose drop is over can't be bought
  const s = state(store);
  const idx = s.listings.findIndex((c) => c.number === number);
  if (idx < 0) return { error: `${num(number)} isn't for sale anymore.` };
  const cat = s.listings[idx];
  if (spendableUsd(store, market, uid) < cat.price - 0.005) return { error: `${kindName(cat)} ${num(number)} costs **${fmtUsd(cat.price)}** and you have ${fmtUsd(spendableUsd(store, market, uid))} (wallet + vault).` };
  const paid = charge(store, market, uid, cat.price);
  if (!paid) return { error: `${kindName(cat)} ${num(number)} costs **${fmtUsd(cat.price)}**.` };
  s.listings.splice(idx, 1);
  // Every design is one-of-one: once bought it never comes back to the shop.
  if (!(s.sold ??= []).includes(keyOfCat(cat))) s.sold.push(keyOfCat(cat));
  delete cat.drop;
  s.owned.push({ ...cat, owner: forUid, t: Date.now(), paidUsd: cat.price, ...(forUid !== uid ? { giftedBy: uid } : {}) });
  logActivity(store, { type: 'cat', user: uid, ...(forUid !== uid ? { target: forUid } : {}), number, model: cat.model, usd: cat.price });
  store.dirty = true;
  return { cat, paid };
}

const SPECIAL_TIERS = new Set(['mythic', 'mythicribit', 'mythicdoll', 'xmas']);
/** The tiers a pack cat of `tier` tries, best first: the tier itself, then legendary and down (Xmas falls back like Mythic). */
const packOrder = (tier) => { const order = ['mythic', 'legendary', 'epic', 'rare', 'uncommon', 'common']; if (tier === 'mythicribit' || tier === 'mythicdoll') return [tier, ...order]; return tier === 'xmas' ? [...(dec10() ? ['xmas'] : []), ...order.slice(1)] : order.slice(order.indexOf(tier)); };
/** Packs: gives `uid` a brand-new cat of `tier` ('common' … 'legendary', 'mythic' or 'xmas'), never one that's in the shop.
 *  Falls back to the next tier down when a tier has nothing left. Returns the cat, or null if none are left. */
/** 'cat', 'ribit', 'doll' or 'dog': which kind of collectible a design is (for the pack pull locks). */
export const kindOf = (m) => (isRibit(m) ? 'ribit' : isDoll(m) ? 'doll' : isDog(m) ? 'dog' : isLubu(m) ? 'lubu' : isWatch(m) ? 'watch' : 'cat');
/** Gives `uid` a brand-new cat from `tier`. `block` (a Set of kinds from kindOf) are kinds this player can't get right now. */
export function packCat(store, uid, tier, block = null) {
  const s = state(store);
  const ok = (m) => !block?.has(kindOf(m));
  for (const t of packOrder(tier)) {
    const table = t === 'mythic' ? MYTHIC_CATS : t === 'mythicribit' ? MYTHIC_RIBIT_TABLE : t === 'mythicdoll' ? MYTHIC_DOLL_TABLE : t === 'xmas' ? XMAS : Object.fromEntries(Object.entries(SHOP_MODELS).filter(([m]) => TIER_OF[m] === t));
    let left = Object.keys(available(s, table)).filter(ok);
    if (!left.length && !SPECIAL_TIERS.has(t) && nextEditionIfSoldOut(s)) left = Object.keys(available(s, table)).filter(ok);
    if (!left.length) continue;
    const cat = listingFor(s, left[Math.floor(Math.random() * left.length)], null);
    delete cat.drop;
    if (!(s.sold ??= []).includes(keyOfCat(cat))) s.sold.push(keyOfCat(cat));
    s.owned.push({ ...cat, owner: uid, t: Date.now(), paidUsd: 0, how: 'pack' });
    logActivity(store, { type: 'cat', how: 'pack', user: uid, number: cat.number, model: cat.model, usd: cat.price });
    store.dirty = true;
    return cat;
  }
  return null;
}
/** Like packCat, but changes nothing: the cat `uid` would get (for owner test opens). Returns the cat, or null. */
export function previewPackCat(store, tier, block = null) {
  const s = state(store);
  for (const t of packOrder(tier)) {
    const table = t === 'mythic' ? MYTHIC_CATS : t === 'mythicribit' ? MYTHIC_RIBIT_TABLE : t === 'mythicdoll' ? MYTHIC_DOLL_TABLE : t === 'xmas' ? XMAS : Object.fromEntries(Object.entries(SHOP_MODELS).filter(([m]) => TIER_OF[m] === t));
    const left = Object.keys(available(s, table)).filter((m) => !block?.has(kindOf(m)));
    if (!left.length) continue;
    const model = left[Math.floor(Math.random() * left.length)];
    const cat = MYTHICS[model]
      ? { number: mythicNumber(model), model, backdrop: MYTHIC_BACKDROP, symbol: pick(SYMBOL_W) }
      : XMAS[model]
      ? { number: xmasNumber(model), model, backdrop: XMAS_BACKDROP, symbol: pick(SYMBOL_W) }
      : { number: s.nextNumber ?? FIRST_NUMBER, model, backdrop: pick(BACKDROPS), symbol: pick(SYMBOL_W) };
    cat.price = priceOf(cat);
    return cat;
  }
  return null;
}
/** Average price of the designs in a tier (for pack odds/value). */
export const tierValue = (tier) => {
  const list = tier === 'mythic' ? MYTHIC_MODELS : tier === 'mythicribit' ? MYTHIC_RIBITS : tier === 'mythicdoll' ? MYTHIC_DOLLS : tier === 'xmas' ? XMAS_MODELS : Object.keys(SHOP_MODELS).filter((m) => TIER_OF[m] === tier);
  return list.length ? list.reduce((t, m) => t + priceOf({ model: m }), 0) / list.length : 0;
};

/** A cat someone owns, or a listed one, by number. */
export const findCat = (store, number) => {
  const s = state(store);
  return s.owned.find((c) => c.number === number) ?? s.listings.find((c) => c.number === number) ?? null;
};
export const isListed = (store, number) => state(store).listings.some((c) => c.number === number);
export const catLine = (c) => `${c.model} (${tierOfModel(c.model)}) · ${c.backdrop} · ${c.symbol}`;

/** Throws away a cat you own. Only your own cats (owners can't drop other players' cats either).
 *  The cat is gone for good: its number and design never come back. Returns { cat } or { error }. */
export function dropCat(store, uid, number) {
  const s = state(store);
  const idx = s.owned.findIndex((x) => x.number === number && x.owner === uid);
  if (idx < 0) return { error: `You don't own ${num(number)}.` };
  const [cat] = s.owned.splice(idx, 1);
  (s.dropped ??= []).push({ ...cat, droppedAt: Date.now() });
  logActivity(store, { type: 'cat', how: 'drop', user: uid, number, model: cat.model, usd: cat.price });
  store.dirty = true;
  return { cat };
}

/** Gives a cat you own to someone else (free). Returns { cat } or { error }. */
export function giveCat(store, from, to, number) {
  const c = state(store).owned.find((x) => x.number === number);
  if (!c || c.owner !== from) return { error: `You don't own ${num(number)}.` };
  c.owner = to;
  c.giftedBy = from;
  c.giftedAt = Date.now();
  logActivity(store, { type: 'cat', how: 'give', user: from, target: to, number, model: c.model, usd: c.price }); // shows in !scan
  store.dirty = true;
  return { cat: c };
}

const SORTS = { price: 'Cheapest first', priceDesc: 'Most expensive first', number: 'Lowest number first' };
const sorted = (list, sort) => [...list].sort(sort === 'random' ? (a, b) => (a.r ?? 0.5) - (b.r ?? 0.5) || a.number - b.number : sort === 'priceDesc' ? (a, b) => b.price - a.price || a.number - b.number
  : sort === 'number' ? (a, b) => a.number - b.number : (a, b) => a.price - b.price || a.number - b.number);

/** Posts a closed gift (pinging who got it) and DMs them one too; they press Open to see the cat. */
export async function announceCatGift({ store, channel, from, to, cat, jump }) {
  const fromName = from.globalName ?? from.username;
  const gid = createGift(store, {
    from: { id: from.id, name: fromName }, to: { id: to.id, name: to.globalName ?? to.username },
    kind: 'cat', title: `${kindName(cat)} ${num(cat.number)}`, cost: cat.price, subtitle: catLine(cat), use: `See it in your inventory with \`${P}inv\`.`,
    cat: { number: cat.number, model: cat.model, backdrop: cat.backdrop, symbol: cat.symbol, price: cat.price },
    tier: tierOfModel(cat.model), guildId: jump?.guildId, channelId: jump?.channelId,
  });
  await channel?.send({ content: `${to}`, ...closedGift(gid, 'c', `🎁 **${fromName}** sent ${to} a gift!\n${to}, press **Open** to see what it is.`), allowedMentions: { users: [to.id] } }).catch(() => {});
  await to.send?.(closedGift(gid, 'd', `🎁 **${fromName}** sent you a gift!\nPress **Open** to see what it is.`))
    .catch((err) => console.warn(`[cats] couldn't DM ${to.username ?? to.id}: ${err.message}`));
}

export const shopCommand = {
  name: 'shop', aliases: ['store'], category: 'shop',
  usage: 'shop', description: `Item shop: buy Scared Cat, Ribit and Doll collectibles (from ${short(CATS.baseUsd)})`,
  get details() { return `Collectible **Scared Cats**, from **${fmtUsd(CATS.baseUsd)}**. There are ${Object.keys(SHOP_MODELS).length} regular designs in the shop, ranked by looks: from **$60M** (Tabby, Checkers) up to **$500M** (Black Hole, Monarch). Better-looking cats are rarer too. **Ribits** (frogs) are mixed into the same shop: 104 designs from **$95M** (Camo Hop, Pink Camo) to **$750M** (Void Ribit, Emperor Ribit), with the same rarity tiers, and they work just like cats. **Dolls** too: 33 designs from **$95M** (Burlap) to **$750M** (Galaxy Doll), and **Calm Dogs**: 46 designs from **$95M** (Void Pup) to **$750M** (Hellfire Pup). There are also 50 **Mythic** cats, **$1B** (Lynx) to **$5B** (Event Horizon), and 15 **Mythic Ribits** (#R1–#R15), **$1B** (Moonpearl) to **$5B** (Phoenix Ribit). **Everyone sees the same item shop:** 50 items, a random mix of Scared Cats, Ribits, Dolls and Calm Dogs, and ${everyDrop()} the whole shop is replaced with 50 new items. A bought cat isn't replaced until the next drop. Each drop has a **35% chance** to include a Mythic cat and a **30% chance** to include a Mythic Ribit, and a **25% chance** to include a Mythic Doll (#-1 to #-9, $1B to $5B).${dec10() ? ' There are also 10 **Xmas** cats (**$1B** Cookie to **$2.5B** Saint Nick), one-of-one like Mythics: each drop has a **10% chance** to include one.' : ''} **Every numbered cat exists only once:** when it's bought it's gone for good. When every regular design has been bought, a **new edition** starts: the same designs again with new numbers, backdrops and symbols. Mythics never come back. Pick one from the menu to buy it for yourself or **as a gift** for someone (you confirm first). See yours with \`${P}inv\`, give one away with \`${P}gift @user cat <number>\`.`; },
  async run(ctx) {
    const { store, market, user } = ctx;
    restock(store);
    let page = 0;
    let sort = 'random'; // the shop opens in a random order

    const view = () => {
      restock(store); // an open shop message shows the new drop as soon as someone flips a page
      const s = state(store);
      const list = sorted(s.listings, sort);
      const pages = Math.max(1, Math.ceil(list.length / CATS.perPage));
      page = Math.min(page, pages - 1);
      const items = list.slice(page * CATS.perPage, (page + 1) * CATS.perPage);
      const total = Object.keys(SHOP_MODELS).length + ALL_MYTHIC_MODELS.length + (dec10() ? XMAS_MODELS.length : 0);
      const taken = new Set(s.owned.map(keyOfCat).concat(s.sold ?? []));
      const unsold = Object.keys(SHOP_MODELS).filter((m) => !taken.has(designKey(m, modelEd(s, m)))).length + ALL_MYTHIC_MODELS.filter((m) => !taken.has(m)).length + (dec10() ? XMAS_MODELS.filter((m) => !taken.has(m)).length : 0);
      const mins = Math.max(1, Math.ceil((shopChangesAt(s) - Date.now()) / 60_000));
      const inTxt = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
      const png = renderCatGrid({ title: 'Item shop', subtitle: `${edOf(s) > 1 ? `Edition ${edOf(s)} · ` : ''}${s.listings.length} for sale · new items in ${inTxt} · ${unsold} of ${total} unsold`, cats: items });
      const e = makeEmbed({
        user, title: '🛍️ Item shop', color: 0x2b3a4a,
        description: items.length
          ? `From **${fmtUsd(Math.min(...s.listings.map((c) => c.price)))}**. Pick an item below to buy it.\n${s.bigDropUntil > Date.now() ? '🎉 **Big shop:** 100 cats are up right now!' : `**50 items** (Scared Cats, Ribits, Dolls & Calm Dogs) ${everyDrop()}`}: once one is bought, its spot stays empty until the next drop. Every numbered item exists only once. **50 new items** drop <t:${Math.floor(shopChangesAt(s) / 1000)}:R>.\n-# Note: this is fake crypto.`
          : unsold > 0 ? `Everything in this shop has been bought! **50 new items** drop <t:${Math.floor(shopChangesAt(s) / 1000)}:R>.` : 'Sold out! Every Scared Cat, Ribit and Doll has an owner.',
        footer: `Page ${page + 1} of ${pages} · ${SORTS[sort]}`,
      });
      if (png) e.setImage('attachment://shop.png');
      const rows = [];
      if (items.length) {
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('shop_pick').setPlaceholder('Buy a cat…').addOptions(
          items.map((c) => ({ label: `${num(c.number)} · ${c.model} · ${short(c.price)}`, description: `${tierOfModel(c.model)} · ${c.backdrop} backdrop · ${c.symbol}${extraText(c)}${c.ed > 1 ? ` · Edition ${c.ed}` : ''}`.slice(0, 100), value: String(c.number) })),
        )));
      }
      rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('shop_prev').setLabel('◀').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
        new ButtonBuilder().setCustomId('shop_page').setLabel(`${page + 1} / ${pages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
        new ButtonBuilder().setCustomId('shop_next').setLabel('▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages - 1),
        new ButtonBuilder().setCustomId('shop_sort').setLabel(`Sort: ${sort === 'random' ? 'Random' : sort === 'price' ? 'Price ↑' : sort === 'priceDesc' ? 'Price ↓' : 'Number'}`).setStyle(ButtonStyle.Primary),
      ));
      return { embeds: [e], components: rows, files: png ? [new AttachmentBuilder(png, { name: 'shop.png' })] : [], attachments: [] };
    };

    const msg = await ctx.reply(view());
    const col = msg.createMessageComponentCollector({ time: 300_000 });
    col.on('collect', safeHandler('shop', async (i) => {
      if (i.user.id !== user.id) return i.reply({ content: `Run \`${P}shop\` to browse and buy yourself.`, flags: MessageFlags.Ephemeral });
      col.resetTimer();
      if (i.customId === 'shop_prev') { page = Math.max(0, page - 1); return i.update(view()); }
      if (i.customId === 'shop_next') { page += 1; return i.update(view()); }
      if (i.customId === 'shop_sort') { sort = sort === 'random' ? 'price' : sort === 'price' ? 'priceDesc' : sort === 'priceDesc' ? 'number' : 'random'; page = 0; return i.update(view()); }
      if (i.customId !== 'shop_pick') return;

      // Picked a cat: private confirm with the big card.
      const number = Number(i.values[0]);
      const cat = state(store).listings.find((c) => c.number === number);
      if (!cat) return i.reply({ content: `⚠️ ${num(number)} was just sold. Showing the latest.`, flags: MessageFlags.Ephemeral }).then(() => msg.edit(view()));
      const png = renderCatCard(cat);
      const e = makeEmbed({
        title: `Buy ${kindName(cat)} ${num(cat.number)}?`, color: 0x2b3a4a,
        description: `**${fmtUsd(cat.price)}**, paid from your biggest coins first.\n${rarityText(cat)}\n-# Note: this is fake crypto.`,
      });
      if (png) e.setImage('attachment://cat.png');
      await i.reply({
        flags: MessageFlags.Ephemeral, embeds: [e], files: png ? [new AttachmentBuilder(png, { name: 'cat.png' })] : [],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('cat_buy').setLabel(`Buy for ${short(cat.price)}`).setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('cat_giftbuy').setLabel('Buy as a gift 🎁').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId('cat_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
        )],
      });
      const confirm = await i.fetchReply();
      let c = await confirm.awaitMessageComponent({ time: 60_000, filter: (b) => b.user.id === user.id }).catch(() => null);
      if (!c) return i.editReply({ content: 'Timed out. Nothing was charged.', embeds: [], components: [], files: [], attachments: [] }).catch(() => {});
      if (c.customId === 'cat_no') return c.update({ content: 'Cancelled. Nothing was charged.', embeds: [], components: [], files: [], attachments: [] });
      if (c.customId === 'cat_giftbuy') {
        // Pick who gets it, then it's bought for them.
        await c.update({
          content: `🎁 Who should get ${kindName(cat)} ${num(number)} (**${fmtUsd(cat.price)}**)? Pick a player. You pay, they get the cat.`,
          components: [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId('cat_giftto').setPlaceholder('Pick a player')),
            new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('cat_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary))],
        });
        c = await confirm.awaitMessageComponent({ time: 60_000, filter: (b) => b.user.id === user.id }).catch(() => null);
        if (!c) return i.editReply({ content: 'Timed out. Nothing was charged.', embeds: [], components: [], files: [], attachments: [] }).catch(() => {});
        if (c.customId === 'cat_no') return c.update({ content: 'Cancelled. Nothing was charged.', embeds: [], components: [], files: [], attachments: [] });
        const to = c.users?.first();
        if (!to || to.bot || to.id === user.id) return c.update({ content: '⚠️ Pick another (human) player. Nothing was charged.', embeds: [], components: [], files: [], attachments: [] });
        // Respect the recipient's !gifts off setting (same check as !gift; inlined to avoid a circular import).
        if (store.peek?.(to.id)?.giftsOff ?? store.data.users?.[to.id]?.giftsOff) return c.update({ content: "⚠️ That player isn't accepting gifts (`!gifts off`). Nothing was charged.", embeds: [], components: [], files: [], attachments: [] });
        const g = buyCat(store, market, user.id, number, to.id);
        if (g.error) return c.update({ content: `⚠️ ${g.error}`, embeds: [], components: [], files: [], attachments: [] });
        await c.update({ content: `🎁 You bought ${kindName(cat)} ${num(number)} for ${to}!`, embeds: [], components: [], files: [], attachments: [], allowedMentions: { parse: [] } });
        await announceCatGift({ store, channel: msg.channel, from: user, to, cat: g.cat, jump: msg });
        return msg.edit(view()).catch(() => {});
      }
      const r = buyCat(store, market, user.id, number);
      if (r.error) return c.update({ content: `⚠️ ${r.error}`, embeds: [], components: [], files: [], attachments: [] });
      await c.update({ content: `✅ You bought ${kindName(cat)} ${num(number)}! See it in your inventory with \`${P}inv\`.`, embeds: [], components: [], files: [], attachments: [] });
      // Public post with the card.
      const big = renderCatCard(r.cat, 'Sold');
      const post = makeEmbed({
        color: 0x2b3a4a, title: `${kindName(cat)} ${num(number)} sold`,
        description: `${user} bought **${num(number)}** (${r.cat.model} · ${r.cat.backdrop} · ${r.cat.symbol}${extraText(r.cat)}) for **${fmtUsd(r.cat.price)}**.\nPaid ${r.paid.map((x) => `${coinAmount(x.units, x.c)} ${x.c}`).join(' · ')}`,
      });
      if (big) post.setImage('attachment://sold.png');
      await msg.channel?.send({ embeds: [post], files: big ? [new AttachmentBuilder(big, { name: 'sold.png' })] : [], allowedMentions: { parse: [] } }).catch(() => {});
      await msg.edit(view()).catch(() => {});
    }));
    col.on('end', () => msg.edit({ components: [] }).catch(() => {}));
  },
};

/** !cat drop [number]: pick one of your cats (dropdown, 25 per page) and confirm to delete it. */
async function dropFlow(ctx) {
  const { store, user } = ctx;
  const mine = () => state(store).owned.filter((c) => c.owner === user.id).sort((a, b) => a.number - b.number);
  if (!mine().length) return ctx.fail("You don't own any Scared Cats.");
  let sel = null, page = 0;
  const arg = ctx.args[1]?.replace(/^#/, '');
  if (arg) {
    const n = parseCatNo(arg);
    sel = mine().find((c) => c.number === n) ?? null;
    if (!sel) return ctx.fail(`You don't own Scared Cat ${Number.isFinite(n) ? num(n) : arg}. You can only drop your own cats.`);
  }
  const view = (note) => {
    const list = mine(), pages = Math.max(1, Math.ceil(list.length / 25));
    page = Math.min(page, pages - 1);
    const rows = [];
    const files = [];
    const e = makeEmbed({ user, title: '🗑️ Drop a Scared Cat', color: sel ? COLORS.lose : COLORS.info,
      description: [note, sel
        ? `**${num(sel.number)} ${sel.model}** (${tierOfModel(sel.model)}) · ${sel.backdrop} · ${sel.symbol} · worth **${fmtUsd(sel.price)}**\n\nPress **Drop** to throw it away. **It's deleted for good** and you get nothing back.`
        : `Pick the cat you want to get rid of.${pages > 1 ? ` Page ${page + 1} of ${pages}.` : ''}`].filter(Boolean).join('\n') });
    if (sel) {
      try { files.push(new AttachmentBuilder(renderCatCard(sel), { name: 'drop.png' })); e.setImage('attachment://drop.png'); } catch {}
      rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('cd_yes').setLabel(`Drop ${num(sel.number)}`).setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('cd_pick').setLabel('Pick another').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('cd_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary)));
    } else {
      rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('cd_sel').setPlaceholder('Pick a cat to drop')
        .addOptions(list.slice(page * 25, page * 25 + 25).map((c) => ({ label: `${num(c.number)} ${c.model}`.slice(0, 100), value: String(c.number), description: `${tierOfModel(c.model)} · ${c.backdrop} · ${short(c.price)}`.slice(0, 100) })))));
      if (pages > 1) rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('cd_prev').setLabel('◀ Back').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
        new ButtonBuilder().setCustomId('cd_next').setLabel('Next ▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages - 1)));
    }
    return { embeds: [e], components: rows, files, attachments: [] };
  };
  const msg = await ctx.reply(view());
  const col = msg.createMessageComponentCollector({ idle: 60_000 });
  col.on('collect', safeHandler('cat-drop', async (i) => {
    if (i.user.id !== user.id) return i.reply({ content: "This isn't your menu.", flags: MessageFlags.Ephemeral });
    if (i.customId === 'cd_sel') { sel = mine().find((c) => c.number === Number(i.values[0])) ?? null; return i.update(view(sel ? null : '⚠️ That cat is not yours anymore.')); }
    if (i.customId === 'cd_prev' || i.customId === 'cd_next') { page += i.customId === 'cd_next' ? 1 : -1; return i.update(view()); }
    if (i.customId === 'cd_pick') { sel = null; return i.update(view()); }
    if (i.customId === 'cd_no') { col.stop('done'); return i.update({ embeds: [makeEmbed({ user, title: 'Nothing dropped', color: COLORS.push, description: 'Your cats are all still yours.' })], components: [], files: [], attachments: [] }); }
    if (i.customId === 'cd_yes' && sel) {
      const res = dropCat(store, user.id, sel.number);
      if (res.error) { sel = null; return i.update(view(`⚠️ ${res.error}`)); }
      col.stop('done');
      return i.update({ embeds: [makeEmbed({ user, title: '🗑️ Cat dropped', color: COLORS.lose, description: `**${num(res.cat.number)} ${res.cat.model}** is gone for good.` })], components: [], files: [], attachments: [] });
    }
    return i.deferUpdate();
  }));
  col.on('end', (_, why) => { if (why !== 'done') msg.edit({ components: [] }).catch(() => {}); });
}

/** Owner tool: give a player one Mythic cat (an unsold one-of-one). Returns the granted cat, or null if every Mythic is already taken. */
export function grantMythic(store, uid, model = null) {
  const s = state(store);
  s.mythicsSold ??= [];
  const taken = new Set(s.mythicsSold);
  const choice = (model && MYTHIC_MODELS.includes(model) && !taken.has(model)) ? model : MYTHIC_MODELS.find((m) => !taken.has(m));
  if (!choice) return null;
  const cat = { number: mythicNumber(choice), model: choice, backdrop: MYTHIC_BACKDROP, symbol: pick(SYMBOL_W), price: priceOf({ model: choice }) };
  if (!(s.sold ??= []).includes(keyOfCat(cat))) s.sold.push(keyOfCat(cat));
  s.mythicsSold.push(choice);
  s.owned.push({ ...cat, owner: uid, t: Date.now(), paidUsd: 0, how: 'grant' });
  logActivity(store, { type: 'cat', how: 'grant', user: uid, number: cat.number, model: cat.model, usd: cat.price });
  store.dirty = true;
  return cat;
}

// --- Mythic cat badge: a player equips one owned Mythic cat; its picture shows as their wallet thumbnail (!bal). ---
/** The Mythic cat a player has equipped as their badge, or null (also null if they no longer own it or it isn't a Mythic). */
export const equippedBadge = (store, uid) => {
  const n = store.peek?.(uid)?.badgeCat ?? store.data.users?.[uid]?.badgeCat;
  if (n == null) return null;
  const cat = state(store).owned.find((c) => c.number === n && c.owner === uid);
  return cat && MYTHIC_MODELS.includes(cat.model) ? cat : null;
};
/** The badge cat's card picture (PNG buffer) for a player's wallet, or null if they have none equipped. */
export const badgeCatImage = (store, uid) => { const cat = equippedBadge(store, uid); return cat ? renderCatCard(cat) : null; };

async function badgeFlow(ctx) {
  const { store, user } = ctx;
  const arg = (ctx.args[1] ?? '').toLowerCase();
  if (['off', 'none', 'clear', 'remove', 'unequip'].includes(arg)) {
    const u = store.data.users[user.id];
    if (u?.badgeCat != null) { delete u.badgeCat; store.dirty = true; }
    return ctx.reply({ content: '🏷️ Badge cleared — your wallet shows your avatar again.' });
  }
  const number = parseCatNo(ctx.args[1]);
  if (number == null) return ctx.fail(`Set one of your **Mythic** cats as your wallet badge: \`${P}cat badge <number>\` (or \`${P}cat badge off\` to remove it).`);
  const cat = state(store).owned.find((c) => c.number === number && c.owner === user.id);
  if (!cat) return ctx.fail(`You don't own ${num(number)}.`);
  if (!MYTHIC_MODELS.includes(cat.model)) return ctx.fail(`Only **Mythic** cats can be set as your badge — ${num(number)} (${cat.model}) isn't a Mythic.`);
  (store.data.users[user.id] ??= {}).badgeCat = number;
  store.dirty = true;
  const png = renderCatCard(cat);
  const e = makeEmbed({ user, title: '🏷️ Badge set', color: COLORS.win ?? 0x57f287, description: `**${cat.model}** ${num(number)} is now your badge — it shows as the picture on your wallet (\`${P}bal\`).` });
  if (png) e.setImage('attachment://badge.png');
  return ctx.reply({ embeds: [e], files: png ? [new AttachmentBuilder(png, { name: 'badge.png' })] : [] });
}

export const catsCommand = {
  name: 'inv', aliases: ['inventory', 'cats', 'cat', 'mycats', 'collection', 'frogs', 'ribits'], category: 'shop',
  usage: 'inv [@user|userID]  ·  inv gift @user <number>  ·  inv drop [number]  ·  inv badge <number>', description: 'Inventory: see the Scared Cats, Ribits, Dolls and Calm Dogs someone owns, gift one, drop one, or set a Mythic badge',
  details: `\`${P}inv\` (inventory) shows your Scared Cats, Ribits, Dolls and Calm Dogs (\`${P}inv @user\` for someone else's). \`${P}inv gift @user <number>\` gives one away.\n\`${P}inv drop <number>\` (or just \`${P}inv drop\` to pick from a list) **throws one of your cats away for good**: it's deleted and never comes back. You can only drop your own cats.\n\`${P}cat badge <number>\` sets one of your **Mythic** cats as your **badge** — its picture shows on your wallet (\`${P}bal\`) instead of your avatar. \`${P}cat badge off\` removes it. One at a time.`,
  async run(ctx) {
    if (['badge', 'equip', 'display', 'showcase'].includes(ctx.args[0]?.toLowerCase())) return badgeFlow(ctx);
    if (['drop', 'remove', 'delete', 'trash'].includes(ctx.args[0]?.toLowerCase())) return dropFlow(ctx);
    // !cats gift @user <number>: give one of your cats (or buy a listed one for them), same as !gift.
    if (['gift', 'give'].includes(ctx.args[0]?.toLowerCase())) {
      const rest = ctx.args.slice(1);
      const userArg = rest.find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a));
      const numArg = rest.find((a) => a !== userArg);
      if (!userArg || !numArg) return ctx.fail(`Usage: \`${P}inv gift @user <number>\``);
      const { giftCommand } = await import('./gift.js');
      return giftCommand.run({ ...ctx, args: [userArg, 'cat', numArg] });
    }
    const target = ctx.args[0] ? await ctx.resolveUser(ctx.args[0]) : ctx.user;
    if (!target) return ctx.fail("I couldn't find that user.");
    const mine = state(ctx.store).owned.filter((c) => c.owner === target.id).sort((a, b) => b.t - a.t);
    let page = 0;
    const pages = Math.max(1, Math.ceil(mine.length / CATS.perPage));
    const view = () => {
      const items = mine.slice(page * CATS.perPage, (page + 1) * CATS.perPage);
      const worth = mine.reduce((s, c) => s + c.price, 0);
      const name = target.globalName ?? target.username;
      const png = mine.length ? renderCatGrid({ title: `${name}'s inventory`, subtitle: `${mine.length} item${mine.length === 1 ? '' : 's'} · worth ${short(worth)}`, cats: items, labels: items.map((c) => c.model) }) : null;
      const e = makeEmbed({
        user: target, title: '🎒 Inventory', color: 0x2b3a4a,
        description: mine.length
          ? `**${mine.length}** item${mine.length === 1 ? '' : 's'} · worth **${fmtUsd(worth)}**\n${items.map((c) => `\`${num(c.number)}\` ${c.model} · ${c.backdrop} · ${c.symbol}${extraText(c)} · ${short(c.price)}`).join('\n')}`
          : `${target.id === ctx.user.id ? "You don't" : `${target} doesn't`} own any Scared Cats, Ribits, Dolls or Calm Dogs yet. Buy one with \`${P}shop\`.`,
        footer: mine.length ? `Page ${page + 1} of ${pages}` : undefined,
      });
      if (png) e.setImage('attachment://cats.png');
      const comps = pages > 1 ? [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('cats_prev').setLabel('◀').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
        new ButtonBuilder().setCustomId('cats_next').setLabel('▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages - 1),
      )] : [];
      return { embeds: [e], components: comps, files: png ? [new AttachmentBuilder(png, { name: 'cats.png' })] : [], attachments: [], allowedMentions: { parse: [] } };
    };
    const msg = await ctx.reply(view());
    if (pages <= 1) return;
    const col = msg.createMessageComponentCollector({ time: 180_000 });
    col.on('collect', safeHandler('cats', async (i) => {
      if (i.user.id !== ctx.user.id) return i.reply({ content: `Run \`${P}inv\` yourself.`, flags: MessageFlags.Ephemeral });
      page = i.customId === 'cats_prev' ? Math.max(0, page - 1) : Math.min(pages - 1, page + 1);
      return i.update(view());
    }));
    col.on('end', () => msg.edit({ components: [] }).catch(() => {}));
  },
};
