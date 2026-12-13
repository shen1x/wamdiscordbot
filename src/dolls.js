// Dolls: collectible voodoo dolls sold in the item shop next to the Scared Cats and Ribits, paid with play-money coins.
// 33 designs ranked plainest → best looking, $95M (Burlap) to $750M (Galaxy Doll), with the same rarity tiers as the
// cats. They work exactly like cats (shop, !inv, gift, trade, packs, !qs); only the name on them differs.
// Pictures: assets/cats/<slug>.png (the owner's own designs).
export const DOLL_MODELS = [
  'Burlap', 'Sackcloth', 'Ashen', 'Cocoa Doll', 'Sketch', 'Cherry Doll', 'Cobalt Doll', 'Tangerine', 'Lime', 'Grape Doll', 'Lagoon',
  'Mint Doll', 'Bubblegum Doll', 'Charcoal', 'Dalmatian', 'Checkmate', 'Inkblot', 'Harlequin', 'Seaglass', 'Twilight Doll', 'Jelly', 'Sunset Doll',
  'Peach Glass', 'Pink Glass', 'Ice Glass', 'Bubble Doll', 'Sprite Glass', 'Fairy Glass', 'Patchwork', 'Painter', 'Starry Doll', 'Nebula Doll', 'Galaxy Doll',
];
export const DOLL_MIN = 95_000_000, DOLL_MAX = 750_000_000;
// Mythic Dolls (added Dec 11): 9 one-of-one dolls, ranked least → most cool, $1B → $5B like the other mythics,
// with the grey backdrop and glowing mythic frame. Numbered #-9 (least cool) to #-1 (coolest).
export const MYTHIC_DOLLS = ['Rosehex', 'Sapphire Hex', 'Rag Doll', 'Bumble Hex', 'Shadow Hex', 'Dusk Hex', 'Jester Hex', 'Frozen Hex', 'Invisible Hex'];
const SET = new Set([...DOLL_MODELS, ...MYTHIC_DOLLS]);
export const isDoll = (cat) => SET.has(cat?.model ?? cat);
