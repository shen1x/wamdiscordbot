// !rat — plant (fake) crypto miners on rich players. How much a miner takes and how often depends on the
// attacker's miner tier (bought with ,rat shop). Miners run until the victim removes them with ,malware.
// One attacker can run many miners, and one victim can carry miners from many attackers.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder } from 'discord.js';
import { COINS, HOUSE_ACCOUNT_ID, OWNER_IDS } from './config.js';
import { COLORS, makeEmbed, fmtUsd, coinAmount, coinImage, upDot, downDot, sleep, discordTime, safeHandler, scale, iconEmoji, iconEmojiData } from './util.js';
// The custom shield icon (assets/icons/shield.png), or 🛡️ until it's loaded.
const shield = () => iconEmoji('shield', '🛡️');
// The custom rat icon (assets/icons/rat.png), or 🐀 until it's loaded.
const ratIcon = () => iconEmoji('rat', '🐀');
import { logActivity } from './activity.js';
import { tellJob } from './jobs.js';
import { typingCheck, checkFailed, clearCheckFails } from './jobcheck.js';
import { dec10, onDec10 } from './live.js';

export const RAT = {
  // The target's wallet must be worth at least the miner's `minTarget` (below) when it's planted.
  silentResist: 0.9,                  // a silent rat survives 90% of removal attempts
  silentResistAid: 0.5,               // ...but only 50% against Aid
  removeRetryMs: 150 * 1000,          // after a failed removal, wait 2 min 30 sec to try again
  cooldownMs: 60 * 60 * 1000,         // attacker waits 1 hour to plant again after a miner of theirs is caught
  blockedCooldownMs: 10 * 60 * 1000,  // attacker waits 10 minutes after an antivirus blocks their rat
  maxMiners: 5,                       // normal miners one player can run at once
  maxSilent: 15,                      // Silent Rat miners one player can run at once
};

// Miner tiers. Tiers 5–3 are bought once and kept forever; tiers 2 and 1 are rented and must be renewed.
// Your miners always use the best tier you currently have. Purchases leave the game (no house wallet).
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
export const TIERS = {
  5: { min: 60_000, max: 180_000, everyMs: 5 * MIN, cost: 25_000_000, minTarget: 5_000_000 },
  4: { min: 250_000, max: 700_000, everyMs: 4 * MIN, cost: 50_000_000, minTarget: 10_000_000 },
  3: { min: 500_000, max: 1_600_000, everyMs: 3 * MIN, cost: 100_000_000, minTarget: 15_000_000 },
  2: { min: 700_000, max: 2_100_000, everyMs: 2 * MIN, cost: 125_000_000, rentMs: 3 * DAY, minTarget: 20_000_000 },
  1: { min: 500_000, max: 2_500_000, everyMs: 1 * MIN, cost: 200_000_000, rentMs: 7 * DAY, minTarget: 35_000_000 },
};
// Silent Rat miners (!silent rat) have their own tier, stronger than Tier 1, whatever tier the owner has.
export const SILENT_TIER = { min: 1_000_000, max: 5_000_000, everyMs: 1 * MIN, minTarget: 50_000_000 };
// Aid stops Silent Rat 80% of the time (owner request, Dec 11); normal rats never get past Aid.
const AID_BREACH = 0.20;
const SILENT_BREACH = { avast: 0.80, mcafee: 0.70, norton: 0.60, malwarebytes: 0.50, kaspersky: 0.40, aid: AID_BREACH };

// ── Held update: the rat/antivirus rebalance only goes live when an owner runs `!release rats` ──
// Until then everything works the old way: old prices and mining amounts, Silent Rat and all antivirus one-time,
// the old antivirus chances, and the old "$15k in one coin" rule. Releasing also refunds everyone (migrateRat v11).
let ratsLive = false;
export const ratsReleased = () => ratsLive;
const NEW_TIERS = JSON.parse(JSON.stringify(TIERS));
const OLD_TIERS = {
  5: { min: 25, max: 500, cost: 1_000 }, 4: { min: 1_000, max: 10_000, cost: 30_000 }, 3: { min: 30_000, max: 50_000, cost: 100_000 },
  2: { min: 100_000, max: 500_000, cost: 1_000_000 }, 1: { min: 500_000, max: 2_500_000, cost: 5_000_000 },
};
const OLD_AV = [500, 5_000, 15_000, 50_000, 150_000, 85_000_000];
const OLD_BREACH = {
  5: { avast: 0.75, mcafee: 0.50 }, 4: { mcafee: 0.75, norton: 0.45 }, 3: { norton: 0.65, malwarebytes: 0.40 },
  2: { malwarebytes: 0.50, kaspersky: 0.10 }, 1: { avast: 0.87, mcafee: 0.87, norton: 0.87, malwarebytes: 0.87, kaspersky: 0.50 },
};
const OLD_SILENT_BREACH = { avast: 0.95, mcafee: 0.95, norton: 0.95, malwarebytes: 0.95, kaspersky: 0.85, aid: 0.5 };
const OLD_MIN_TARGET = 15_000; // old rule: the target needs more than this in one coin
let NEW_AV = null;
// Prices and rat minimums from the rats release, used until the Dec 10 update (held until !release all) lowers them.
const PRE_DEC10 = {
  tiers: { 5: [5_000_000, 2_500_000], 4: [25_000_000, 10_000_000], 3: [75_000_000, 25_000_000], 2: [150_000_000, 50_000_000], 1: [300_000_000, 100_000_000] },
  silentCost: 650_000_000, silentMin: 200_000_000,
  av: [5_000_000, 25_000_000, 75_000_000, 150_000_000, 300_000_000, 650_000_000],
};
const NEW_SILENT_MIN = SILENT_TIER.minTarget;
let lastStore = null;
onDec10(() => { if (lastStore) applyRatRelease(lastStore); });
/** Switches prices, rentals and chances to the new or old values, depending on whether `!release rats` was run. */
export function applyRatRelease(store) {
  ratsLive = !!store.data.released?.rats;
  for (const t of Object.keys(TIERS)) {
    Object.assign(TIERS[t], NEW_TIERS[t]);
    if (!ratsLive) { Object.assign(TIERS[t], OLD_TIERS[t]); delete TIERS[t].minTarget; }
  }
  NEW_AV ??= ANTIVIRUS.map((a) => ({ cost: a.cost, rentMs: a.rentMs }));
  ANTIVIRUS.forEach((a, i) => {
    a.cost = ratsLive ? NEW_AV[i].cost : OLD_AV[i];
    if (ratsLive && NEW_AV[i].rentMs) a.rentMs = NEW_AV[i].rentMs; else delete a.rentMs;
  });
  SILENT_COST = ratsLive ? 400_000_000 : 100_000_000;
  SILENT_TIER.minTarget = NEW_SILENT_MIN;
  if (ratsLive && !dec10()) { // rats are live but the Dec 10 price cut isn't yet
    for (const [t, [cost, minTarget]] of Object.entries(PRE_DEC10.tiers)) Object.assign(TIERS[t], { cost, minTarget });
    ANTIVIRUS.forEach((a, i) => { a.cost = PRE_DEC10.av[i]; });
    SILENT_COST = PRE_DEC10.silentCost;
    SILENT_TIER.minTarget = PRE_DEC10.silentMin;
  }
  lastStore = store;
}
// Owner request (Dec 11): these players get past every antivirus (and antivirus protection) and never get the
// 10-minute "blocked" cooldown. Any blocked cooldown they have is cleared once when the bot starts.
const AV_BYPASS = new Set(['384053772424445953', '1105558999262310400']);
export function clearBypassCooldowns(store) {
  // One time per player on the list: their blocked cooldown is cleared (remembered in avBypassCleared).
  if (store.data.avBypassCleared === true) store.data.avBypassCleared = ['384053772424445953'];
  const done = (store.data.avBypassCleared ??= []);
  for (const id of AV_BYPASS) {
    if (done.includes(id)) continue;
    if (store.data.ratCooldowns?.[id]) delete store.data.ratCooldowns[id];
    done.push(id);
    store.dirty = true;
  }
}
const tierInfo = (t) => (t === 'S' ? SILENT_TIER : TIERS[t]);
const tierName = (t) => (t === 'S' ? 'Silent' : `Tier ${t}`);

// Chance each miner tier has to get past each antivirus when planting (no antivirus = always works).
// Every antivirus is listed for every tier; anything not listed (e.g. Aid for normal tiers) can't be beaten.
const AV_ORDER = ['avast', 'mcafee', 'norton', 'malwarebytes', 'kaspersky', 'aid'];
const AV_LABEL = { avast: 'Avast', mcafee: 'McAfee', norton: 'Norton', malwarebytes: 'Malwarebytes', kaspersky: 'Kaspersky', aid: 'Aid' };
const BREACH = {
  5: { avast: 0.40, mcafee: 0.20 },
  4: { avast: 0.50, mcafee: 0.35, norton: 0.20 },
  3: { avast: 0.55, mcafee: 0.45, norton: 0.30, malwarebytes: 0.15 },
  2: { avast: 0.60, mcafee: 0.50, norton: 0.40, malwarebytes: 0.25, kaspersky: 0.05 },
  1: { avast: 0.70, mcafee: 0.60, norton: 0.50, malwarebytes: 0.40, kaspersky: 0.25 },
};
export function breachChance(tier, avId) {
  if (!avId) return 1;
  if (!ratsLive) return oldBreachChance(tier, avId);
  if (tier === 'S') return SILENT_BREACH[avId] ?? 0;
  return BREACH[tier]?.[avId] ?? 0;
}
function oldBreachChance(tier, avId) {
  if (tier === 'S') return OLD_SILENT_BREACH[avId] ?? 0;
  const listed = OLD_BREACH[tier] ?? {};
  if (listed[avId] != null) return listed[avId];
  const weakestListed = Math.min(...Object.keys(listed).map((id) => AV_ORDER.indexOf(id)));
  if (AV_ORDER.indexOf(avId) > weakestListed) return 0;
  return Math.max(Math.max(...Object.values(listed)), OLD_BREACH[tier + 1] ? oldBreachChance(tier + 1, avId) : 0);
}
const breachText = (tier) => AV_ORDER.map((id) => `${AV_LABEL[id]} ${Math.round(breachChance(tier, id) * 100)}%`).join(' · ');

const short = (usd) => (usd >= 1e6 ? `$${+(usd / 1e6).toFixed(2)}m` : usd >= 1e3 ? `$${+(usd / 1e3).toFixed(1)}k` : `$${usd}`);
const rangeOf = (t) => `${short(tierInfo(t).min)}–${short(tierInfo(t).max)}`;
const everyOf = (t) => (tierInfo(t).everyMs === MIN ? 'every minute' : `every ${tierInfo(t).everyMs / MIN} minutes`);

const tierData = (store, uid) => ((store.data.ratTiers ??= {})[uid] ??= { perm: null, rent: {} });

/** The best tier a player has right now (1 is best), or null if they own none. */
export function tierOf(store, uid) {
  const d = store.data.ratTiers?.[uid];
  if (!d) return null;
  const now = Date.now();
  const rented = Object.entries(d.rent ?? {}).filter(([, until]) => until > now).map(([t]) => Number(t));
  const all = [...rented, ...(d.perm ? [d.perm] : [])];
  return all.length ? Math.min(...all) : null;
}

/** Takes `usd` worth of coins from a wallet, biggest holdings first. Returns false if they can't afford it. */
function payUsd(store, market, uid, usd) {
  const coins = coinsByValue(store, market, uid);
  if (coins.reduce((s, c) => s + c.usd, 0) < usd - 0.005) return false;
  let left = usd;
  for (const { c, usd: have } of coins) {
    if (left <= 0.005) break;
    const takeUsd = Math.min(have, left);
    const units = Math.min(store.get(uid, c), Math.ceil((takeUsd / market.prices[c]) * scale(c)));
    if (units <= 0) continue;
    store.take(uid, c, units);
    if (HOUSE_ACCOUNT_ID && HOUSE_ACCOUNT_ID !== uid) store.add(HOUSE_ACCOUNT_ID, c, units);
    left -= market.usd(c, units);
  }
  store.dirty = true;
  return true;
}

/** Buys (or renews) a tier. Returns an error message, or null on success. */
function buyTier(store, market, uid, t) {
  const tier = TIERS[t];
  const d = tierData(store, uid);
  if (!tier.rentMs && d.perm && d.perm <= t) return `You already own Tier ${t}${d.perm < t ? ' or better' : ''}.`;
  if (!payUsd(store, market, uid, tier.cost)) return `Tier ${t} costs **${fmtUsd(tier.cost)}** and your wallet isn't worth that much.`;
  if (tier.rentMs) d.rent[t] = Math.max(Date.now(), d.rent[t] ?? 0) + tier.rentMs;
  else d.perm = t;
  store.dirty = true;
  return null;
}

// ── Silent Rat (shop perk) ──
// Rented for 14 days at a time (renewing adds 14 days). Lets you use `!silent rat @user`, which plants a miner without
// DMing the victim. When it runs out, your silent miners pause until you renew (like Tier 1 and 2).
export let SILENT_COST = 400_000_000; // $100m one-time until !release rats
export const SILENT_RENT_MS = 14 * DAY;
/** When someone's Silent Rat runs out (0 if they don't have it). Old saves stored the purchase time instead. */
export function silentUntil(store, uid) {
  const v = store.data.silentRat?.[uid];
  if (!v) return 0;
  if (!ratsLive) return typeof v === 'number' ? Infinity : v.until ?? 0; // held: Silent Rat is still a one-time buy
  return typeof v === 'number' ? v + SILENT_RENT_MS : v.until ?? 0;
}
export const hasSilent = (store, uid) => OWNER_IDS.has(uid) || silentUntil(store, uid) > Date.now();
function addSilent(store, market, payer, uid) {
  if (!ratsLive) { // held: the old one-time Silent Rat
    if (store.data.silentRat?.[uid]) return `${payer === uid ? 'You' : 'They'} already own Silent Rat.`;
    if (!payUsd(store, market, payer, SILENT_COST)) return `Silent Rat costs **${fmtUsd(SILENT_COST)}** and your wallet isn't worth that much.`;
    (store.data.silentRat ??= {})[uid] = Date.now();
    store.dirty = true;
    return null;
  }
  if (!payUsd(store, market, payer, SILENT_COST)) return `Silent Rat costs **${fmtUsd(SILENT_COST)}** and your wallet isn't worth that much.`;
  (store.data.silentRat ??= {})[uid] = { until: Math.max(Date.now(), silentUntil(store, uid)) + SILENT_RENT_MS };
  store.dirty = true;
  return null;
}
const buySilent = (store, market, uid) => addSilent(store, market, uid, uid);

/** When a player can try removing miners again after a failed removal, or null if they can now. */
function removeCd(store, uid) {
  const t = store.data.removeCooldowns?.[uid];
  return t && t > Date.now() ? t : null;
}

/** All running miners: [{ attacker, victim, since, lastTick, total, totalUsd, ticks }] */
export const minerList = (store) => (store.data.minerList ??= []);

const coinsByValue = (store, market, uid) => Object.keys(COINS)
  .map((c) => ({ c, usd: market.usd(c, store.get(uid, c)) }))
  .sort((a, b) => b.usd - a.usd);
const totalUsd = (m) => m.totalUsd ?? 0;
const minedText = (m) => Object.entries(m.total ?? {}).filter(([, v]) => v > 0).map(([c, v]) => `${coinAmount(v, c)} ${c}`).join(' · ') || 'nothing yet';

/** One-time upgrades of saved data when a new version first starts. */
export function migrateRat(store) {
  clearBypassCooldowns(store); // one time: clear the antivirus-bypass players' blocked cooldown
  // One time (owner request, Dec 11): 1105558999262310400 has Silent Rat miners running but no Silent Rat, so they
  // were paused. They get Silent Rat for the normal 14 days, so those miners start mining again.
  for (const g of [{ id: 'silent-1105558999262310400-2026-12-11', uid: '1105558999262310400' }]) {
    const done = (store.data.silentGrantsDone ??= []);
    if (done.includes(g.id)) continue;
    (store.data.silentRat ??= {})[g.uid] = { until: Math.max(Date.now(), silentUntil(store, g.uid)) + SILENT_RENT_MS };
    done.push(g.id);
    store.dirty = true;
    console.log(`[rat] Gave Silent Rat to ${g.uid} (14 days).`);
  }
  // Removal retry is now 2 min 30 sec: anyone still waiting on the old 10 minutes waits at most that long.
  for (const [uid, t] of Object.entries(store.data.removeCooldowns ?? {})) if (t > Date.now() + RAT.removeRetryMs) store.data.removeCooldowns[uid] = Date.now() + RAT.removeRetryMs;
  if ((store.data.ratVersion ?? 0) < 2) { // v2: clear the old 30-minute timers
    store.data.ratCooldowns = {};
    store.data.ratProtection = {};
    console.log('Rat cooldowns and protections reset.');
  }
  if ((store.data.ratVersion ?? 0) < 3) { // v3: miners moved from one-per-victim to a list
    const list = minerList(store);
    for (const [victim, m] of Object.entries(store.data.miners ?? {})) list.push({ victim, ...m });
    delete store.data.miners;
  }
  if ((store.data.ratVersion ?? 0) < 4) { // v4: one-time reset of every attacker's planting cooldown
    store.data.ratCooldowns = {};
    console.log('All rat cooldowns reset.');
  }
  if ((store.data.ratVersion ?? 0) < 5) { // v5: one-time reset of every victim's antivirus protection (and cooldowns again)
    store.data.ratProtection = {};
    store.data.ratCooldowns = {};
    console.log('All antivirus protections and rat cooldowns reset.');
  }
  if ((store.data.ratVersion ?? 0) < 6) { // v6: one-time reset of every rat cooldown and antivirus protection
    store.data.ratCooldowns = {};
    store.data.ratProtection = {};
    console.log('All rat cooldowns and antivirus protections reset.');
  }
  if ((store.data.ratVersion ?? 0) < 7) { // v7: one-time reset of rat cooldowns, antivirus protections and removal cooldowns
    store.data.ratCooldowns = {};
    store.data.ratProtection = {};
    store.data.removeCooldowns = {};
    console.log('All rat cooldowns, antivirus protections and removal cooldowns reset.');
  }
  if ((store.data.ratVersion ?? 0) < 8) { // v8: another one-time reset of rat cooldowns, antivirus protections and removal cooldowns
    store.data.ratCooldowns = {};
    store.data.ratProtection = {};
    store.data.removeCooldowns = {};
    console.log('All rat cooldowns, antivirus protections and removal cooldowns reset.');
  }
  if ((store.data.ratVersion ?? 0) < 9) { // v9: Silent Rat now costs $100m; everyone has to buy it again and running silent miners end
    const owners = Object.keys(store.data.silentRat ?? {}).length;
    store.data.silentRat = {};
    const ended = removeMiners(store, (m) => m.silent, 'reset', false);
    console.log(`Silent Rat reset: ${owners} owner(s) must buy it again, ${ended.length} silent miner(s) ended.`);
  }
  if ((store.data.ratVersion ?? 0) < 10) { // v10: one-time reset, every running miner (normal and silent) is ended
    const ended = removeMiners(store, () => true, 'reset', false);
    console.log(`All rat miners reset: ${ended.length} miner(s) ended.`);
  }
  applyRatRelease(store);
  if ((store.data.ratVersion ?? 0) < 11 && store.data.released?.rats) { // v11 (runs on !release rats): prices changed: refund every miner tier, Silent Rat and antivirus
    // Purchases weren't logged, so each player is refunded what their current items cost at the prices they bought
    // them at (the old prices), paid in USDT. Rented tiers count every period still left on them. Everything is
    // removed so players rebuy at the new prices; running miners pause until their owner has a tier again.
    const OLD = { tier: { 5: 1_000, 4: 30_000, 3: 100_000, 2: 1_000_000, 1: 5_000_000 }, silent: 100_000_000,
      av: [500, 5_000, 15_000, 50_000, 150_000, 85_000_000] };
    const OLD_RENT = { 2: 3 * DAY, 1: 7 * DAY };
    const now = Date.now();
    const refunds = {};
    const add = (uid, usd, what) => { const r = (refunds[uid] ??= { usd: 0, items: [] }); r.usd += usd; r.items.push(what); };
    for (const [uid, t] of Object.entries(store.data.ratTiers ?? {})) {
      if (t.perm) add(uid, OLD.tier[t.perm], `Tier ${t.perm} miner`);
      for (const [k, until] of Object.entries(t.rent ?? {})) {
        if (!(until > now) || !OLD.tier[k]) continue;
        const periods = Math.max(1, Math.ceil((until - now) / OLD_RENT[k]));
        add(uid, OLD.tier[k] * periods, `Tier ${k} miner${periods > 1 ? ` ×${periods}` : ''}`);
      }
    }
    for (const [uid, v] of Object.entries(store.data.silentRat ?? {})) {
      if (typeof v === 'number') add(uid, OLD.silent, 'Silent Rat');
      else if (v?.until > now) add(uid, SILENT_COST * Math.max(1, Math.ceil((v.until - now) / SILENT_RENT_MS)), 'Silent Rat');
    }
    for (const [uid, idx] of Object.entries(store.data.avOwned ?? {})) if (OLD.av[idx] != null) add(uid, OLD.av[idx], `${ANTIVIRUS[idx].name} antivirus`);
    let total = 0;
    for (const [uid, r] of Object.entries(refunds)) {
      const units = Math.round(r.usd * scale('USDT'));
      if (units <= 0) continue;
      store.add(uid, 'USDT', units);
      total += r.usd;
      (store.data.shopRefundDMs ??= []).push({ uid, usd: r.usd, items: r.items });
    }
    store.data.ratTiers = {};
    store.data.silentRat = {};
    store.data.avOwned = {};
    store.data.avRent = {};
    store.dirty = true;
    console.log(`Shop refund: ${Object.keys(refunds).length} players refunded $${Math.round(total).toLocaleString('en-US')} in USDT; miners and antivirus removed.`);
  }
  store.data.ratVersion = store.data.released?.rats ? 11 : Math.min(store.data.ratVersion ?? 0, 10) || 10;
  store.dirty = true;
}

/** One-time wipe (runs once on startup): every running miner, every miner tier, Silent Rat, every antivirus,
 *  antivirus protections and all rat cooldowns. No refunds; players buy again at the current prices. */
const RAT_WIPE_ID = 'rat-wipe-2026-12-10';
export function wipeRatsOnce(store) {
  if (!dec10() || store.data.ratWipeId === RAT_WIPE_ID) return; // part of the Dec 10 update: waits for !release all
  store.data.ratWipeId = RAT_WIPE_ID;
  const miners = minerList(store).length;
  store.data.minerList = [];
  store.data.ratTiers = {};
  store.data.silentRat = {};
  store.data.avOwned = {};
  store.data.avRent = {};
  store.data.ratProtection = {};
  store.data.ratCooldowns = {};
  store.data.removeCooldowns = {};
  store.dirty = true;
  console.log(`Rat wipe: ${miners} miner(s) ended, all miner tiers, Silent Rat and antivirus removed.`);
}

/** Runs every 15 seconds from index.js; each miner mines on its owner's tier schedule. */
export function runMiners({ store, market }) {
  const now = Date.now();
  for (const m of minerList(store)) {
    const t = m.silent ? (hasSilent(store, m.attacker) ? 'S' : null) : tierOf(store, m.attacker); // expired Silent Rat pauses its miners
    if (!t) continue; // owner has no miner tier (or it expired): the miner is paused
    const tier = tierInfo(t);
    if (now - m.lastTick < tier.everyMs) continue;
    m.lastTick = now;
    const best = coinsByValue(store, market, m.victim)[0];
    if (!best || best.usd <= 0) continue; // wallet empty, the miner idles
    const usd = Math.min(best.usd, tier.min + Math.random() * (tier.max - tier.min));
    const units = Math.min(store.get(m.victim, best.c), Math.max(1, Math.floor((usd / market.prices[best.c]) * scale(best.c))));
    if (!store.take(m.victim, best.c, units)) continue;
    store.add(m.attacker, best.c, units);
    m.total = { ...(m.total ?? {}), [best.c]: (m.total?.[best.c] ?? 0) + units };
    m.totalUsd = totalUsd(m) + market.usd(best.c, units);
    m.ticks = (m.ticks ?? 0) + 1;
    store.dirty = true;
  }
}

/** Removes the miners matching `match`, logs them, and returns them. `caught` puts the attackers on cooldown. */
function removeMiners(store, match, removedBy, caught) {
  const list = minerList(store);
  const removed = list.filter(match);
  store.data.minerList = list.filter((m) => !match(m));
  for (const m of removed) {
    if (caught) (store.data.ratCooldowns ??= {})[m.attacker] = Date.now() + RAT.cooldownMs;
    logActivity(store, { type: 'rat', user: m.attacker, target: m.victim, usd: totalUsd(m), ticks: m.ticks ?? 0, removedBy, mined: minedText(m) });
  }
  store.dirty = true;
  return removed;
}

export const ratCommand = {
  name: 'rat', aliases: ['miner'], category: 'wallet',
  usage: 'rat <@user|userID>  ·  rat  ·  rat shop  ·  rat stop <@user|all>', description: 'Plant miners on rich players (buy tiers with !rat shop)',
  get details() { return `Plants a miner on a player ${ratsLive ? `whose wallet is worth at least your miner's **minimum** (Tier 5 ${short(TIERS[5].minTarget)} up to Silent ${short(SILENT_TIER.minTarget)})` : 'holding more than **$15,000** in one coin'}. It mines from their biggest coin into your wallet until they find it with \`!malware\`. How much and how often depends on your **miner tier**; buy one in \`!rat shop\` (you need at least Tier 5 to rat).\n` +
    Object.keys(TIERS).sort((a, b) => b - a).map((t) => `**Tier ${t}** · ${rangeOf(t)} ${everyOf(t)} · ${fmtUsd(TIERS[t].cost)}${TIERS[t].rentMs ? ` every ${TIERS[t].rentMs / DAY}d` : ' once'} ${ratsLive ? ` · targets worth ${short(TIERS[t].minTarget)}+` : ''}\n> Gets past: ${breachText(t)}`).join('\n') +
    `\nIf the target's antivirus blocks you, your rat goes on a ${RAT.blockedCooldownMs / 60000}-minute cooldown.` +
    `\nYou can run up to **${RAT.maxMiners} miners** at once (Silent Rat: up to **${RAT.maxSilent}**).` +
    '\n`!rat` lists your miners, `!rat stop @user` or `!rat stop all` removes them.' +
    '\nOwners: `!rat immune [@user]` makes a player immune to rats (run again to undo), `!rat immune list` shows who is.'; },
  async run(ctx) {
    const { store, market, user } = ctx;
    const mine = minerList(store).filter((m) => m.attacker === user.id);
    const idArg = ctx.args.find((a) => /\d{17,20}/.test(a));

    // !rat shop / upgrade / tiers / buy <tier>
    const sub = ctx.args[0]?.toLowerCase();
    if (['shop', 'upgrade', 'upgrades', 'tiers', 'tier', 'buy'].includes(sub)) {
      if (ctx.args[1]?.toLowerCase() === 'silent') {
        const err = buySilent(store, market, user.id);
        if (err) return ctx.fail(err);
        return ctx.reply({ embeds: [makeEmbed({ user, title: 'Silent Rat bought', color: COLORS.win, description: `### Yours to keep
Use \`!silent rat @user\` to plant a miner without the victim getting a DM.` })] });
      }
      const wanted = Number(String(ctx.args[1] ?? '').replace(/\D/g, ''));
      if (sub === 'buy' || (wanted && TIERS[wanted])) {
        if (!TIERS[wanted]) return ctx.fail('Which tier? `!rat buy 5` up to `!rat buy 1`.');
        const err = buyTier(store, market, user.id, wanted);
        if (err) return ctx.fail(err);
        return ctx.reply({ embeds: [boughtEmbed(store, user, wanted)] });
      }
      return openShop(ctx);
    }

    // !rat immune [@user|list] (owners only): toggle whether a player can be ratted.
    if (sub === 'immune') {
      if (!OWNER_IDS.has(user.id)) return ctx.fail('`!rat immune` is for bot owners only.');
      const list = (store.data.ratImmune ??= {});
      if (ctx.args[1]?.toLowerCase() === 'list') {
        const ids = Object.keys(list);
        return ctx.reply({
          embeds: [makeEmbed({ user, title: `Rat immune · ${ids.length}`, color: COLORS.info, description: ids.length ? ids.map((id) => `${shield()} <@${id}>`).join('\n') : 'Nobody is immune. Use `!rat immune @user`.' })],
          allowedMentions: { parse: [] },
        });
      }
      const target = idArg ? await ctx.resolveUser(idArg) : user;
      if (!target) return ctx.fail("I couldn't find that user.");
      const who = target.id === user.id ? 'You are' : `${target} is`;
      if (list[target.id]) {
        delete list[target.id];
        store.dirty = true;
        return ctx.reply({ embeds: [makeEmbed({ user, title: 'Immunity removed', color: COLORS.push, description: `${who} no longer immune. Rats can be planted again.` })], allowedMentions: { parse: [] } });
      }
      list[target.id] = true;
      const gone = removeMiners(store, (m) => m.victim === target.id, target.id, false);
      store.dirty = true;
      return ctx.reply({
        embeds: [makeEmbed({
          user, title: `${shield()} Rat immune`, color: COLORS.win,
          description: `${who} now immune to rats, including Silent Rat.${gone.length ? `\nRemoved ${gone.length} miner${gone.length === 1 ? '' : 's'} already running.` : ''}\n${target.id === user.id ? 'Run \`!rat immune\` again' : 'Run \`!rat immune\` on them again'} to turn it off.`,
        })],
        allowedMentions: { parse: [] },
      });
    }

    // !rat stop @user | all
    if (ctx.args[0]?.toLowerCase() === 'stop') {
      if (!mine.length) return ctx.fail("You don't have any miners running.");
      let gone;
      if (idArg) {
        const victimId = idArg.replace(/\D/g, '');
        gone = removeMiners(store, (m) => m.attacker === user.id && m.victim === victimId, user.id, false);
        if (!gone.length) return ctx.fail("You don't have a miner on that player.");
      } else if (ctx.args[1]?.toLowerCase() === 'all' || mine.length === 1) {
        gone = removeMiners(store, (m) => m.attacker === user.id, user.id, false);
      } else {
        return ctx.fail(`You have ${mine.length} miners. Use \`!rat stop @user\` or \`!rat stop all\`.`);
      }
      return ctx.reply({
        embeds: [makeEmbed({
          user, title: `${ratIcon()} ${gone.length} miner${gone.length === 1 ? '' : 's'} removed`, color: COLORS.push,
          description: gone.map((m) => `<@${m.victim}> · mined ${minedText(m)} (${fmtUsd(totalUsd(m))})`).join('\n'),
        })],
        allowedMentions: { parse: [] },
      });
    }

    // !rat → list your miners
    if (!ctx.args.length) {
      const t = tierOf(store, user.id);
      const tierLine = t ? `**Tier ${t}** · ${rangeOf(t)} ${everyOf(t)}` : 'No miner tier · buy one with `!rat shop`';
      const limitLine = `Running: **${mine.filter((m) => !m.silent).length}/${RAT.maxMiners}** miners${hasSilent(store, user.id) || mine.some((m) => m.silent) ? ` · **${mine.filter((m) => m.silent).length}/${RAT.maxSilent}** silent` : ''}`;
      if (!mine.length) return ctx.reply({ embeds: [makeEmbed({ user, title: `${ratIcon()} Your miners`, color: COLORS.info, description: `${tierLine}\nNo miners running. Plant one with \`!rat @user\`.` })] });
      const sorted = [...mine].sort((a, b) => totalUsd(b) - totalUsd(a));
      const lines = sorted.slice(0, 15).map((m) =>
        `⛏️ <@${m.victim}> · since ${discordTime(m.since, 'R')} · ${fmtUsd(totalUsd(m))} (${m.ticks ?? 0} runs) · ${m.silent ? `silent · next ${discordTime(m.lastTick + SILENT_TIER.everyMs, 'R')}` : t ? `next ${discordTime(m.lastTick + TIERS[t].everyMs, 'R')}` : 'paused'}`);
      return ctx.reply({
        embeds: [makeEmbed({
          user, title: `${ratIcon()} Your miners · ${mine.length}`, color: COLORS.info,
          description: `${tierLine}\n${limitLine}\nTotal mined: **${fmtUsd(mine.reduce((s, m) => s + totalUsd(m), 0))}**${t ? '' : '\n⚠️ Your miners are paused until you buy a tier.'}\n${lines.join('\n')}${mine.length > 15 ? `\n…and ${mine.length - 15} more` : ''}`,
        })],
        allowedMentions: { parse: [] },
      });
    }

    // !rat @user → plant
    const target = await ctx.resolveUser(idArg ?? ctx.args[0]);
    if (!target) return ctx.fail('Mention who to rat, e.g. `!rat @user`.');
    // No miner tier but they own Silent Rat: plain !rat uses the Silent miner (same as !silent rat).
    if (!ctx.silent && !tierOf(store, user.id) && hasSilent(store, user.id)) ctx = { ...ctx, silent: true };
    const myTier = ctx.silent ? 'S' : tierOf(store, user.id);
    if (!myTier) return ctx.fail(`You need a miner first. Buy one in \`!rat shop\` (Tier 5 costs ${short(TIERS[5].cost)}), or Silent Rat.`);
    if (target.bot || target.id === user.id) return ctx.fail('Pick another (human) player.');
    if (store.data.ratImmune?.[target.id]) return ctx.fail(`${target} is immune to rats.`);
    if (mine.some((m) => m.victim === target.id)) return ctx.fail(`You already have a miner on ${target}.`);
    const running = mine.filter((m) => !!m.silent === !!ctx.silent).length;
    const cap = ctx.silent ? RAT.maxSilent : RAT.maxMiners;
    if (running >= cap) return ctx.fail(`You already have **${running}/${cap}** ${ctx.silent ? 'silent miners' : 'miners'} running. Stop one with \`!rat stop @user\` first${ctx.silent ? '' : ', or use Silent Rat (up to ' + RAT.maxSilent + ' at once)'}.`);
    const cd = store.data.ratCooldowns?.[user.id];
    if (cd && Date.now() < cd) return ctx.fail(`Your rat is on cooldown. You can plant again ${discordTime(cd, 'R')}.`);
    const prot = store.data.ratProtection?.[target.id];
    if (prot && Date.now() < prot && !AV_BYPASS.has(user.id)) return ctx.fail(`${target} has antivirus protection until ${discordTime(prot, 'R')}.`);
    const best = coinsByValue(store, market, target.id)[0];
    if (!ratsLive && (!best || best.usd <= OLD_MIN_TARGET)) return ctx.fail(`${target} doesn't hold more than ${fmtUsd(OLD_MIN_TARGET)} in any coin. Not worth mining.`);
    const worth = coinsByValue(store, market, target.id).reduce((s, c) => s + c.usd, 0);
    const need = ratsLive ? tierInfo(myTier).minTarget ?? 0 : 0;
    if (!best || worth < need) return ctx.fail(`${target}'s wallet is worth ${short(worth)}. Your ${tierName(myTier)} miner only works on players worth **${short(need)}** or more.`);

    const msg = await ctx.reply({
      embeds: [makeEmbed({ user, title: ctx.silent ? 'Deploying silent miner' : `${ratIcon()} Deploying miner`, color: COINS[best.c].color, thumbnail: coinImage(best.c), description: `Injecting miner into ${target.displayName ?? target.username}'s wallet...\n\`░░░░░░░░░░\`` })],
      allowedMentions: { parse: [] },
    });
    await sleep(1200);

    // The target's antivirus may block the miner, depending on your tier.
    const theirAv = AV_BYPASS.has(user.id) ? null : avOf(store, target.id); // owner request: this player gets past every antivirus
    if (theirAv) {
      const chance = breachChance(myTier, theirAv.id);
      const pct = Math.round(chance * 100);
      await msg.edit({
        embeds: [makeEmbed({ user, title: ctx.silent ? 'Deploying silent miner' : `${ratIcon()} Deploying miner`, color: COINS[best.c].color, thumbnail: coinImage(best.c), description: `${target.displayName ?? target.username} is running **${theirAv.name}**. Trying to get past it...\n\`▓▓▓▓▓░░░░░\` ${pct}% chance` })],
        allowedMentions: { parse: [] },
      }).catch(() => {});
      await sleep(1200);
      if (Math.random() >= chance) {
        const until = Date.now() + RAT.blockedCooldownMs;
        if (!AV_BYPASS.has(user.id)) (store.data.ratCooldowns ??= {})[user.id] = Math.max(until, store.data.ratCooldowns?.[user.id] ?? 0);
        store.dirty = true;
        logActivity(store, { type: 'rat', user: user.id, target: target.id, usd: 0, blocked: theirAv.name });
        if (!ctx.silent) target.send?.({
          embeds: [makeEmbed({
            title: `${shield()} ${theirAv.name} blocked a rat`, color: COLORS.win,
            description: `**${user.displayName ?? user.username}** (<@${user.id}>) tried to plant a ${tierName(myTier)} miner on your wallet${ctx.message?.guild?.name ? ` in **${ctx.message.guild.name}**` : ''}, but ${theirAv.name} stopped it.`,
          })],
        })?.catch?.(() => {});
        return msg.edit({
          embeds: [makeEmbed({
            user, title: `${shield()} Blocked`, color: COLORS.lose, thumbnail: coinImage(best.c),
            description: [
              `### ${theirAv.name} stopped your miner`,
              pct ? `Your ${tierName(myTier)} miner had a ${pct}% chance against ${theirAv.name}.` : theirAv.id === 'aid' ? `Only Silent Rat can get past Aid (${Math.round(AID_BREACH * 100)}% chance).` : `A ${tierName(myTier)} miner can't get past ${theirAv.name}. You need a better tier (\`!rat shop\`).`,
              `Your rat is on cooldown until ${discordTime(until, 'R')}.`,
            ].join('\n'),
          })],
          allowedMentions: { parse: [] },
        });
      }
    }

    minerList(store).push({ attacker: user.id, victim: target.id, since: Date.now(), lastTick: Date.now(), total: {}, totalUsd: 0, ticks: 0, ...(ctx.silent ? { silent: true } : {}) });
    store.dirty = true;

    // Cybersecurity (the !jobs job, id 'bouncer') gets a DM so they can help clear the rat. Silent rats stay hidden.
    // A new rat means everyone gets one new try at the typing check for this player.
    if (!ctx.silent) clearCheckFails(store, target.id);
    if (!ctx.silent) tellJob(ctx.client, store, 'bouncer', makeEmbed({
      title: `${ratIcon()} Player ratted`, color: COLORS.lose, thumbnail: target.displayAvatarURL?.({ size: 128 }),
      description: [
        `**${target.displayName ?? target.username}** (<@${target.id}>) just got ratted by **${user.displayName ?? user.username}** (<@${user.id}>)${ctx.message?.guild?.name ? ` in **${ctx.message.guild.name}**` : ''}.`,
        `**${tierName(myTier)}** miner on their ${best.c} (${fmtUsd(best.usd)}) · ${discordTime(Date.now(), 'R')}`,
        `Press **Clear rats** to remove it (only works if they have bought an antivirus). Each clear pays ${short(CLEAR_PAY.min)}–${short(CLEAR_PAY.max)}.`,
      ].join('\n'),
    }), [clearRow(target.id)]);

    // Warn the victim by DM. If their DMs are closed this fails quietly and the miner still runs.
    const dmSent = ctx.silent ? null : await Promise.resolve(target.send?.({
      embeds: [makeEmbed({
        title: `${ratIcon()} You are being ratted!`, color: COLORS.lose, thumbnail: coinImage(best.c),
        description: [
          `**${user.displayName ?? user.username}** (<@${user.id}>) just planted a crypto miner on your wallet${ctx.message?.guild?.name ? ` in **${ctx.message.guild.name}**` : ''}.`,
          `It's a **${tierName(myTier)}** miner: it takes **${rangeOf(myTier)}** from your biggest coin ${everyOf(myTier)} until you remove it.`,
          'You need an antivirus to remove it: buy one with `!malware shop`, then type `!malware` in the server.',
        ].join('\n'),
      })],
    })).then((r) => !!r, () => false);
    return msg.edit({
      embeds: [makeEmbed({
        user, title: ctx.silent ? 'Silent miner planted' : `${ratIcon()} Miner planted`, color: COINS[best.c].color, thumbnail: coinImage(best.c),
        description: [
          `Your miner is running in ${target}'s wallet.`,
          `**${tierName(myTier)}:** mines **${rangeOf(myTier)}** ${everyOf(myTier)} from their biggest coin (${best.c}, ${fmtUsd(best.usd)}).`,
          theirAv ? `Got past their **${theirAv.name}** (${Math.round(breachChance(myTier, theirAv.id) * 100)}% chance).` : null,
          ctx.silent ? `Silent rat: ${target.displayName ?? target.username} was **not** notified.`
            : dmSent ? `${target.displayName ?? target.username} was warned by DM.` : `${target.displayName ?? target.username} couldn't be DMed (their DMs are closed).`,
          `It runs until they find it with \`!malware\`. You now have **${mine.length + 1}** miner${mine.length ? 's' : ''} running (\`!rat\`).`,
        ].filter((l) => l != null).join('\n'),
      })],
      allowedMentions: { parse: [] },
    });
  },
};

// ── Miner shop ──
function tierStatus(store, uid, t) {
  const d = store.data.ratTiers?.[uid];
  if (TIERS[t].rentMs) {
    const until = d?.rent?.[t];
    return until > Date.now() ? `${upDot()} Active · ends ${discordTime(until, 'R')}` : '';
  }
  return d?.perm && d.perm <= t ? `${upDot()} Owned` : '';
}

const tierEmoji = (k) => (k === 'silent' ? '🥷' : iconEmojiData('rat') ?? '🐀');
const SHOP_KEYS = () => [...Object.keys(TIERS).sort((a, b) => b - a), 'silent'];
const targetText = (t) => (t === 'silent' ? (ratsLive ? `${short(SILENT_TIER.minTarget)}+ wallets` : '$15k+ in one coin') : TIERS[t].minTarget ? `${short(TIERS[t].minTarget)}+ wallets` : '$15k+ in one coin');
const priceText = (cost, rentMs) => `${short(cost)} ${rentMs ? `per ${rentMs / DAY} days` : 'one-time'}`;
/** Short status for one item in the miner shop ('' if none). */
function minerStatus(store, uid, k) {
  if (k !== 'silent') return tierStatus(store, uid, k);
  if (OWNER_IDS.has(uid)) return 'Free for owners';
  if (!ratsLive) return store.data.silentRat?.[uid] ? `${upDot()} Owned` : '';
  const until = silentUntil(store, uid);
  return until > Date.now() ? `${upDot()} Active · ends ${discordTime(until, 'R')}` : until ? 'Ran out · renew to use it again' : '';
}

function shopEmbed(store, market, user, note, sel) {
  const t = tierOf(store, user.id);
  const desc = [
    `### ${t ? `Your miners: Tier ${t}` : 'No miner yet'}`,
    '-# Paid from your biggest coins',
  ];
  if (note) desc.push(note);
  if (sel === 'silent') {
    desc.push('', `**🥷 Silent Rat** · stronger than Tier 1`,
      `> Mines ${rangeOf('S')} ${everyOf('S')} · works on ${targetText('silent')}`,
      '> The victim gets **no DM** · use with `!silent rat @user`',
      `> Gets past: ${breachText('S')}`,
      `> Survives ${Math.round(RAT.silentResist * 100)}% of removal attempts (50% vs Aid)`,
      `> **${fmtUsd(SILENT_COST)}** ${ratsLive ? 'every 14 days' : 'one-time'}${minerStatus(store, user.id, 'silent') ? ` · ${minerStatus(store, user.id, 'silent')}` : ''}`);
  } else if (sel) {
    const tier = TIERS[sel];
    const st = tierStatus(store, user.id, sel);
    desc.push('', `**${ratIcon()} Tier ${sel}**${Number(sel) === t ? ' · ⭐ in use' : ''}`,
      `> Mines ${rangeOf(sel)} ${everyOf(sel)} · works on ${targetText(sel)}`,
      `> Gets past: ${breachText(sel)}`,
      `> **${fmtUsd(tier.cost)}** ${tier.rentMs ? `every ${tier.rentMs / DAY} days` : 'one-time'}${st ? ` · ${st}` : ''}`);
  } else {
    desc.push('', 'Pick a miner below to see what it does.');
  }
  return makeEmbed({ user, title: 'Miner shop', color: COLORS.info, description: desc.join('\n') });
}

function boughtEmbed(store, user, t) {
  const until = store.data.ratTiers?.[user.id]?.rent?.[t];
  return makeEmbed({
    user, title: 'Miner upgraded', color: COLORS.win,
    description: `### Tier ${t}\nMines **${rangeOf(t)}** ${everyOf(t)}.${until ? `\nActive until ${discordTime(until, 'f')} (${discordTime(until, 'R')}).` : '\nYours to keep.'}\nAll your running miners use your best tier.`,
  });
}

async function openShop(ctx) {
  const { store, market, user } = ctx;
  let sel = null;     // item picked in the dropdown
  let pending = false; // waiting for a second click to confirm
  const label = (k) => (k === 'silent' ? 'Silent Rat' : `Tier ${k}`);
  const costOf = (k) => (k === 'silent' ? SILENT_COST : TIERS[k].cost);
  const rows = () => {
    const menu = new StringSelectMenuBuilder().setCustomId('ratsel').setPlaceholder('Select a miner')
      .addOptions(SHOP_KEYS().map((k) => {
        const st = minerStatus(store, user.id, k);
        const info = k === 'silent' ? `${rangeOf('S')} ${everyOf('S')} · no DM` : `${rangeOf(k)} ${everyOf(k)}`;
        const tag = /Owned|Active|Free/.test(st) ? ` · ${st.includes('Owned') ? '✓ Owned' : st.includes('Free') ? 'Free' : '✓ Active'}` : '';
        return {
          label: `${label(k)}${k !== 'silent' && Number(k) === tierOf(store, user.id) ? ' ⭐' : ''}`,
          value: k, emoji: tierEmoji(k), default: sel === k,
          description: `${priceText(costOf(k), k === 'silent' ? (ratsLive ? 14 * DAY : 0) : TIERS[k].rentMs)} · ${info}${tag}`.slice(0, 100),
        };
      }));
    const out = [new ActionRowBuilder().addComponents(menu)];
    if (sel) {
      const b = new ButtonBuilder().setCustomId('ratbuy');
      const owned = sel === 'silent' ? !ratsLive && !!store.data.silentRat?.[user.id] : !TIERS[sel].rentMs && store.data.ratTiers?.[user.id]?.perm <= Number(sel);
      const renew = sel === 'silent' ? ratsLive && silentUntil(store, user.id) : TIERS[sel].rentMs && tierStatus(store, user.id, sel);
      if (owned) b.setLabel(`${label(sel)} owned`).setStyle(ButtonStyle.Secondary).setDisabled(true);
      else if (pending) b.setLabel(`Confirm ${short(costOf(sel))}?`).setStyle(ButtonStyle.Danger);
      else b.setLabel(`${renew ? 'Renew' : 'Buy'} ${label(sel)} · ${short(costOf(sel))}`).setStyle(ButtonStyle.Success);
      out.push(new ActionRowBuilder().addComponents(b));
    }
    return out;
  };
  const msg = await ctx.reply({ embeds: [shopEmbed(store, market, user)], components: rows() });
  const collector = msg.createMessageComponentCollector({ time: 120_000 });
  collector.on('collect', safeHandler('rat-shop', async (i) => {
    if (i.user.id !== user.id) return i.reply({ content: 'Open your own shop with `!rat shop`.', flags: MessageFlags.Ephemeral });
    collector.resetTimer();
    if (i.customId === 'ratsel') {
      sel = i.values[0];
      pending = false;
      return i.update({ embeds: [shopEmbed(store, market, user, null, sel)], components: rows() });
    }
    if (!sel) return i.deferUpdate();
    if (!pending) { // first click: ask to confirm
      pending = true;
      return i.update({ embeds: [shopEmbed(store, market, user, `Press **Confirm** to buy ${label(sel)} for ${fmtUsd(costOf(sel))}.`, sel)], components: rows() });
    }
    pending = false;
    const err = sel === 'silent' ? buySilent(store, market, user.id) : buyTier(store, market, user.id, Number(sel));
    const done = sel === 'silent' ? '✅ Bought Silent Rat. Use `!silent rat @user`.' : `✅ Bought Tier ${sel}.`;
    return i.update({ embeds: [shopEmbed(store, market, user, err ? `⚠️ ${err.replace(/\*\*/g, '')}` : done, sel)], components: rows() });
  }));
  collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));
}

// ── Antivirus upgrades ──
// How long you're protected from new miners after removing them with ,malware. Bought once, kept forever;
// the best one you own is used. Without an antivirus, removing miners gives no protection.
const HOUR = 60 * MIN;
export const ANTIVIRUS = [
  { id: 'avast', name: 'Avast', cost: 25_000_000, protectMs: 30 * MIN },
  { id: 'mcafee', name: 'McAfee', cost: 50_000_000, protectMs: 1 * HOUR },
  { id: 'norton', name: 'Norton', cost: 100_000_000, protectMs: 5 * HOUR },
  // The top three are rented: Malwarebytes per 3 days, Kaspersky per 7 days, Aid per 14 days.
  { id: 'malwarebytes', name: 'Malwarebytes', cost: 125_000_000, protectMs: 10 * HOUR, rentMs: 3 * DAY },
  { id: 'kaspersky', name: 'Kaspersky', cost: 200_000_000, protectMs: 24 * HOUR, rentMs: 7 * DAY },
  // Aid: blocks every normal miner, blocks Silent Rat 80% of the time, and removes silent miners 50% of the time.
  { id: 'aid', name: 'Aid', cost: 400_000_000, protectMs: 48 * HOUR, rentMs: 14 * DAY },
];
const AV_ALIASES = { kapersky: 'kaspersky', mcaffee: 'mcafee', mbam: 'malwarebytes' };
const durText = (ms) => (ms < HOUR ? `${ms / MIN} minutes` : `${ms / HOUR} hour${ms === HOUR ? '' : 's'}`);

/** Sends the queued "prices updated, you've been refunded" DMs (saved, so a restart picks up where it left off). */
export async function sendShopRefundDMs(client, store) {
  let sent = 0, failed = 0;
  while (store.data.shopRefundDMs?.length) {
    const r = store.data.shopRefundDMs[0];
    const user = await client.users.fetch(r.uid).catch(() => null);
    const ok = await user?.send({
      embeds: [makeEmbed({
        title: 'Prices updated: you\'ve been refunded',
        color: COLORS.win,
        description: [
          'Miner and antivirus prices have been updated, so everyone\'s purchases were reset.',
          `You've been refunded **${fmtUsd(r.usd)}** in **USDT**.`,
          '',
          `**Refunded:** ${r.items.join(' · ')}`,
          '',
          'Buy again at the new prices with `!rat shop` and `!malware shop`. See what changed with `!updates`.',
          '-# Note: this is fake crypto.',
        ].join('\n'),
      })],
    }).then(() => true).catch(() => false);
    ok ? sent++ : failed++;
    store.data.shopRefundDMs.shift();
    store.dirty = true;
    await new Promise((res) => setTimeout(res, 1200)); // go easy on Discord's DM limits
  }
  return { sent, failed };
}

/** When a rented antivirus runs out for a player (0 = not rented). */
export const avRentUntil = (store, uid, idx) => store.data.avRent?.[uid]?.[idx] ?? 0;
/** Index of the best antivirus a player has right now (kept ones, plus rentals that haven't run out), or -1. */
export function avIndex(store, uid) {
  let best = store.data.avOwned?.[uid] ?? -1;
  for (const [i, until] of Object.entries(store.data.avRent?.[uid] ?? {})) if (until > Date.now() && +i > best) best = +i;
  return best;
}
/** The best antivirus a player has right now, or null. */
export function avOf(store, uid) {
  const i = avIndex(store, uid);
  return i < 0 ? null : ANTIVIRUS[i];
}
/** Why `uid` can't get antivirus `idx` (they already keep it or something better), or null. Rentals can always be renewed. */
export function avProblem(store, uid, idx, who = 'You') {
  if (ANTIVIRUS[idx]?.rentMs) return null;
  const have = store.data.avOwned?.[uid];
  if (have != null && have >= idx) return `${who} already have ${ANTIVIRUS[have].name}${have > idx ? ', which is better' : ''}.`;
  return null;
}
/** `payer` buys antivirus `idx` for `uid`. Rentals add their period on top of any time left. */
function addAv(store, market, payer, uid, idx, who) {
  const av = ANTIVIRUS[idx];
  if (!av) return 'Unknown antivirus.';
  const no = avProblem(store, uid, idx, who);
  if (no) return no;
  if (!payUsd(store, market, payer, av.cost)) return `${av.name} costs **${fmtUsd(av.cost)}** and your wallet isn't worth that much.`;
  if (av.rentMs) ((store.data.avRent ??= {})[uid] ??= {})[idx] = Math.max(Date.now(), avRentUntil(store, uid, idx)) + av.rentMs;
  else (store.data.avOwned ??= {})[uid] = idx;
  store.dirty = true;
  return null;
}
const buyAv = (store, market, uid, idx) => addAv(store, market, uid, uid, idx, 'You');

function avStatus(store, uid, i) {
  const av = ANTIVIRUS[i];
  if (!av.rentMs) return (store.data.avOwned?.[uid] ?? -1) >= i ? `${upDot()} Owned` : '';
  const until = avRentUntil(store, uid, i);
  return until > Date.now() ? `${upDot()} Active · ends ${discordTime(until, 'R')}` : until ? 'Ran out · renew to use it again' : '';
}

function avShopEmbed(store, market, user, note, sel) {
  const mine = avOf(store, user.id);
  const desc = [
    `### ${mine ? `Installed: ${mine.name}` : 'No antivirus installed'}`,
    '-# Paid from your biggest coins',
  ];
  if (!mine) desc.push("Without one you can't remove miners.");
  if (note) desc.push(note);
  if (sel != null) {
    const av = ANTIVIRUS[sel];
    const st = avStatus(store, user.id, sel);
    desc.push('', `**${shield()} ${av.name}**${mine === av ? ' · ⭐ installed' : ''}`,
      `> ${durText(av.protectMs)} of protection after removing miners`,
      ...(av.id === 'aid' ? [`> **Counters Silent Rat:** blocks every normal miner, blocks Silent Rat ${Math.round((1 - AID_BREACH) * 100)}% of the time, and removes silent miners 50% of the time`] : []),
      `> **${fmtUsd(av.cost)}** ${av.rentMs ? `every ${av.rentMs / DAY} days` : 'one-time'}${st ? ` · ${st}` : ''}`);
  } else {
    desc.push('', 'Pick an antivirus below to see what it does.');
  }
  return makeEmbed({ user, title: 'Antivirus shop', color: COLORS.info, description: desc.join('\n') });
}

async function openAvShop(ctx) {
  const { store, market, user } = ctx;
  let sel = null;
  let pending = false;
  const rows = () => {
    const mine = avOf(store, user.id);
    const menu = new StringSelectMenuBuilder().setCustomId('avsel').setPlaceholder('Select an antivirus')
      .addOptions(ANTIVIRUS.map((av, i) => {
        const st = avStatus(store, user.id, i);
        const tag = st.includes('Owned') ? ' · ✓ Owned' : st.includes('Active') ? ' · ✓ Active' : '';
        return {
          label: `${av.name}${mine === av ? ' ⭐' : ''}`, value: String(i), emoji: iconEmojiData('shield') ?? '🛡️', default: sel === i,
          description: `${priceText(av.cost, av.rentMs)} · ${durText(av.protectMs)} protection${av.id === 'aid' ? ' · counters Silent' : ''}${tag}`.slice(0, 100),
        };
      }));
    const out = [new ActionRowBuilder().addComponents(menu)];
    if (sel != null) {
      const av = ANTIVIRUS[sel];
      const owned = !av.rentMs && (store.data.avOwned?.[user.id] ?? -1) >= sel;
      const b = new ButtonBuilder().setCustomId('avbuy');
      if (owned) b.setLabel(`${av.name} owned`).setStyle(ButtonStyle.Secondary).setDisabled(true);
      else if (pending) b.setLabel(`Confirm ${short(av.cost)}?`).setStyle(ButtonStyle.Danger);
      else b.setLabel(`${av.rentMs && avRentUntil(store, user.id, sel) ? 'Renew' : av.rentMs ? 'Rent' : 'Buy'} ${av.name} · ${short(av.cost)}`).setStyle(ButtonStyle.Success);
      out.push(new ActionRowBuilder().addComponents(b));
    }
    return out;
  };
  const msg = await ctx.reply({ embeds: [avShopEmbed(store, market, user)], components: rows() });
  const collector = msg.createMessageComponentCollector({ time: 120_000 });
  collector.on('collect', safeHandler('av-shop', async (i) => {
    if (i.user.id !== user.id) return i.reply({ content: 'Open your own shop with `!malware shop`.', flags: MessageFlags.Ephemeral });
    collector.resetTimer();
    if (i.customId === 'avsel') {
      sel = Number(i.values[0]);
      pending = false;
      return i.update({ embeds: [avShopEmbed(store, market, user, null, sel)], components: rows() });
    }
    if (sel == null) return i.deferUpdate();
    const av = ANTIVIRUS[sel];
    if (!pending) {
      pending = true;
      return i.update({ embeds: [avShopEmbed(store, market, user, `Press **Confirm** to ${av.rentMs ? `rent ${av.name} for ${av.rentMs / DAY} days` : `buy ${av.name}`} for ${fmtUsd(av.cost)}.`, sel)], components: rows() });
    }
    pending = false;
    const err = buyAv(store, market, user.id, sel);
    return i.update({ embeds: [avShopEmbed(store, market, user, err ? `⚠️ ${err.replace(/\*\*/g, '')}` : `✅ ${av.name} installed.`, sel)], components: rows() });
  }));
  collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));
}

// ── Malware scanner UI ──
const avName = (store, uid) => avOf(store, uid)?.name ?? 'Wallet Shield';
const progress = (pct) => {
  const filled = Math.round(pct / 5);
  return `\`${'━'.repeat(filled)}${'─'.repeat(20 - filled)}\` **${pct}%**`;
};
const SCAN_STEPS = ['Wallet integrity', 'Background processes', 'Outgoing transfers'];
const scanFrame = (user, pct, doneSteps, footer) => makeEmbed({
  user, title: 'Scanning wallet…', color: COLORS.info, footer,
  description: `${progress(pct)}\n\n${SCAN_STEPS.map((step, k) => `${k < doneSteps ? '✅' : k === doneSteps ? '🔄' : '▫️'} ${step}`).join('\n')}`,
});
// The "Antivirus" tile shows which antivirus you have (or None), and whether it's protecting you right now.
const shieldField = (prot, av) => ({
  name: 'Antivirus', inline: true,
  value: !av ? 'None' : prot && Date.now() < prot ? `**${av.name}**\n${upDot()} Protecting · ends ${discordTime(prot, 'R')}` : `**${av.name}**`,
});
const ago = (ms) => {
  const m = Math.max(1, Math.round((Date.now() - ms) / 60000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

export const malwareCommand = {
  name: 'malware', aliases: ['antivirus', 'av', 'scanwallet'], category: 'wallet',
  usage: 'malware  ·  malware shop  ·  malware buy <name>', description: 'Scan for miners and remove them; buy antivirus in !malware shop',
  details: 'Checks whether anyone planted miners on your wallet. If any are found you can remove them all at once. Your **antivirus** decides how long you are then protected from new miners:\n' +
    ANTIVIRUS.map((av) => `**${av.name}** · ${durText(av.protectMs)} · ${fmtUsd(av.cost)}`).join('\n') + '\nWithout one you **can\'t remove miners**. Buy one with `!malware shop` or `!malware buy norton`.',
  async run(ctx) {
    const { store, market, user } = ctx;
    const sub = ctx.args[0]?.toLowerCase();
    if (['shop', 'upgrade', 'upgrades', 'store'].includes(sub)) return openAvShop(ctx);
    if (sub === 'buy') {
      const name = (ctx.args[1] ?? '').toLowerCase();
      const idx = ANTIVIRUS.findIndex((av) => av.id === (AV_ALIASES[name] ?? name));
      if (idx < 0) return ctx.fail(`Which antivirus? ${ANTIVIRUS.map((av) => `\`${av.id}\``).join(' ')}`);
      const err = buyAv(store, market, user.id, idx);
      if (err) return ctx.fail(err);
      const av = ANTIVIRUS[idx];
      return ctx.reply({ embeds: [makeEmbed({ user, title: 'Antivirus installed', color: COLORS.win, footer: av.name, description: `### ${av.name}\nRemoving miners now protects you for **${durText(av.protectMs)}**.` })] });
    }
    const footer = avName(store, user.id);
    const msg = await ctx.reply({ embeds: [scanFrame(user, 15, 0, footer)] });
    await sleep(700);
    await msg.edit({ embeds: [scanFrame(user, 55, 1, footer)] }).catch(() => {});
    await sleep(700);
    await msg.edit({ embeds: [scanFrame(user, 90, 2, footer)] }).catch(() => {});
    await sleep(700);

    const found = minerList(store).filter((m) => m.victim === user.id).sort((a, b) => totalUsd(b) - totalUsd(a));
    const prot = store.data.ratProtection?.[user.id];

    // Clean
    if (!found.length) {
      return msg.edit({
        embeds: [makeEmbed({
          user, title: 'Wallet secure', color: COLORS.win, footer,
          description: '### ✅ No threats found\nNo miners are running on your wallet.',
        }).addFields(
          { name: 'Status', value: `${upDot()} Clean`, inline: true },
          { name: 'Threats', value: '`0`', inline: true },
          shieldField(prot, avOf(store, user.id)),
        )],
      });
    }

    // Infected
    const stolen = found.reduce((s, m) => s + totalUsd(m), 0);
    const list = found.slice(0, 10).map((m, k) =>
      `\`${String(k + 1).padStart(2, '0')}\` <@${m.attacker}> · active ${ago(m.since)} · **-${fmtUsd(totalUsd(m))}**`);
    await msg.edit({
      embeds: [makeEmbed({
        user, title: 'Threats detected', color: COLORS.lose, footer,
        description: [
          `### ⚠️ ${found.length} crypto miner${found.length === 1 ? '' : 's'} running`,
          ...list,
          found.length > 10 ? `…and ${found.length - 10} more` : null,
        ].filter((l) => l !== null).join('\n'),
      }).addFields(
        { name: 'Status', value: `${downDot()} Infected`, inline: true },
        { name: 'Threats', value: `\`${found.length}\``, inline: true },
        { name: 'Stolen so far', value: `**${fmtUsd(stolen)}**`, inline: true },
        removeCd(store, user.id)
          ? { name: 'Removal on cooldown', value: `Your last removal failed. You can try again ${discordTime(removeCd(store, user.id), 'R')}.`, inline: false }
          : avOf(store, user.id)
          ? { name: 'Recommended', value: `Remove now to stop the mining. ${avOf(store, user.id).name} then protects you for ${durText(avOf(store, user.id).protectMs)}.`, inline: false }
          : { name: 'No antivirus', value: "You can't remove miners without an antivirus. Buy one in `!malware shop` (Avast is $500), then scan again.", inline: false },
      )],
      components: [new ActionRowBuilder().addComponents(
        removeCd(store, user.id)
          ? new ButtonBuilder().setCustomId('mal_remove').setLabel('Removal on cooldown').setStyle(ButtonStyle.Secondary).setDisabled(true)
          : avOf(store, user.id)
          ? new ButtonBuilder().setCustomId('mal_remove').setLabel(found.length === 1 ? 'Remove threat' : `Remove all ${found.length} threats`).setStyle(ButtonStyle.Danger)
          : new ButtonBuilder().setCustomId('mal_shop').setLabel('Buy antivirus').setStyle(ButtonStyle.Primary),
      )],
      allowedMentions: { parse: [] },
    });

    const collector = msg.createMessageComponentCollector({ time: 120_000 });
    collector.on('collect', safeHandler('malware', async (i) => {
      if (i.user.id !== user.id) return i.reply({ content: 'Run `!malware` to scan your own wallet.', flags: MessageFlags.Ephemeral });
      if (i.customId === 'mal_shop') {
        collector.stop('done');
        await i.update({ components: [] });
        return openAvShop(ctx);
      }
      // Removing miners needs an antivirus (checked again here in case it changed since the scan).
      if (!avOf(store, user.id)) return i.reply({ content: "You need an antivirus to remove miners. Buy one with `!malware shop`.", flags: MessageFlags.Ephemeral });
      if (removeCd(store, user.id)) return i.reply({ content: `Your last removal failed. Try again ${discordTime(removeCd(store, user.id), 'R')}.`, flags: MessageFlags.Ephemeral });
      collector.stop('done');
      // Silent rats are hard to kill: each one survives a removal attempt 90% of the time (50% against Aid).
      const resist = avOf(store, user.id)?.id === 'aid' ? RAT.silentResistAid : RAT.silentResist;
      const survivors = new Set(minerList(store).filter((m) => m.victim === user.id && m.silent && Math.random() < resist));
      const removed = removeMiners(store, (m) => m.victim === user.id && !survivors.has(m), user.id, true);
      const left = survivors.size;
      if (left) (store.data.removeCooldowns ??= {})[user.id] = Date.now() + RAT.removeRetryMs;
      const av = avOf(store, user.id);
      // Protection only starts once the wallet is really clean: while a silent miner that resisted is still running,
      // showing "protecting you" was misleading (it kept mining). It starts on the removal that gets the last one.
      const until = av && !left ? Date.now() + av.protectMs : null;
      if (until) (store.data.ratProtection ??= {})[user.id] = Math.max(until, store.data.ratProtection?.[user.id] ?? 0);
      store.dirty = true;
      const attackers = [...new Set(removed.map((m) => m.attacker))];
      return i.update({
        content: attackers.length ? `${attackers.slice(0, 20).map((a) => `<@${a}>`).join(' ')}, your miner was found and removed.` : '',
        allowedMentions: { users: attackers.slice(0, 20) },
        embeds: [makeEmbed({
          user, title: left ? 'Removal incomplete' : 'Threats removed', color: left ? COLORS.lose : COLORS.win, footer,
          description: left
            ? `### ⚠️ ${left} miner${left === 1 ? '' : 's'} resisted removal\n${removed.length ? `${removed.length} removed, but ` : ''}${left === 1 ? 'one is' : `${left} are`} still running. You can try again ${discordTime(Date.now() + RAT.removeRetryMs, 'R')}.`
            : `### ✅ Wallet cleaned\n${removed.length ? `${removed.length} miner${removed.length === 1 ? '' : 's'} removed and blocked.` : 'The miners were already gone.'}`,
        }).addFields(
          { name: 'Status', value: left ? `${downDot()} Still infected` : `${upDot()} Clean`, inline: true },
          { name: 'Removed', value: `\`${removed.length}\``, inline: true },
          { name: 'Total stolen', value: fmtUsd(removed.reduce((s, m) => s + totalUsd(m), 0)), inline: true },
          { name: 'Antivirus', value: until ? `**${av.name}** · ${upDot()} Protecting you · ends ${discordTime(until, 'R')} (${discordTime(until, 't')})` : left && av ? `**${av.name}** · ${downDot()} **Not protecting you yet:** a miner is still running on your wallet. Remove it ${discordTime(Date.now() + RAT.removeRetryMs, 'R')} and your ${durText(av.protectMs)} protection starts.` : 'None · no protection (`!malware shop`)', inline: false },
        )],
        components: [],
      });
    }));
    collector.on('end', (_, reason) => { if (reason !== 'done') msg.edit({ components: [] }).catch(() => {}); });
  },
};

// Cybersecurity (the !jobs job, id 'bouncer'): the "Player ratted" DM has a **Clear rats** button (it keeps working
// after a restart). It removes the miners on that player's wallet, but only if they have bought an antivirus, exactly
// like the player removing them: their antivirus decides silent-rat resistance and the protection afterwards, and a
// failed removal puts THEIR removal on cooldown. Every clear that removes at least one miner pays the Cybersecurity
// player CLEAR_PAY (USDT).
const CLEAR_PAY = { min: 50_000_000, max: 100_000_000 };
const clearRow = (victimId, label = 'Clear rats', disabled = false) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`ratclear:${victimId}`).setLabel(label).setEmoji('🛡️').setStyle(disabled ? ButtonStyle.Secondary : ButtonStyle.Success).setDisabled(disabled),
);
export async function handleRatClearButton(i, store, market) {
  if (!i.isButton?.() || !i.customId.startsWith('ratclear:')) return false;
  const victimId = i.customId.slice('ratclear:'.length);
  const say = (content) => i.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
  if (store.peek(i.user.id)?.job?.id !== 'bouncer') { await say('Only players with the **Cybersecurity** job can clear rats.'); return true; }
  if (victimId === i.user.id) { await say('Use `!malware` to clear your own wallet.'); return true; }
  const av = avOf(store, victimId);
  if (!av) { await say(`<@${victimId}> hasn't bought an antivirus, so their rats can't be removed yet. They need one from \`!malware shop\`.`); return true; }
  if (removeCd(store, victimId)) { await say(`<@${victimId}>'s last removal failed. Try again ${discordTime(removeCd(store, victimId), 'R')}.`); return true; }
  if (!minerList(store).some((m) => m.victim === victimId)) { await i.update({ components: [clearRow(victimId, 'Already clean', true)] }).catch(() => {}); return true; }
  // typing check: one try per player (resets when they're ratted again)
  const key = `rat:${i.user.id}:${victimId}`;
  if (checkFailed(store, key)) { await say(`You failed the check for <@${victimId}>, so you can't clear their rats this time.`); return true; }
  const chk = await typingCheck(i, store, key, 'Clear rats: security check');
  if (!chk.ok) return true;
  i = chk.sub; // answer through the pop-up from here on
  if (!minerList(store).some((m) => m.victim === victimId)) { await i.update({ components: [clearRow(victimId, 'Already clean', true)] }).catch(() => {}); return true; }
  if (removeCd(store, victimId)) { await say(`<@${victimId}>'s last removal failed. Try again ${discordTime(removeCd(store, victimId), 'R')}.`); return true; }
  const resist = av.id === 'aid' ? RAT.silentResistAid : RAT.silentResist;
  const survivors = new Set(minerList(store).filter((m) => m.victim === victimId && m.silent && Math.random() < resist));
  const removed = removeMiners(store, (m) => m.victim === victimId && !survivors.has(m), i.user.id, true);
  const left = survivors.size;
  if (left) (store.data.removeCooldowns ??= {})[victimId] = Date.now() + RAT.removeRetryMs;
  const until = !left ? Date.now() + av.protectMs : null;
  if (until) (store.data.ratProtection ??= {})[victimId] = Math.max(until, store.data.ratProtection?.[victimId] ?? 0);
  // pay the Cybersecurity player for a clear that removed something
  let pay = 0;
  if (removed.length) {
    pay = Math.round(CLEAR_PAY.min + Math.random() * (CLEAR_PAY.max - CLEAR_PAY.min));
    const units = Math.round((pay / (market.prices.USDT || 1)) * scale('USDT'));
    if (units > 0) store.add(i.user.id, 'USDT', units);
    const u = store.user(i.user.id);
    if (u.job) { u.job.clears = (u.job.clears ?? 0) + 1; u.job.earned = (u.job.earned ?? 0) + pay; }
  }
  store.dirty = true;
  const victim = await i.client.users.fetch(victimId).catch(() => null);
  victim?.send({ embeds: [makeEmbed({ title: '🛡️ Your wallet was cleaned', color: left ? COLORS.lose : COLORS.win, description: `**${i.user.globalName ?? i.user.username}** from Cybersecurity removed ${removed.length} miner${removed.length === 1 ? '' : 's'} from your wallet${left ? `, but ${left} resisted and ${left === 1 ? 'is' : 'are'} still running` : ''}.${until ? ` Your **${av.name}** protects you until ${discordTime(until, 'R')}.` : ''}` })] }).catch(() => {});
  for (const a of new Set(removed.map((m) => m.attacker))) i.client.users.fetch(a).then((x) => x.send({ content: `Your miner on <@${victimId}> was found and removed by Cybersecurity.`, allowedMentions: { parse: [] } })).catch(() => {});
  await i.update({ components: [clearRow(victimId, left ? `${left} resisted` : 'Cleared', true)] }).catch(() => {});
  await i.followUp({ content: left
    ? `⚠️ Removed ${removed.length} miner${removed.length === 1 ? '' : 's'} from <@${victimId}>, but ${left} resisted. ${pay ? `You earned **${fmtUsd(pay)}**. ` : ''}A retry is possible ${discordTime(Date.now() + RAT.removeRetryMs, 'R')} (from a new "Player ratted" DM).`
    : `✅ Cleaned <@${victimId}>'s wallet: ${removed.length} miner${removed.length === 1 ? '' : 's'} removed. Their **${av.name}** protects them until ${discordTime(until, 'R')}. You earned **${fmtUsd(pay)}**.`, allowedMentions: { parse: [] } }).catch(() => {});
  return true;
}

// !silent rat <@user|userID>: plants a miner exactly like !rat, but the victim gets no DM
// (neither "you are being ratted" nor "your antivirus blocked a rat"). Needs the Silent Rat perk from
// !rat shop (owners get it free).
export const silentCommand = {
  name: 'silent', aliases: ['silentrat'], category: 'wallet',
  usage: 'silent rat <@user|userID>', get description() { return `Rat someone without DMing them (Silent Rat, ${short(SILENT_COST)}${ratsLive ? ' per 14 days' : ''} in !rat shop, up to ${RAT.maxSilent} at once)`; },
  get details() { return `Plants a **Silent** miner, stronger than Tier 1: ${rangeOf('S')} ${everyOf('S')}, gets past ${breachText('S')}. The victim gets no DM, and it survives ${Math.round(RAT.silentResist * 100)}% of removal attempts. The **Aid** antivirus (\`!malware shop\`) blocks it ${Math.round((1 - AID_BREACH) * 100)}% of the time and removes it 50% of the time. You don't need a normal tier to use it. ${ratsLive ? 'Rent' : 'Buy'} **Silent Rat** in \`!rat shop\` for ${fmtUsd(SILENT_COST)}${ratsLive ? ' every 14 days' : ''}.`; },
  async run(ctx) {
    if (!hasSilent(ctx.store, ctx.user.id)) return ctx.fail(`You need **Silent Rat** first (or yours ran out). ${ratsLive ? 'Rent' : 'Buy'} it in \`!rat shop\` for ${fmtUsd(SILENT_COST)}${ratsLive ? ' every 14 days' : ''}.`);
    const args = ctx.args[0]?.toLowerCase() === 'rat' ? ctx.args.slice(1) : ctx.args;
    if (!args[0]) return ctx.fail('Usage: `!silent rat <@user|userID>`');
    return ratCommand.run({ ...ctx, args, silent: true });
  },
};

// ───────────────────────────── Gifts (!gift) ─────────────────────────────
// `payer` pays, `uid` receives. Each returns an error message, or null on success.
export function giftTier(store, market, payer, uid, t) {
  const tier = TIERS[t];
  if (!tier) return 'Pick a tier from 1 to 5.';
  const d = tierData(store, uid);
  if (!tier.rentMs && d.perm && d.perm <= t) return `They already own Tier ${t}${d.perm < t ? ' or better' : ''}.`;
  if (!payUsd(store, market, payer, tier.cost)) return `Tier ${t} costs **${fmtUsd(tier.cost)}** and your wallet isn't worth that much.`;
  if (tier.rentMs) d.rent[t] = Math.max(Date.now(), d.rent[t] ?? 0) + tier.rentMs;
  else d.perm = t;
  store.dirty = true;
  return null;
}
export function giftSilent(store, market, payer, uid) {
  return addSilent(store, market, payer, uid); // gifting it to someone who has it adds 14 more days
}
export function giftAv(store, market, payer, uid, idx) {
  return addAv(store, market, payer, uid, idx, 'They'); // a rental gift adds its days if they already have it
}
export const ratTierInfo = (t) => TIERS[t];
