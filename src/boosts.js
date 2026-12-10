// Boosters (from !packs). Two kinds:
//   VC & chat boost: every voice/chat reward is multiplied (2x–5x) until it runs out (starts when pulled).
//   Daily boost:     +25%–55% on your next !daily (used up by that claim).
// Stored as users[uid].boost = { vc: { mult, until }, daily: pct }.
import { discordTime } from './util.js';

const H = 3_600_000;
export const BOOSTERS = {
  1: { mult: 2, hours: 1, daily: 0.25 },
  2: { mult: 3, hours: 2, daily: 0.35 },
  3: { mult: 4, hours: 3, daily: 0.45 },
  4: { mult: 5, hours: 4, daily: 0.5 },
  5: { mult: 5, hours: 5, daily: 0.55 },
};

const boostOf = (store, uid) => store.data.users?.[uid]?.boost ?? null;

/** The VC & chat reward multiplier `uid` has right now (1 if none). */
export function vcBoost(store, uid) {
  const b = boostOf(store, uid)?.vc;
  return b && b.until > Date.now() ? b.mult : 1;
}
/** When the active VC & chat boost ends (ms), or 0. */
export const vcBoostEnds = (store, uid) => (vcBoost(store, uid) > 1 ? boostOf(store, uid).vc.until : 0);

/** Gives a VC & chat boost. If one is already running, the stronger multiplier is kept and the time is added on. */
export function giveVcBoost(store, uid, level) {
  const { mult, hours } = BOOSTERS[level];
  const u = store.user(uid);
  const b = (u.boost ??= {});
  const now = Date.now();
  const active = b.vc && b.vc.until > now;
  b.vc = { mult: Math.max(mult, active ? b.vc.mult : 1), until: (active ? b.vc.until : now) + hours * H };
  store.dirty = true;
  return b.vc;
}

/** Gives a daily boost (the biggest one waiting is kept). */
export function giveDailyBoost(store, uid, level) {
  const u = store.user(uid);
  const b = (u.boost ??= {});
  b.daily = Math.max(b.daily ?? 0, BOOSTERS[level].daily);
  store.dirty = true;
  return b.daily;
}
/** The daily boost waiting for `uid` (0 if none). */
export const dailyBoost = (store, uid) => boostOf(store, uid)?.daily ?? 0;
/** Uses up the waiting daily boost. Returns it (0 if none). */
export function useDailyBoost(store, uid) {
  const b = boostOf(store, uid);
  const pct = b?.daily ?? 0;
  if (pct) { delete b.daily; store.dirty = true; }
  return pct;
}

/** "🚀 3x booster (ends in 2 hours)" for reward messages, or ''. */
export const vcBoostTag = (store, uid) => (vcBoost(store, uid) > 1 ? `🚀 ${vcBoost(store, uid)}x booster (ends ${discordTime(vcBoostEnds(store, uid), 'R')})` : '');
