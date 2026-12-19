// !frag — buy and sell claimed usernames for play-money coins.
//
//   !frag                              the market: On auction / For sale / Recently sold, sortable, paged
//   !frag <name>                       one username: owner, price or bids, with Buy / Place bid buttons
//   !frag sell <name> <price>          list a name you own at a fixed price      (!frag sell king $2.5m)
//   !frag auction <name> <min bid> [time]  auction it, 10m–7d, default 1d       (!frag auction king 1m 3d)
//   !frag bid <name> <amount>          bid on an auction                         (!frag bid king $1.2m)
//   !frag buy <name>                   open a for-sale name so you can buy it
//   !frag cancel <name>                take your listing down any time before it sells (the top bid is refunded)
//
// Money: prices are in dollars and paid from the buyer's biggest coins first (same as claiming).
// A bid's coins are held until the auction ends; when someone outbids you, your exact coins come straight back.
// The seller gets exactly the coins the buyer paid. No fee is taken, nothing goes to any other account.
// Auctions are saved with the wallets, so they keep running (and keep holding bids) across restarts.

import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, coinAmount, discordTime, safeHandler, iconImage } from './util.js';
import { USERNAMES, table as names, clean, charge, boughtCount, claimPrice, capProblem } from './usernames.js';
import { logActivity } from './activity.js';
import { renderFragBoard } from './fragchart.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const FRAG = {
  minPriceUsd: 1,
  maxPriceUsd: 1e12,
  defaultAuctionMs: DAY,
  minAuctionMs: 10 * MIN,
  maxAuctionMs: 7 * DAY,
  minRaise: 0.05,          // each bid must beat the top bid by 5%
  antiSnipeMs: 5 * MIN,    // a bid in the last 5 minutes pushes the end back to 5 minutes from now
  perPage: 10,
  keepSales: 100,
  viewMs: 180_000,
};

// store.data.frag = { listings: { [name]: Listing }, sales: [{ name, seller, buyer, usd, t, how }] }
// Listing = { id, type: 'sale'|'auction', seller, price?, minBid?, endsAt?, top?: { bidder, usd, paid, t }, bids, channelId, t }
function market(store) {
  store.data.frag ??= {};
  store.data.frag.listings ??= {};
  store.data.frag.sales ??= [];
  return store.data.frag;
}
const listings = (store) => market(store).listings;

// ───────────── Parsing ─────────────

/** "$2.5m", "2.5m", "500k", "1,000,000", "1b" → dollars (rounded to cents), or null. */
export function parseUsd(text) {
  const t = String(text ?? '').trim().toLowerCase().replace(/[,$]/g, '').replace(/usd$/, '');
  const m = t.match(/^(\d+\.?\d*|\.\d+)(k|m|b)?$/);
  if (!m) return null;
  const usd = Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]] ?? 1) * 100) / 100;
  return usd >= FRAG.minPriceUsd && usd <= FRAG.maxPriceUsd ? usd : null;
}
function parseDuration(text) {
  const m = String(text ?? '').trim().toLowerCase().match(/^(\d+)\s*(m|min|h|hr|d|day)s?$/);
  if (!m) return null;
  return Number(m[1]) * ({ m: MIN, min: MIN, h: HOUR, hr: HOUR, d: DAY, day: DAY }[m[2]]);
}
const ceilCents = (x) => Math.ceil(x * 100 - 1e-6) / 100;
const minNextBid = (l) => (l.top ? ceilCents(l.top.usd * (1 + FRAG.minRaise)) : l.minBid);
const shownPrice = (l) => (l.type === 'sale' ? l.price : l.top?.usd ?? l.minBid);
const paidText = (paid) => paid.map((x) => `${coinAmount(x.units, x.c)} ${x.c}`).join(' · ');
const giveCoins = (store, uid, paid) => { for (const x of paid) store.add(uid, x.c, x.units); store.dirty = true; };
const left = (ms) => {
  if (ms <= 0) return 'ended';
  const mins = Math.ceil(ms / MIN); // round up to whole minutes first so it never shows "60 minutes"
  const d = Math.floor(mins / 1440); const h = Math.floor((mins % 1440) / 60); const m = mins % 60;
  return [d && `${d} day${d > 1 ? 's' : ''}`, h && `${h} hour${h > 1 ? 's' : ''}`, !d && m && `${m} minute${m > 1 ? 's' : ''}`].filter(Boolean).join(' ') || 'under a minute';
};

// ───────────── Market actions (all checks and coin moves happen together, with no awaits in between) ─────────────

function list(store, uid, name, fields, channelId) {
  if (names(store)[name]?.owner !== uid) return { error: `You don't own **${name}**. See yours with \`${P}username\`.` };
  if (listings(store)[name]) return { error: `**${name}** is already listed. Cancel it first: \`${P}frag cancel ${name}\`` };
  const l = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, seller: uid, bids: 0, top: null, channelId, t: Date.now(), ...fields };
  listings(store)[name] = l;
  store.dirty = true;
  return { listing: l };
}

function cancel(store, uid, name) {
  const l = listings(store)[name];
  if (!l) return { error: `**${name}** isn't listed.` };
  if (l.seller !== uid) return { error: 'Only the seller can cancel this listing.' };
  // Sellers can take an auction down even with bids: the top bidder gets their exact coins back.
  const refunded = l.type === 'auction' && l.top ? l.top : null;
  if (refunded) giveCoins(store, refunded.bidder, refunded.paid);
  delete listings(store)[name];
  store.dirty = true;
  return { ok: true, refunded };
}

/** Owner tool: take every username off the market (auctions and sales). Refunds any held auction bids. Returns how many listings were cleared. */
export function clearAllListings(store) {
  const L = listings(store);
  let n = 0;
  for (const name of Object.keys(L)) {
    const l = L[name];
    if (l.type === 'auction' && l.top) giveCoins(store, l.top.bidder, l.top.paid); // return the top bidder's held coins
    delete L[name];
    n++;
  }
  if (n) store.dirty = true;
  return n;
}

/** Tells the top bidder their bid came back because the seller took the auction down. */
export async function tellRefunded(client, name, top) {
  if (!top) return;
  const u = await client?.users?.fetch(top.bidder).catch(() => null);
  await u?.send({ embeds: [makeEmbed({ color: COLORS.push, title: 'Auction cancelled', description: `The seller took **@${name}** off \`${P}frag\`. Your bid of **${fmtUsd(top.usd)}** was refunded: ${paidText(top.paid)}.` })] }).catch(() => {});
}
const refundedText = (top) => (top ? ` The top bid (**${fmtUsd(top.usd)}** by <@${top.bidder}>) was refunded.` : '');

function recordSale(store, sale) {
  // Shows in !scan: the buyer paid the seller for the name.
  logActivity(store, { type: 'name', how: sale.how === 'auction' ? 'auction' : 'buy', user: sale.buyer, target: sale.seller, name: sale.name, usd: sale.usd });
  const s = market(store).sales;
  s.push({ ...sale, t: Date.now() });
  while (s.length > FRAG.keepSales) s.shift();
}

function moveName(store, name, to, usd) {
  names(store)[name] = { owner: to, t: Date.now(), paidUsd: usd, boughtUsd: usd };
}

function buy(store, mkt, uid, name, listingId) {
  const l = listings(store)[name];
  if (!l || l.type !== 'sale' || (listingId && l.id !== listingId)) return { error: `**${name}** isn't for sale anymore.` };
  if (l.seller === uid) return { error: "You can't buy your own listing." };
  const cap = capProblem(store, uid);
  if (cap) return { error: cap };
  if (names(store)[name]?.owner !== l.seller) { delete listings(store)[name]; return { error: 'That listing is no longer valid.' }; }
  const paid = charge(store, mkt, uid, l.price);
  if (!paid) return { error: `**${name}** costs **${fmtUsd(l.price)}** and your wallet isn't worth that much.` };
  giveCoins(store, l.seller, paid);
  moveName(store, name, uid, l.price);
  delete listings(store)[name];
  recordSale(store, { name, seller: l.seller, buyer: uid, usd: l.price, how: 'sale' });
  store.dirty = true;
  return { paid, listing: l };
}

function bid(store, mkt, uid, name, usd) {
  const l = listings(store)[name];
  if (!l || l.type !== 'auction') return { error: `**${name}** isn't on auction.` };
  if (Date.now() >= l.endsAt) return { error: 'This auction has ended.' };
  if (l.seller === uid) return { error: "You can't bid on your own auction." };
  if (l.top?.bidder === uid) return { error: "You're already the top bidder." };
  const cap = capProblem(store, uid); // a winning bid takes a slot
  if (cap) return { error: cap };
  const need = minNextBid(l);
  if (!(usd >= need)) return { error: `The minimum bid is **${fmtUsd(need)}**.` };
  const paid = charge(store, mkt, uid, usd);
  if (!paid) return { error: `Your wallet isn't worth **${fmtUsd(usd)}**.` };
  const outbid = l.top;
  if (outbid) giveCoins(store, outbid.bidder, outbid.paid); // previous top bidder gets their exact coins back
  l.top = { bidder: uid, usd, paid, t: Date.now() };
  l.bids++;
  if (l.endsAt - Date.now() < FRAG.antiSnipeMs) l.endsAt = Date.now() + FRAG.antiSnipeMs;
  store.dirty = true;
  return { listing: l, paid, outbid };
}

/** Ends finished auctions: winner gets the name, seller gets the coins. Returns what happened. */
export function endAuctions(store, now = Date.now()) {
  const done = [];
  for (const [name, l] of Object.entries(listings(store))) {
    if (l.type !== 'auction' || l.endsAt > now) continue;
    delete listings(store)[name];
    if (!l.top) { done.push({ name, l, sold: false }); continue; }
    if (names(store)[name]?.owner !== l.seller) { // name vanished (e.g. data wipe): give the bid back
      giveCoins(store, l.top.bidder, l.top.paid);
      done.push({ name, l, sold: false, refunded: true });
      continue;
    }
    giveCoins(store, l.seller, l.top.paid);
    moveName(store, name, l.top.bidder, l.top.usd);
    recordSale(store, { name, seller: l.seller, buyer: l.top.bidder, usd: l.top.usd, how: 'auction' });
    done.push({ name, l, sold: true });
  }
  if (done.length) store.dirty = true;
  return done;
}

/** Called every 30s from index.js. Ends auctions and announces the results where they were started. */
export async function settleFragAuctions({ store, client }) {
  for (const { name, l, sold, refunded } of endAuctions(store)) {
    const text = sold
      ? `🔨 **@${name}** sold at auction to <@${l.top.bidder}> for **${fmtUsd(l.top.usd)}** · <@${l.seller}> received ${paidText(l.top.paid)}`
      : refunded ? `🔨 The auction for **@${name}** was cancelled and the top bid was refunded.`
        : `🔨 The auction for **@${name}** ended with no bids. <@${l.seller}> keeps it.`;
    const ch = l.channelId ? await client.channels.fetch(l.channelId).catch(() => null) : null;
    await ch?.send({
      embeds: [makeEmbed({ color: sold ? COLORS.win : COLORS.push, description: text })],
      allowedMentions: { users: sold ? [l.top.bidder, l.seller] : [l.seller] },
    }).catch(() => {});
  }
}

// ───────────── Views ─────────────

const FILTERS = { auction: 'On auction', sale: 'For sale', sold: 'Recently sold' };
const FILTER_EMOJI = { auction: '🔨', sale: '💲', sold: '✅' };
const SORTS = { high: 'Price high to low', low: 'Price low to high', ending: 'Ending soon', new: 'Newest' };

/** "$1.2M", "$850K", "$999". */
const shortUsd = (x) => {
  const f = (v, u) => `$${(Math.round(v * 10) / 10).toLocaleString('en-US')}${u}`;
  return x >= 1e9 ? f(x / 1e9, 'B') : x >= 1e6 ? f(x / 1e6, 'M') : x >= 1e3 ? f(x / 1e3, 'K') : `$${Math.round(x * 100) / 100}`;
};
const ago = (t) => { const l = left(Date.now() - t); return l === 'ended' ? 'just now' : `${l} ago`; };

/** The price the board shows: the next minimum bid for auctions, the asking price for sales. */
const boardPrice = (l) => (l.type === 'auction' ? minNextBid(l) : l.price);

/** Everything shown for a filter, sorted. Each entry: { name, l } (listing) or { name, sale }. */
function entries(store, filter, sort) {
  if (filter === 'sold') {
    const s = [...market(store).sales].reverse().map((sale) => ({ name: sale.name, sale }));
    if (sort === 'high') s.sort((a, b) => b.sale.usd - a.sale.usd);
    if (sort === 'low') s.sort((a, b) => a.sale.usd - b.sale.usd);
    return s;
  }
  const rows = Object.entries(listings(store)).filter(([, l]) => l.type === filter).map(([name, l]) => ({ name, l }));
  const by = {
    high: (a, b) => boardPrice(b.l) - boardPrice(a.l),
    low: (a, b) => boardPrice(a.l) - boardPrice(b.l),
    ending: (a, b) => (a.l.endsAt ?? Infinity) - (b.l.endsAt ?? Infinity),
    new: (a, b) => b.l.t - a.l.t,
  }[sort];
  return rows.sort(by);
}

/** One line of the market list. */
function entryLine({ name, l, sale }) {
  if (sale) return `**@${name}** · sold for **${shortUsd(sale.usd)}** ${sale.how === 'auction' ? '🔨' : '💲'} · ${discordTime(sale.t)}`;
  if (l.type === 'auction') return `**@${name}** · ${l.top ? `top bid **${shortUsd(l.top.usd)}**` : `min bid **${shortUsd(l.minBid)}**`} · ends ${discordTime(l.endsAt)}`;
  return `**@${name}** · **${shortUsd(l.price)}**`;
}

/** One option of the username dropdown (looks like the wallet's coin menu). */
function entryOption({ name, l, sale }, idx, selected) {
  let description;
  let emoji;
  if (sale) {
    description = `Sold for ${shortUsd(sale.usd)} · ${ago(sale.t)}`;
    emoji = '✅';
  } else if (l.type === 'auction') {
    description = `${l.top ? `Top bid ${shortUsd(l.top.usd)} · ${l.bids} bid${l.bids === 1 ? '' : 's'}` : `Min bid ${shortUsd(l.minBid)}`} · ends in ${left(l.endsAt - Date.now())}`;
    emoji = '🔨';
  } else {
    description = `For sale · ${shortUsd(l.price)}`;
    emoji = '💲';
  }
  return { label: `@${name}`, value: `${idx}:${name}`, description: description.slice(0, 100), emoji, default: name === selected };
}

function detailEmbed(store, name) {
  const owner = names(store)[name]?.owner;
  const l = listings(store)[name];
  const lines = [];
  if (!owner) {
    lines.push('**Available.** Nobody owns this name.', `Claim it for **${fmtUsd(claimPrice(name))}** with \`${P}username claim ${name}\`.`);
  } else if (!l) {
    // the owner goes in the footer: their profile picture, then @username
    lines.push(`**@${name}** is a collectible username that`, 'belongs to');
    if (!avatars.has(owner) || !sellerNames.has(owner)) lines.push(`<@${owner}>`); // not looked up yet: plain mention
    const last = [...market(store).sales].reverse().find((s) => s.name === name);
    if (last) lines.unshift(`-# Last sold for ${fmtUsd(last.usd)} ${discordTime(last.t)}`); // above, so "belongs to" sits right over the owner
  } else if (l.type === 'sale') {
    lines.push(`💲 **For sale** by <@${l.seller}>`, `## ${fmtUsd(l.price)}`, `Listed ${discordTime(l.t)}`);
  } else {
    const ended = Date.now() >= l.endsAt;
    lines.push(
      `🔨 **On auction** by <@${l.seller}>`,
      l.top ? `## ${fmtUsd(l.top.usd)}` : `## ${fmtUsd(l.minBid)}`,
      l.top ? `Top bid by <@${l.top.bidder}> · ${l.bids} bid${l.bids === 1 ? '' : 's'}` : 'Minimum bid · no bids yet',
      ended ? '**Auction ended** · results posting soon' : `Ends in **${left(l.endsAt - Date.now())}** · ${discordTime(l.endsAt, 'f')}`,
      ended ? null : `Next bid at least **${fmtUsd(minNextBid(l))}**`,
    );
  }
  const e = makeEmbed({ title: owner && !l ? undefined : `@${name}`, color: !owner ? COLORS.win : l ? COLORS.gold : COLORS.push, description: lines.filter(Boolean).join('\n') });
  if (owner && !l && avatars.has(owner) && sellerNames.has(owner)) e.setFooter({ text: sellerNames.get(owner), iconURL: avatars.get(owner) });
  return e;
}

/** Buy / Place bid / Cancel listing buttons for a name (empty if it isn't listed). */
function actionButtons(store, name) {
  const l = listings(store)[name];
  if (!l) return [];
  const out = [];
  if (l.type === 'sale') out.push(new ButtonBuilder().setCustomId(`fd_buy:${l.id}`).setLabel(`Buy for ${shortUsd(l.price)}`).setStyle(ButtonStyle.Success));
  else if (Date.now() < l.endsAt) out.push(new ButtonBuilder().setCustomId(`fd_bid:${l.id}`).setLabel('Place bid').setStyle(ButtonStyle.Success));
  out.push(new ButtonBuilder().setCustomId(`fd_cancel:${l.id}`).setLabel('Cancel listing').setStyle(ButtonStyle.Secondary));
  return out;
}

/**
 * Handles a Buy / Place bid / Cancel listing click on `name`. Anyone can press Buy or Place bid;
 * only the seller can cancel. `refresh()` redraws the message the button was on.
 */
async function handleAction(i, ctx, name, refresh) {
  const { store, market: mkt } = ctx;
  const [action, id] = i.customId.split(':');
  const l = listings(store)[name];
  const oops = (text) => i.reply({ content: `⚠️ ${text}`, flags: MessageFlags.Ephemeral });
  if (!l || l.id !== id) { await refresh(i); return i.followUp({ content: '⚠️ This listing changed. Showing the latest.', flags: MessageFlags.Ephemeral }).catch(() => {}); }

  if (action === 'fd_cancel') {
    const r = cancel(store, i.user.id, name);
    if (r.error) return oops(r.error);
    await refresh(i);
    if (r.refunded) {
      await i.followUp({ content: `Took **@${name}** off the market.${refundedText(r.refunded)}`, allowedMentions: { parse: [] } }).catch(() => {});
      await tellRefunded(i.client, name, r.refunded);
    }
    return;
  }

  if (action === 'fd_buy') {
    // A private "are you sure" first, so nobody buys by accident.
    if (l.seller === i.user.id) return oops("You can't buy your own listing.");
    await i.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [makeEmbed({ color: COLORS.pending, description: `Buy **@${name}** for **${fmtUsd(l.price)}**? It's paid from your biggest coins first.` })],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('fd_yes').setLabel(`Buy for ${fmtUsd(l.price)}`).setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('fd_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      )],
    });
    const c = await (await i.fetchReply()).awaitMessageComponent({ time: 30_000 }).catch(() => null);
    if (!c) return i.editReply({ content: 'Timed out. Nothing was charged.', embeds: [], components: [] }).catch(() => {});
    if (c.customId === 'fd_no') return c.update({ content: 'Cancelled. Nothing was charged.', embeds: [], components: [] });
    const r = buy(store, mkt, i.user.id, name, id);
    if (r.error) return c.update({ content: `⚠️ ${r.error}`, embeds: [], components: [] });
    await c.update({ content: `✅ You bought **@${name}**. Paid ${paidText(r.paid)}`, embeds: [], components: [] });
    await refresh();
    return i.message.channel.send({
      embeds: [makeEmbed({ color: COLORS.win, description: `💲 <@${i.user.id}> bought **@${name}** from <@${r.listing.seller}> for **${fmtUsd(r.listing.price)}**` })],
      allowedMentions: { users: [r.listing.seller] },
    }).catch(() => {});
  }

  if (action === 'fd_bid') {
    const modalId = `fd_bidm_${i.id}`;
    await i.showModal(new ModalBuilder().setCustomId(modalId).setTitle(`Bid on @${name}`.slice(0, 45)).addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('Your bid in dollars')
        .setPlaceholder(`at least ${fmtUsd(minNextBid(l))} · e.g. 1.2m or $1,200,000`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20)),
    ));
    const sub = await i.awaitModalSubmit({ time: 120_000, filter: (m) => m.customId === modalId && m.user.id === i.user.id }).catch(() => null);
    if (!sub) return;
    const usd = parseUsd(sub.fields.getTextInputValue('amount'));
    if (!usd) return sub.reply({ content: '⚠️ Enter a dollar amount like `1.2m`, `$500k` or `1,200,000`.', flags: MessageFlags.Ephemeral });
    const r = bid(store, mkt, i.user.id, name, usd);
    if (r.error) return sub.reply({ content: `⚠️ ${r.error}`, flags: MessageFlags.Ephemeral });
    await sub.reply({ content: `✅ You're the top bidder on **@${name}** at **${fmtUsd(usd)}**. Paid ${paidText(r.paid)} (held until the auction ends; returned if you're outbid).`, flags: MessageFlags.Ephemeral });
    await refresh();
    return announceBid(i.message.channel, name, r);
  }
}


// ───────────── Board picture (Fragment-style table) ─────────────

const BOARD_TITLE = { auction: 'Top Auctions', sale: 'For Sale', sold: 'Recently Sold' };
const BOARD_COLS = {
  auction: ['Username', 'Minimum bid', 'Auction ends in'],
  sale: ['Username', 'Price', 'Listed'],
  sold: ['Username', 'Sold for', 'Sold'],
};
/** "2 days 11 hours 7 minutes" (every part, like Fragment). */
const longLeft = (ms) => {
  if (ms <= 0) return 'ending now';
  const mins = Math.ceil(ms / MIN);
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  return [d && `${d} day${d > 1 ? 's' : ''}`, h && `${h} hour${h > 1 ? 's' : ''}`, m && `${m} minute${m > 1 ? 's' : ''}`].filter(Boolean).join(' ') || 'under a minute';
};
/** "11 Dec 2026 at 08:27" (US Eastern time). */
const longDate = (t) => {
  const d = new Date(t);
  const day = d.toLocaleDateString('en-GB', { timeZone: 'America/New_York', day: 'numeric', month: 'short', year: 'numeric' });
  const time = d.toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day} at ${time}`;
};
/** "$104,999" (cents only under $100). */
const fullUsd = (x) => (x >= 100 ? `$${Math.round(x).toLocaleString('en-US')}` : fmtUsd(x));
/** "~ 0.0412 BTC", like Fragment's "~ $77,726" line. */
const inBtc = (mkt, usd) => {
  const p = mkt?.prices?.BTC;
  if (!p) return null;
  const btc = usd / p;
  return `~ ${btc >= 100 ? Math.round(btc).toLocaleString('en-US') : btc >= 1 ? btc.toFixed(2) : btc.toPrecision(3)} BTC`;
};

// Seller usernames for the blue line under each name (Discord username, looked up once and kept).
const sellerNames = new Map();
const sellerOf = (l, sale) => (sale ? sale.seller : l?.seller);
const sellerLabel = (id) => (id ? sellerNames.get(id) ?? 'seller' : 'seller');
/** Looks up the Discord usernames of every seller on this page that isn't known yet. */
async function loadSellers(client, shown) {
  const ids = [...new Set(shown.map(({ l, sale }) => sellerOf(l, sale)).filter((id) => id && !sellerNames.has(id)))];
  await Promise.all(ids.map(async (id) => {
    const u = client?.users?.cache.get(id) ?? await client?.users?.fetch(id).catch(() => null);
    sellerNames.set(id, u ? `@${u.username}` : 'unknown seller');
    if (u) avatars.set(id, u.displayAvatarURL({ extension: 'png', size: 64 }));
  }));
  return ids.length > 0;
}
const avatars = new Map(); // user id -> profile picture URL (for the owner line on a username's page)
/** Looks up one player's username and profile picture (kept for next time). */
async function loadUser(client, id) {
  if (!id || avatars.has(id)) return;
  const u = client?.users?.cache.get(id) ?? await client?.users?.fetch(id).catch(() => null);
  if (u) { sellerNames.set(id, `@${u.username}`); avatars.set(id, u.displayAvatarURL({ extension: 'png', size: 64 })); }
}

/** A listing is a resale when the seller didn't claim the name from the bot themselves: they bought it on
 *  !frag, got it in a !trade, or were given it by another player. */
const isResale = (store, name) => { const e = names(store)[name]; return Boolean(e && (e.boughtUsd != null || e.tradedFrom || e.giftedAt)); };

function boardPicture(store, mkt, filter, sort, shown, page, pages) {
  const rows = shown.map(({ name, l, sale }) => {
    const base = { name, sub: sellerLabel(sellerOf(l, sale)), tag: !sale && isResale(store, name) ? 'Resale' : undefined };
    if (sale) return { ...base, price: fullUsd(sale.usd), priceSub: inBtc(mkt, sale.usd), time: `${longLeft(Date.now() - sale.t)} ago`, timeSub: longDate(sale.t) };
    if (l.type === 'auction') {
      const usd = minNextBid(l);
      const bids = l.bids ? `${l.bids} bid${l.bids === 1 ? '' : 's'}` : null;
      return { ...base, price: fullUsd(usd), priceSub: [inBtc(mkt, usd), bids].filter(Boolean).join(' · '), time: longLeft(l.endsAt - Date.now()), timeSub: longDate(l.endsAt) };
    }
    return { ...base, price: fullUsd(l.price), priceSub: inBtc(mkt, l.price), time: `${longLeft(Date.now() - l.t)} ago`, timeSub: longDate(l.t) };
  });
  const png = renderFragBoard({
    title: BOARD_TITLE[filter], filterLabel: FILTERS[filter], sortLabel: SORTS[sort], columns: BOARD_COLS[filter], rows,
    empty: filter === 'sold' ? 'Nothing sold yet.' : `Nothing ${filter === 'auction' ? 'on auction' : 'for sale'} right now.`,
    footer: pages > 1 ? `Page ${page + 1} of ${pages}` : undefined,
  });
  return png ? new AttachmentBuilder(png, { name: 'frag.png' }) : null;
}

/** The market: filter dropdown, username dropdown, sort dropdown, pages. Picking a username opens it in place. */
async function openBoard(ctx, filter = 'auction') {
  const { store, user } = ctx;
  let sort = 'high';
  let page = 0;
  let selected = null; // username being viewed, or null for the list

  const render = () => {
    const all = entries(store, filter, sort);
    const pages = Math.max(1, Math.ceil(all.length / FRAG.perPage));
    page = Math.min(page, pages - 1);
    const shown = all.slice(page * FRAG.perPage, (page + 1) * FRAG.perPage);

    const namesMenu = shown.length ? [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('fr_name').setPlaceholder('Select a username')
        .addOptions(shown.map((e, n) => entryOption(e, page * FRAG.perPage + n, selected))),
    )] : [];

    if (selected) {
      const buttons = [...actionButtons(store, selected), new ButtonBuilder().setCustomId('fr_back').setLabel('Back to market').setStyle(ButtonStyle.Secondary)];
      return {
        embeds: [detailEmbed(store, selected)],
        components: [...namesMenu, new ActionRowBuilder().addComponents(buttons)],
        files: [], attachments: [],
        allowedMentions: { parse: [] },
      };
    }

    const pic = boardPicture(store, ctx.market, filter, sort, shown, page, pages);
    const embed = pic ? makeEmbed({
      color: 0x0b0b0c,
      description: `\`${P}frag sell <name> <price>\` · \`${P}frag auction <name> <min bid> [1d]\``,
      footer: 'Pick a username below to buy or bid · play-money coins only',
    }).setImage('attachment://frag.png') : makeEmbed({
      title: 'Buy and Sell Usernames',
      thumbnail: iconImage('pencil'),
      color: COLORS.info,
      description: [
        `**${FILTERS[filter]}** · ${SORTS[sort]}`,
        '',
        shown.map(entryLine).join('\n') || (filter === 'sold' ? '*Nothing sold yet.*' : `*Nothing ${filter === 'auction' ? 'on auction' : 'for sale'} right now.*`),
        '',
        `\`${P}frag sell <name> <price>\` · \`${P}frag auction <name> <min bid> [1d]\``,
      ].join('\n'),
      footer: `Page ${page + 1}/${pages} · pick a username below to buy or bid · play-money coins only`,
    });
    return {
      embeds: [embed],
      files: pic ? [pic] : [], attachments: [],
      allowedMentions: { parse: [] },
      components: [
        new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('fr_filter').addOptions(
          Object.entries(FILTERS).map(([v, label]) => ({
            label, value: v, emoji: FILTER_EMOJI[v], default: v === filter,
            description: v === 'sold' ? `${market(store).sales.length} sold` : `${entries(store, v, 'high').length} listed`,
          })),
        )),
        ...namesMenu,
        new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('fr_sort').addOptions(
          Object.entries(SORTS).filter(([v]) => filter === 'auction' || v !== 'ending').map(([v, label]) => ({ label, value: v, default: v === sort })),
        )),
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('fr_prev').setLabel('◀').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
          new ButtonBuilder().setCustomId('fr_next').setLabel('▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages - 1),
          new ButtonBuilder().setCustomId('fr_refresh').setLabel('Refresh').setStyle(ButtonStyle.Secondary),
        ),
      ],
    };
  };

  // Look up every seller's username first (all tabs), so the board shows them straight away.
  const preload = () => loadSellers(ctx.client, Object.keys(FILTERS).flatMap((f) => entries(store, f, 'high'))).catch(() => false);
  await preload();
  const msg = await ctx.reply(render());
  const refresh = (i) => (i && !i.replied && !i.deferred ? i.update(render()) : msg.edit(render())).catch(() => {});
  const collector = msg.createMessageComponentCollector({ time: FRAG.viewMs });
  collector.on('collect', safeHandler('frag-board', async (i) => {
    collector.resetTimer();
    if (i.customId.startsWith('fd_')) return handleAction(i, ctx, selected, refresh); // anyone can buy / bid
    if (sellerNames.size < 500) await preload(); // new sellers since the board opened
    if (i.user.id !== user.id) return i.reply({ content: `Open your own with \`${P}frag\`.`, flags: MessageFlags.Ephemeral });
    if (i.customId === 'fr_name') selected = i.values[0].split(':').slice(1).join(':');
    if (i.customId === 'fr_back') selected = null;
    if (i.customId === 'fr_filter') { filter = i.values[0]; page = 0; selected = null; if (filter !== 'auction' && sort === 'ending') sort = 'high'; }
    if (i.customId === 'fr_sort') { sort = i.values[0]; page = 0; }
    if (i.customId === 'fr_prev') page = Math.max(0, page - 1);
    if (i.customId === 'fr_next') page++;
    return i.update(render());
  }));
  collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));
}

/** One username on its own (!frag <name>), with Buy / Place bid / Cancel listing buttons. */
async function openDetail(ctx, name) {
  const { store } = ctx;
  if (!new RegExp(`^[a-z0-9_.]{2,${USERNAMES.maxLen}}$`).test(name)) { // 2-letter names (from tickets) can be traded too
    return ctx.fail(`Usernames are ${USERNAMES.minLen}–${USERNAMES.maxLen} characters: letters, numbers, \`_\` and \`.\`.`);
  }
  await loadUser(ctx.client, names(store)[name]?.owner); // owner's profile picture for the page
  const view = () => {
    const buttons = actionButtons(store, name);
    return { embeds: [detailEmbed(store, name)], components: buttons.length ? [new ActionRowBuilder().addComponents(buttons)] : [], allowedMentions: { parse: [] } };
  };
  const msg = await ctx.reply(view());
  if (!listings(store)[name]) return;
  const refresh = (i) => (i && !i.replied && !i.deferred ? i.update(view()) : msg.edit(view())).catch(() => {});
  const collector = msg.createMessageComponentCollector({ time: FRAG.viewMs });
  collector.on('collect', safeHandler('frag-detail', (i) => handleAction(i, ctx, name, refresh)));
  collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));
}

function announceBid(channel, name, r) {
  const l = r.listing;
  return channel.send({
    embeds: [makeEmbed({
      color: COLORS.gold,
      description: [
        `🔨 <@${l.top.bidder}> bid **${fmtUsd(l.top.usd)}** on **@${name}** · ends ${discordTime(l.endsAt)}`,
        r.outbid ? `<@${r.outbid.bidder}> you were outbid. Your ${fmtUsd(r.outbid.usd)} was returned.` : null,
      ].filter(Boolean).join('\n'),
    })],
    allowedMentions: { users: r.outbid ? [r.outbid.bidder] : [] },
  }).catch(() => {});
}

// ───────────── Command ─────────────

export const fragCommand = {
  name: 'frag', aliases: ['fragment'], category: 'wallet',
  usage: 'frag [name]  ·  frag sell|auction|bid|buy|cancel <name> …',
  description: 'Buy and sell usernames: fixed-price listings and auctions',
  get details() { return [
    `\`${P}frag\` opens the market: on auction, for sale, recently sold.`,
    `\`${P}frag <name>\` shows one name with **Buy** / **Place bid** buttons.`,
    `\`${P}frag sell <name> <price>\` lists a name you own, e.g. \`${P}frag sell king $2.5m\`.`,
    `\`${P}frag auction <name> <min bid> [time]\` auctions it for 10m–7d (default 1d), e.g. \`${P}frag auction king 1m 3d\`.`,
    `\`${P}frag bid <name> <amount>\` bids at least ${FRAG.minRaise * 100}% over the top bid. Your coins are held, and come straight back if you're outbid. Bids in the last 5 minutes extend the auction to 5 minutes.`,
    `\`${P}frag cancel <name>\` takes your listing down any time before it sells. If an auction has bids, the top bidder gets their coins back.`,
    `Prices are paid from your biggest coins first. The seller gets the coins; there's no fee. You can have up to ${USERNAMES.maxPerUser} usernames; auctions you're winning count toward that.`,
  ].join('\n'); },
  async run(ctx) {
    const { store, market: mkt, user } = ctx;
    const [sub, nameArg, ...rest] = ctx.args;
    const action = sub?.toLowerCase();
    const channelId = ctx.message?.channelId ?? ctx.message?.channel?.id ?? null;

    if (!sub || ['auctions', 'market', 'board'].includes(action)) return openBoard(ctx, 'auction');
    if (['sale', 'forsale', 'listings'].includes(action)) return openBoard(ctx, 'sale');
    if (action === 'sold') return openBoard(ctx, 'sold');

    if (['sell', 'list', 'auction', 'bid', 'buy', 'cancel', 'unlist'].includes(action)) {
      const name = clean(nameArg);
      if (!name) return ctx.fail(`Which username? \`${P}${ctx.command?.usage ?? 'frag'}\``);

      if (action === 'sell' || action === 'list') {
        const price = parseUsd(rest[0]);
        if (!price) return ctx.fail(`Set a price like \`$2.5m\`, \`500k\` or \`1,000,000\`: \`${P}frag sell ${name} 2.5m\``);
        const r = list(store, user.id, name, { type: 'sale', price }, channelId);
        if (r.error) return ctx.fail(r.error);
        return openDetail(ctx, name);
      }

      if (action === 'auction') {
        const minBid = parseUsd(rest[0]);
        if (!minBid) return ctx.fail(`Set a minimum bid like \`1m\` or \`$500k\`: \`${P}frag auction ${name} 1m 1d\``);
        const ms = rest[1] ? parseDuration(rest[1]) : FRAG.defaultAuctionMs;
        if (!ms || ms < FRAG.minAuctionMs || ms > FRAG.maxAuctionMs) return ctx.fail('Auctions run from `10m` to `7d`, e.g. `30m`, `12h`, `3d`.');
        const r = list(store, user.id, name, { type: 'auction', minBid, endsAt: Date.now() + ms }, channelId);
        if (r.error) return ctx.fail(r.error);
        return openDetail(ctx, name);
      }

      if (action === 'bid') {
        const usd = parseUsd(rest[0]);
        if (!usd) return ctx.fail(`How much? \`${P}frag bid ${name} 1.2m\``);
        const r = bid(store, mkt, user.id, name, usd);
        if (r.error) return ctx.fail(r.error);
        await ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.win, description: `✅ You're the top bidder on **@${name}** at **${fmtUsd(usd)}**.\nPaid ${paidText(r.paid)} · held until the auction ends, returned if you're outbid.` })] });
        if (r.outbid) await announceBid(ctx.message.channel, name, r);
        return;
      }

      if (action === 'cancel' || action === 'unlist') {
        const r = cancel(store, user.id, name);
        if (r.error) return ctx.fail(r.error);
        await ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.push, description: `Took **@${name}** off the market. It's still yours.${refundedText(r.refunded)}` })], allowedMentions: { parse: [] } });
        return tellRefunded(ctx.client ?? ctx.message?.client, name, r.refunded);
      }

      return openDetail(ctx, name); // buy → show it with the Buy button
    }

    return openDetail(ctx, clean(sub));
  },
};

// Exposed for tests.
export const _frag = { list, cancel, buy, bid, endAuctions, listings, market };
