// One-time rollback (Dec 10, owner's request): every player's wallet goes back to what it was in the 5:52 PM ET backup
// (data.json.backup-2026-12-10T22-52-10-904Z.json), from before the broken packs paid out billions.
// Only coin balances change. Usernames, cats, ranks, history and everything else stay as they are now.
// Players who joined after the backup get a fresh starter wallet. Money held outside wallets right now (lottery
// entries, open forex trades, frag bids, duel / b4b / in-game stakes) is cleared without a refund, because the
// restored wallets already have it. Runs once (guarded in data.json); never runs again unless ROLLBACK.id changes.
import fs from 'node:fs';
import path from 'node:path';
import { COINS, STARTING_USD } from './config.js';
import { scale } from './util.js';

const ROLLBACK = { id: 'balances-rollback-2026-12-10-1752', file: 'data.json.backup-2026-12-10T22-52-10-904Z.json' };
const RANK_ROLLBACK = { id: 'ranked-rollback-2026-12-10-1752' }; // ranked duel stats back to the same backup

export function rollbackBalances(store, dataFile) {
  rollbackRanks(store, dataFile);
  if (store.data.balanceRollback?.id === ROLLBACK.id) return null;
  const file = path.join(path.dirname(path.resolve(dataFile)), ROLLBACK.file);
  let backup;
  try { backup = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
    console.error(`[rollback] Could not read ${ROLLBACK.file}: ${err.message}. Nothing was changed.`);
    return null;
  }
  const old = backup.users ?? {};
  let restored = 0, fresh = 0;
  for (const [uid, u] of Object.entries(store.data.users ?? {})) {
    if (!u) continue;
    if (old[uid]) {
      u.balances = JSON.parse(JSON.stringify(old[uid].balances ?? {}));
      restored++;
    } else {
      const coins = Object.keys(COINS);
      const coin = coins[Math.floor(Math.random() * coins.length)];
      const price = store.data.prices?.[coin] || COINS[coin].price;
      u.balances = { [coin]: Math.floor((STARTING_USD / price) * scale(coin)) };
      fresh++;
    }
  }
  // Money held outside wallets is cleared (it was spent after the backup; the restored wallets still have it).
  if (store.data.lottery) store.data.lottery.entries = {};
  if (store.data.fx) store.data.fx.positions = {};
  for (const l of Object.values(store.data.frag?.listings ?? {})) { l.top = null; l.bids = 0; }
  store.data.duelEscrow = {};
  store.data.b4bPots = {};
  store.data.inPlay = [];
  store.data.balanceRollback = { id: ROLLBACK.id, at: Date.now(), from: ROLLBACK.file, restored, fresh };
  store.dirty = true;
  store.flush();
  console.log(`[rollback] Wallets set back to the 5:52 PM backup: ${restored} restored, ${fresh} new player${fresh === 1 ? '' : 's'} given a starter wallet.`);
  return { restored, fresh };
}

/** One-time (Dec 11, owner's request): every player's ranked duel stats (u.ranked: matches, wins, won, wagered…)
 *  go back to the 5:52 PM backup, so ranks are what they were then. Players unranked then are unranked again.
 *  Past-season history (u.seasons) and the season itself are left alone (both were the same season). */
function rollbackRanks(store, dataFile) {
  if (store.data.rankRollback?.id === RANK_ROLLBACK.id) return;
  const file = path.join(path.dirname(path.resolve(dataFile)), ROLLBACK.file);
  let backup;
  try { backup = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
    console.error(`[rollback] Could not read ${ROLLBACK.file} for ranks: ${err.message}. Ranks were not changed.`);
    return;
  }
  if (backup.season?.n !== store.data.season?.n) {
    console.error('[rollback] The backup is from a different ranked season. Ranks were not changed.');
    return;
  }
  const old = backup.users ?? {};
  let changed = 0;
  for (const [uid, u] of Object.entries(store.data.users ?? {})) {
    if (!u) continue;
    const before = JSON.stringify(u.ranked ?? null);
    const then = old[uid]?.ranked;
    if (then) u.ranked = JSON.parse(JSON.stringify(then)); else delete u.ranked;
    if (JSON.stringify(u.ranked ?? null) !== before) changed++;
  }
  store.data.rankRollback = { id: RANK_ROLLBACK.id, at: Date.now(), from: ROLLBACK.file, changed };
  store.dirty = true;
  store.flush();
  console.log(`[rollback] Ranks set back to the 5:52 PM backup: ${changed} player${changed === 1 ? '' : 's'} changed.`);
}
