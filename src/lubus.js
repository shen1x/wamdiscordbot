// Lubus: collectible plush figures sold in the item shop next to the Scared Cats, Ribits, Dolls and Calm Dogs, paid
// with play-money coins. They work exactly like cats (shop, !inv, gift, trade, packs, !qs); only the name differs.
// Added Dec 14 (owner request). Pictures: assets/cats/<slug>.png (the owner's own designs, cut from one sheet).
//
// 40 regular designs ranked plainest → best looking, $95M (Cream Lubu) to $750M (Angel Lubu), same rarity tiers as
// the cats.
export const LUBU_MODELS = [
  'Cream Lubu', 'Cocoa Lubu', 'Camo Lubu', 'Moo Lubu', 'Strawberry Lubu', 'Panda Lubu', 'Pink Leopard Lubu', 'Snow Leopard Lubu',
  'Tiger Lubu', 'Bee Lubu', 'Shark Lubu', 'Dino Lubu', 'Reindeer Lubu', 'Snowman Lubu', 'Santa Lubu', 'Pumpkin Lubu',
  'Skeleton Lubu', 'Sakura Lubu', 'Blossom Lubu', 'Forest Lubu', 'Moonlight Lubu', 'Frost Lubu', 'Ice Lubu', 'Ocean Lubu',
  'Tidal Lubu', 'Rainbow Lubu', 'DJ Lubu', 'Drip Lubu', 'Aviator Lubu', 'Gamer Lubu', 'Toxic Lubu', 'Silver Lubu',
  'Holo Lubu', 'Lava Lubu', 'Mystic Lubu', 'Amethyst Lubu', 'Unicorn Lubu', 'Blue Flame Lubu', 'Devil Lubu', 'Angel Lubu',
];
export const LUBU_MIN = 95_000_000, LUBU_MAX = 750_000_000;
// Mythic Lubus: 10 one-of-one designs, ranked least → most cool, $1B → $5B like the other mythics, with the grey
// backdrop and glowing mythic frame. Numbered #L10 (least cool, Astro) to #L1 (coolest, Black Hole).
export const MYTHIC_LUBUS = [
  'Astro Lubu', 'Solar Lubu', 'Dragon Lubu', 'Gold Lubu', 'Phantom Lubu', 'King Lubu', 'Nebula Lubu', 'Fallen Lubu', 'Cyber Lubu', 'Black Hole Lubu',
];
const SET = new Set([...LUBU_MODELS, ...MYTHIC_LUBUS]);
export const isLubu = (cat) => SET.has(cat?.model ?? cat);
