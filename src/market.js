import { COINS } from './config.js';
import { scale } from './util.js';

const API = 'https://api.coingecko.com/api/v3/coins/markets';

/**
 * Real-world prices from CoinGecko's free API (no key needed).
 * Every coin is priced at its live USD rate, so wallets, swaps and the leaderboard
 * move up and down with the real market. If a refresh fails, the last known prices are kept.
 */
export class Market {
  constructor(store) {
    this.store = store;
    this.prices = {};
    this.stats = store.data.marketStats ?? {};
    this.updatedAt = store.data.pricesUpdatedAt ?? 0;
    for (const [sym, c] of Object.entries(COINS)) {
      this.prices[sym] = store.data.prices[sym] ?? c.price; // last saved price, or a rough default
    }
    // The SOL/XMR boost and fake 24h % were ended early: clear them once so every coin uses its real live price.
    if ((store.data.changeOverrideSeeded ?? 0) < 3) {
      delete store.data.changeOverrides;
      store.data.changeOverrideSeeded = 3;
      store.dirty = true;
    }
    this.live = { ...this.prices }; // real prices; this.prices may have a boost on top
    this.applyBoosts();
  }

  /** Sets this.prices = live price × any active boost, and schedules the switch back when a boost ends. */
  applyBoosts() {
    const now = Date.now();
    let next = Infinity;
    for (const sym of Object.keys(this.live)) {
      const o = this.store.data.changeOverrides?.[sym];
      const on = o?.priceMult && now < o.until;
      this.prices[sym] = on ? this.live[sym] * o.priceMult : this.live[sym];
      if (on) next = Math.min(next, o.until);
    }
    clearTimeout(this.boostTimer);
    if (next < Infinity) {
      this.boostTimer = setTimeout(() => this.applyBoosts(), next - now + 1000);
      this.boostTimer.unref?.();
    }
  }

  async refresh() {
    const ids = Object.values(COINS).map((c) => c.geckoId).join(',');
    const url = `${API}?vs_currency=usd&ids=${ids}&sparkline=true&price_change_percentage=1h,24h,7d`;
    const headers = { accept: 'application/json' };
    if (process.env.COINGECKO_API_KEY) headers['x-cg-demo-api-key'] = process.env.COINGECKO_API_KEY;

    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`CoinGecko answered ${res.status}${res.status === 429 ? ' (rate limited, will retry)' : ''}`);
    const rows = await res.json();
    const byId = new Map(rows.map((r) => [r.id, r]));

    let updated = 0;
    for (const [sym, c] of Object.entries(COINS)) {
      const r = byId.get(c.geckoId);
      if (!r || typeof r.current_price !== 'number' || r.current_price <= 0) continue;
      this.live[sym] = r.current_price;
      this.stats[sym] = {
        ch1h: r.price_change_percentage_1h_in_currency ?? 0,
        ch24h: r.price_change_percentage_24h_in_currency ?? r.price_change_percentage_24h ?? 0,
        ch7d: r.price_change_percentage_7d_in_currency ?? 0,
        high24h: r.high_24h ?? r.current_price,
        low24h: r.low_24h ?? r.current_price,
        rank: r.market_cap_rank ?? null,
        marketCap: r.market_cap ?? null,
        volume: r.total_volume ?? null,
        spark: (r.sparkline_in_7d?.price ?? []).filter((p) => typeof p === 'number'),
      };
      updated++;
    }
    if (!updated) throw new Error('CoinGecko returned no prices');

    this.applyBoosts();
    this.updatedAt = Date.now();
    Object.assign(this.store.data, { prices: { ...this.live }, marketStats: this.stats, pricesUpdatedAt: this.updatedAt });
    this.store.dirty = true;
    return updated;
  }

  /** Percent change over '1h', '24h' or '7d'. */
  change(sym, period = '24h') {
    const o = this.store.data.changeOverrides?.[sym];
    if (o && Date.now() < o.until && o[`ch${period}`] != null) return o[`ch${period}`];
    return this.stats[sym]?.[`ch${period}`] ?? 0;
  }

  stat(sym, key) {
    return this.stats[sym]?.[key] ?? null;
  }

  /** 7-day hourly price history (with the current price on the end). */
  spark(sym) {
    const s = this.stats[sym]?.spark ?? [];
    return s.length ? [...s, this.prices[sym]] : [this.prices[sym]];
  }

  /** True when prices are older than 5 minutes (CoinGecko unreachable). */
  get stale() {
    return Date.now() - this.updatedAt > 5 * 60 * 1000;
  }

  usd(coin, units) {
    return (units / scale(coin)) * this.prices[coin];
  }
}
