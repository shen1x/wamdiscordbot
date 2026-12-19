// Wallet cap: a wallet can hold at most WALLET_CAP_USD. Whenever coins are added, anything over the cap is moved
// into the player's own vault automatically (the overflow is still their money, just stored). Players with no vault
// keep the overflow in their wallet until they make one — nothing is ever destroyed.
//
// enforceWalletCap runs after every credit (wired through store.afterCredit in index.js), so it only costs anything
// when a wallet is actually over the cap.

import { COINS } from './config.js';
import { scale, fmtUsdShort } from './util.js';

// Dec 14 (owner): the wallet holds at most $3.5B; anything over moves to the player's vault. (Was $2B, then no cap, then $10B.)
export const WALLET_CAP_USD = 3500;
export const CAP_LABEL = '$3.5B';

const priceOf = (store, c) => store.data.prices?.[c] ?? COINS[c]?.price ?? 0;

/** USD value of a user's wallet, using the bot's last saved prices. */
export function walletCapUsd(store, uid) {
  const b = store.peek(uid)?.balances;
  if (!b) return 0;
  let usd = 0;
  for (const [c, units] of Object.entries(b)) if (COINS[c] && units > 0) usd += (units / scale(c)) * priceOf(store, c);
  return usd;
}

const NUDGE_EVERY_MS = 6 * 60 * 60_000; // at most one "make a vault" DM every 6 hours
const MOVED_EVERY_MS = 60 * 60_000; // at most one "funds moved to vault" DM every hour

/** If the wallet is over the cap and the player has a vault, move the overflow (largest coins first) into it.
 *  If they have no vault, nudge them (via DM, throttled) to make one. */
export function enforceWalletCap(store, uid, client = null) {
  const u = store.peek(uid);
  if (!u?.balances) return;
  let total = walletCapUsd(store, uid);
  if (total <= WALLET_CAP_USD) return;
  const vault = Object.values(store.data.vaults ?? {}).find((v) => v.owner === uid && !v.frozen && !v.pendingTransfer);
  if (!vault) {
    // No vault: nothing to move it into. Nudge them to make one (at most once every 6 hours).
    if (client && Date.now() - (u.capNudgeAt ?? 0) > NUDGE_EVERY_MS) {
      u.capNudgeAt = Date.now(); store.dirty = true;
      const over = fmtUsdShort(total - WALLET_CAP_USD);
      client.users?.fetch?.(uid).then((usr) => usr.send({ content: `\uD83D\uDCB0 Your wallet is over the **${CAP_LABEL}** cap (about **${over}** over). Coins above the cap can't stay in your wallet — make a **vault** with \`!vault\` and the extra will be stored there automatically (and earn vault interest).` })).catch(() => {});
    }
    return;
  }
  vault.balances ??= {};
  const overStart = total - WALLET_CAP_USD;
  let over = overStart;
  const coins = Object.keys(u.balances)
    .filter((c) => COINS[c] && u.balances[c] > 0)
    .sort((a, b) => (u.balances[b] / scale(b)) * priceOf(store, b) - (u.balances[a] / scale(a)) * priceOf(store, a));
  for (const c of coins) {
    if (over <= 0.005) break;
    const unitUsd = priceOf(store, c) / scale(c); // USD per 1 unit
    if (unitUsd <= 0) continue;
    const moveUnits = Math.min(u.balances[c], Math.ceil(over / unitUsd));
    if (moveUnits <= 0) continue;
    u.balances[c] -= moveUnits;
    if (u.balances[c] <= 0) delete u.balances[c];
    vault.balances[c] = (vault.balances[c] ?? 0) + moveUnits;
    const movedUsd = moveUnits * unitUsd;
    vault.netIn = (vault.netIn ?? 0) + movedUsd;
    (vault.log ??= []).push({ t: Date.now(), uid, kind: 'in', coin: c, units: moveUnits, usd: movedUsd, auto: true });
    if (vault.log.length > 100) vault.log.splice(0, vault.log.length - 100);
    over -= movedUsd;
  }
  store.dirty = true;
  // Tell them their overflow was vaulted (at most once an hour).
  if (client && Date.now() - (u.capMovedAt ?? 0) > MOVED_EVERY_MS) {
    u.capMovedAt = Date.now(); store.dirty = true;
    const moved = fmtUsdShort(overStart);
    client.users?.fetch?.(uid).then((usr) => usr.send({ content: `\uD83D\uDCB0 You're over the **${CAP_LABEL}** wallet cap. Your funds automatically go to your vault \`${vault.id}\` (about **${moved}** moved just now). Open it with \`!vault\` to see or use them.` })).catch(() => {});
  }
}
