// 💵 Dirty money. Crime pays in "dirty" money: caller takings, hacker sales and rat-miner skim all add to a player's
// dirty total (tracked in USD on users[uid].dirty). The coins land in the wallet as normal, so dirty money is fully
// spendable — but while you're holding it you're "hot": a periodic Police/IRS audit can seize a cut of it.
// Players clean it by SWAPPING: every !swap launders that much dirty money (the swap's own fee is the cost). See the
// cleanDirty hook in swap.js. The audit sweep below (launderTick, once a minute from index.js) is the pressure to do it.

import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd } from './util.js';
import { walletUsd, charge } from './usernames.js';

const M = 1, B = 1000;

export const LAUNDER = {
  minDirtyAudit: 50 * M,                                    // below this you're too small to bother auditing
  auditEveryMs: 20 * 60_000,                               // how often the audit sweep runs
  auditChance: (dirty) => Math.min(0.25, dirty / (40 * B)), // per sweep, scales with how dirty you are
  auditSeizePct: 0.20,                                     // an audit seizes 20% of your (effective) dirty money
};

const users = (store) => (store.data.users ??= {});
const round2 = (n) => Math.round(n * 100) / 100;

/** Add dirty money to a player (called by the crime modules). */
export function addDirty(store, uid, usd) {
  if (!uid || !(usd > 0)) return;
  const u = store.user(uid);
  u.dirty = round2((u.dirty ?? 0) + usd);
  store.dirty = true;
}

/** Clean up to `usd` of dirty money (called by swap.js whenever a player swaps). Returns how much was cleaned. */
export function cleanDirty(store, uid, usd) {
  const u = store.user(uid);
  const dirty = u.dirty ?? 0;
  if (dirty <= 0 || !(usd > 0)) return 0;
  const cleaned = Math.min(dirty, usd);
  u.dirty = round2(dirty - cleaned);
  if (u.dirty <= 0) delete u.dirty;
  store.dirty = true;
  return cleaned;
}

/** A player's current dirty total in USD. */
export const dirtyOf = (store, uid) => store.peek?.(uid)?.dirty ?? store.data.users?.[uid]?.dirty ?? 0;

const dm = (client, uid, payload) => client?.users?.fetch(uid).then((u) => u.send({ allowedMentions: { parse: [] }, ...payload })).catch(() => null);

/** The periodic audit sweep — the price of holding dirty money. Call once a minute from index.js. */
export function launderTick(store, market, client) {
  const now = Date.now();
  if (now - (store.data.lastLaunderAudit ?? 0) < LAUNDER.auditEveryMs) return;
  store.data.lastLaunderAudit = now;
  for (const [uid, u] of Object.entries(users(store))) {
    if (!(u.dirty > 0)) continue;
    const wallet = walletUsd(store, market, uid);
    u.dirty = Math.min(u.dirty, wallet); // spent dirty money can't be seized — self-heals the total
    if (u.dirty < LAUNDER.minDirtyAudit) { if (u.dirty <= 0) delete u.dirty; store.dirty = true; continue; }
    if (Math.random() >= LAUNDER.auditChance(u.dirty)) continue;
    const seize = round2(u.dirty * LAUNDER.auditSeizePct);
    const taken = charge(store, market, uid, seize);
    if (!taken) continue;
    u.dirty = Math.max(0, round2(u.dirty - seize));
    store.dirty = true;
    console.log(`[launder] audit seized ${seize} from ${uid}`);
    dm(client, uid, { embeds: [makeEmbed({ color: COLORS.lose, title: '🚨 Audited', description: `A Police audit flagged your dirty money and seized **${fmtUsd(seize)}**. Clean dirty money by swapping it (\`${P}swap\`) to stop this happening.` })] });
  }
}
