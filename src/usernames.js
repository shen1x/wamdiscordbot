// !username — claim unique usernames with play-money coins.
//
//   !username                     your usernames (and how many slots you have left)
//   !username claim <name>        claim a name for $1,000 (asks you to confirm first)
//   !username release <name>      give up one of your names (no refund) so someone else can claim it
//   !username who <name>          who owns a name
//   !username drop <name>            give up one of your own usernames (same as release; nobody can drop other players' names)
//   !username <@user|userID>      someone else's usernames
//
// Names are unique across the whole bot and not case-sensitive. The cost is taken from the player's wallet,
// biggest coins first, and is not paid to anyone.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder } from 'discord.js';
import { COINS, OWNER_IDS, NO_NAME_CAP_IDS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, coinAmount, discordTime, scale, safeHandler, iconEmoji, iconImage, badgeFor } from './util.js';
import { logActivity } from './activity.js';
import { dec10, onDec10 } from './live.js';

export const USERNAMES = {
  costUsd: 1_000,     // old flat price (claims now cost claimPrice(name), by length)
  maxPerUser: 60,     // most usernames one person can get (claim, buy, win, receive). Anyone already over keeps theirs.
  minLen: 3,
  maxLen: 20,
};
// Claim price by length: shorter names cost more.
// 2-letter names are locked: they can only be claimed with a 2-letter ticket from !packs (the value is what the ticket is worth).
// The Dec 10 update (held until !release all) makes names cheaper and sets a 60 cap for everyone, owners included.
const NEW_PRICES = { 2: 1_500_000_000, 3: 300_000_000, 4: 150_000_000, 5: 100_000_000, 6: 75_000_000, 7: 50_000_000, 8: 25_000_000 };
const OLD_PRICES = { 2: 1_500_000_000, 3: 750_000_000, 4: 550_000_000, 5: 250_000_000, 6: 150_000_000, 7: 100_000_000, 8: 50_000_000 };
const NEW_LONG = 10_000_000, OLD_LONG = 25_000_000; // 9+ characters
export const NAME_PRICES = { ...OLD_PRICES };
export let NAME_PRICE_LONG = OLD_LONG;
export const claimPrice = (name) => NAME_PRICES[String(name ?? '').length] ?? NAME_PRICE_LONG;
/** The price after the Dec 10 update, whatever is live now (packs work out ticket odds with these). */
export const newClaimPrice = (name) => NEW_PRICES[String(name ?? '').length] ?? NEW_LONG;
let PRICE_TEXT = '';
onDec10((live) => {
  Object.assign(NAME_PRICES, live ? NEW_PRICES : OLD_PRICES);
  NAME_PRICE_LONG = live ? NEW_LONG : OLD_LONG;
  PRICE_TEXT = live
    ? '2 letters: ticket only · 3 letters $300M · 4 $150M · 5 $100M · 6 $75M · 7 $50M · 8 $25M · 9+ $10M'
    : '2 letters: ticket only · 3 letters $750M · 4 $550M · 5 $250M · 6 $150M · 7 $100M · 8 $50M · 9+ $25M';
  // The 60 cap for everyone (owners included) is already live; it doesn't wait for the release.
  USERNAMES.maxPerUser = 60;
  NO_NAME_CAP_IDS.clear();
});
const CONFIRM_MS = 30_000;
const VALID = new RegExp(`^[a-z0-9_.]{${USERNAMES.minLen},${USERNAMES.maxLen}}$`);
const VALID_2 = /^[a-z0-9_.]{2}$/; // 2-letter names: ticket only
const LOCKED_2 = `2-letter usernames are **locked**. The only way to claim one is a 🎟️ **2-letter ticket** from \`${P}packs\`.`;

// store.data.usernames: { [lowercase name]: { owner: userId, t: claimedAt, paidUsd } }
export const table = (store) => (store.data.usernames ??= {});
export const clean = (raw) => String(raw ?? '').trim().replace(/^@/, '').toLowerCase();
export const namesOf = (store, uid) => Object.entries(table(store)).filter(([, v]) => v.owner === uid).sort((a, b) => a[1].t - b[1].t);
export const walletUsd = (store, market, uid) => Object.keys(COINS).reduce((s, c) => s + market.usd(c, store.get(uid, c)), 0);
/** A listing on !frag for this name, if any. */
export const listingOf = (store, name) => store.data.frag?.listings?.[name] ?? null;

/** Slots in use: names owned plus !frag auctions you're currently winning (each could become a name). */
const leadingBids = (store, uid) => Object.values(store.data.frag?.listings ?? {}).filter((l) => l.type === 'auction' && l.top?.bidder === uid).length;
const isBought = (v) => v.boughtUsd != null;
/** Names this player claimed themselves (counts toward the 7). */
export const claimedCount = (store, uid) => namesOf(store, uid).filter(([, v]) => !isBought(v)).length;
/** Names bought on !frag plus auctions they're winning (counts toward the 13). */
export const boughtCount = (store, uid) => namesOf(store, uid).filter(([, v]) => isBought(v)).length + leadingBids(store, uid);

export function slotsUsed(store, uid) {
  const leading = Object.values(store.data.frag?.listings ?? {}).filter((l) => l.type === 'auction' && l.top?.bidder === uid).length;
  return namesOf(store, uid).length + leading;
}

/** Why `uid` can't get another username (the 60 cap), or null. Names they're winning on !frag count too. */
export function capProblem(store, uid, who = 'You') {
  if (NO_NAME_CAP_IDS.has(uid)) return null; // bot owners have no username cap (except those taken out in config.js)
  const used = slotsUsed(store, uid);
  if (used < USERNAMES.maxPerUser) return null;
  const they = who === 'You';
  return `${who} have **${used}** usernames${used > namesOf(store, uid).length ? ' (counting auctions being won)' : ''}. The cap is **${USERNAMES.maxPerUser}**, so ${they ? 'you' : 'they'} can't get any more. ${they ? 'Release or sell some first.' : ''}`.trim();
}

/** The username a player has equipped (shown in their wallet, on !stalk and the leaderboard), or null.
 *  If they no longer own it (sold, released, given away) it's simply not shown. */
export function equippedName(store, uid) {
  const n = store.peek?.(uid)?.equippedName ?? store.data.users?.[uid]?.equippedName;
  return n && table(store)[n]?.owner === uid ? n : null;
}
/** One-time username removals (each runs once, on startup). A job either removes every name of a player except
 *  `keep`, or only the names in `remove`. A removed name that was listed on !frag is taken off it, and any auction
 *  bid on it is refunded to the bidder. Removed names are free for anyone to claim; nothing is refunded to the owner. */
const NAME_RESETS = [
  { id: 'name-reset-2026-12-10', uid: '1548520077727371334',
    keep: ['god', 'cut', 'beg', 'bye', 'cry', 'dry', 'lie', 'war', 'mad', 'sin', 'sex', 'shy', 'you', 'yes', 'fuck', 'cuck', 'larp', 'dead', 'devil', 'doll', 'drug', 'hurt', 'kiss', 'star', 'pain', 'scam', 'rich', 'sexy', 'sing', 'slit', 'numb', 'ugly', 'angel', 'weird', 'karma', 'fraud', 'freak', 'magic', 'dance', 'princess', 'satan', 'silly', 'bunny', 'demon', 'bleed', 'death', 'weak', 'shit', 'spit', 'stab', 'suck', 'miss', 'king', 'fear', 'dumb'] },
  { id: 'name-remove-2026-12-10', uid: '1539451674576551946',
    remove: ['scarebear', 'glock9', 'love.', 'egoed', 'creed', 'ak47', 'ar15', '2016', 'shop', 'nypd', 'hulk', 'thor', 'hi.', 'yo.', 'kkk', 'ogu', 'pan', 'v_v', 'bother', 'fucked', 'shots', 'nommy', 'snore', 'step', 'ahh', 'elf', '1738'] },
  { id: 'name-remove-2026-12-10b', uid: '1539451674576551946',
    remove: ['flash', 'tight', 'pass', 'pick', 'eye', 'hah', 'icl', 'idc', 'idk', 'ily', 'imy', 'lmk', 'dom', 'uno', 'dui', 'ego', '000', '911'] },
  { id: 'name-reset-2026-12-10c', uid: '384053772424445953',
    keep: ['ritual', 'cutie', 'truth', 'home', 'day', 'space', 'sun', 'lock', 'face', 'first', 'name', 'stone', 'hard', 'ran', 'away', 'bag', 'bed', 'snow', 'soft', 'few', 'early', 'hand', 'bone', 'join', 'come', 'one', 'jesus', 'pretty', 'air', 'heat', 'burn', 'smart', 'revenge', 'head', 'lion', 'light', 'cap', 'hit', 'eat', 'fat', 'hello', 'cream', 'white', 'clan', 'and', 'father', 'use', 'wife', 'goddess', 'flame'] },
  { id: 'name-reset-922191199060779059-2026-12-18', uid: '922191199060779059',
    keep: ['loser', 'peep', 'far', 'zein', 'same', 'blame', 'retard', 'ok6'] },
  { id: 'name-reset-1565592245837631488-2026-12-18', uid: '1565592245837631488',
    keep: ['wet', 'nut', 'see', 'run', 'baby', 'ass', 'win', 'stable'] },
];
export function resetNamesOnce(store) {
  const done = (store.data.nameResets ??= []);
  for (const job of NAME_RESETS) {
    if (done.includes(job.id)) continue;
    done.push(job.id);
    const keep = job.keep ? new Set(job.keep) : null;
    const only = job.remove ? new Set(job.remove) : null;
    const removed = [];
    for (const [name, v] of Object.entries(table(store))) {
      if (v.owner !== job.uid || (keep && keep.has(name)) || (only && !only.has(name))) continue;
      const l = store.data.frag?.listings?.[name];
      if (l) {
        if (l.top?.paid) for (const x of l.top.paid) store.add(l.top.bidder, x.c, x.units);
        delete store.data.frag.listings[name];
      }
      delete table(store)[name];
      removed.push(name);
    }
    store.dirty = true;
    console.log(`Username reset for ${job.uid}: removed ${removed.length} (${removed.join(', ')}), they now have ${namesOf(store, job.uid).length}.`);
  }
}
export function setEquipped(store, uid, name) {
  const u = store.user(uid);
  if (name) u.equippedName = name; else delete u.equippedName;
  store.dirty = true;
}

const isUserArg = (a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a ?? '');

/** Why a name can't be claimed by `uid` right now, or null if it can. */
function claimProblem(store, market, uid, name) {
  if (VALID_2.test(name) && !hasTicket(store, uid, name)) return LOCKED_2;
  if (!VALID.test(name) && !VALID_2.test(name)) {
    return `Usernames are ${USERNAMES.minLen}–${USERNAMES.maxLen} characters: letters, numbers, \`_\` and \`.\` only.`;
  }
  const owner = table(store)[name]?.owner;
  if (owner === uid) return `You already own **${name}**.`;
  if (owner) return `**${name}** is already claimed by <@${owner}>.`;
  const cap = capProblem(store, uid);
  if (cap) return cap;
  const have = walletUsd(store, market, uid);
  if (!hasTicket(store, uid, name) && have < claimPrice(name) - 0.005) {
    return `**${name}** costs **${fmtUsd(claimPrice(name))}** (${name.length} letters) and your wallet is worth ${fmtUsd(have)}.`;
  }
  return null;
}

// ───────────── Username tickets (from packs) ─────────────
// A "3-letter ticket" makes the next !username claim of a 3-letter name free (once). 9+ tickets cover any 9+ name.
// Stored as users[uid].nameTickets = { 3: count, …, 9: count }.
export const ticketKey = (len) => (len >= 9 ? 9 : len);
export const ticketLabel = (key) => `${key}${key >= 9 ? '+' : ''}-letter`;
export const ticketsOf = (store, uid) => store.data.users?.[uid]?.nameTickets ?? {};
export const hasTicket = (store, uid, name) => (ticketsOf(store, uid)[ticketKey(String(name).length)] ?? 0) > 0;
export function addTicket(store, uid, key) {
  const t = (store.user(uid).nameTickets ??= {});
  t[key] = (t[key] ?? 0) + 1;
  store.dirty = true;
}
function useTicket(store, uid, name) {
  const t = store.user(uid).nameTickets ?? {};
  const k = ticketKey(name.length);
  if (!(t[k] > 0)) return false;
  if (--t[k] <= 0) delete t[k];
  store.dirty = true;
  return true;
}
export const ticketsText = (store, uid) => Object.entries(ticketsOf(store, uid)).filter(([, n]) => n > 0).sort((a, b) => a[0] - b[0]).map(([k, n]) => `${ticketLabel(Number(k))} ×${n}`).join(' · ');

/** Takes `usd` worth of coins from the wallet, biggest holdings first. Returns what was taken, or null. */
// A player's vaults that can be spent from (their own, not frozen, not mid-transfer).
function payableVaults(store, uid) {
  return Object.values(store.data.vaults ?? {}).filter((v) => v.owner === uid && !v.frozen && !v.pendingTransfer);
}
/** USD value sitting in the player's spendable vaults. */
export function vaultSpendUsd(store, market, uid) {
  let usd = 0;
  for (const v of payableVaults(store, uid)) for (const [c, u] of Object.entries(v.balances ?? {})) if (COINS[c] && u > 0) usd += market.usd(c, u);
  return usd;
}
/** Everything a player can pay with: wallet + spendable vaults. */
export function spendableUsd(store, market, uid) {
  return walletUsd(store, market, uid) + vaultSpendUsd(store, market, uid);
}

/** Charges `usd` worth of coins. Takes from the wallet first, then from the player's vault(s) for anything left
 *  (so purchases over the $2B wallet cap pull from both). Returns the coins taken, or null if they can't afford it. */
export function charge(store, market, uid, usd) {
  if (spendableUsd(store, market, uid) < usd - 0.005) return null;
  const taken = [];
  let left = usd;
  // 1) wallet, largest-value coin first
  const coins = Object.keys(COINS)
    .map((c) => ({ c, usd: market.usd(c, store.get(uid, c)) }))
    .sort((a, b) => b.usd - a.usd);
  for (const { c, usd: worth } of coins) {
    if (left <= 0.005) break;
    if (worth <= 0) continue;
    const units = Math.min(store.get(uid, c), Math.ceil((Math.min(worth, left) / market.prices[c]) * scale(c)));
    if (units <= 0 || !store.take(uid, c, units)) continue;
    taken.push({ c, units });
    left -= market.usd(c, units);
  }
  // 2) vault(s), largest-value coin first
  if (left > 0.005) {
    for (const v of payableVaults(store, uid)) {
      if (left <= 0.005) break;
      const vcoins = Object.entries(v.balances ?? {})
        .filter(([c, u]) => COINS[c] && u > 0)
        .map(([c, u]) => ({ c, u, usd: market.usd(c, u) }))
        .sort((a, b) => b.usd - a.usd);
      for (const { c, u, usd: worth } of vcoins) {
        if (left <= 0.005) break;
        const units = Math.min(u, Math.ceil((Math.min(worth, left) / market.prices[c]) * scale(c)));
        if (units <= 0) continue;
        v.balances[c] = u - units;
        if (v.balances[c] <= 0) delete v.balances[c];
        const spent = market.usd(c, units);
        v.netIn = Math.max(0, (v.netIn ?? 0) - spent);
        (v.log ??= []).push({ t: Date.now(), uid, kind: 'out', coin: c, units, usd: spent, pay: true });
        if (v.log.length > 100) v.log.splice(0, v.log.length - 100);
        taken.push({ c, units, vault: v.id });
        left -= spent;
      }
    }
  }
  store.dirty = true;
  return taken;
}

/**
 * Bets from the vault: when a player bets more `coin` than their wallet holds, this moves the missing `units` of
 * `coin` into their wallet from their vault(s), so the bet can go ahead. Same coin first; anything still missing is
 * paid with the vault's other coins at market price (biggest holdings first), like charge() does.
 * Returns the dollars taken from the vault, or 0 if the vault can't cover it (nothing is moved then).
 */
export function topUpFromVault(store, market, uid, coin, units) {
  if (!(units > 0) || !COINS[coin]) return 0;
  const needUsd = market.usd(coin, units);
  if (!(needUsd > 0) || vaultSpendUsd(store, market, uid) < needUsd - 0.005) return 0;
  let left = units;   // still missing, in units of `coin`
  let usdTaken = 0;
  const note = (v, c, u, usd) => {
    v.netIn = Math.max(0, (v.netIn ?? 0) - usd);
    (v.log ??= []).push({ t: Date.now(), uid, kind: 'out', coin: c, units: u, usd, bet: true });
    if (v.log.length > 100) v.log.splice(0, v.log.length - 100);
  };
  const vaults = payableVaults(store, uid);
  // 1) the same coin, straight across
  for (const v of vaults) {
    if (left <= 0) break;
    const have = v.balances?.[coin] ?? 0;
    const u = Math.min(have, left);
    if (u <= 0) continue;
    v.balances[coin] = have - u;
    if (v.balances[coin] <= 0) delete v.balances[coin];
    const usd = market.usd(coin, u);
    note(v, coin, u, usd);
    usdTaken += usd; left -= u;
  }
  // 2) whatever's still missing: its dollar value from the vault's other coins, at market price (like charge())
  let leftUsd = left > 0 ? market.usd(coin, left) : 0;
  for (const v of vaults) {
    if (leftUsd <= 0.005) break;
    const others = Object.entries(v.balances ?? {}).filter(([c, u]) => c !== coin && COINS[c] && u > 0)
      .map(([c, u]) => ({ c, u, usd: market.usd(c, u) })).sort((a, b) => b.usd - a.usd);
    for (const { c, u, usd: worth } of others) {
      if (leftUsd <= 0.005) break;
      const take = Math.min(u, Math.ceil((Math.min(worth, leftUsd) / market.prices[c]) * scale(c)));
      if (take <= 0) continue;
      v.balances[c] = u - take;
      if (v.balances[c] <= 0) delete v.balances[c];
      const usd = market.usd(c, take);
      note(v, c, take, usd);
      usdTaken += usd; leftUsd -= usd;
    }
  }
  store.add(uid, coin, units); // the vault paid for all of it (checked above)
  store.dirty = true;
  return usdTaken;
}

/** Shows Confirm / Cancel to the command's author. Resolves the button interaction, or null. */
async function confirm(ctx, embed, label) {
  const msg = await ctx.reply({
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('un_yes').setLabel(label).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('un_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    )],
  });
  return new Promise((resolve) => {
    let settled = false;
    const collector = msg.createMessageComponentCollector({ time: CONFIRM_MS });
    collector.on('collect', safeHandler('username-confirm', async (i) => {
      if (i.user.id !== ctx.user.id) return i.reply({ content: "This isn't your confirmation.", flags: MessageFlags.Ephemeral });
      if (settled) return i.deferUpdate();
      settled = true;
      collector.stop();
      if (i.customId === 'un_yes') return resolve(i);
      await i.update({ embeds: [makeEmbed({ user: ctx.user, color: COLORS.push, description: 'Cancelled. Nothing was charged.' })], components: [] });
      resolve(null);
    }));
    collector.on('end', () => {
      if (settled) return;
      settled = true;
      msg.edit({ embeds: [makeEmbed({ user: ctx.user, color: COLORS.push, description: 'Timed out. Nothing was charged.' })], components: [] }).catch(() => {});
      resolve(null);
    });
  });
}

/** "$1.2M", "$850K", "$999". Short dollar amounts for cards. */
const shortUsd = (x) => {
  const f = (v, u) => `$${(Math.round(v * 10) / 10).toLocaleString('en-US')}${u}`;
  return x >= 1e9 ? f(x / 1e9, 'B') : x >= 1e6 ? f(x / 1e6, 'M') : x >= 1e3 ? f(x / 1e3, 'K') : `$${Math.round(x)}`;
};

/** The usernames card for a player. Also used by the wallet's Usernames button. */
export const NAMES_PER_PAGE = 24; // a dropdown holds 25 options; one is kept for "Unequip"
export const namePages = (store, uid) => Math.max(1, Math.ceil(namesOf(store, uid).length / NAMES_PER_PAGE));

/** One line about a name, plain text (used in the dropdown). */
function nameStatus(store, name, v) {
  const l = listingOf(store, name);
  const day = new Date(v.t ?? Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  if (l?.type === 'auction') return l.top ? `On auction · top bid ${shortUsd(l.top.usd)}` : `On auction · min bid ${shortUsd(l.minBid)}`;
  if (l) return `For sale on !frag · ${shortUsd(l.price)}`;
  if (v.boughtUsd) return `Bought for ${shortUsd(v.boughtUsd)} · ${day}`;
  return `Claimed · ${day}`;
}

/** The short usernames card: totals and the equipped name. The names themselves are in the dropdown under it. */
export function listEmbed(store, target, page = 0) {
  const mine = namesOf(store, target.id);
  const pages = Math.max(1, Math.ceil(mine.length / NAMES_PER_PAGE));
  page = Math.max(0, Math.min(pages - 1, page));
  const claimed = claimedCount(store, target.id);
  const bought = boughtCount(store, target.id);
  const winning = leadingBids(store, target.id);
  const eq = equippedName(store, target.id);
  const owner = NO_NAME_CAP_IDS.has(target.id);
  const count = owner ? `**${mine.length}** usernames · no cap (bot owner)` : `**${mine.length}** of **${USERNAMES.maxPerUser}** usernames`;
  const capNote = !owner && mine.length >= USERNAMES.maxPerUser ? ` · ${mine.length > USERNAMES.maxPerUser ? 'over the cap (kept, but no more can be added)' : 'at the cap'}` : '';
  return makeEmbed({
    user: target,
    title: 'Usernames',
    thumbnail: iconImage('pencil'),
    color: 0x010101, // Dec 14 (owner): black, like the wallet and vault
    description: mine.length
      ? [
        `### ${eq ? `@${eq}` : 'No username equipped'}${badgeFor(target.id)}`,
        `${count}${capNote}`,
        `Claimed **${claimed}** · Bought **${bought}**${winning ? ` · ${winning} winning bid${winning === 1 ? '' : 's'}` : ''}`,
        ...(ticketsText(store, target.id) ? [`🎟️ Tickets: ${ticketsText(store, target.id)} · \`${P}username claim <name>\` uses one`] : []),
      ].join('\n')
      : `No usernames yet\n\nClaim your first with \`${P}username claim <name>\`${ticketsText(store, target.id) ? `\n🎟️ Tickets: ${ticketsText(store, target.id)} (a free claim of that length)` : ''}`,
    footer: `${pages > 1 ? `Page ${page + 1}/${pages} · ` : ''}${PRICE_TEXT} · Trade on ${P}frag`,
  });
}

/** The dropdown of names (like the wallet's coin menu). On your own card picking one equips it. */
function nameMenu(store, target, page, own, off = false) {
  const mine = namesOf(store, target.id);
  if (!mine.length) return null;
  const eq = equippedName(store, target.id);
  const onPage = mine.slice(page * NAMES_PER_PAGE, (page + 1) * NAMES_PER_PAGE);
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
    .setCustomId('un_equip').setDisabled(off)
    .setPlaceholder(own ? 'Pick a username to equip' : `${mine.length} username${mine.length === 1 ? '' : 's'}`)
    .addOptions([
      ...onPage.map(([n, v]) => ({
        label: `@${n}`.slice(0, 100),
        value: `n:${n}`,
        description: `${n === eq ? 'Equipped · ' : ''}${nameStatus(store, n, v)}`.slice(0, 100),
        default: n === eq,
      })),
      ...(own && eq ? [{ label: 'Unequip', value: 'none', description: 'Show no username' }] : []),
    ]));
}

/** Sends the usernames card with the name dropdown, and Prev/Next buttons when there are more than 24 names. */
export async function showList(ctx, target) {
  const { store } = ctx;
  const own = target.id === ctx.user.id;
  let page = 0;
  const pages = () => namePages(store, target.id);
  const rows = (off = false) => {
    const out = [];
    page = Math.max(0, Math.min(pages() - 1, page));
    const menu = nameMenu(store, target, page, own, off);
    if (menu) out.push(menu);
    if (pages() > 1) {
      out.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('un_prev').setLabel('Prev').setStyle(ButtonStyle.Secondary).setDisabled(off || page === 0),
        new ButtonBuilder().setCustomId('un_page').setLabel(`${page + 1} / ${pages()}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
        new ButtonBuilder().setCustomId('un_next').setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(off || page >= pages() - 1),
      ));
    }
    return out;
  };
  const msg = await ctx.reply({ embeds: [listEmbed(store, target, page)], components: rows(), allowedMentions: { parse: [] } });
  if (!namesOf(store, target.id).length || !msg?.createMessageComponentCollector) return msg;
  const col = msg.createMessageComponentCollector({ time: 180_000 });
  col.on('collect', safeHandler('usernames', async (i) => {
    if (i.customId === 'un_equip') {
      const v = i.values[0];
      const name = v.startsWith('n:') ? v.slice(2) : null;
      if (i.user.id !== target.id) {
        const entry = name && table(store)[name];
        return i.reply({ content: entry ? `**@${name}** · ${nameStatus(store, name, entry)}. Only <@${target.id}> can equip it.` : 'That name has changed hands.', flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      }
      if (name && table(store)[name]?.owner !== target.id) return i.reply({ content: `You don't own **@${name}** anymore.`, flags: MessageFlags.Ephemeral });
      setEquipped(store, target.id, name);
      return i.update({ embeds: [listEmbed(store, target, page)], components: rows() });
    }
    page += i.customId === 'un_next' ? 1 : -1;
    await i.update({ embeds: [listEmbed(store, target, page)], components: rows() });
  }));
  col.on('end', () => msg.edit({ components: rows(true) }).catch(() => {}));
  return msg;
}

export const usernameCommand = {
  name: 'username', aliases: ['usernames', 'names', 'handle'], category: 'wallet',
  usage: 'username [claim|release|who] [name]  ·  username gift <@user|userID> <name>  ·  username drop <name>  ·  username @user',
  get description() { return `Claim unique usernames (${NAME_PRICE_LONG === NEW_LONG ? '$10M–$300M' : '$25M–$750M'} by length, up to ${USERNAMES.maxPerUser})`; },
  get details() { return [
    `\`${P}username\` shows your usernames.`,
    `\`${P}username claim <name>\` claims a name, paid from your biggest coins first. Price by length: **${PRICE_TEXT}**. You can have up to **${USERNAMES.maxPerUser}** usernames (claimed, bought or gifted). Anyone already over keeps theirs but can't get more.`,
    `\`${P}username release <name>\` gives one up (no refund) so anyone can claim it.`,
    `\`${P}username gift @user <name>\` buys an unclaimed name for someone (same price as claiming it), or gives a name you own for free. You confirm first, and they get a DM. A user ID works instead of a mention.`,
    `\`${P}username drop <name>\` gives up one of **your own** usernames (same as release). Nobody can drop other players' usernames.`,
    `🎟️ **Username tickets** (from \`${P}packs\`): a 3-letter ticket makes your next \`${P}username claim\` of a 3-letter name **free** (once), and so on for each length (9+ tickets cover any longer name). **2-letter names are locked**: the only way to claim one is a rare 2-letter ticket, and it's used up after one claim. Your tickets show on \`${P}usernames\`.`,
    `\`${P}username equip <name>\` equips one of your names (or use the menu under \`${P}usernames\`). It shows in your wallet, on \`${P}stalk\` and on the leaderboard. \`${P}username unequip\` hides it.`,
    `\`${P}username who <name>\` shows who owns a name · \`${P}username @user\` shows someone's names.`,
    `Names are ${USERNAMES.minLen}–${USERNAMES.maxLen} characters (letters, numbers, \`_\`, \`.\`), unique across everyone, not case-sensitive.`,
  ].join('\n'); },
  async run(ctx) {
    const { store, market, user } = ctx;
    const [sub, ...rest] = ctx.args;
    const action = sub?.toLowerCase();

    if (!sub) return showList(ctx, user);

    // !username gift <@user|userID> <name> (either order): give away a name you own, same as !gift.
    if (action === 'gift' || action === 'give') {
      const userArg = rest.find(isUserArg);
      const nameArg = rest.find((a) => a !== userArg);
      if (!userArg || !nameArg) return ctx.fail(`Usage: \`${P}username gift @user <name>\` (or their user ID).`);
      const { giftCommand } = await import('./gift.js');
      // Names you own are given for free; a name nobody owns is bought for them at its claim price.
      return giftCommand.run({ ...ctx, buyNameForThem: true, args: [userArg, 'username', nameArg] });
    }

    if (isUserArg(sub)) {
      const target = await ctx.resolveUser(sub);
      if (!target) return ctx.fail("I couldn't find that user.");
      return showList(ctx, target);
    }

    if (action === 'equip' || action === 'wear') {
      const name = clean(rest[0]);
      if (!name) return showList(ctx, user);
      if (table(store)[name]?.owner !== user.id) return ctx.fail(`You don't own **@${name}**. See yours with \`${P}usernames\`.`);
      setEquipped(store, user.id, name);
      return ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.win, thumbnail: iconImage('pencil'), title: 'Username equipped', description: `**@${name}** now shows in your wallet, on \`${P}stalk\` and on the leaderboard.` })], allowedMentions: { parse: [] } });
    }
    if (action === 'unequip') {
      setEquipped(store, user.id, null);
      return ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.push, thumbnail: iconImage('pencil'), title: 'Username unequipped', description: 'No username is shown now.' })], allowedMentions: { parse: [] } });
    }

    if (action === 'who' || action === 'whois') {
      const name = clean(rest[0]);
      if (!name) return ctx.fail('Which username?');
      const entry = table(store)[name];
      return ctx.reply({
        embeds: [makeEmbed({
          color: entry ? COLORS.gold : COLORS.push,
          description: entry
            ? `${iconEmoji('pencil', '✏️')} \`${name}\` belongs to <@${entry.owner}> · claimed ${discordTime(entry.t)}`
            : `${iconEmoji('pencil', '✏️')} \`${name}\` is unclaimed. Grab it with \`${P}username claim ${name}\`.`,
        })],
        allowedMentions: { parse: [] },
      });
    }

    if (action === 'drop' && rest.some(isUserArg)) return ctx.fail(`You can only drop your own usernames: \`${P}username drop <name>\`.`);
    if (action === 'release' || action === 'unclaim' || action === 'drop') {
      const name = clean(rest[0]);
      if (!name) return ctx.fail('Which username do you want to release?');
      if (table(store)[name]?.owner !== user.id) return ctx.fail(`You don't own **${name}**.`);
      if (listingOf(store, name)) return ctx.fail(`**${name}** is listed on \`${P}frag\`. Cancel the listing first: \`${P}frag cancel ${name}\``);
      const i = await confirm(ctx, makeEmbed({
        user, color: COLORS.pending, title: 'Release username?', thumbnail: iconImage('pencil'),
        description: `Release \`${name}\`? You **won't get the ${fmtUsd(table(store)[name]?.paidUsd ?? claimPrice(name))} back** and anyone can claim it.`,
      }), 'Release');
      if (!i) return;
      if (table(store)[name]?.owner !== user.id) {
        return i.update({ embeds: [makeEmbed({ user, color: COLORS.lose, description: `You don't own **${name}** anymore.` })], components: [] });
      }
      if (listingOf(store, name)) {
        return i.update({ embeds: [makeEmbed({ user, color: COLORS.lose, description: `**${name}** is listed on \`${P}frag\`. Cancel the listing first.` })], components: [] });
      }
      delete table(store)[name];
      store.dirty = true;
      return i.update({ embeds: [makeEmbed({ user, color: COLORS.push, description: `Released \`${name}\`. You now have ${namesOf(store, user.id).length}.` })], components: [] });
    }

    // "claim <name>", or just "!username <name>" as a shortcut
    const name = clean(action === 'claim' ? rest[0] : sub);
    if (!name) return ctx.fail('Which username do you want to claim?');
    const problem = claimProblem(store, market, user.id, name);
    if (problem) return ctx.fail(problem);

    const ticket = hasTicket(store, user.id, name); // a pack ticket makes this claim free (once)
    const i = await confirm(ctx, makeEmbed({
      user, color: COLORS.pending, title: 'Claim username?', thumbnail: iconImage('pencil'),
      description: ticket
        ? [`Claim \`${name}\` for **free** with your 🎟️ **${ticketLabel(ticketKey(name.length))} ticket**?`, (name.length === 2 ? '-# 2-letter names are locked without a ticket. The ticket is used up.' : `-# Normally ${fmtUsd(claimPrice(name))}. The ticket is used up.`)].join('\n')
        : [`Claim \`${name}\` for **${fmtUsd(claimPrice(name))}**?`, "It's paid from your biggest coins first."].join('\n'),
    }), ticket ? 'Claim with ticket' : `Claim for ${fmtUsd(claimPrice(name))}`);
    if (!i) return;

    // Check again: the name, slots, wallet or ticket may have changed while the button was up.
    const late = claimProblem(store, market, user.id, name);
    if (late) return i.update({ embeds: [makeEmbed({ user, color: COLORS.lose, description: `**⚠️ ${late}**\nNothing was charged.` })], components: [] });
    let paid = [];
    const usedTicket = ticket && useTicket(store, user.id, name);
    if (!usedTicket) {
      paid = charge(store, market, user.id, claimPrice(name));
      if (!paid) return i.update({ embeds: [makeEmbed({ user, color: COLORS.lose, description: '**⚠️ Your wallet isn\'t worth enough anymore.**\nNothing was charged.' })], components: [] });
    }
    table(store)[name] = { owner: user.id, t: Date.now(), paidUsd: usedTicket ? 0 : claimPrice(name), ...(usedTicket ? { how: 'ticket' } : {}) };
    logActivity(store, { type: 'name', how: usedTicket ? 'ticket' : 'claim', user: user.id, name, usd: usedTicket ? 0 : claimPrice(name) }); // shows in !scan
    store.dirty = true;

    return i.update({
      embeds: [makeEmbed({
        user, color: COLORS.win, title: 'Username claimed!', thumbnail: iconImage('pencil'),
        description: [
          `\`${name}\` is yours.`,
          usedTicket ? `Claimed with your 🎟️ ${ticketLabel(ticketKey(name.length))} ticket${name.length === 2 ? '' : ` (normally ${fmtUsd(claimPrice(name))})`}` : `Paid ${paid.map((x) => `${coinAmount(x.units, x.c)} ${x.c}`).join(' · ')} (${fmtUsd(claimPrice(name))})`,
          `You now have ${namesOf(store, user.id).length} username${namesOf(store, user.id).length === 1 ? '' : 's'}`,
        ].join('\n'),
      })],
      components: [],
    });
  },
};

// ───────────────────────────── Gifts (!gift) ─────────────────────────────
/** Why `payer` can't gift `name` to `uid` right now, or null if they can. */
export function giftNameProblem(store, market, payer, uid, name) {
  if (VALID_2.test(name)) return LOCKED_2;
  if (!VALID.test(name)) return `Usernames are ${USERNAMES.minLen}–${USERNAMES.maxLen} characters: letters, numbers, \`_\` and \`.\` only.`;
  const owner = table(store)[name]?.owner;
  if (owner === uid) return `They already own **${name}**.`;
  if (owner) return `**${name}** is already claimed by <@${owner}>.`;
  if (listingOf(store, name)) return `**${name}** is listed on \`${P}frag\`.`;
  const cap = capProblem(store, uid, 'They');
  if (cap) return cap;
  if (spendableUsd(store, market, payer) < claimPrice(name) - 0.005) return `**${name}** costs **${fmtUsd(claimPrice(name))}** (${name.length} letters) and you have ${fmtUsd(spendableUsd(store, market, payer))} (wallet + vault).`;
  return null;
}
/** Charges `payer` and gives `name` to `uid`. Returns an error message, or null on success. */
export function giftName(store, market, payer, uid, name) {
  const problem = giftNameProblem(store, market, payer, uid, name);
  if (problem) return problem;
  if (!charge(store, market, payer, claimPrice(name))) return `A username costs **${fmtUsd(claimPrice(name))}**.`;
  table(store)[name] = { owner: uid, t: Date.now(), paidUsd: claimPrice(name), giftedBy: payer };
  logActivity(store, { type: 'name', how: 'gift', user: payer, target: uid, name, usd: claimPrice(name) }); // shows in !scan
  store.dirty = true;
  return null;
}

// Giving away a username you already own (free: it just changes owner).
export const ownsName = (store, uid, name) => table(store)[name]?.owner === uid;
export function giveOwnedNameProblem(store, payer, uid, name) {
  const entry = table(store)[name];
  if (!entry || entry.owner !== payer) return `You don't own **${name}**.`;
  if (listingOf(store, name)) return `**${name}** is listed on \`${P}frag\`. Take it off first.`;
  const cap = capProblem(store, uid, 'They');
  if (cap) return cap;
  return null;
}
export function giveOwnedName(store, payer, uid, name) {
  const problem = giveOwnedNameProblem(store, payer, uid, name);
  if (problem) return problem;
  const entry = table(store)[name];
  entry.owner = uid;
  entry.giftedBy = payer;
  entry.giftedAt = Date.now();
  store.dirty = true;
  return null;
}
/** What a name is worth for the gift card: what was paid for it. */
export const nameValue = (store, name) => table(store)[name]?.boughtUsd ?? table(store)[name]?.paidUsd ?? claimPrice(name);
