// All the knobs for the casino live here.

export const PREFIX = '!';

// Discord user IDs allowed to use owner-only commands like ,add
export const OWNER_IDS = new Set(['1578401174858498130', '1539451674576551946', '1548520077727371334', '384053772424445953', '1300235956078510121', '1539764051242918069']);

// Accounts blocked from buying items in the shop (!shop) and from buying packs (!packs).
export const NO_BUY_IDS = new Set(['1105558999262310400']);

// The only Discord user IDs allowed to use ,disable / !enable / !disabled.
// Can use !wipe besides the owners.
export const WIPE_IDS = new Set([...OWNER_IDS, '1539764051242918069', '1548520077727371334']);
// Who can use !add (add coins to a player).
// Who has no username cap. Filled in by usernames.js: all owners until the Dec 10 update is released, then nobody.
export const NO_NAME_CAP_IDS = new Set();
// Can use !ban / !unban: the owners plus these IDs.
export const BAN_IDS = new Set([...OWNER_IDS, '1539764051242918069']);
// Who can use !verify / !unverify.
export const VERIFY_IDS = new Set(['1539451674576551946']);
export const ADD_IDS = new Set(['1539451674576551946', '1578401174858498130']); // only these two can use !add (turned back on Dec 11)
export const DISABLE_ADMIN_IDS = new Set(['1539451674576551946', '1539764051242918069', '1548520077727371334']);

// The "house" account used to receive !rat shop and !malware shop purchases. Turned off: purchases now just
// leave the game (like usernames and cats), so no player gains coins from other people's shop buys.
export const HOUSE_ACCOUNT_ID = null;

// symbol -> name, icon, embed color, CoinGecko id (for live prices), fallback price (USD) used only
// before the first successful price fetch, decimal places
export const COINS = {
  BTC:  { name: 'Bitcoin',  icon: '₿', color: 0xf7931a, geckoId: 'bitcoin',     price: 95000, decimals: 8 },
  ETH:  { name: 'Ethereum', icon: 'Ξ', color: 0x627eea, geckoId: 'ethereum',    price: 3500,  decimals: 8 },
  USDT: { name: 'Tether',   icon: '₮', color: 0x26a17b, geckoId: 'tether',      price: 1,     decimals: 2 },
  USDC: { name: 'USD Coin', icon: '$', color: 0x2775ca, geckoId: 'usd-coin',    price: 1,     decimals: 2 },
  SOL:  { name: 'Solana',   icon: '◎', color: 0x9945ff, geckoId: 'solana',      price: 180,   decimals: 8 },
  XRP:  { name: 'XRP',      icon: '✕', color: 0x8a96a3, geckoId: 'ripple',      price: 2.2,   decimals: 4 },
  BNB:  { name: 'BNB',      icon: '◆', color: 0xf3ba2f, geckoId: 'binancecoin', price: 650,   decimals: 8 },
  DOGE: { name: 'Dogecoin', icon: 'Ð', color: 0xc2a633, geckoId: 'dogecoin',    price: 0.3,   decimals: 4 },
  LTC:  { name: 'Litecoin', icon: 'Ł', color: 0x345d9d, geckoId: 'litecoin',    price: 100,   decimals: 8 },
  XMR:  { name: 'Monero',   icon: 'ɱ', color: 0xff6600, geckoId: 'monero',      price: 200,   decimals: 8 },
};

export const STABLECOINS = new Set(['USDT', 'USDC']);

// Which coins each game accepts. Empty = every game takes every coin.
// To restrict a game, add a line like:  coinflip: ['BTC', 'LTC'],
export const GAME_COINS = {};

// Players who can bet any coin in any game (the GAME_COINS limits don't apply to them).
export const COIN_EXEMPT_IDS = new Set(['1089302412789039176']);

export const STARTING_USDT = 1000;                         // (old starter pack, no longer used)
export const STARTING_USD = 50_000;                        // new players get a random coin worth this much
export const DAILY_USDT = 500;                             // base /daily reward  (no longer used by !daily)
export const DAILY_MIN_USD = 5_000_000;                    // !daily gives a random coin worth $5M–$50M
export const DAILY_MAX_USD = 50_000_000;
export const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000;      // 24h between claims = 1 claim a day
export const DAILY_STREAK_STEP_MS = 20 * 60 * 60 * 1000;   // the streak goes up at most once per ~day
export const DAILY_STREAK_WINDOW_MS = 48 * 60 * 60 * 1000; // claim within 48h to keep your streak
export const DAILY_STREAK_BONUS = 0.10;                    // +10% per streak day...
export const DAILY_STREAK_MAX = 7;                         // ...up to +70%
export const HOUSE_EDGE = 0.02;                            // coinflip & dice
export const CONVERT_FEE = 0.005;                          // 0.5% on convert
export const COMMAND_COOLDOWN_MS = 1500;                   // anti-spam, per user
export const PRICE_REFRESH_MS = 60 * 1000;                 // fetch real prices every minute

export const FOOTER = 'Crypto Casino • Play money only, no real-world value';
