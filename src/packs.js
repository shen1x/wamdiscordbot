// Packs: !packs opens the pack shop. Pick a pack, Buy & Open, the pack's GIF plays, then the pull is revealed.
// Each pack holds one pull: coins, a username ticket (a free !username claim of that length), or a brand-new Scared Cat.
// Coin payouts are scaled so the average pull is worth PAYBACK of the pack price (packs take money out of the economy).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder } from 'discord.js';
import { COINS, OWNER_IDS, NO_BUY_IDS, PREFIX as P } from './config.js';
import { isReleased } from './release.js';
import { dec10 } from './live.js';
import { COLORS, makeEmbed, fmtUsdShort as fmtUsd, coinAmount, safeHandler, scale, sleep, iconEmoji, iconEmojiData } from './util.js';
import { charge, walletUsd, claimPrice, newClaimPrice, addTicket, ticketLabel , spendableUsd } from './usernames.js';
import { packCat, previewPackCat, tierValue, tierOfModel, isMythic, isXmas, kindOf } from './cats.js';
import { renderCatCard, catNo } from './catchart.js';
import { kindName } from './ribits.js';
import { canvas, roundRect } from './canvas.js';
import { BOOSTERS, giveVcBoost, giveDailyBoost } from './boosts.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'packs');
const M = 1_000_000;
const OLD = { cap: 0.45, payback: 0.65 }; // the coin prizes are still worked out with these (owner: coin pulls stay the same)
export const PAYBACK = 0.65;    // only used for the old coin sizes now; the real average is shown by the table
const EXTRA_CAP = 0.45;         // how much value the extras may add up to; tickets + cats may be at most this much of a pack's price on average (the rest is coins)
const EXTRA_MULT = 1;           // Dec 17: reverted to normal (was briefly 2 on Dec 14). Every non-coin pull (boosters, tickets, cats, prizes) is this many times as likely (1 = normal)
const OPEN_MS = { 1: 5_200, 5: 5_200, 10: 5_900 }; // how long the opening GIF plays before the reveal (5x/10x GIFs flip one by one)

// Pull rarities (colour + label on the reveal card), lowest to highest.
const RARITY = {
  common:    { label: 'Common',    color: 0xb8c1cc, emoji: '⚪' },
  rare:      { label: 'Rare',      color: 0x4ade80, emoji: '🟢' },
  epic:      { label: 'Epic',      color: 0xa855f7, emoji: '🟣' },
  legendary: { label: 'Legendary', color: 0xf5b62e, emoji: '🟡' },
  mythic:    { label: 'Mythic',    color: 0xef4444, emoji: '🔴' },
  celestial: { label: 'Celestial', color: 0x60a5fa, emoji: '🔵' },
};

// Each pack's own little picture as an emoji (assets/icons/pack_<id>.png, uploaded on start); the circle until it loads.
const packIcon = (id) => iconEmoji(`pack_${id}`, RARITY[id].emoji);
const packIconData = (id) => iconEmojiData(`pack_${id}`) ?? RARITY[id].emoji;

// Coin pulls, as a share of the pack price before scaling (weight, multiple).
const COIN_PULLS = [[38, 0.2], [30, 0.5], [16, 1], [8, 2.5], [0.5, 10]];

// What each pack can give besides coins: [weight, kind, detail]. Weights are out of 100 (coins fill the rest).
// Special prizes handed out by hand: when one is pulled, PRIZE_DM_TO gets a DM saying who won what.
export const PRIZE_DM_TO = '1539451674576551946';
export const PRIZES = {
  vcgod: { name: '1 month of VC God', short: 'VC God', once: true },   // once: taken out of the pool for good once someone wins it
  vcboss: { name: '1 month of VC Boss', short: 'VC Boss', once: true }, // once: taken out of the pool for good once someone wins it
  nitro: { name: 'Free Discord Nitro', short: 'Free Nitro' },
};

/** A one-time prize that someone already won (it can't be pulled again). Returns that win, or null. */
export const prizeTaken = (store, id) => (PRIZES[id]?.once ? (store.data.packPrizes ?? []).find((x) => x.prize === id) ?? null : null);

// Bump this by 1 each time you want to let VC God be pulled one more time. On the next restart it clears the
// recorded VC God win so it can be won again, then locks once someone pulls it.
const VCGOD_REOPENS = 1;
/** One-time (per bump of VCGOD_REOPENS): clear the recorded VC God win so it can be pulled one more time. */
export function reopenVcGodOnce(store) {
  if ((store.data.vcgodReopens ?? 0) >= VCGOD_REOPENS) return;
  store.data.vcgodReopens = VCGOD_REOPENS;
  const before = (store.data.packPrizes ?? []).length;
  store.data.packPrizes = (store.data.packPrizes ?? []).filter((x) => x.prize !== 'vcgod');
  store.dirty = true;
  if (before !== store.data.packPrizes.length) console.log('[packs] VC God reopened — it can be pulled one more time.');
}

// Coin pulls for every pack (the Celestial layout, scaled to each pack's price): [weight, share of the price].
// The weights share whatever is left after boosters/tickets/cats/prizes; the jackpot keeps an exact 1 in 220.
const COIN_LAYOUT = [[25.6, 2], [14.3, 4], [7.6, 8], [5.29, 15]]; // 2x, 4x, 8x and 15x the pack price
const JACKPOT = [100 / 220, 50]; // 1 in 220 for 50x the pack price

export const PACKS = [
  { id: 'common', name: 'Common Pack', price: 2, extras: [[6, 'boost', 1], [5, 'name', 9], [2.5, 'cat', 'common']] },
  { id: 'rare', name: 'Rare Pack', price: 5, extras: [[6, 'boost', 2], [5, 'name', 8], [1.5, 'cat', 'common'], [1.5, 'cat', 'uncommon']] },
  { id: 'epic', name: 'Epic Pack', price: 15, extras: [[6, 'boost', 3], [4, 'name', 7], [2, 'name', 8], [1, 'name', 6], [0.3, 'name', 5], [2, 'cat', 'uncommon'], [2, 'cat', 'rare']] },
  { id: 'legendary', name: 'Legendary Pack', price: 40, extras: [[6, 'boost', 4], [4, 'name', 6], [1.5, 'name', 5], [0.5, 'name', 4], [2, 'cat', 'rare'], [2, 'cat', 'epic'], [0.5, 'cat', 'legendary'], [0.1, 'cat', 'mythic']] },
  { id: 'mythic', name: 'Mythic Pack', price: 100, extras: [[6, 'boost', 5], [3, 'name', 5], [0.4, 'name', 4], [0.03, 'name', 3], [0.02, 'name', 2], [100 / 10000, 'prize', 'vcboss'], [0.01, 'prize', 'nitro'], [2, 'cat', 'epic'], [2, 'cat', 'legendary'], [1, 'cat', 'mythic'], [1, 'cat', 'mythicribit']] },
  { id: 'celestial', name: 'Celestial Pack', price: 250, extras: [[6, 'boost', 5], [0.4, 'name', 4], [0.03, 'name', 3], [0.02, 'name', 2], [100 / 25000, 'prize', 'vcgod'], [0.01, 'prize', 'nitro'], [100 / 1000, 'cat', 'legendary'], [100 / 500, 'cat', 'mythic'], [100 / 500, 'cat', 'mythicribit'], [100 / 500, 'cat', 'mythicdoll'], [100 / 777, 'cat', 'xmas']] },
];
const extraValue = ([, kind, d]) => (kind === 'prize' || kind === 'boost' ? 0 : kind === 'name' ? newClaimPrice('x'.repeat(d)) : tierValue(d)); // odds are set with the Dec 10 name prices
// Odds and coin prizes for one pack with these settings (the original Dec 11 maths, unchanged).
function layout(p, mult, cap, payback) {
  let extras = p.extras.map(([w, k, d]) => [w * mult, k, d]);
  // Tickets and cats keep their real value, so in cheap packs they can't come out as often: if they'd be worth more
  // than `cap` of the price on average, their odds are lowered to fit (prizes and boosters keep their exact odds).
  const rawEv = extras.reduce((t, e) => t + (e[0] / 100) * extraValue(e), 0);
  const fitTo = Math.min(1, (cap * p.price) / rawEv);
  if (fitTo < 1) extras = extras.map(([w, k, d]) => [k === 'prize' || k === 'boost' ? w : +(w * fitTo).toFixed(3), k, d]);
  const extraW = extras.reduce((t, e) => t + e[0], 0);
  const extraEv = extras.reduce((t, e) => t + (e[0] / 100) * extraValue(e), 0);
  let coins = COIN_LAYOUT.map(([w, share]) => [w, Math.round(share * p.price)]);
  let jackpot = [JACKPOT[0], Math.round(JACKPOT[1] * p.price)];
  // Scale every coin prize (jackpot too) so the whole pack averages `payback` of its price.
  const left = 100 - extraW - jackpot[0];
  const w = coins.reduce((t, c) => t + c[0], 0);
  const coinEv = coins.reduce((t, [cw, usd]) => t + ((cw / w) * left / 100) * usd, 0) + (jackpot[0] / 100) * jackpot[1];
  const fit = Math.max(0.01, (payback * p.price - extraEv) / coinEv);
  coins = coins.map(([cw, usd]) => [cw, Math.round(usd * fit)]);
  jackpot = [jackpot[0], Math.round(jackpot[1] * fit)];
  return { extras, extraW, coins, jackpot, w };
}
for (const p of PACKS) {
  p.color = RARITY[p.id].color;
  p.gif = path.join(DIR, `${p.id}.gif`);
  p.png = path.join(DIR, `${p.id}.png`); // the sealed pack, shown after buying until it's opened
  // Dec 14 (owner): non-coin pulls (boosters, tickets, cats, prizes) are EXTRA_MULT times as likely, but every coin
  // prize stays exactly the size it was (the old 65% settings). The extra chance comes out of the coin pulls.
  const old = layout(p, 1, OLD.cap, OLD.payback);
  const now = layout(p, EXTRA_MULT, EXTRA_CAP, PAYBACK);
  p.extras = now.extras;
  p.coins = old.coins;
  p.jackpot = old.jackpot;
  const left = 100 - now.extraW - p.jackpot[0];
  p.table = [...p.coins.map(([cw, usd]) => [(cw / old.w) * left, 'coins', usd]), [p.jackpot[0], 'coins', p.jackpot[1]], ...p.extras];
  // What a pull is worth on average, as a share of the price (cats and tickets at full value), for the !packs text.
  p.payback = p.table.reduce((t, e) => t + (e[0] / 100) * (e[1] === 'coins' ? e[2] : extraValue(e)), 0) / p.price;
}
export const packById = (id) => PACKS.find((p) => p.id === String(id ?? '').toLowerCase().replace(/pack$/, '').trim());

/** The rarity of a pull, by how it compares to the pack price. */
function rarityOf(pack, kind, value, d) {
  if (kind === 'cat' && (d === 'mythic' || d === 'mythicribit' || d === 'mythicdoll' || d === 'xmas')) return 'mythic';
  const x = value / pack.price;
  return x >= 8 ? 'celestial' : x >= 4 ? 'mythic' : x >= 2 ? 'legendary' : x >= 1 ? 'epic' : x >= 0.5 ? 'rare' : 'common';
}

function giveCoins(store, market, uid, usd, preview = false) {
  const list = Object.keys(COINS).filter((c) => market.prices[c] > 0);
  const coin = list[Math.floor(Math.random() * list.length)];
  const units = Math.max(1, Math.round((usd / market.prices[coin]) * scale(coin)));
  if (!preview) store.add(uid, coin, units);
  return { coin, units, usd: market.usd(coin, units) };
}

// ── 2-letter tickets: after someone pulls one, they can't pull another until they've opened more than
// TWO_LETTER_GAP more packs that can drop one (Mythic and Celestial). Counted per player in store.data.packOpens2L.
const TWO_LETTER_GAP = Infinity; // Dec 11 owner request: one 2-letter ticket from packs, ever (was 100 packs)
const canDrop2L = (pack) => pack.table.some((e) => e[1] === 'name' && e[2] === 2);
const packOpens = (store, uid) => store.data.packOpens2L?.[uid] ?? 0;
function twoLetterLocked(store, uid, pack) {
  if (!canDrop2L(pack)) return false;
  const opens = (store.data.packOpens2L ??= {});
  opens[uid] = (opens[uid] ?? 0) + 1; // this pack counts
  const locks = (store.data.twoLetterLock ??= {});
  if (!store.data.twoLetterLockSeeded) {
    // Players who already got a 2-letter name from a ticket start locked too.
    store.data.twoLetterLockSeeded = true;
    for (const [name, v] of Object.entries(store.data.usernames ?? {})) if (name.length === 2 && v?.how === 'ticket' && v.owner && locks[v.owner] == null) locks[v.owner] = 0;
  }
  return locks[uid] != null && opens[uid] - locks[uid] <= TWO_LETTER_GAP;
}

// ── Nitro: the same rule. After someone pulls Nitro, they can't pull it again until they've opened more than
// NITRO_GAP more packs that can drop it (Mythic and Celestial). Counted in store.data.packOpensNitro.
const NITRO_GAP = Infinity; // Dec 11 owner request: one Nitro from packs, ever (was 100 packs)
function nitroLocked(store, uid, pack) {
  if (!pack.table.some((e) => e[1] === 'prize' && e[2] === 'nitro')) return false;
  const opens = (store.data.packOpensNitro ??= {});
  opens[uid] = (opens[uid] ?? 0) + 1;
  const locks = (store.data.nitroLock ??= {});
  if (!store.data.nitroLockSeeded) {
    // Players who already pulled Nitro start locked too.
    store.data.nitroLockSeeded = true;
    for (const w of store.data.packPrizes ?? []) if (w.prize === 'nitro' && w.user && locks[w.user] == null) locks[w.user] = 0;
  }
  return locks[uid] != null && opens[uid] - locks[uid] <= NITRO_GAP;
}

// ── Pull locks (Dec 11): after someone pulls a 3- or 4-letter username ticket, a Scared Cat, a Ribit, a Doll or a
// Calm Dog from a pack, they can't pull that same kind again until they've opened more than PULL_GAP more packs
// (any pack counts). Counted per player in store.data.packOpensAll; the count at each pull is in store.data.pullLocks.
// Both are keyed by user ID, so !restore moves them to the new account with everything else.
export const PULL_GAP = 100;
const LOCK_KINDS = ['3l', '4l', 'cat', 'ribit', 'dog', 'doll', 'lubu'];
// How many packs until each kind can be pulled again. Dec 11 owner request: cats, Ribits, Dolls and Calm Dogs are
// once ever (like 2-letter tickets and Nitro); 3/4-letter tickets still unlock after 100 more packs.
const GAP = { '3l': PULL_GAP, '4l': PULL_GAP, cat: Infinity, ribit: Infinity, dog: Infinity, doll: Infinity, lubu: Infinity };
export const LOCK_LABEL = { '3l': '3-letter ticket', '4l': '4-letter ticket', cat: 'Scared Cat', ribit: 'Ribit', dog: 'Calm Dog', doll: 'Doll', lubu: 'Lubu' };
const opensAll = (store, uid) => store.data.packOpensAll?.[uid] ?? 0;
/** The kinds this player can't pull right now. */
export function lockedKinds(store, uid) {
  const locks = store.data.pullLocks?.[uid] ?? {};
  const n = opensAll(store, uid);
  return new Set(LOCK_KINDS.filter((k) => locks[k] != null && n - locks[k] <= GAP[k]));
}
/** Packs left until each locked kind can be pulled again: { cat: 37, … }. */
export function lockLeft(store, uid) {
  const locks = store.data.pullLocks?.[uid] ?? {};
  const n = opensAll(store, uid);
  return Object.fromEntries(LOCK_KINDS.filter((k) => locks[k] != null && n - locks[k] <= GAP[k]).map((k) => [k, GAP[k] + 1 - (n - locks[k])]));
}
/** One time: players who already pulled a cat, Ribit, Doll or Calm Dog from a pack before this rule are locked too. */
function seedForeverLocks(store) {
  if (store.data.pullLocksForeverSeeded) return;
  store.data.pullLocksForeverSeeded = true;
  const s = store.data.cats ?? {};
  for (const c of [...(s.owned ?? []), ...(s.dropped ?? [])]) {
    if (c?.how !== 'pack' || !c.owner || !c.model) continue;
    const k = kindOf(c.model);
    const l = ((store.data.pullLocks ??= {})[c.owner] ??= {});
    if (l[k] == null) l[k] = 0;
  }
  store.dirty = true;
}
const lockKind = (store, uid, k) => { ((store.data.pullLocks ??= {})[uid] ??= {})[k] = opensAll(store, uid); store.dirty = true; };
// Which kinds a cat pull from this tier can give: mythic/xmas tiers are only one kind, regular tiers are all four.
const tierKinds = (d) => (d === 'mythic' || d === 'xmas' ? ['cat'] : d === 'mythicribit' ? ['ribit'] : d === 'mythicdoll' ? ['doll'] : ['cat', 'ribit', 'dog', 'doll', 'lubu']);

// Owner request (Dec 11): these players can't pull 2-letter username tickets from packs at all.
const NO_2L = new Set(['1578522725285105740']);
const NO_PRIZES = new Set(['1548520077727371334']); // these players never pull Nitro, VC Boss or VC God
// Nitro stays listed in the packs (shown in the odds) but nobody can actually pull it. Flip to true to make it winnable again.
const NITRO_WINNABLE = false;

// Owner requests (Dec 11): 384053772424445953's next pack pull, and 1105558999262310400's next two, is a 2-letter username ticket (once).
const FORCED_PULLS = [
  { id: '2l-384053772424445953-2026-12-11', uid: '384053772424445953', pick: ['name', 2] },
  { id: '2l-1105558999262310400-a-2026-12-11', uid: '1105558999262310400', pick: ['name', 2] },
  { id: '2l-1105558999262310400-b-2026-12-11', uid: '1105558999262310400', pick: ['name', 2] },
];

/** Rolls and gives one pull from `pack`. Returns what was pulled. With `preview` (owner test opens) nothing is given:
 *  no coins, no username, and no cat is taken from the supply. */
export function pull(store, market, uid, pack, preview = false) {
  const lockedOut2L = !preview && twoLetterLocked(store, uid, pack);
  const lockedOutNitro = !preview && nitroLocked(store, uid, pack);
  if (!preview) { (store.data.packOpensAll ??= {})[uid] = opensAll(store, uid) + 1; store.dirty = true; } // every pack counts
  if (!preview) seedForeverLocks(store);
  const block = preview ? new Set() : lockedKinds(store, uid);
  const table = pack.table.filter((e) => !(e[1] === 'prize' && prizeTaken(store, e[2])) && !(e[2] === 'xmas' && !dec10()) // one-time prizes already won are gone; Xmas cats wait for the Dec 10 release
    && !(lockedOut2L && e[1] === 'name' && e[2] === 2) // just pulled a 2-letter ticket: none until 100 more packs
    && !(NO_2L.has(uid) && e[1] === 'name' && e[2] === 2) // owner request: these players never pull 2-letter tickets
    && !(NO_PRIZES.has(uid) && e[1] === 'prize') // owner request: these players never pull Nitro, VC Boss or VC God
    && !(lockedOutNitro && e[1] === 'prize' && e[2] === 'nitro') // same for Nitro
    && !(!NITRO_WINNABLE && e[1] === 'prize' && e[2] === 'nitro') // Nitro is shown on packs but nobody can win it
    && !(e[1] === 'name' && (e[2] === 3 || e[2] === 4) && block.has(`${e[2]}l`)) // and for 3/4-letter tickets
    && !(e[1] === 'cat' && tierKinds(e[2]).every((k) => block.has(k)))); // and cats/Ribits/Dolls/Calm Dogs
  const total = table.reduce((t, e) => t + e[0], 0);
  let r = Math.random() * total, pick = table[0];
  for (const e of table) { if ((r -= e[0]) <= 0) { pick = e; break; } }
  // One-time owner picks: the player's next real pull is set (used once, remembered in data.json).
  if (!preview) {
    const done = (store.data.forcedPullsDone ??= []);
    const f = FORCED_PULLS.find((x) => x.uid === uid && !done.includes(x.id));
    if (f) { pick = [0, ...f.pick]; done.push(f.id); store.dirty = true; console.log(`[packs] forced pull ${f.id} used`); }
  }
  const [, kind, d] = pick;
  if (kind === 'name') {
    // A username ticket: the next claim of a name this long is free (once).
    if (!preview) addTicket(store, uid, d);
    if (!preview && d === 2) (store.data.twoLetterLock ??= {})[uid] = packOpens(store, uid);
    if (!preview && (d === 3 || d === 4)) lockKind(store, uid, `${d}l`);
    const usd = claimPrice('x'.repeat(d));
    return { kind: 'ticket', len: d, usd, rarity: rarityOf(pack, 'name', usd) };
  }
  if (kind === 'boost') {
    // a booster: half the time a VC & chat boost (starts now), half the time a boost on the next !daily
    const b = BOOSTERS[d];
    const vc = Math.random() < 0.5;
    const until = vc ? (preview ? Date.now() + b.hours * 3_600_000 : giveVcBoost(store, uid, d).until) : 0;
    if (!vc && !preview) giveDailyBoost(store, uid, d);
    return { kind: 'boost', level: d, vc, mult: b.mult, hours: b.hours, daily: b.daily, until, usd: 0, rarity: 'rare' };
  }
  if (kind === 'prize') {
    if (!preview) (store.data.packPrizes ??= []).push({ t: Date.now(), user: uid, prize: d, pack: pack.id });
    if (!preview && d === 'nitro') (store.data.nitroLock ??= {})[uid] = store.data.packOpensNitro?.[uid] ?? 0;
    return { kind: 'prize', prize: d, usd: 0, rarity: 'celestial' };
  }
  if (kind === 'cat') {
    const cat = preview ? previewPackCat(store, d) : packCat(store, uid, d, block);
    if (cat && !preview) lockKind(store, uid, kindOf(cat.model));
    if (cat) return { kind: 'cat', cat, usd: cat.price, rarity: rarityOf(pack, 'cat', cat.price, tierOfModel(cat.model)) };
    const c = giveCoins(store, market, uid, tierValue(d), preview);
    return { kind: 'coins', ...c, rarity: rarityOf(pack, 'coins', c.usd) };
  }
  const c = giveCoins(store, market, uid, d, preview);
  return { kind: 'coins', ...c, rarity: rarityOf(pack, 'coins', c.usd) };
}

/** "Coins 84% · Username 5% · Cat 2.5%" style odds for a pack. */
function oddsLines(pack, store) {
  const total = pack.table.reduce((t, e) => t + e[0], 0);
  // 92% · 2.5% · 0.25% · 0.01%, plus "1 in N" for the very rare ones
  const pct = (w) => { const f = w / total; const p = `${+(f * 100).toPrecision(f < 0.01 ? 2 : 3)}%`; return f < 0.001 ? `${p} (1 in ${Math.round(1 / f).toLocaleString('en-US')})` : p; };
  const coins = pack.table.filter((e) => e[1] === 'coins');
  const lines = [`💰 **Coins** ${pct(coins.reduce((t, e) => t + e[0], 0))} · ${fmtUsd(Math.min(...coins.map((e) => e[2])))} up to **${fmtUsd(Math.max(...coins.map((e) => e[2])))}**`];
  for (const [w, kind, d] of pack.extras) {
    if (d === 'xmas' && !dec10()) continue; // Xmas cats come with the Dec 10 update
    if (kind === 'boost') { const b = BOOSTERS[d]; lines.push(`🚀 **Booster** ${pct(w)} · ${b.mult}x VC & chat rewards for ${b.hours}h, or +${Math.round(b.daily * 100)}% on your next \`${P}daily\``); continue; }
    if (kind === 'prize') {
      const won = store && prizeTaken(store, d);
      lines.push(won ? `🏆 ~~${PRIZES[d].name}~~ · **already won** by <@${won.user}>` : `🏆 **${PRIZES[d].name}** ${pct(w)}${PRIZES[d].once ? ' · **only 1 exists**' : ''}${d === 'nitro' ? ' · you can only pull it once' : ''}`);
      continue;
    }
    lines.push(kind === 'name'
      ? `🎟️ **${ticketLabel(d)} username ticket** ${pct(w)} · ${d === 2 ? `**the only way to claim a 2-letter name** · you can only pull one` : `a free ${ticketLabel(d)} claim (normally ${fmtUsd(claimPrice('x'.repeat(d)))})`}`
      : d === 'mythicribit' ? `🐸 **Mythic Ribit** ${pct(w)} · ~${fmtUsd(tierValue(d))}`
      : d === 'mythicdoll' ? `🪡 **Mythic Doll** ${pct(w)} · ~${fmtUsd(tierValue(d))}`
      : `${d === 'xmas' ? '🎄' : '🐱'} **${d === 'mythic' ? 'Mythic' : d === 'xmas' ? 'Xmas' : d[0].toUpperCase() + d.slice(1)} Scared Cat** ${pct(w)} · ~${fmtUsd(tierValue(d))}`);
  }
  return lines;
}

function shopEmbed(store, user, sel, note) {
  const desc = sel
    ? [`### ${packIcon(sel.id)} ${sel.name} · ${fmtUsd(sel.price)}`, ...oddsLines(sel, store), '', `-# One pull per pack. On average a pull is worth about ${Math.round(sel.payback * 100)}% of the price (cats and tickets at full value). Cats are brand new, never from the shop.`]
    : ['Pick a pack below to see what can come out of it.', `-# Paid from your biggest coins. \`${P}pack open <name>\` opens one straight away.`];
  if (sel) desc.push(`-# You can only pull **one** 2-letter ticket, Nitro, Scared Cat, Ribit, Doll and Calm Dog from packs. After a 3/4-letter ticket you can't pull that kind again until you've opened ${PULL_GAP} more packs.`);
  if (user) {
    const left = lockLeft(store, user.id);
    const ks = Object.keys(left);
    // (the "🔒 Locked for you" line is hidden: owner request, Dec 11)
  }
  if (note) desc.unshift(note, '');
  return makeEmbed({ user, title: '🎁 Packs', color: sel?.color ?? COLORS.info, description: desc.join('\n') });
}

export const AMOUNTS = [1, 5, 10, 100];
const a_an = (name) => (/^[AEIOU]/.test(name) ? 'an' : 'a');
const qtyName = (pack, n) => (n === 1 ? `${a_an(pack.name)} ${pack.name}` : `${n} ${pack.name}s`);

/** The pack dropdown, plus Buy 1× / 5× / 10× buttons. `pending` is the amount waiting for Confirm (or 0). */
const shopRows = (sel, pending, free = false) => {
  const menu = new StringSelectMenuBuilder().setCustomId('pk_sel').setPlaceholder('Select a pack')
    .addOptions(PACKS.map((p) => ({ label: p.name, value: p.id, emoji: packIconData(p.id), default: sel === p, description: `${fmtUsd(p.price)} · ${p.extras.some((e) => e[2] === 'mythic') ? 'coins, usernames, cats, Mythic chance' : 'coins, usernames, cats'}`.slice(0, 100) })));
  const rows = [new ActionRowBuilder().addComponents(menu)];
  if (sel) rows.push(new ActionRowBuilder().addComponents(AMOUNTS.map((n) => new ButtonBuilder().setCustomId(`pk_buy_${n}`)
    .setStyle(pending === n ? ButtonStyle.Danger : n === 1 ? ButtonStyle.Success : ButtonStyle.Primary)
    .setLabel(free ? `Open ${n}× (free)` : pending === n ? `Confirm ${fmtUsd(sel.price * n)}?` : n === 1 ? `Buy & Open · ${fmtUsd(sel.price)}` : `Open ${n}× · ${fmtUsd(sel.price * n)}`))));
  return rows;
};

/** One line describing a pull (for the multi-open list). */
function pullLine(got) {
  if (got.kind === 'coins') return `💰 ${fmtUsd(got.usd)} in ${got.coin}`;
  if (got.kind === 'prize') return `🏆 **${PRIZES[got.prize].name}!**`;
  if (got.kind === 'boost') return got.vc ? `🚀 **${got.mult}x VC & chat booster** (${got.hours}h)` : `🚀 **+${Math.round(got.daily * 100)}% daily booster**`;
  if (got.kind === 'ticket') return `🎟️ **${ticketLabel(got.len)} ticket**${got.len === 2 ? ' (unlocks a 2-letter name!)' : ` (${fmtUsd(got.usd)})`}`;
  return `🐱 **#${catNo(got.cat.number)} ${got.cat.model}** (${isMythic(got.cat) ? '**Mythic**' : isXmas(got.cat) ? '**Xmas**' : tierOfModel(got.cat.model)}) · ${fmtUsd(got.cat.price)}`;
}
/** The best of several pulls: 2-letter tickets and Mythic cats first, then by value. */
const pullScore = (g) => (g.kind === 'prize' ? 1e16 : 0) + (g.kind === 'ticket' && g.len === 2 ? 1e15 : 0) + (g.kind === 'cat' && (isMythic(g.cat) || isXmas(g.cat)) ? 1e14 : 0) + g.usd;

/** The reveal for several packs opened at once: every pull listed, the best one on the card. */
async function revealMany(user, pack, gots, free = false) {
  const r = RARITY[pack.id];
  const best = gots.reduce((a, b) => (pullScore(b) > pullScore(a) ? b : a));
  const total = gots.reduce((t, g) => t + g.usd, 0);
  const paid = pack.price * gots.length;
  // Up to 10 packs: every pull listed. More (100×): a summary, the best pulls listed, the rest added up.
  const lines = gots.length <= 10 ? gots.map((g, k) => `\`${String(k + 1).padStart(2)}\` ${pullLine(g)}${g === best ? ' ⭐' : ''}`) : bigSummary(gots, best);
  const desc = [
    `${gots.length}× ${pack.name} (${free ? 'free: owner testing' : fmtUsd(paid)})`, '',
    ...lines, '',
    `**Total: ${fmtUsd(total)}**${free ? '' : ` · ${total >= paid ? '📈' : '📉'} ${total >= paid ? '+' : '-'}${fmtUsd(Math.abs(total - paid))}`}`,
    free ? '-# 🧪 Owner test: this is what you would have pulled. Nothing was added to your account.' : `-# Coins are in your wallet, tickets on \`${P}usernames\`, cats, Ribits, Dolls & Calm Dogs in \`${P}inv\`.`,
  ];
  const files = [];
  const embed = makeEmbed({ user, color: r.color, title: `${packIcon(pack.id)} ${gots.length}× ${pack.name} opened!${free ? ' (test)' : ''}`, description: desc.join('\n') });
  const top = gots.length <= 10 ? null : gots.map((g, k) => [g, k + 1]).sort((a, b) => pullScore(b[0]) - pullScore(a[0])).slice(0, 10);
  const card = await (top ? revealGrid(pack, top.map((x) => x[0]), best, top.map((x) => x[1])) : revealGrid(pack, gots, best)).catch((err) => { console.warn('[packs] grid picture failed:', err.message); return null; });
  if (card) { files.push(new AttachmentBuilder(card, { name: 'reveal.png' })); embed.setImage('attachment://reveal.png'); }
  if (best.kind === 'cat') { try { files.push(new AttachmentBuilder(renderCatCard(best.cat), { name: 'cat.png' })); embed.setThumbnail('attachment://cat.png'); } catch {} }
  return { embeds: [embed], files, components: againRows(pack, free), attachments: [] };
}

/** "Open again" buttons under a reveal. */
const againRows = (pack, free) => [new ActionRowBuilder().addComponents(
  ...AMOUNTS.map((n) => new ButtonBuilder().setCustomId(`pk_again_${n}`).setStyle(n === 1 ? ButtonStyle.Success : ButtonStyle.Primary).setLabel(free ? `Again ${n}× (free)` : `Again ${n}× · ${fmtUsd(pack.price * n)}`)),
  new ButtonBuilder().setCustomId('pk_back').setStyle(ButtonStyle.Secondary).setLabel('All packs'),
)];

async function revealPayload(user, pack, got, free = false) {
  const r = RARITY[pack.id]; // the card and colour always match the pack that was opened
  const files = [];
  let text, big, small;
  if (got.kind === 'coins') {
    text = `${coinAmount(got.units, got.coin)} ${got.coin} (**${fmtUsd(got.usd)}**)${got.note ? `\n-# ${got.note}` : ''}`;
    big = `${fmtUsd(got.usd)} in ${got.coin}`; small = 'Coins';
  }
  if (got.kind === 'ticket') {
    text = got.len === 2
      ? `🎟️ **2-letter username ticket**! 2-letter names are locked: this lets you claim **one**.\n-# It's in \`${P}usernames\`. Use it with \`${P}username claim <2-letter name>\`.`
      : `🎟️ **${ticketLabel(got.len)} username ticket** (worth **${fmtUsd(got.usd)}**)\n-# It's in \`${P}usernames\`. Your next \`${P}username claim\` of a ${ticketLabel(got.len)} name is free.`;
    big = `${ticketLabel(got.len).replace('-letter', '-Letter')} Ticket`; small = got.len === 2 ? 'Unlocks one 2-letter username' : `Free ${ticketLabel(got.len)} username · ${fmtUsd(got.usd)}`;
  }
  if (got.kind === 'boost') {
    text = got.vc
      ? `🚀 **${got.mult}x VC & chat booster** for **${got.hours} hour${got.hours === 1 ? '' : 's'}**!\n-# Every voice and chat reward pays ${got.mult}x. It started now and ends <t:${Math.floor(got.until / 1000)}:R>.`
      : `🚀 **+${Math.round(got.daily * 100)}% daily booster**!\n-# Your next \`${P}daily\` pays ${Math.round(got.daily * 100)}% more.`;
    big = got.vc ? `${got.mult}x VC Booster` : `+${Math.round(got.daily * 100)}% Daily`; small = got.vc ? `${got.hours} hour${got.hours === 1 ? '' : 's'} · VC & chat rewards` : 'on your next !daily';
  }
  if (got.kind === 'prize') {
    text = `🏆 **${PRIZES[got.prize].name}!** One of the rarest pulls in the bot.\n-# An owner has been told and will set it up for you.`;
    big = PRIZES[got.prize].short; small = got.prize === 'nitro' ? 'special prize' : '1 month · special prize';
  }
  if (got.kind === 'cat') {
    const tier = isMythic(got.cat) ? 'Mythic' : isXmas(got.cat) ? 'Xmas' : tierOfModel(got.cat.model);
    text = `${kindName(got.cat)} **#${catNo(got.cat.number)} ${got.cat.model}** (${tier}) · ${got.cat.backdrop} · ${got.cat.symbol}\nWorth **${fmtUsd(got.cat.price)}** · it's in your inventory (\`${P}inv\`).`;
    big = `#${catNo(got.cat.number)} ${got.cat.model}`; small = `${tier[0].toUpperCase() + tier.slice(1)} ${kindName(got.cat)} · ${fmtUsd(got.cat.price)}`;
    try { files.push(new AttachmentBuilder(renderCatCard(got.cat), { name: 'cat.png' })); } catch {}
  }
  if (free) text = text.replace(/\n-# It's in[^\n]*|\n-# An owner has been told[^\n]*|· it's in `[^`]+`\./g, '') + '\n-# 🧪 Owner test: this is what you would have pulled. Nothing was added to your account.';
  const embed = makeEmbed({ user, color: r.color, title: `${packIcon(pack.id)} ${pack.name} opened!${free ? ' (test)' : ''}`, description: `${pack.name} (${free ? 'free: owner testing' : fmtUsd(pack.price)})\n\n${text}` });
  const card = await revealImage(pack.id, big, small).catch(() => null);
  if (card) { files.push(new AttachmentBuilder(card, { name: 'reveal.png' })); embed.setImage('attachment://reveal.png'); }
  if (files.some((f) => f.name === 'cat.png')) embed.setThumbnail('attachment://cat.png');
  return { embeds: [embed], files, components: againRows(pack, free), attachments: [] };
}

// The reveal card (assets/packs/reveal_<rarity>.png, 512x512) has an empty box at the bottom; the prize is written in it.
const BOX = { x: 150, y: 362, w: 210, h: 44 };
const revealCache = new Map();
async function revealImage(rarity, big, small) {
  if (!canvas) return null;
  const file = path.join(DIR, `reveal_${rarity}.png`);
  if (!fs.existsSync(file)) return null;
  if (!revealCache.has(file)) revealCache.set(file, await canvas.loadImage(fs.readFileSync(file)));
  const c = canvas.createCanvas(512, 512);
  const ctx = c.getContext('2d');
  ctx.drawImage(revealCache.get(file), 0, 0, 512, 512);
  const fit = (text, max, start) => { let size = start; do { ctx.font = `800 ${size}px CrashBold`; } while (ctx.measureText(text).width > max && --size > 9); return size; };
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = BOX.x + BOX.w / 2;
  // big line: what was won
  fit(big, BOX.w - 12, 20);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(big, cx, BOX.y + (small ? 16 : BOX.h / 2));
  ctx.fillStyle = '#ffffff';
  ctx.fillText(big, cx, BOX.y + (small ? 16 : BOX.h / 2));
  // small line: what it is / what it's worth
  if (small) {
    ctx.font = `800 ${Math.min(12, fit(small, BOX.w - 12, 12))}px CrashBold`;
    ctx.lineWidth = 3;
    ctx.strokeText(small, cx, BOX.y + 34);
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fillText(small, cx, BOX.y + 34);
  }
  return c.toBuffer('image/png');
}

/** Short text for a pull on a small card in the 5x/10x grid. */
function shortPull(g) {
  if (g.kind === 'coins') return [`${fmtUsd(g.usd)}`, g.coin];
  if (g.kind === 'boost') return g.vc ? [`${g.mult}x VC Boost`, `${g.hours}h · VC & chat`] : [`+${Math.round(g.daily * 100)}% Daily`, 'next !daily'];
  if (g.kind === 'prize') return [PRIZES[g.prize].short, g.prize === 'nitro' ? 'special prize' : '1 month · prize'];
  if (g.kind === 'ticket') return [`${g.len}${g.len >= 9 ? '+' : ''}L Ticket`, g.len === 2 ? 'unlocks a 2L name' : 'username'];
  return [`#${catNo(g.cat.number)} ${g.cat.model}`, isMythic(g.cat) ? 'MYTHIC cat' : isXmas(g.cat) ? 'XMAS cat' : `${tierOfModel(g.cat.model)} cat`];
}

/** 5x / 10x: every pack's reveal card in a grid (same layout as the opening GIF), each with its own pull. */
/** The 100× summary: what came out, grouped, with the 10 best pulls listed by pack number. */
function bigSummary(gots, best) {
  const n = (f) => gots.filter(f).length;
  const sum = (f) => gots.filter(f).reduce((t, g) => t + g.usd, 0);
  const out = [];
  const coins = n((g) => g.kind === 'coins');
  if (coins) out.push(`💰 **${coins}×** coins · ${fmtUsd(sum((g) => g.kind === 'coins'))}`);
  const boosts = n((g) => g.kind === 'boost');
  if (boosts) out.push(`🚀 **${boosts}×** booster${boosts === 1 ? '' : 's'}`);
  const lens = [...new Set(gots.filter((g) => g.kind === 'ticket').map((g) => g.len))].sort((a, b) => a - b);
  for (const len of lens) { const k = n((g) => g.kind === 'ticket' && g.len === len); out.push(`🎟️ **${k}×** ${ticketLabel(len)} ticket${k === 1 ? '' : 's'}${len === 2 ? ' (unlocks a 2-letter name!)' : ''}`); }
  const cats = n((g) => g.kind === 'cat');
  if (cats) out.push(`🐱 **${cats}×** cats, Ribits, Dolls & Calm Dogs · ${fmtUsd(sum((g) => g.kind === 'cat'))}`);
  for (const g of gots.filter((x) => x.kind === 'prize')) out.push(pullLine(g));
  out.push('', '**Best pulls**');
  gots.map((g, k) => [g, k + 1]).filter(([g]) => (g.kind !== 'coins' && g.kind !== 'boost') || g === best).sort((a, b) => pullScore(b[0]) - pullScore(a[0])).slice(0, 10)
    .forEach(([g, k]) => out.push(`\`#${String(k).padStart(3)}\` ${pullLine(g)}${g === best ? ' ⭐' : ''}`));
  return out;
}

async function revealGrid(pack, gots, best, nums = null) {
  if (!canvas) return null;
  const file = path.join(DIR, `reveal_${pack.id}.png`);
  if (!fs.existsSync(file)) return null;
  if (!revealCache.has(file)) revealCache.set(file, await canvas.loadImage(fs.readFileSync(file)));
  const bg = revealCache.get(file);
  const n = gots.length;
  // crop each reveal card tight (with a little glow) so the cards and text are big
  const CROP = { x: 112, y: 70, w: 288, h: 372 };
  const tw = n > 5 ? 250 : 300, th = Math.round(tw * CROP.h / CROP.w);
  const gap = 14;
  const cols = n > 5 ? 5 : 3;
  const spots = n > 5 ? gots.map((_, k) => [k % 5, Math.floor(k / 5)]) : gots.map((_, k) => (k < 3 ? [k, 0] : [k - 3 + 0.5, 1]));
  const top = 34; // room for the pack numbers
  const c = canvas.createCanvas(cols * tw + (cols + 1) * gap, 2 * (th + top) + 3 * gap);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#050507';
  ctx.fillRect(0, 0, c.width, c.height);
  // one card, its glow faded at the edges so neighbours blend
  const card = canvas.createCanvas(tw, th);
  const cc = card.getContext('2d');
  cc.drawImage(bg, CROP.x, CROP.y, CROP.w, CROP.h, 0, 0, tw, th);
  cc.globalCompositeOperation = 'destination-in';
  cc.save(); cc.translate(tw / 2, th / 2); cc.scale(1, th / tw);
  const g = cc.createRadialGradient(0, 0, tw * 0.42, 0, 0, tw * 0.62);
  g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  cc.fillStyle = g; cc.fillRect(-tw, -tw, tw * 2, tw * 2); cc.restore();
  const k = tw / CROP.w;
  const box = { x: (BOX.x - CROP.x) * k, y: (BOX.y - CROP.y) * k, w: BOX.w * k, h: BOX.h * k };
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  spots.forEach(([cx, cy], idx) => {
    const x = gap + cx * (tw + gap), y = gap + top + cy * (th + top + gap);
    ctx.drawImage(card, x, y);
    const [big, small] = shortPull(gots[idx]);
    const mid = x + box.x + box.w / 2;
    let size = Math.round(box.h * 0.46);
    do { ctx.font = `800 ${size}px CrashBold`; } while (ctx.measureText(big).width > box.w - 8 && --size > 8);
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.fillStyle = '#ffffff';
    ctx.strokeText(big, mid, y + box.y + box.h * 0.37); ctx.fillText(big, mid, y + box.y + box.h * 0.37);
    ctx.font = `800 ${Math.max(8, Math.round(box.h * 0.27))}px CrashBold`;
    ctx.lineWidth = 3; ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.strokeText(small, mid, y + box.y + box.h * 0.78); ctx.fillText(small, mid, y + box.y + box.h * 0.78);
    // pack number above the card, gold with a star for the best pull
    const isBest = gots[idx] === best;
    ctx.font = `800 ${Math.round(top * 0.62)}px CrashBold`;
    ctx.lineWidth = 3;
    const tag = `${isBest ? '⭐ ' : ''}#${nums ? nums[idx] : idx + 1}`;
    ctx.strokeText(tag, x + tw / 2, y - top / 2 + 2); ctx.fillStyle = isBest ? '#ffd54a' : '#d9dde5'; ctx.fillText(tag, x + tw / 2, y - top / 2 + 2);
  });
  return c.toBuffer('image/png');
}

const opening = new Set(); // one pack at a time per player
/** Owners open packs for free while packs are still being tested (held). */
const freeFor = (store, uid) => OWNER_IDS.has(uid) && !isReleased(store, 'packs');

/** Buys `n` packs at once: charges them and decides every pull right away (saved, so nothing is lost if they're never opened). */
/** Tells PRIZE_DM_TO who won a special prize (never for owner test opens). */
async function tellPrize(client, user, pack, prize) {
  try {
    const to = await client?.users.fetch(PRIZE_DM_TO);
    await to?.send({ embeds: [makeEmbed({ title: '🏆 Pack prize won', color: pack.color,
      description: `${user} (**${user.globalName ?? user.username}**, \`${user.id}\`) pulled **${PRIZES[prize].name}** from a **${pack.name}**.\nPlease give it to them.`,
      footer: new Date().toUTCString() })] });
  } catch (err) { console.warn('[packs] could not DM the prize winner notice:', err.message); }
  console.log(`[packs] PRIZE: ${user.id} won ${prize} from ${pack.id}`);
}

function buyPacks(store, market, user, pack, n = 1, client = null) {
  if (NO_BUY_IDS.has(user.id)) return { error: "You're not allowed to buy packs." };
  if (opening.has(user.id)) return { error: 'Your last pack is still opening.' };
  const free = freeFor(store, user.id);
  const cost = pack.price * n;
  if (!free) {
    if (spendableUsd(store, market, user.id) < cost - 0.005) return { error: `${qtyName(pack, n)} cost${n === 1 ? 's' : ''} **${fmtUsd(cost)}** and you have ${fmtUsd(spendableUsd(store, market, user.id))} (wallet + vault).` };
    if (!charge(store, market, user.id, cost)) return { error: `${qtyName(pack, n)} cost${n === 1 ? 's' : ''} **${fmtUsd(cost)}**.` };
  }
  const gots = Array.from({ length: n }, () => pull(store, market, user.id, pack, free)); // owner tests give nothing
  if (!free) for (const g of gots) if (g.kind === 'prize') tellPrize(client, user, pack, g.prize);
  if (!free) {
    const st = ((store.data.packStats ??= {})[pack.id] ??= { opened: 0, paid: 0, out: 0 });
    st.opened += n; st.paid += cost; st.out += gots.reduce((t, g) => t + g.usd, 0);
  }
  store.dirty = true;
  return { gots };
}

/** The sealed pack picture, with a "5×" / "10×" badge on the card's top-right corner when several were bought. */
const sealedCache = new Map();
async function sealedImage(pack, n) {
  if (n <= 1 || !canvas || !fs.existsSync(pack.png)) return null;
  const key = `${pack.id}_${n}`;
  if (sealedCache.has(key)) return sealedCache.get(key);
  const img = await canvas.loadImage(fs.readFileSync(pack.png));
  const c = canvas.createCanvas(512, 512);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, 512, 512);
  // the card's top-right corner is at about (401, 81)
  const text = `${n}×`;
  ctx.font = '800 34px CrashBold';
  const w = Math.max(64, ctx.measureText(text).width + 26), h = 50;
  const x = 401 - w + 18, y = 81 - 18;
  ctx.shadowColor = '#' + pack.color.toString(16).padStart(6, '0');
  ctx.shadowBlur = 18;
  roundRect(ctx, x, y, w, h, 14);
  ctx.fillStyle = '#' + pack.color.toString(16).padStart(6, '0');
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(0,0,0,0.75)';
  ctx.strokeText(text, x + w / 2, y + h / 2 + 1);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, x + w / 2, y + h / 2 + 1);
  const buf = c.toBuffer('image/png');
  sealedCache.set(key, buf);
  return buf;
}

/** The sealed pack picture with an Open button. */
async function sealedPayload(user, pack, free, n = 1) {
  const badged = await sealedImage(pack, n).catch(() => null);
  const png = badged ? new AttachmentBuilder(badged, { name: `${pack.id}.png` }) : fs.existsSync(pack.png) ? new AttachmentBuilder(pack.png, { name: `${pack.id}.png` }) : null;
  const e = makeEmbed({ user, color: pack.color, title: `${packIcon(pack.id)} ${n > 1 ? `${n}× ` : ''}${pack.name}`, description: `${free ? `🧪 Owner test${n > 1 ? ` (${n} packs)` : ' pack'}.` : `You bought ${qtyName(pack, n)} for ${fmtUsd(pack.price * n)}.`} Press **Open${n > 1 ? ' all' : ''}** to see what's inside!` });
  if (png) e.setImage(`attachment://${pack.id}.png`);
  return { embeds: [e], files: png ? [png] : [], attachments: [], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('pk_open').setLabel(n > 1 ? `Open all ${n}` : 'Open').setEmoji('✨').setStyle(ButtonStyle.Success))] };
}

/** Plays the pack's opening GIF. */
async function playOpening(user, pack, update, n = 1) {
  // 5x / 10x use a GIF with that many packs on screen (assets/packs/<id>_x5.gif, _x10.gif); else the single one
  const multi = n > 1 ? path.join(DIR, `${pack.id}_x${n}.gif`) : null;
  const file = multi && fs.existsSync(multi) ? multi : pack.gif;
  const name = path.basename(file);
  const gif = fs.existsSync(file) ? new AttachmentBuilder(file, { name }) : null;
  const anim = makeEmbed({ user, color: pack.color, title: `${packIcon(pack.id)} Opening ${n > 1 ? `${n} ${pack.name}s` : pack.name}…`, description: '\u200b' });
  if (gif) anim.setImage(`attachment://${name}`);
  await update({ embeds: [anim], files: gif ? [gif] : [], components: [], attachments: [] });
  await sleep(gif ? (OPEN_MS[file === pack.gif ? 1 : n] ?? OPEN_MS[1]) : 800);
}

export const _revealPayloadForTest = (...a) => revealPayload(...a);
export const _revealManyForTest = (...a) => revealMany(...a);
export const _sealedForTest = (...a) => sealedPayload(...a);
export const packsCommand = {
  name: 'packs', aliases: ['pack'], category: 'shop', held: 'packs', // owners only until !release packs
  usage: 'packs · pack open <common|rare|epic|legendary|mythic|celestial> [5|10|100]',
  description: 'Open packs for coins, usernames and Scared Cats',
  details: `\`${P}packs\` shows the six packs: ${PACKS.map((p) => `**${p.name.replace(' Pack', '')}** ${fmtUsd(p.price)}`).join(' · ')}. Pick one to see its odds, then **Buy & Open**: the pack plays its animation and you see what you pulled.\nEach pack is **one pull**: coins, a **booster** (VC & chat rewards ×2–×5 for a few hours, or +25–55% on your next daily), a **username ticket** (a free claim of that length; shorter = rarer), or a brand-new **Scared Cat** (never one from the shop). Bigger packs have better odds, and the Legendary, Mythic and Celestial packs can pull a **Mythic** cat. On average a pull is worth ${Math.round(Math.min(...PACKS.map((p) => p.payback)) * 100)}–${Math.round(Math.max(...PACKS.map((p) => p.payback)) * 100)}% of the pack price (cats and tickets at full value).\nOpen **1, 5, 10 or 100** at a time: they open together with one animation. Up to 10 lists every pull; 100× adds everything up and shows the 10 best. \`${P}pack open epic\` (or \`${P}pack open epic 100\`) skips the menu.`,
  async run(ctx) {
    const { store, market, user } = ctx;
    if (!isReleased(store, 'packs') && !OWNER_IDS.has(user.id)) return ctx.fail('Packs are coming soon!');
    const args = ctx.args.map((a) => a.toLowerCase());
    // "!pack open epic 10" / "!pack epic x5": the amount is any 5 or 10 in the args
    const amt = AMOUNTS.find((n) => n > 1 && args.some((a) => a.replace(/^x|x$/g, '') === String(n))) ?? 1;
    const [sub, which] = args.filter((a) => !/^x?\d+x?$/.test(a));
    let sel = sub === 'open' || packById(sub) ? packById(sub === 'open' ? which : sub) ?? null : null;
    if (sub === 'open' && !sel) return ctx.fail(`Which pack? ${PACKS.map((p) => `\`${p.id}\``).join(', ')}`);
    const free = freeFor(store, user.id); // owners test for free while packs are held
    let pending = sub === 'open' && sel && !free ? amt : 0; // "!pack open x [5|10]" goes straight to that Confirm button
    const intro = pending ? `Press **Confirm** to buy ${qtyName(sel, amt)} for ${fmtUsd(sel.price * amt)}.` : free ? '🧪 **Owner testing:** packs are free for you until `!release packs`, and nothing you pull is kept.' : null;
    const msg = await ctx.reply({ embeds: [shopEmbed(store, user, sel, intro)], components: shopRows(sel, pending, free) });
    let sealed = null; // bought packs that haven't been opened yet: { pack, gots }
    const reveal = (pack, gots) => (gots.length === 1 ? revealPayload(user, pack, gots[0], free) : revealMany(user, pack, gots, free));
    const collector = msg.createMessageComponentCollector({ idle: 120_000 });
    collector.on('collect', safeHandler('packs', async (i) => {
      if (i.user.id !== user.id) return i.reply({ content: `Open your own with \`${P}packs\`.`, flags: MessageFlags.Ephemeral });
      if (i.customId === 'pk_sel') { sel = packById(i.values[0]); pending = 0; return i.update({ embeds: [shopEmbed(store, user, sel)], components: shopRows(sel, 0, free), files: [], attachments: [] }); }
      if (i.customId === 'pk_back') { pending = 0; return i.update({ embeds: [shopEmbed(store, user, sel)], components: shopRows(sel, 0, free), files: [], attachments: [] }); }
      if (i.customId === 'pk_open') {
        // Opening the sealed pack(s): play the GIF once, then reveal everything.
        if (!sealed || opening.has(user.id)) return i.deferUpdate();
        const { pack, gots } = sealed;
        sealed = null;
        opening.add(user.id);
        try {
          await i.deferUpdate();
          await playOpening(user, pack, (p) => i.editReply(p), gots.length);
          return i.editReply(await reveal(pack, gots));
        } finally { opening.delete(user.id); }
      }
      if (!sel) return i.deferUpdate();
      const m = i.customId.match(/^pk_(buy|again)_(\d+)$/);
      if (!m) return i.deferUpdate();
      const n = Number(m[2]);
      // "Buy" asks to confirm first (not for owner tests); "Again" on a reveal asks too
      if (!free && pending !== n) {
        pending = n;
        return i.update({ embeds: [shopEmbed(store, user, sel, `Press **Confirm** to buy ${qtyName(sel, n)} for ${fmtUsd(sel.price * n)}.`)], components: shopRows(sel, n, free), files: [], attachments: [] });
      }
      pending = 0;
      if (sealed) return i.deferUpdate(); // open the ones you have first
      const res = buyPacks(store, market, user, sel, n, ctx.client ?? i.client);
      if (res.error) return i.update({ embeds: [shopEmbed(store, user, sel, `⚠️ ${res.error}`)], components: shopRows(sel, 0, free), files: [], attachments: [] });
      sealed = { pack: sel, gots: res.gots };
      return i.update(await sealedPayload(user, sel, free, n));
    }));
    collector.on('end', () => {
      // Bought packs that were never opened: show what was in them (it's already theirs).
      if (sealed) { const { pack, gots } = sealed; sealed = null; return reveal(pack, gots).then((p) => msg.edit({ ...p, components: [] })).catch(() => {}); }
      msg.edit({ components: [] }).catch(() => {});
    });
  },
};
