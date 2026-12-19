// Swiss Watches collectible.
//  • Commons (WATCH_MODELS): 18 regular luxury watches that drop in the normal shop rotation, repeatable,
//    priced $95M → $750M on the same tier curve as the other common species.
//  • Mythics (MYTHIC_WATCHES): 10 one-of-one iced-out watches, numbered #W1 (coolest) → #W10, $1B → $5B,
//    their own shop drop spot; each is removed from the pool once won.
// Art for every design lives in assets/cats/<slug>.png.

export const WATCH_MIN = 95, WATCH_MAX = 750;
// Common designs, ordered least-cool → coolest (drives the price/rarity curve).
export const WATCH_MODELS = [
  'Steel Grey', 'Black Steel', 'White Chrono', 'Ice Blue', 'Purple Steel', 'Green Diver',
  'Orange Diver', 'Rose Teal', 'Copper Teal', 'Gold Classic', 'Gold GMT', 'Pepsi GMT',
  'Jubilee Pepsi', 'Champagne Gold', 'Gold Diver', 'Gold Black Diver', 'Dark Skeleton', 'Black Tonneau',
];

// Mythic designs, ordered least-cool → coolest (coolest = #W1, priciest, rarest).
export const MYTHIC_WATCHES = [
  'Diamond Ice', 'Gold Ice', 'Rose Ice', 'Black Ice', 'Sapphire Ice',
  'Emerald Ice', 'Ruby Ice', 'Amethyst Moon', 'Emerald Tourbillon', 'Rainbow Ice',
];

const ALL = new Set([...WATCH_MODELS, ...MYTHIC_WATCHES]);
export const isWatch = (m) => ALL.has(m?.model ?? m);
