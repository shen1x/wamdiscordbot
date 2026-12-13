// Vault interest: the more a player keeps in their own vault, the more extra they earn on gambling wins and job pay.
// Only the vault the player OWNS counts (frozen vaults don't). Used by history.js (gambling) and jobs.js (pay).

import { COINS } from './config.js';

// [vault value at least, bonus]: e.g. $1B+ in your vault = +35% on every gambling win (profit) and on job pay.
export const VAULT_TIERS = [
  [1_000_000_000_000, 0.70],
  [500_000_000_000, 0.67],
  [100_000_000_000, 0.63],
  [50_000_000_000, 0.58],
  [10_000_000_000, 0.52],
  [5_000_000_000, 0.45],
  [1_000_000_000, 0.35],
  [500_000_000, 0.20],
  [100_000_000, 0.05],
];

/** What the player's own vault is worth now (USD). */
export function ownVaultUsd(store, market, uid) {
  let usd = 0;
  for (const v of Object.values(store.data.vaults ?? {})) {
    if (v.owner !== uid || v.frozen || v.pendingTransfer) continue;
    for (const [c, u] of Object.entries(v.balances ?? {})) if (COINS[c] && u > 0) usd += market.usd(c, u);
  }
  return usd;
}

/** Every vault this player owns, summed: USD value, how many, and how many are frozen. For bankers/callers to look up. */
export function vaultBalanceOf(store, market, uid) {
  let usd = 0, count = 0, frozen = 0;
  for (const v of Object.values(store.data.vaults ?? {})) {
    if (v.owner !== uid) continue;
    count++;
    if (v.frozen) frozen++;
    for (const [c, u] of Object.entries(v.balances ?? {})) if (COINS[c] && u > 0) usd += market.usd(c, u);
  }
  return { usd, count, frozen };
}

/** The bonus (0.01 = +1%) the player gets from their vault right now. */
export function vaultBoost(store, market, uid) {
  if (!market) return 0;
  const usd = ownVaultUsd(store, market, uid);
  return VAULT_TIERS.find(([min]) => usd >= min)?.[1] ?? 0;
}

/** The next tier up, for "put $X more in to get +Y%". */
export function nextVaultTier(usd) {
  return [...VAULT_TIERS].reverse().find(([min]) => usd < min) ?? null;
}
