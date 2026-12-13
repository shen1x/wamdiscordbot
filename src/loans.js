// Loans, run by players with the 🏛️ Bank Clerk job (see jobs.js).
//
// A player asks for a loan with !loan → Request loan: how much, for how many days, and why. Every Bank Clerk gets a
// DM with the request, the player's wallet and their loan history, and three buttons:
//   Approve  → the clerk sets the amount, their own interest %, the days to repay and a note. The player gets the
//              offer in DMs and presses Accept (the money is paid as USDT) or Decline.
//   Deny     → with a reason, DMed to the player.
//   Message  → talk to the player through the bot (the player answers with Reply in their DMs).
// The first clerk to answer takes the request; the other clerks' DMs update to show who took it.
// One clerk per player: the clerk who takes a player's first request becomes THEIR clerk (data.loanClerks[uid]).
// Their later requests only go to that clerk, and no other clerk can handle them. If that clerk loses the job, the
// player is free again and the next request goes to every clerk.
// Deposits: a clerk can ask the player to deposit coins with the bank as collateral (Request deposit). The bank holds
// it on the loan and gives it back when the loan is paid off, denied, declined or cancelled; an overdue loan is paid
// from the deposit first. (Callers, a criminal job in callers.js, send DMs that look exactly the same.)
// Vault ID: the loan is paid into the player's vault, so to approve a loan the clerk must type the player's vault ID.
// Clerks get it by asking (Ask for vault ID → the player gets a button to send it). The bot checks the vault belongs
// to the player. Callers have the same button, so players should be careful who they give their vault ID to.
// Double approval: when a clerk approves, the offer first goes to the hiring manager (JOB_BOSS) in DMs with Approve /
// Reject. Only after their OK is the offer sent to the player. Rejected → the loan is denied (player and clerk told).
// Clerk pay (jobs.js) only counts hours in which the clerk completed a loan (an offer the player accepted).
//
// Paying back: !loan pay <amount|all> or the Pay button. The clerk who gave the loan earns CLERK_CUT of the interest
// as it's paid. Overdue loans are collected automatically from the player's wallet every minute until paid, and a
// player with an open or unpaid loan can't take another one.
//
//   !loan                your loan (or Request loan)
//   !loan pay 100m       pay part of it back (or "all")
//   !loans               Bank Clerks / owner: every request and loan, money lent and owed
//
// Saved in data.json: data.loans[id] = { id, uid, ask, days, reason, t, status, clerk, offer, principal, owed, paid,
// due, dms, msgs }. Every button is handled globally (handleLoanButton in index.js), so it works after a restart.

import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { PREFIX as P, OWNER_IDS } from './config.js';
import { COLORS, makeEmbed, discordTime, fmtUsd, scale, badgesOf } from './util.js';
import { charge, walletUsd } from './usernames.js';
import { JOB_BOSS } from './jobs.js';
import { phoneFor } from './phones.js';

export const LOAN = {
  min: 1_000_000,
  max: 700_000_000,      // biggest loan a player can ask for / a clerk can give
  maxDays: 3,            // loans last 1 to 3 days
  maxRate: 200,          // interest % a clerk can charge
  CLERK_CUT: 0.10,       // the clerk earns 10% of the interest when it's paid
};
export const BANK_POOL_START = 250_000_000_000; // the bank's lending pool: every loan comes out of it, repayments go back in
export const bankPool = (store) => { if (store.data.bankPool == null) store.data.bankPool = BANK_POOL_START; return store.data.bankPool; };
const addBankPool = (store, usd) => { store.data.bankPool = (store.data.bankPool ?? BANK_POOL_START) + usd; store.dirty = true; };
const OPEN = new Set(['pending', 'review', 'offered', 'active', 'overdue']);
const BLACK = 0x010101;
const CLERK = 0x2f6fde;

const loans = (store) => (store.data.loans ??= {});
const newId = (store) => { let id; do id = crypto.randomBytes(3).toString('hex'); while (loans(store)[id]); return id; };
export const openLoanOf = (store, uid) => Object.values(loans(store)).find((l) => l.uid === uid && OPEN.has(l.status)) ?? null;
const isClerk = (store, uid) => store.peek?.(uid)?.job?.id === 'clerk' || uid === JOB_BOSS;
// ───────────── Shared with callers.js (the DMs must look the same) ─────────────
export const CLERK_COLOR = 0x2f6fde;
const phoneTag = (e, phone) => (phone ? e.setFooter({ text: `📞 ${phone}` }) : e);
const isBotsChannel = (ch) => /^[\u318D\u30FB\u00B7\u2022\u2219\u22C5\uFF65]bots$/u.test((ch?.name ?? '').trim().toLowerCase());
/** Pings the player in the #・bots channel so they know a bank call is waiting in their DMs. */
export async function pingCallAlert(client, targetId) {
  try {
    for (const guild of client?.guilds?.cache?.values?.() ?? []) {
      const member = guild.members.cache.get(targetId) ?? await guild.members.fetch(targetId).catch(() => null);
      if (!member) continue;
      const ch = guild.channels.cache.find((c) => c.isTextBased?.() && isBotsChannel(c));
      if (!ch) continue;
      await ch.send({ content: `<@${targetId}> you are being called by the **bank** open your DMs.`, allowedMentions: { users: [targetId] } }).catch(() => {});
      return true;
    }
  } catch { /* ignore */ }
  return false;
}
export const bankSaysEmbed = (name, loanId, text, phone = null, subject = null) => phoneTag(makeEmbed({ color: CLERK_COLOR, title: `🏛️ Bank Clerk · ${subject || `loan ${loanId}`}`, description: `**${name}** (Bank Clerk) says:\n>>> ${text}` }), phone);
export const bankDepositEmbed = (name, loanId, amount, note, phone = null, subject = null) => phoneTag(makeEmbed({ color: CLERK_COLOR, title: `🏛️ Deposit request · ${subject || `loan ${loanId}`}`, description: [
  `**${name}** (Bank Clerk) asks you to deposit **${fmtUsd(amount)}** with the bank.`,
  note ? `>>> ${note}` : null,
  '',
  '-# Deposits are held by the bank as collateral and returned when your loan is paid back.',
].filter((x) => x != null).join('\n') }), phone);
export const bankReplyEmbed = (who, loanId, text) => makeEmbed({ color: CLERK_COLOR, title: `💬 Reply · loan ${loanId}`, thumbnail: who.displayAvatarURL?.({ size: 128 }), description: `**${who.globalName ?? who.username}** (<@${who.id}>) says:\n>>> ${text}` });
export const depositButtons = (prefix, id, amount) => new ActionRowBuilder().addComponents(
  btn(`${prefix}:dep:${id}`, `Deposit ${fmtUsd(amount).replace('.00', '')}`, ButtonStyle.Success, '🏦'),
  btn(`${prefix}:reply:${id}`, 'Reply', ButtonStyle.Secondary, '💬'),
);
export const bankVaultAskEmbed = (name, loanId, note, phone = null, subject = null) => phoneTag(makeEmbed({ color: CLERK_COLOR, title: `🏛️ Vault ID needed · ${subject || `loan ${loanId}`}`, description: [
  `**${name}** (Bank Clerk) needs your **vault ID** to pay the loan into your vault.`,
  note ? `>>> ${note}` : null,
  '',
  '-# Only your vault ID. The bank never asks for your vault password.',
].filter((x) => x != null).join('\n') }), phone);
export const vaultIdButtons = (prefix, id) => new ActionRowBuilder().addComponents(
  btn(`${prefix}:vid:${id}`, 'Send vault ID', ButtonStyle.Success, '🔑'),
  btn(`${prefix}:reply:${id}`, 'Reply', ButtonStyle.Secondary, '💬'),
);
export const askVaultIdModal = (i, loanId) => ask(i, `Vault ID · loan ${loanId}`, [['vid', 'Your vault ID', { max: 12, placeholder: 'e.g. a7f2c9' }]]);
export const cleanVaultId = (t) => String(t ?? '').trim().replace(/^#/, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
export const vaultIdGotEmbed = (who, loanId, vid) => makeEmbed({ color: CLERK_COLOR, title: `🔑 Vault ID · loan ${loanId}`, description: `**${who.globalName ?? who.username}** (<@${who.id}>) sent their vault ID: **\`${vid || '(empty)'}\`**` });
/** The player's own usable vault with this ID (any letter case), or null. */
function playerVault(store, uid, text) {
  const id = cleanVaultId(text).toLowerCase();
  const v = id && Object.values(store.data.vaults ?? {}).find((x) => x.id.toLowerCase() === id);
  return v && v.owner === uid && !v.frozen && !v.pendingTransfer ? v : null;
}
export const replyButton = (prefix, id) => new ActionRowBuilder().addComponents(btn(`${prefix}:reply:${id}`, 'Reply', ButtonStyle.Secondary, '💬'));
/** Messages sent through the bank DMs stay about play money: no links and nothing asking for real accounts or info. */
const BLOCKED = [/https?:\/\//i, /www\./i, /discord\.gg/i, /\b[a-z0-9-]+\.(com|net|org|gg|io|xyz|ru|co|me|link|app|site|online)\b/i, /pass\s*word|passcode|\btoken\b|log\s*in|login|sign\s*in|e-?mail|phone|address|\bssn\b|social security|credit card|card number|bank account|paypal|cash\s*app|venmo|zelle|gift\s*card|\bnitro\b|\birl\b|real money|robux|crypto wallet|seed phrase|2fa|qr code|verify your account/i];
export const blockedText = (text) => (BLOCKED.some((re) => re.test(String(text ?? ''))) ? "⚠️ Bank messages can't have links or ask for passwords, logins, emails, phone numbers, real money, gift cards or other real-world info. Keep it about the game." : null);
export const getMoney = (t) => parseMoney(t);
export { ask as askModal, answer as answerEphemeral, dm as dmUser };

/** Case IDs: when a clerk starts chatting with a player about a loan, the loan gets a 5-character case ID like
 *  #b25t2 (letters and numbers, at least one of each). Only the clerk sees it. */
function newCaseId(store) {
  const used = new Set(Object.values(loans(store)).map((x) => x.caseId).filter(Boolean));
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id;
  do id = Array.from(crypto.randomBytes(5), (b) => chars[b % chars.length]).join('');
  while (used.has(id) || !/[a-z]/.test(id) || !/\d/.test(id));
  return id;
}
/** Gives the loan a case ID the first time a clerk starts a chat. Returns a line for the clerk if it's new. */
function openCase(store, l) {
  if (l.caseId) return '';
  l.caseId = newCaseId(store); store.dirty = true;
  return `\n📁 Case **#${l.caseId}** opened for this player.`;
}
const caseTag = (l) => (l.caseId ? ` · case #${l.caseId}` : '');

const clerkMap = (store) => (store.data.loanClerks ??= {});
/** The player's own clerk, if they still have the job (else the player is free again). */
export function clerkOf(store, uid) {
  const c = clerkMap(store)[uid];
  if (c && !isClerk(store, c)) { delete clerkMap(store)[uid]; store.dirty = true; return null; }
  return c ?? null;
}
const left = (l) => Math.max(0, Math.round(((l.owed ?? 0) - (l.paid ?? 0)) * 100) / 100);
function parseMoney(text) {
  const m = String(text ?? '').trim().toLowerCase().replace(/[,$\s]/g, '').match(/^(\d+\.?\d*|\.\d+)(k|m|b|t)?$/);
  return m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2]] ?? 1) * 100) / 100 : null;
}
function payUsd(store, market, uid, usd) {
  const units = Math.round((usd / (market.prices.USDT || 1)) * scale('USDT'));
  if (units > 0) store.add(uid, 'USDT', units);
}
const nameOf = (u) => u?.globalName ?? u?.username ?? 'Someone';
const btn = (id, label, style, emoji) => { const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style); if (emoji) b.setEmoji(emoji); return b; };
function modal(id, title, inputs) {
  const m = new ModalBuilder().setCustomId(id).setTitle(title.slice(0, 45));
  for (const [cid, label, o = {}] of inputs) {
    const t = new TextInputBuilder().setCustomId(cid).setLabel(label.slice(0, 45)).setStyle(o.long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(o.required ?? true).setMaxLength(o.max ?? 100);
    if (o.placeholder) t.setPlaceholder(o.placeholder.slice(0, 100));
    if (o.value) t.setValue(String(o.value).slice(0, o.max ?? 100));
    m.addComponents(new ActionRowBuilder().addComponents(t));
  }
  return m;
}
async function ask(i, title, inputs) {
  const id = `loanm_${i.id}`;
  await i.showModal(modal(id, title, inputs));
  return i.awaitModalSubmit({ time: 300_000, filter: (m) => m.customId === id && m.user.id === i.user.id }).catch(() => null);
}
const answer = (sub, content) => (sub.replied || sub.deferred ? sub.followUp.bind(sub) : sub.reply.bind(sub))({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
const dm = (client, uid, payload) => client.users.fetch(uid).then((u) => u.send({ allowedMentions: { parse: [] }, ...payload })).catch(() => null);
const bankerIds = (store) => Object.entries(store.data.users ?? {}).filter(([, u]) => u?.job?.id === 'banker').map(([uid]) => uid);
function tellLoanBankers(client, store, payload) { const ids = bankerIds(store); for (const uid of ids) dm(client, uid, payload); return ids.length; }
const isBankerUid = (store, uid) => store.peek(uid)?.job?.id === 'banker' || uid === JOB_BOSS;

function history(store, uid) {
  const mine = Object.values(loans(store)).filter((l) => l.uid === uid && l.principal);
  const paid = mine.filter((l) => l.status === 'paid').length;
  const late = mine.filter((l) => l.wasLate).length;
  return mine.length ? `${mine.length} loan${mine.length === 1 ? '' : 's'} · ${paid} paid back${late ? ` · ⚠️ ${late} paid late or overdue` : ''}` : 'No loans before';
}

// ───────────── What clerks see ─────────────

function requestEmbed(store, market, l, player, note = null) {
  const status = {
    pending: l.clerk ? `💬 Taken by <@${l.clerk}> · talking with the player` : '🕓 **Waiting for a clerk**',
    review: `🧐 Approved by <@${l.clerk}> · waiting for a banker's OK`,
    offered: `📨 Offer sent by <@${l.clerk}> · waiting for the player`,
    active: `✅ Loan taken · handled by <@${l.clerk}>`,
    overdue: `⏰ Overdue · handled by <@${l.clerk}>`,
    paid: '💚 Paid back',
    denied: `❌ Denied by <@${l.deniedBy ?? l.clerk}>${l.denyWhy ? `: ${l.denyWhy}` : ''}`,
    declined: '🚫 The player declined the offer',
    cancelled: '🗑️ Cancelled by the player',
  }[l.status] ?? l.status;
  return makeEmbed({
    color: l.status === 'pending' ? CLERK : BLACK, title: `🏛️ Loan request · ${l.id}${caseTag(l)}`, thumbnail: player?.displayAvatarURL?.({ size: 128 }),
    description: [
      note,
      `**${nameOf(player)}** (<@${l.uid}>)${badgesOf(l.uid) ? ` ${badgesOf(l.uid)}` : ''} wants **${fmtUsd(l.ask)}** for **${l.days} day${l.days === 1 ? '' : 's'}**.`,
      '',
      `**Why:** ${l.reason}`,
      '',
      `Wallet: **${fmtUsd(walletUsd(store, market, l.uid))}** · ${history(store, l.uid)}`,
      l.offer ? `Offer: ${fmtUsd(l.offer.amount)} at **${l.offer.rate}%** interest → pays back ${fmtUsd(l.offer.amount * (1 + l.offer.rate / 100))} in ${l.offer.days} day${l.offer.days === 1 ? '' : 's'}` : null,
      '',
      status,
      `-# Asked ${discordTime(l.t, 'R')}`,
    ].filter((x) => x != null).join('\n'),
  });
}
const clerkRow = (l) => new ActionRowBuilder().addComponents(
  btn(`loan:approve:${l.id}`, 'Approve', ButtonStyle.Success, '✅'),
  btn(`loan:deny:${l.id}`, 'Deny', ButtonStyle.Danger, '✖️'),
  btn(`loan:msg:${l.id}`, 'Message player', ButtonStyle.Secondary, '💬'),
  btn(`loan:askdep:${l.id}`, 'Request deposit', ButtonStyle.Secondary, '🏦'),
  btn(`loan:askvid:${l.id}`, 'Ask for vault ID', ButtonStyle.Secondary, '🔑'),
);
const clerkChatRow = (l) => new ActionRowBuilder().addComponents(btn(`loan:msg:${l.id}`, 'Message player', ButtonStyle.Secondary, '💬'), btn(`loan:askdep:${l.id}`, 'Request deposit', ButtonStyle.Secondary, '🏦'), btn(`loan:askvid:${l.id}`, 'Ask for vault ID', ButtonStyle.Secondary, '🔑'));

/** Sends the request to every Bank Clerk (and the hiring manager) and remembers the DMs so they can be updated. */
async function tellClerks(client, store, market, l) {
  const player = await client.users.fetch(l.uid).catch(() => null);
  const own = clerkOf(store, l.uid);
  // Requests go to Bank Clerks only. The owner is no longer DMed loan requests (they see them in !loans and get a
  // single DM only when a loan is accepted).
  const to = new Set(own ? [own] : Object.entries(store.data.users ?? {}).filter(([, u]) => u?.job?.id === 'clerk').map(([uid]) => uid));
  to.delete(l.uid); // a clerk never gets their own request
  l.dms = [];
  for (const uid of to) {
    const m = await dm(client, uid, { embeds: [requestEmbed(store, market, l, player)], components: [clerkRow(l)] });
    if (m) l.dms.push({ c: m.channelId, m: m.id });
  }
  store.dirty = true;
  return l.dms.length;
}
/** Updates every clerk's DM about this loan (after someone took it, or it changed). */
async function refreshClerks(client, store, market, l) {
  const player = await client.users.fetch(l.uid).catch(() => null);
  const live = l.status === 'pending';
  const chat = ['review', 'offered', 'active', 'overdue'].includes(l.status);
  for (const d of l.dms ?? []) {
    const ch = await client.channels.fetch(d.c).catch(() => null);
    ch?.messages?.edit(d.m, { embeds: [requestEmbed(store, market, l, player)], components: live ? [clerkRow(l)] : chat ? [clerkChatRow(l)] : [] }).catch(() => {});
  }
}

// ───────────── What the player sees ─────────────

function loanEmbed(store, user, l, note = null) {
  if (!l) {
    return makeEmbed({ user, color: BLACK, title: '🏛️ Bank loans', description: [
      note,
      `Need money? Ask the bank for a loan of **${fmtUsd(LOAN.min)}–${fmtUsd(LOAN.max)}**.`,
      'Tell the Bank Clerks how much, for how long, and **why**. A clerk reads it, can message you, and decides. If they approve, they set the interest and you choose whether to take it.',
      `You need a **vault** (\`${P}vault\`): the loan is paid into it, and your clerk will ask for your vault ID. **Never give anyone your vault password.**`,
      '',
      `-# Pay back on time: overdue loans are taken from your wallet automatically, and late payers are remembered. · ${history(store, user.id)}`,
    ].filter((x) => x != null).join('\n') });
  }
  const lines = { pending: '🕓 Your request is waiting for a Bank Clerk.', review: '🧐 A clerk approved your loan. The bank is double-checking it; the offer comes to your DMs soon.', offered: '📨 A clerk sent you an offer. Check your DMs to accept or decline it.' };
  const e = makeEmbed({ user, color: l.status === 'overdue' ? COLORS.lose : BLACK, title: `🏛️ Loan ${l.id}` });
  if (l.status === 'pending' || l.status === 'review' || l.status === 'offered') {
    return e.setDescription([note, lines[l.status], l.clerk ? `Your clerk: <@${l.clerk}>` : null, l.collateral > 0 ? `🏦 Deposit held by the bank: **${fmtUsd(l.collateral)}**` : null, '', `Asked for **${fmtUsd(l.ask)}** for ${l.days} day${l.days === 1 ? '' : 's'}`, `**Why:** ${l.reason}`].filter((x) => x != null).join('\n'));
  }
  return e.setDescription([
    note,
    l.status === 'overdue' ? `⏰ **Overdue!** It's being taken from your wallet automatically until it's paid.` : null,
    `## ${fmtUsd(left(l))} left to pay`,
    `Borrowed **${fmtUsd(l.principal)}** at **${l.offer.rate}%** → ${fmtUsd(l.owed)} total · paid ${fmtUsd(l.paid ?? 0)}`,
    `Due ${discordTime(l.due, 'R')} (${discordTime(l.due, 'f')}) · clerk <@${l.clerk}>`,
    l.collateral > 0 ? `🏦 Deposit held by the bank: **${fmtUsd(l.collateral)}** (returned when it's paid off)` : null,
    '',
    `-# Pay with the button or \`${P}loan pay 100m\` / \`${P}loan pay all\``,
  ].filter((x) => x != null).join('\n'));
}
const playerRow = (l) => {
  const row = new ActionRowBuilder();
  if (!l) return row.addComponents(btn('loan:request:new', 'Request loan', ButtonStyle.Success, '🏛️'));
  if (l.status === 'active' || l.status === 'overdue') row.addComponents(btn(`loan:pay:${l.id}`, 'Pay', ButtonStyle.Success, '💸'));
  if (l.status === 'pending') row.addComponents(btn(`loan:cancel:${l.id}`, 'Cancel request', ButtonStyle.Danger));
  if (l.clerk) row.addComponents(btn(`loan:reply:${l.id}`, 'Message clerk', ButtonStyle.Secondary, '💬'));
  return row.components.length ? row : null;
};
const offerRow = (l) => new ActionRowBuilder().addComponents(
  btn(`loan:accept:${l.id}`, 'Accept loan', ButtonStyle.Success, '✅'),
  btn(`loan:decline:${l.id}`, 'Decline', ButtonStyle.Danger),
  btn(`loan:reply:${l.id}`, 'Reply', ButtonStyle.Secondary, '💬'),
);
const replyRow = (l) => new ActionRowBuilder().addComponents(btn(`loan:reply:${l.id}`, 'Reply', ButtonStyle.Secondary, '💬'));

// ───────────── Money ─────────────

/** Gives a loan's deposit back to the player (loan paid, denied, declined or cancelled). */
function refundDeposit(store, market, client, l, why) {
  const amt = Math.round((l.collateral ?? 0) * 100) / 100;
  if (amt <= 0) return;
  payUsd(store, market, l.uid, amt);
  l.collateral = 0; store.dirty = true;
  dm(client, l.uid, { embeds: [makeEmbed({ color: COLORS.win, title: '🏦 Deposit returned', description: `The bank returned your **${fmtUsd(amt)}** deposit for loan **${l.id}** (${why}). It's in your wallet as USDT.` })] });
}
/** Pays an overdue loan from its deposit (no wallet charge). */
function payFromDeposit(store, market, client, l) {
  const use = Math.min(l.collateral ?? 0, left(l));
  if (use <= 0) return;
  l.collateral -= use;
  l.paid = Math.round(((l.paid ?? 0) + use) * 100) / 100;
  const cut = Math.floor(use * ((l.owed - l.principal) / l.owed) * LOAN.CLERK_CUT * 100) / 100;
  if (cut > 0 && l.clerk) { payUsd(store, market, l.clerk, cut); l.clerkEarned = (l.clerkEarned ?? 0) + cut; }
  addBankPool(store, use); // the full repayment (principal + interest) goes back into the bank's pool, so it grows
  dm(client, l.uid, { embeds: [makeEmbed({ color: COLORS.lose, title: '🏦 Deposit used', description: `**${fmtUsd(use)}** of your deposit paid your overdue loan **${l.id}**. ${left(l) > 0.01 ? `${fmtUsd(left(l))} left.` : 'It is paid off.'}` })] });
  if (left(l) <= 0.01) { l.status = 'paid'; l.paidAt = Date.now(); refundDeposit(store, market, client, l, 'loan paid off'); refreshClerks(client, store, market, l); }
  store.dirty = true;
}
function payBack(store, market, client, l, usd) {
  usd = Math.min(usd, left(l));
  if (usd <= 0) return 0;
  if (!charge(store, market, l.uid, usd)) return 0;
  l.paid = Math.round(((l.paid ?? 0) + usd) * 100) / 100;
  // the clerk's cut: their share of the interest part of this payment
  const interestPart = usd * ((l.owed - l.principal) / l.owed);
  const cut = Math.floor(interestPart * LOAN.CLERK_CUT * 100) / 100;
  if (cut > 0 && l.clerk) { payUsd(store, market, l.clerk, cut); l.clerkEarned = (l.clerkEarned ?? 0) + cut; }
  addBankPool(store, usd); // the full repayment (principal + interest) goes back into the bank's pool, so it grows with interest
  if (left(l) <= 0.01) {
    l.status = 'paid'; l.paidAt = Date.now();
    refundDeposit(store, market, client, l, 'loan paid off');
    dm(client, l.uid, { embeds: [makeEmbed({ color: COLORS.win, title: '💚 Loan paid off', description: `Loan **${l.id}** is fully paid. Thanks! Your record shows it.` })] });
    dm(client, l.clerk, { embeds: [makeEmbed({ color: COLORS.win, title: '💚 Loan paid off', description: `<@${l.uid}> paid back loan **${l.id}** (${fmtUsd(l.owed)}). You earned **${fmtUsd(l.clerkEarned ?? 0)}** from its interest.` })] });
    refreshClerks(client, store, market, l);
  }
  store.dirty = true;
  return usd;
}

/** Every minute: loans past their due date become overdue and are collected from the wallet. */
export function loanTick(store, market, client) {
  const now = Date.now();
  for (const l of Object.values(loans(store))) {
    if (l.status === 'active' && now >= l.due) {
      l.status = 'overdue'; l.wasLate = true; store.dirty = true;
      dm(client, l.uid, { embeds: [makeEmbed({ color: COLORS.lose, title: '⏰ Your loan is overdue', description: `Loan **${l.id}** was due ${discordTime(l.due, 'R')}. **${fmtUsd(left(l))}** is now taken from your wallet automatically until it's paid.` })] });
      dm(client, l.clerk, { embeds: [makeEmbed({ color: COLORS.lose, title: '⏰ A loan is overdue', description: `<@${l.uid}> didn't pay back loan **${l.id}** in time. **${fmtUsd(left(l))}** left; it's collected from their wallet automatically.` })] });
      refreshClerks(client, store, market, l);
    }
    if (l.status === 'overdue' && (l.collateral ?? 0) > 0) payFromDeposit(store, market, client, l);
    if (l.status === 'overdue') {
      const can = Math.min(left(l), Math.floor(walletUsd(store, market, l.uid) * 100) / 100);
      if (can >= 1) payBack(store, market, client, l, can);
    }
  }
}

/** Sends the clerk's offer to the player (after the manager's OK). */
async function sendOffer(client, store, market, l) {
  const o = l.offer;
  l.status = 'offered';
  store.dirty = true;
  const total = o.amount * (1 + o.rate / 100);
  const ok = await dm(client, l.uid, { embeds: [makeEmbed({ color: COLORS.win, title: '🏛️ You have a loan offer', description: [
    `**${o.clerkName ?? 'A Bank Clerk'}** (Bank Clerk) approved your loan:`,
    '',
    `Borrow **${fmtUsd(o.amount)}**`,
    `Interest **${o.rate}%** → you pay back **${fmtUsd(total)}**`,
    `Due **${o.days} day${o.days === 1 ? '' : 's'}** after you accept`,
    `Paid into your vault **\`${o.vault}\`**`,
    o.note ? `\n**Note:** ${o.note}` : null,
    '',
    '-# If it\'s not paid on time, it is taken from your wallet automatically.',
  ].filter((x) => x != null).join('\n') })], components: [offerRow(l)] });
  await refreshClerks(client, store, market, l);
  return !!ok;
}

function reviewEmbed(store, market, l, player, clerk, note = null) {
  const o = l.offer ?? l.rejected?.offer ?? {};
  return makeEmbed({ color: 0xf0b232, title: `🧐 Loan approval · loan ${l.id}${caseTag(l)}`, thumbnail: player?.displayAvatarURL?.({ size: 128 }), description: [
    note,
    `**${nameOf(clerk)}** (<@${l.clerk}>) approved a loan for **${nameOf(player)}** (<@${l.uid}>)${badgesOf(l.uid) ? ` ${badgesOf(l.uid)}` : ''}:`,
    '',
    `Lend **${fmtUsd(o.amount ?? 0)}** at **${o.rate ?? 0}%** → pays back **${fmtUsd((o.amount ?? 0) * (1 + (o.rate ?? 0) / 100))}** in ${o.days} day${o.days === 1 ? '' : 's'}`,
    `Into vault \`${o.vault}\` · asked for ${fmtUsd(l.ask)} for ${l.days} day${l.days === 1 ? '' : 's'}`,
    `**Why they need it:** ${l.reason}`,
    o.note ? `**Clerk's note:** ${o.note}` : null,
    '',
    `Wallet: **${fmtUsd(walletUsd(store, market, l.uid))}** · ${history(store, l.uid)}${l.collateral > 0 ? ` · deposit held ${fmtUsd(l.collateral)}` : ''}`,
  ].filter((x) => x != null).join('\n') });
}
const reviewRow = (l) => new ActionRowBuilder().addComponents(
  btn(`loan:bossok:${l.id}`, 'Approve', ButtonStyle.Success, '✅'),
  btn(`loan:bossno:${l.id}`, 'Decline', ButtonStyle.Danger, '✖️'),
);

// ───────────── Buttons (global) ─────────────

export async function handleLoanButton(i, store, market) {
  if (!i.isButton?.() || !i.customId.startsWith('loan:')) return false;
  const [, action, id] = i.customId.split(':');
  const client = i.client;
  const l = loans(store)[id];
  const who = i.user;

  // ── player: new request
  if (action === 'request') {
    const open = openLoanOf(store, who.id);
    if (open) return answer(i, `⚠️ You already have loan **${open.id}** open. One at a time.`), true;
    const sub = await ask(i, 'Request a loan', [
      ['amount', `How much? (${fmtUsd(LOAN.min / 1e6).replace('.00', '')}M – ${fmtUsd(LOAN.max / 1e9).replace('.00', '')}B)`, { placeholder: 'e.g. 500m', max: 20 }],
      ['days', `Days to pay it back (1–${LOAN.maxDays})`, { placeholder: 'e.g. 2', max: 1 }],
      ['why', 'Why do you need it?', { long: true, max: 800, placeholder: 'Tell the Bank Clerks what it is for and how you will pay it back.' }],
    ]);
    if (!sub) return true;
    const amt = parseMoney(sub.fields.getTextInputValue('amount'));
    const days = Number(sub.fields.getTextInputValue('days').trim());
    const why = sub.fields.getTextInputValue('why').trim();
    if (!amt || amt < LOAN.min || amt > LOAN.max) return answer(sub, `⚠️ A loan is ${fmtUsd(LOAN.min)} to ${fmtUsd(LOAN.max)}.`), true;
    if (!Number.isInteger(days) || days < 1 || days > LOAN.maxDays) return answer(sub, `⚠️ Pick 1 to ${LOAN.maxDays} days.`), true;
    if (why.length < 10) return answer(sub, '⚠️ Give the clerks a real reason (at least a sentence).'), true;
    if (openLoanOf(store, who.id)) return answer(sub, '⚠️ You already have a loan open.'), true;
    const loan = { id: newId(store), uid: who.id, ask: amt, days, reason: why, t: Date.now(), status: 'pending', msgs: [] };
    loans(store)[loan.id] = loan;
    store.dirty = true;
    const sent = await tellClerks(client, store, market, loan);
    await sub.reply({ embeds: [loanEmbed(store, who, loan, `✅ Sent to ${clerkOf(store, who.id) ? `your clerk <@${clerkOf(store, who.id)}>` : sent ? 'the Bank Clerks' : 'the bank'}. You'll get a DM when they answer.`)], components: [playerRow(loan)].filter(Boolean), flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }

  if (!l) { await i.update({ components: [] }).catch(() => answer(i, 'That loan no longer exists.')); return true; }

  // ── clerk buttons
  if (['approve', 'deny', 'msg', 'askdep', 'askvid'].includes(action)) {
    if (!isClerk(store, who.id)) return answer(i, 'Only Bank Clerks can do that.'), true;
    if (who.id === l.uid) return answer(i, "You can't handle your own loan."), true;
    const own = clerkOf(store, l.uid);
    if (own && own !== who.id) return answer(i, `<@${own}> is this player's clerk. Only they can handle their loans.`), true;
    if (l.clerk && l.clerk !== who.id) return answer(i, `<@${l.clerk}> is already handling this request.`), true;
    if (!['msg', 'askdep', 'askvid'].includes(action) && l.status !== 'pending') return answer(i, `This request was already handled${l.clerk ? ` by <@${l.clerk}>` : ''}.`), true;

    if (['msg', 'askdep', 'askvid'].includes(action) && !OPEN.has(l.status)) return answer(i, 'This loan is closed.'), true;
    if (action === 'askvid') {
      const sub = await ask(i, `Ask for vault ID · loan ${l.id}`, [['note', 'Message (optional)', { long: true, required: false, max: 500 }]]);
      if (!sub) return true;
      const note = sub.fields.getTextInputValue('note').trim();
      const bad = blockedText(note); if (bad) return answer(sub, bad), true;
      l.clerk ??= who.id; clerkMap(store)[l.uid] ??= who.id;
      const opened = openCase(store, l);
      if (opened) pingCallAlert(client, l.uid);
      store.dirty = true;
      refreshClerks(client, store, market, l);
      const ok = await dm(client, l.uid, { embeds: [bankVaultAskEmbed(nameOf(who), l.id, note, phoneFor(store, who.id), l.subject)], components: [vaultIdButtons('loan', l.id)] });
      return answer(sub, (ok ? '✅ Asked for their vault ID. It comes to your DMs when they send it.' : "⚠️ Couldn't DM the player.") + opened), true;
    }
    if (action === 'askdep') {
      const sub = await ask(i, `Deposit request · loan ${l.id}`, [
        ['amount', 'How much should they deposit?', { placeholder: 'e.g. 100m', max: 20 }],
        ['note', 'Message (optional)', { long: true, required: false, max: 500 }],
      ]);
      if (!sub) return true;
      const amount = parseMoney(sub.fields.getTextInputValue('amount'));
      const note = sub.fields.getTextInputValue('note').trim();
      if (!amount || amount < 1000 || amount > LOAN.max) return answer(sub, `⚠️ Ask for ${fmtUsd(1000)} to ${fmtUsd(LOAN.max)}.`), true;
      const bad = blockedText(note); if (bad) return answer(sub, bad), true;
      l.clerk ??= who.id; clerkMap(store)[l.uid] ??= who.id;
      const opened = openCase(store, l);
      if (opened) pingCallAlert(client, l.uid);
      l.depReq = { amount, note, by: who.id, at: Date.now() };
      store.dirty = true;
      refreshClerks(client, store, market, l);
      const ok = await dm(client, l.uid, { embeds: [bankDepositEmbed(nameOf(who), l.id, amount, note, phoneFor(store, who.id), l.subject)], components: [depositButtons('loan', l.id, amount)] });
      return answer(sub, (ok ? `✅ Asked them to deposit ${fmtUsd(amount)}. The bank holds it and returns it when the loan is paid.` : "⚠️ Couldn't DM the player.") + opened), true;
    }
    if (action === 'msg') {
      const sub = await ask(i, `Message about loan ${l.id}`, [['subject', 'Subject (optional)', { required: false, max: 40, value: l.subject ?? '' }], ['text', 'Message to the player', { long: true, max: 1000 }]]);
      if (!sub) return true;
      const subj = sub.fields.getTextInputValue('subject').trim();
      const text = sub.fields.getTextInputValue('text').trim();
      { const bad = blockedText(`${subj} ${text}`); if (bad) return answer(sub, bad), true; }
      if (subj) l.subject = subj;
      l.clerk ??= who.id; // talking to the player takes the request
      const opened = openCase(store, l);
      if (opened) pingCallAlert(client, l.uid);
      clerkMap(store)[l.uid] ??= who.id; // ...and makes this clerk the player's clerk
      refreshClerks(client, store, market, l);
      (l.msgs ??= []).push({ from: 'clerk', uid: who.id, text, t: Date.now() });
      store.dirty = true;
      const ok = await dm(client, l.uid, { embeds: [bankSaysEmbed(nameOf(who), l.id, text, phoneFor(store, who.id), l.subject)], components: [replyRow(l)] });
      return answer(sub, (ok ? '✅ Sent to the player. Their reply comes to your DMs.' : "⚠️ Couldn't DM the player (their DMs are closed).") + opened), true;
    }

    if (action === 'deny') {
      const sub = await ask(i, `Deny loan ${l.id}`, [['why', 'Reason (the player sees this)', { long: true, max: 500 }]]);
      if (!sub) return true;
      if (l.status !== 'pending') return answer(sub, 'Someone already handled it.'), true;
      { const bad = blockedText(sub.fields.getTextInputValue('why')); if (bad) return answer(sub, bad), true; }
      l.status = 'denied'; l.clerk = who.id; clerkMap(store)[l.uid] ??= who.id; l.denyWhy = sub.fields.getTextInputValue('why').trim(); l.at = Date.now();
      store.dirty = true;
      refundDeposit(store, market, client, l, 'loan denied');
      dm(client, l.uid, { embeds: [makeEmbed({ color: COLORS.lose, title: '🏛️ Loan denied', description: `Your request for **${fmtUsd(l.ask)}** was denied by **${nameOf(who)}**.\n**Reason:** ${l.denyWhy}\n-# You can ask again with \`${P}loan\`.` })] });
      await refreshClerks(client, store, market, l);
      return answer(sub, '✖️ Denied. The player was told why.'), true;
    }

    // approve → offer
    const sub = await ask(i, `Approve loan ${l.id}`, [
      ['amount', 'Amount to lend', { value: fmtUsd(l.ask).replace('.00', ''), max: 20 }],
      ['rate', `Interest % (0–${LOAN.maxRate})`, { placeholder: 'e.g. 15', max: 6 }],
      ['days', `Days to pay back (1–${LOAN.maxDays})`, { value: String(Math.min(l.days, LOAN.maxDays)), max: 1 }],
      ['vault', "Player's vault ID (the loan goes there)", { max: 12, placeholder: 'Ask them for it first', ...(l.vaultGiven ? { value: l.vaultGiven } : {}) }],
      ['note', 'Note to the player (optional)', { long: true, required: false, max: 500 }],
    ]);
    if (!sub) return true;
    const amount = parseMoney(sub.fields.getTextInputValue('amount'));
    const rate = Number(sub.fields.getTextInputValue('rate').replace('%', '').trim());
    const days = Number(sub.fields.getTextInputValue('days').trim());
    const note = sub.fields.getTextInputValue('note').trim();
    if (!amount || amount < LOAN.min || amount > LOAN.max) return answer(sub, `⚠️ Lend ${fmtUsd(LOAN.min)} to ${fmtUsd(LOAN.max)}.`), true;
    if (amount > bankPool(store)) return answer(sub, `⚠️ The bank only has **${fmtUsd(bankPool(store))}** left to lend. Offer that or less.`), true;
    if (!Number.isFinite(rate) || rate < 0 || rate > LOAN.maxRate) return answer(sub, `⚠️ Interest is 0 to ${LOAN.maxRate}%.`), true;
    if (!Number.isInteger(days) || days < 1 || days > LOAN.maxDays) return answer(sub, `⚠️ 1 to ${LOAN.maxDays} days.`), true;
    if (l.status !== 'pending') return answer(sub, 'Someone already handled it.'), true;
    const vault = playerVault(store, l.uid, sub.fields.getTextInputValue('vault'));
    if (!vault) return answer(sub, "⚠️ That isn't this player's vault (or it's frozen). Ask them for their vault ID with **Ask for vault ID**. They need a vault (`!vault`) to get a loan."), true;
    { const bad = blockedText(note); if (bad) return answer(sub, bad), true; }
    l.clerk = who.id; clerkMap(store)[l.uid] ??= who.id; l.offer = { amount, rate: Math.round(rate * 100) / 100, days, note, vault: vault.id, clerkName: nameOf(who), at: Date.now() };
    // the owner approving their own offer (acting as clerk) doesn't need a second OK
    if (who.id === JOB_BOSS) {
      const ok = await sendOffer(client, store, market, l);
      return answer(sub, ok ? `✅ Offer sent: ${fmtUsd(amount)} at ${l.offer.rate}% for ${days} days.` : "⚠️ Offer saved, but I couldn't DM the player."), true;
    }
    l.status = 'review';
    store.dirty = true;
    const player = await client.users.fetch(l.uid).catch(() => null);
    const nBankers = tellLoanBankers(client, store, { embeds: [reviewEmbed(store, market, l, player, who)], components: [reviewRow(l)] });
    if (!nBankers) {
      const ok = await sendOffer(client, store, market, l);
      return answer(sub, ok ? `✅ No bankers available, so the offer went straight to the player: ${fmtUsd(amount)} at ${l.offer.rate}% for ${days} days.` : "⚠️ Offer saved, but I couldn't DM the player."), true;
    }
    await refreshClerks(client, store, market, l);
    return answer(sub, `🧐 Sent to the bankers for approval: ${fmtUsd(amount)} at ${l.offer.rate}% for ${days} days. The player gets the offer once a banker approves.`), true;
  }

  // ── a banker's approval of the clerk's offer
  if (action === 'bossok' || action === 'bossno') {
    if (!isBankerUid(store, who.id)) return answer(i, 'Only bankers can approve loans.'), true;
    if (who.id === l.uid) return answer(i, "You can't approve your own loan."), true;
    if (l.status !== 'review') { await i.update({ components: [] }).catch(() => {}); return answer(i, `This loan is already ${l.status}.`), true; }
    const clerk = await client.users.fetch(l.clerk).catch(() => null);
    if (action === 'bossok') {
      const ok = await sendOffer(client, store, market, l);
      l.bossOk = { at: Date.now(), by: who.id };
      await i.update({ embeds: [reviewEmbed(store, market, l, await client.users.fetch(l.uid).catch(() => null), clerk, `✅ **Approved by <@${who.id}>.** The offer was sent to the player.`)], components: [] }).catch(() => {});
      dm(client, l.clerk, { embeds: [makeEmbed({ color: COLORS.win, title: '🧐 Loan approved by a banker', description: `Your offer for loan **${l.id}**${caseTag(l)} (<@${l.uid}>) was approved by a banker and sent to the player${ok ? '' : " (but I couldn't DM them; they can see it with `!loan`)"}.` })] });
      return true;
    }
    const sub = await ask(i, `Decline loan ${l.id}`, [['why', 'Why? (the player and clerk see this)', { long: true, max: 500 }]]);
    if (!sub) return true;
    if (l.status !== 'review') return answer(sub, 'Already handled.'), true;
    const why = sub.fields.getTextInputValue('why').trim();
    // declined by the manager: the loan is denied for good
    l.status = 'denied'; l.denyWhy = why; l.deniedBy = who.id; l.at = Date.now();
    store.dirty = true;
    await sub.update?.({ embeds: [reviewEmbed(store, market, l, await client.users.fetch(l.uid).catch(() => null), clerk, `✖️ **Declined by <@${who.id}>:** ${why}`)], components: [] }).catch(() => {});
    if (!sub.replied) answer(sub, '✖️ Declined. The player and the clerk were told why.');
    refundDeposit(store, market, client, l, 'loan denied');
    dm(client, l.uid, { embeds: [makeEmbed({ color: COLORS.lose, title: '🏛️ Loan denied', description: `Your request for **${fmtUsd(l.ask)}** was denied by the bank.\n**Reason:** ${why}\n-# You can ask again with \`${P}loan\`.` })] });
    dm(client, l.clerk, { embeds: [makeEmbed({ color: COLORS.lose, title: '✖️ Loan declined by a banker', description: `Your offer for loan **${l.id}**${caseTag(l)} (<@${l.uid}>) was declined, so the loan is denied.\n**Why:** ${why}` })] });
    await refreshClerks(client, store, market, l);
    return true;
  }

  // ── player buttons
  if (who.id !== l.uid && action !== 'reply') return answer(i, "That's not your loan."), true;

  if (action === 'reply') {
    const amPlayer = who.id === l.uid;
    if (!amPlayer) return answer(i, "That's not your loan."), true;
    const sub = await ask(i, `Reply about loan ${l.id}`, [['text', 'Message to the Bank Clerk', { long: true, max: 1000 }]]);
    if (!sub) return true;
    const text = sub.fields.getTextInputValue('text').trim();
    (l.msgs ??= []).push({ from: 'player', uid: who.id, text, t: Date.now() });
    store.dirty = true;
    const to = l.clerk ? [l.clerk] : [];
    let sent = 0;
    for (const uid of to) if (await dm(client, uid, { embeds: [bankReplyEmbed(who, l.id, text).setFooter(l.caseId ? { text: `Case #${l.caseId}` } : null)], components: [clerkChatRow(l)] })) sent++;
    return answer(sub, sent ? '✅ Sent to the Bank Clerk.' : '⚠️ No clerk is handling your loan yet. Wait for one to message you.'), true;
  }

  if (action === 'vid') {
    if (!OPEN.has(l.status) || !l.clerk) return answer(i, 'Nobody is asking for it right now.'), true;
    const sub = await askVaultIdModal(i, l.id);
    if (!sub) return true;
    const vid = cleanVaultId(sub.fields.getTextInputValue('vid'));
    l.vaultGiven = vid; store.dirty = true;
    await dm(client, l.clerk, { embeds: [vaultIdGotEmbed(who, l.id, vid).setFooter(l.caseId ? { text: `Case #${l.caseId}` } : null)], components: [clerkChatRow(l)] });
    return answer(sub, '✅ Sent to the Bank Clerk.'), true;
  }

  if (action === 'dep') {
    const r = l.depReq;
    if (!r || !OPEN.has(l.status)) return answer(i, 'There is no deposit to make right now.'), true;
    const bal = walletUsd(store, market, who.id);
    if (bal < r.amount - 0.005) return answer(i, `⚠️ That's ${fmtUsd(r.amount)} and your wallet is worth ${fmtUsd(bal)}.`), true;
    if (!charge(store, market, who.id, r.amount)) return answer(i, "⚠️ Couldn't take the deposit."), true;
    l.collateral = Math.round(((l.collateral ?? 0) + r.amount) * 100) / 100;
    l.depReq = null; store.dirty = true;
    await i.update({ components: [replyRow(l)] }).catch(() => {});
    dm(client, r.by, { embeds: [makeEmbed({ color: COLORS.win, title: '🏦 Deposit received', description: `<@${l.uid}> deposited **${fmtUsd(r.amount)}** on loan **${l.id}**. The bank holds ${fmtUsd(l.collateral)} for it.` })] });
    return answer(i, `🏦 Deposited **${fmtUsd(r.amount)}** with the bank.`), true;
  }

  if (action === 'cancel') {
    if (l.status !== 'pending') return answer(i, 'It was already answered.'), true;
    l.status = 'cancelled'; store.dirty = true;
    refundDeposit(store, market, client, l, 'request cancelled');
    await refreshClerks(client, store, market, l);
    await i.update({ embeds: [loanEmbed(store, who, null, '🗑️ Request cancelled.')], components: [playerRow(null)] }).catch(() => {});
    return true;
  }

  if (action === 'decline') {
    if (l.status !== 'offered') return answer(i, 'That offer is no longer open.'), true;
    l.status = 'declined'; store.dirty = true;
    refundDeposit(store, market, client, l, 'offer declined');
    await i.update({ components: [] }).catch(() => {});
    dm(client, l.clerk, { embeds: [makeEmbed({ color: BLACK, title: '🚫 Offer declined', description: `<@${l.uid}> declined your offer for loan **${l.id}**.` })] });
    await refreshClerks(client, store, market, l);
    return answer(i, 'Declined. You can ask for a new loan with `!loan`.'), true;
  }

  if (action === 'accept') {
    if (l.status !== 'offered') return answer(i, 'That offer is no longer open.'), true;
    const o = l.offer;
    const vault = o.vault ? playerVault(store, l.uid, o.vault) : null;
    if (!vault) return answer(i, "⚠️ The vault this loan goes to is gone or frozen. Message your clerk with **Reply** so they can send a new offer."), true;
    if (bankPool(store) < o.amount) return answer(i, `⚠️ The bank doesn't have enough to fund this right now (only ${fmtUsd(bankPool(store))} left). Ask your clerk for a smaller loan.`), true;
    addBankPool(store, -o.amount); // the loan comes out of the bank's pool
    l.status = 'active'; l.principal = o.amount; l.owed = Math.round(o.amount * (1 + o.rate / 100) * 100) / 100; l.paid = 0;
    l.takenAt = Date.now(); l.due = Date.now() + o.days * 86_400_000;
    // paid into the player's vault as USDT (logged like a deposit by the clerk)
    const units = Math.round((o.amount / (market.prices.USDT || 1)) * scale('USDT'));
    vault.balances ??= {};
    vault.balances.USDT = (vault.balances.USDT ?? 0) + units;
    vault.netIn = (vault.netIn ?? 0) + o.amount;
    (vault.log ??= []).push({ t: Date.now(), uid: l.clerk, kind: 'in', coin: 'USDT', units, usd: o.amount, loan: l.id });
    if (vault.log.length > 100) vault.log.splice(0, vault.log.length - 100);
    l.vault = vault.id;
    // counts as a completed loan for the clerk's hourly pay (jobs.js)
    const cj = store.peek?.(l.clerk)?.job;
    if (cj?.id === 'clerk') { (cj.loansDone ??= []).push(Date.now()); if (cj.loansDone.length > 100) cj.loansDone.shift(); }
    store.dirty = true;
    console.log(`[loans] ${l.uid} took loan ${l.id}: ${o.amount} at ${o.rate}% from clerk ${l.clerk}.`);
    await i.update({ components: [replyRow(l)] }).catch(() => {});
    dm(client, l.clerk, { embeds: [makeEmbed({ color: COLORS.win, title: '✅ Loan taken', description: `<@${l.uid}> accepted loan **${l.id}**: ${fmtUsd(o.amount)} at ${o.rate}%. They owe **${fmtUsd(l.owed)}**, due ${discordTime(l.due, 'R')}. You earn ${LOAN.CLERK_CUT * 100}% of the interest as it's paid.` })] });
    // Owner log: a single DM only when a loan is accepted (no request/approval DMs).
    dm(client, JOB_BOSS, { embeds: [makeEmbed({ color: COLORS.info, title: '📒 Loan accepted', description: `<@${l.uid}> took loan **${l.id}**${caseTag(l)}: **${fmtUsd(o.amount)}** at ${o.rate}% → owes **${fmtUsd(l.owed)}**, due ${discordTime(l.due, 'R')}. Clerk <@${l.clerk}>.` })] });
    await refreshClerks(client, store, market, l);
    return answer(i, `✅ **${fmtUsd(o.amount)}** was paid into your vault \`${vault.id}\` as USDT. You owe **${fmtUsd(l.owed)}**, due ${discordTime(l.due, 'R')}. Pay with \`${P}loan pay\`.`), true;
  }

  if (action === 'pay') {
    if (!['active', 'overdue'].includes(l.status)) return answer(i, 'There is nothing to pay on this loan.'), true;
    const sub = await ask(i, `Pay loan ${l.id}`, [['amount', `How much? (${fmtUsd(left(l))} left, or "all")`, { placeholder: 'e.g. 100m or all', max: 20 }]]);
    if (!sub) return true;
    const t = sub.fields.getTextInputValue('amount').trim().toLowerCase();
    const want = t === 'all' ? left(l) : parseMoney(t);
    if (!want) return answer(sub, 'Type an amount like `100m` or `all`.'), true;
    const res = payMsg(store, market, client, l, want);
    return answer(sub, res), true;
  }
  return false;
}

function payMsg(store, market, client, l, want) {
  const amt = Math.min(want, left(l));
  const bal = walletUsd(store, market, l.uid);
  if (bal < amt - 0.005) return `⚠️ That's ${fmtUsd(amt)} and your wallet is worth ${fmtUsd(bal)}.`;
  const paid = payBack(store, market, client, l, amt);
  if (!paid) return "⚠️ Couldn't take the payment.";
  return l.status === 'paid' ? `💚 Paid **${fmtUsd(paid)}**. Loan **${l.id}** is fully paid off!` : `💸 Paid **${fmtUsd(paid)}**. **${fmtUsd(left(l))}** left, due ${discordTime(l.due, 'R')}.`;
}

// ───────────── Commands ─────────────

export const loanCommand = {
  name: 'loan', aliases: ['borrow', 'debt'], category: 'wallet',
  usage: 'loan  ·  loan pay <amount|all>',
  description: 'Ask the bank for a loan, see yours, pay it back',
  details: `Ask the Bank Clerks for a loan (${fmtUsd(LOAN.min)}–${fmtUsd(LOAN.max)}, up to ${LOAN.maxDays} days). Tell them why: they decide, can message you through the bot, and set the interest. You accept or decline the offer. Pay it back with \`${P}loan pay\`; overdue loans are taken from your wallet automatically. One loan at a time.`,
  async run(ctx) {
    const { store, market, user, args } = ctx;
    const l = openLoanOf(store, user.id);
    if (args[0]?.toLowerCase() === 'pay') {
      if (!l || !['active', 'overdue'].includes(l.status)) return ctx.fail("You don't have a loan to pay.");
      const t = args[1]?.toLowerCase();
      const want = t === 'all' || t === 'max' ? left(l) : parseMoney(t);
      if (!want) return ctx.fail(`How much? \`${P}loan pay 100m\` or \`${P}loan pay all\` (${fmtUsd(left(l))} left)`);
      return ctx.reply({ embeds: [loanEmbed(store, user, l, payMsg(store, market, ctx.client, l, want))], allowedMentions: { parse: [] } });
    }
    const row = playerRow(l);
    return ctx.reply({ embeds: [loanEmbed(store, user, l)], components: row ? [row] : [], allowedMentions: { parse: [] } });
  },
};

export const loansCommand = {
  name: 'loans', aliases: ['bank', 'loanbook'], category: 'wallet',
  usage: 'loans', description: 'Bank Clerks: every loan request and loan, money lent and owed',
  async run(ctx) {
    const { store, user } = ctx;
    const isBanker = store.peek(user.id)?.job?.id === 'banker';
    if (!isClerk(store, user.id) && !isBanker && !OWNER_IDS.has(user.id)) return ctx.fail(`Only Bank Clerks and Bankers can see the loan book. Apply with \`${P}jobs\`.`);
    const all = Object.values(loans(store));
    const pending = all.filter((l) => l.status === 'pending' && (!clerkOf(store, l.uid) || clerkOf(store, l.uid) === user.id)).sort((a, b) => a.t - b.t);
    const out = all.filter((l) => ['active', 'overdue'].includes(l.status)).sort((a, b) => a.due - b.due);
    const lent = out.reduce((a, l) => a + l.principal, 0);
    const owed = out.reduce((a, l) => a + left(l), 0);
    const repaid = all.filter((l) => l.principal).reduce((a, l) => a + (l.paid ?? 0), 0);
    const mine = all.filter((l) => l.clerk === user.id).reduce((a, l) => a + (l.clerkEarned ?? 0), 0);
    const myPlayers = Object.entries(clerkMap(store)).filter(([, c]) => c === user.id).map(([uid]) => uid);
    const done = (store.peek?.(user.id)?.job?.loansDone ?? []).filter((t) => t > Date.now() - 3_600_000).length;
    const e = makeEmbed({ user, color: CLERK, title: '🏛️ Loan book', description: [
      `**🏦 Bank pool:** ${fmtUsd(bankPool(store))} left to lend (of ${fmtUsd(BANK_POOL_START)})`,
      `**Out right now:** ${out.length} loan${out.length === 1 ? '' : 's'} · lent ${fmtUsd(lent)} · still owed **${fmtUsd(owed)}**`,
      `**Paid back so far:** ${fmtUsd(repaid)} · **you earned** ${fmtUsd(mine)} from interest`,
      `**Your players (${myPlayers.length}):** ${myPlayers.slice(0, 15).map((u) => `<@${u}>`).join(' ') || 'none yet'}`,
      `**Loans completed in the last hour:** ${done} · ${done ? '✅ you get paid for this hour' : '⚠️ complete a loan this hour to get paid for it'}`,
      '',
      `**🕓 Waiting for a clerk (${pending.length})**`,
      pending.slice(0, 10).map((l) => `\`${l.id}\`${l.caseId ? ` #${l.caseId}` : ''} <@${l.uid}> · ${fmtUsd(l.ask)} for ${l.days}d · ${discordTime(l.t, 'R')}\n-# ${l.reason.slice(0, 90)}${l.reason.length > 90 ? '…' : ''}`).join('\n') || 'None',
      '',
      `**💸 Loans out (${out.length})**`,
      out.slice(0, 12).map((l) => `${l.status === 'overdue' ? '⏰' : '✅'} \`${l.id}\`${l.caseId ? ` #${l.caseId}` : ''} <@${l.uid}> · ${fmtUsd(left(l))} left of ${fmtUsd(l.owed)} · ${l.offer.rate}% · due ${discordTime(l.due, 'R')} · <@${l.clerk}>`).join('\n') || 'None',
      '',
      '-# Requests come to your DMs with Approve / Deny / Message buttons.',
    ].join('\n') });
    return ctx.reply({ embeds: [e], allowedMentions: { parse: [] } });
  },
};
