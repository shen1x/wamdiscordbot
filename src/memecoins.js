// Meme coins. Added here (not in config.js) by mutating the COINS map at startup, so the rest of the bot picks
// them up everywhere it reads COINS. This module must be imported FIRST in index.js, before anything snapshots
// the coin list (wallet.js SYMS, gamekit.js COIN_LIST). Prices are live from CoinGecko by geckoId; the `price`
// here is only a fallback used before the first successful fetch (a wrong/renamed geckoId just keeps the fallback).
import { COINS } from './config.js';

Object.assign(COINS, {
  SHIB:   { name: 'Shiba Inu',  icon: '🐕', color: 0xe8820e, geckoId: 'shiba-inu',   price: 0.000022,  decimals: 0 },
  PEPE:   { name: 'Pepe',       icon: '🐸', color: 0x4ca64c, geckoId: 'pepe',        price: 0.0000095, decimals: 0 },
  BONK:   { name: 'Bonk',       icon: '🔨', color: 0xf4a100, geckoId: 'bonk',        price: 0.000020,  decimals: 0 },
  WIF:    { name: 'dogwifhat',  icon: '🧢', color: 0xd9a066, geckoId: 'dogwifcoin',  price: 1.5,       decimals: 4 },
  FLOKI:  { name: 'Floki',      icon: '🐶', color: 0xf0a500, geckoId: 'floki',       price: 0.00013,   decimals: 0 },
  POPCAT: { name: 'Popcat',     icon: '🐱', color: 0xe7b84b, geckoId: 'popcat',      price: 0.8,       decimals: 4 },
});
