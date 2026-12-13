// Calm Dogs: collectible plush dogs sold in the item shop next to the Scared Cats, Ribits and Dolls, paid with
// play-money coins. 46 designs ranked plainest → best looking, $95M (Void Pup) to $750M (Hellfire Pup), with the
// same rarity tiers as the cats. They work exactly like cats (shop, !inv, gift, trade, packs, !qs).
// Pictures: assets/cats/<slug>.png (the owner's own designs).
export const DOG_MODELS = [
  'Void Pup', 'Shadow Pup', 'Ash Pup', 'Waving Pup', 'Amber Pup', 'Raincoat Pup', 'Bubblegum Pup', 'Sky Pup',
  'Matrix Pup', 'Desert Pup', 'Aviator Pup', 'Ninja Pup', 'Froggy Pup', 'Blocky Pup', 'Vampire Pup', 'Shades Pup',
  'Drip Pup', 'Guard Pup', 'Ranger Pup', 'Franken Pup', 'Sakura Pup', 'Caesar Pup', 'Rebel Pup', 'Bandit Pup',
  'Hype Pup', 'DJ Pup', 'Anon Pup', 'Ronin Pup', 'Coder Pup', 'Forest Pup', 'Toxic Pup', 'Amethyst Pup',
  'Astro Pup', 'Neon Pup', 'Pirate Pup', 'Legion Pup', 'Crypto Pup', 'Cosmic Pup', 'Saber Pup', 'Cyber Pup',
  'Trickster Pup', 'Hacker Pup', 'Pharaoh Pup', 'Reaper Pup', 'Wireframe Pup', 'Hellfire Pup',
];
export const DOG_MIN = 95_000_000, DOG_MAX = 750_000_000;
const SET = new Set(DOG_MODELS);
export const isDog = (cat) => SET.has(cat?.model ?? cat);
