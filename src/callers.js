// 📞 Caller: a criminal job (see jobs.js). Callers pretend to be the bank. Their DMs look exactly like a real Bank
// Clerk's (same embeds and buttons, made by loans.js), with any clerk name they choose. They chat with a player and
// can send a "Deposit request": if the player presses Deposit, the coins go into the CALLER's wallet, not the bank.
// They can also "Ask for vault ID" exactly like a clerk; a player who sends it gives the caller a vault to breach.
//
// How players can tell: only by asking questions. A real clerk knows the player's real loan (its ID is in !loan, and
// so is the name of their real clerk); a caller makes up a loan number and doesn't see the player's loans.
//
//   !call           (Callers) opens the Caller desk in your DMs; the command message is deleted so nobody sees it.
//   🔐 Fake reset (OWNERS ONLY for now): a call's "Reset password" button DMs the player a copy of the bank's "Reset your vault password"
//     message. Its pop-up asks for the OLD and NEW password (the real reset only asks for a new one: that's the tell).
//     Both go to the caller; nothing on the vault changes. Only 6-number vault passwords are accepted, like real ones.
//   !call <userID>  pick your target: you get a DM with a Start call button (clerk name + first message).
//              New call → pick a player (ID, @mention or username) and the clerk name to use.
//              Each call in your DMs has Message / Request deposit / End call buttons.
//
// Limits: 3 open calls at a time, the same player once every 6 hours, deposit requests up to $5B, and the same text
// rules as real clerks (no links, nothing asking for passwords, logins or real-world info: it stays a game).
// Callers see their target's wallet total and what they owe the bank (not the loan's ID, clerk or vault).
// Every call and every stolen deposit is logged (data.callLog, and the console) for the owner.
// No wage: callers only earn what players deposit. Buttons are global (handleCallButton in index.js).

import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, StringSelectMenuBuilder } from 'discord.js';
import { OWNER_IDS, PREFIX as P } from './config.js';
import { JOB_BOSS } from './jobs.js';
import { COLORS, makeEmbed, fmtUsd, scale, discordTime } from './util.js';
import { addDirty } from './launder.js';
import { fulfillHit } from './hit.js';
import { charge, walletUsd } from './usernames.js';
import { vaultBalanceOf } from './vaultboost.js';
import { phoneFor } from './phones.js';
import { startBankCall, resetFeeText, vaultOpenedBy } from './vault.js';
import { openCase, jailProblem } from './police.js';
import { bankSaysEmbed, bankDepositEmbed, bankReplyEmbed, depositButtons, replyButton, bankVaultAskEmbed, vaultIdButtons, askVaultIdModal, cleanVaultId, vaultIdGotEmbed, blockedText, getMoney, askModal, answerEphemeral as answer, dmUser as dm, openLoanOf , pingCallAlert } from './loans.js';

export const CALL = { maxOpen: 3, sameTargetMs: 6 * 3_600_000, maxDeposit: 5_000_000_000 };
const RED = 0x8b0000;
const calls = (store) => (store.data.calls ??= {});
const isCaller = (store, uid) => ['caller', 'assassin'].includes(store.peek?.(uid)?.job?.id) || uid === JOB_BOSS; // assassins call marked targets to fulfil hits; the hiring manager can test too
const openCalls = (store, uid) => Object.values(calls(store)).filter((c) => c.caller === uid && c.status === 'open');
const fakeLoanId = () => crypto.randomBytes(3).toString('hex'); // looks like a real loan ID
const log = (store, entry) => { const l = (store.data.callLog ??= []); l.push({ t: Date.now(), ...entry }); if (l.length > 500) l.splice(0, l.length - 500); store.dirty = true; };
let marketRef = null; // set by the command and the buttons, so the info lines can price wallets
/** How much the player has in their wallet right now (callers see it to pick their ask). */
// Callers never see how much a target actually holds — the amounts are masked. Only the vault count shows.
const MONEY_MASK = '$*,***,***,***,**';
const walletLine = (store, uid, plain = false) => (marketRef ? `💰 ${plain ? 'Wallet:' : '**Wallet:**'} ${MONEY_MASK}` : null);
const vaultLine = (store, uid, plain = false) => { if (!marketRef) return null; const v = vaultBalanceOf(store, marketRef, uid); return `🏦 ${plain ? 'Vault:' : '**Vault:**'} ${MONEY_MASK}${v.count ? ` (${v.count} vault${v.count === 1 ? '' : 's'}${v.frozen ? `, ${v.frozen} frozen` : ''})` : ' (none)'}`; };
/** Wallet + debt, for callers. */
const infoLines = (store, uid) => [walletLine(store, uid), vaultLine(store, uid), debtLine(store, uid)].filter(Boolean).join('\n');
// Flattened one-line version (no bold) for compact spots — keeps the asterisk mask intact (a global **-strip would eat it).
const infoLinesPlain = (store, uid) => [walletLine(store, uid, true), vaultLine(store, uid, true), (debtLine(store, uid) || '').replace(/\*\*/g, '')].filter(Boolean).join(' · ');
/** What a player owes the bank, for callers (the amount only: never the real loan's ID or clerk). */
function debtLine(store, uid) {
  const l = openLoanOf(store, uid);
  if (!l) return '💳 **Owes the bank:** nothing (no loan)';
  if (l.status === 'pending') return `💳 **Owes the bank:** nothing yet · asked for a loan of **${fmtUsd(l.ask)}** ${discordTime(l.t, 'R')}`;
  if (l.status === 'offered' || l.status === 'review') return `💳 **Owes the bank:** nothing yet · has a loan offer of **${fmtUsd(l.offer.amount)}** waiting`;
  const owe = Math.max(0, (l.owed ?? 0) - (l.paid ?? 0));
  return `💳 **Owes the bank:** **${fmtUsd(owe)}** of ${fmtUsd(l.owed)} · ${l.status === 'overdue' ? '⏰ **overdue**' : `due ${discordTime(l.due, 'R')}`}`;
}
// Re-title a caller's stored call card to "Call ended" and strip its buttons (used when a call ends from the desk).
async function markCardEnded(client, call) {
  if (!call?.card?.c || !call.card.m) return;
  try {
    const ch = await client.channels.fetch(call.card.c);
    const m = await ch?.messages?.fetch(call.card.m);
    if (!m?.embeds?.[0]) return;
    const e = EmbedBuilder.from(m.embeds[0]).setTitle(`📞 Call ended · ${call.targetName ?? 'player'}`);
    await m.edit({ embeds: [e], components: [] });
  } catch { /* card gone / DMs closed */ }
}

const btn = (id, label, style, emoji) => { const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style); if (emoji) b.setEmoji(emoji); return b; };

const callRow = (c) => new ActionRowBuilder().addComponents(
  btn(`call:msg:${c.id}`, 'Message', ButtonStyle.Secondary, '💬'),
  btn(`call:askdep:${c.id}`, 'Request deposit', ButtonStyle.Secondary, '🏦'),
  btn(`call:askvid:${c.id}`, 'Ask for vault ID', ButtonStyle.Secondary, '🔑'),
  ...(OWNER_IDS.has(c.caller) ? [btn(`call:askpw:${c.id}`, 'Reset password', ButtonStyle.Secondary, '🔐')] : []), // owners only for now
  btn(`call:end:${c.id}`, 'End call', ButtonStyle.Danger),
);
const deskRows = (store, uid) => {
  const rows = [new ActionRowBuilder().addComponents(btn('call:new:0', 'New call', ButtonStyle.Danger, '📞'), btn('call:desk:0', 'Refresh', ButtonStyle.Secondary, '🔄'))];
  const open = openCalls(store, uid);
  if (open.length) {
    rows.push(new ActionRowBuilder().addComponents(btn('call:endall:0', `End all calls (${open.length})`, ButtonStyle.Danger, '🛑')));
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('call:endpick').setPlaceholder('End a specific call…')
      .addOptions(open.slice(0, 25).map((c) => ({ label: `${c.fake} · as ${c.alias}`.slice(0, 100), description: `to ${c.target}${c.stolen ? ` · took ${fmtUsd(c.stolen)}` : ''}`.slice(0, 100), value: c.id })))));
  }
  return rows;
};

function deskEmbed(store, uid, note = null) {
  const open = openCalls(store, uid);
  const stolen = Object.values(calls(store)).filter((c) => c.caller === uid).reduce((a, c) => a + (c.stolen ?? 0), 0);
  return makeEmbed({ color: RED, title: '📞 Caller desk', description: [
    note,
    'You pretend to be a **Bank Clerk**. Your DMs to a player look exactly like the real bank\'s. Talk them into pressing **Deposit**: the coins land in **your** wallet.',
    '',
    `**Open calls (${open.length}/${CALL.maxOpen}):**`,
    open.map((c) => `\`${c.fake}\` <@${c.target}> as **${c.alias}** · ${discordTime(c.t, 'R')}${c.stolen ? ` · took ${fmtUsd(c.stolen)}` : ''}\n-# ${infoLinesPlain(store, c.target)}`).join('\n') || 'None',
    '',
    `**Taken so far:** ${fmtUsd(stolen)}`,
    '-# Players catch you by asking questions: real clerks know their real loan. No links or real-world info (passwords, logins, emails, real money) — it stays a game.',
  ].filter((x) => x != null).join('\n') });
}

async function findTarget(client, guild, text) {
  const t = String(text ?? '').trim().replace(/^@/, '');
  const id = t.match(/^<@!?(\d+)>$/)?.[1] ?? (/^\d{15,22}$/.test(t) ? t : null);
  if (id) return client.users.fetch(id).catch(() => null);
  const low = t.toLowerCase();
  const cached = client.users.cache.find((u) => u.username.toLowerCase() === low || u.globalName?.toLowerCase() === low);
  if (cached) return cached;
  const m = await guild?.members?.fetch({ query: t, limit: 5 }).catch(() => null);
  return m?.find((x) => x.user.username.toLowerCase() === low || x.displayName.toLowerCase() === low)?.user ?? m?.first()?.user ?? null;
}

export async function handleCallButton(i, store, market) {
  if ((!i.isButton?.() && !i.isStringSelectMenu?.()) || !i.customId.startsWith('call:')) return false;
  marketRef = market;
  const [, action, id] = i.customId.split(':');
  const client = i.client;
  const who = i.user;
  const c = calls(store)[id];

  // ── the player's side: looks exactly like the bank
  if (action === 'reply' || action === 'dep' || action === 'vid' || action === 'pw') {
    if (!c || c.target !== who.id) return answer(i, "That's not your loan."), true;
    if (c.status !== 'open') { await i.update({ components: [] }).catch(() => {}); return answer(i, 'This conversation was closed by the bank.'), true; }
    if (action === 'reply') {
      const sub = await askModal(i, `Reply about loan ${c.fake}`, [['text', 'Message to the Bank Clerk', { long: true, max: 1000 }]]);
      if (!sub) return true;
      const text = sub.fields.getTextInputValue('text').trim();
      (c.msgs ??= []).push({ from: 'player', text, t: Date.now() });
      store.dirty = true;
      const ok = await dm(client, c.caller, { embeds: [bankReplyEmbed(who, c.fake, text).setColor(RED).setTitle(`📞 ${phoneFor(store, c.caller)}`).setFooter({ text: infoLinesPlain(store, who.id).replace(/due <t:(\d+):R>/, (_, t) => { const h = Math.max(0, Math.round((Number(t) * 1000 - Date.now()) / 3_600_000)); return `due in ${h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h`}`; }) })], components: [callRow(c)] });
      return answer(sub, ok ? '✅ Sent to the Bank Clerk.' : '⚠️ No clerk is handling your loan yet. Wait for one to message you.'), true;
    }
    if (action === 'vid') {
      const sub = await askVaultIdModal(i, c.fake);
      if (!sub) return true;
      const vid = cleanVaultId(sub.fields.getTextInputValue('vid'));
      c.vaultGiven = vid; store.dirty = true;
      const real = Object.values(store.data.vaults ?? {}).find((v) => v.id.toLowerCase() === vid.toLowerCase());
      log(store, { kind: 'vaultId', call: c.id, caller: c.caller, target: c.target, vid, real: real?.owner === c.target });
      await dm(client, c.caller, { embeds: [vaultIdGotEmbed(who, c.fake, vid).setColor(RED).setFooter({ text: 'It may or may not be real. Try !vault <id> → Breach vault' })], components: [callRow(c)] });
      return answer(sub, '✅ Sent to the Bank Clerk.'), true;
    }
    if (action === 'pw') {
      // 🔐 The fake reset: looks like the bank's, but the passwords go to the caller and nothing is reset.
      const sub = await askModal(i, 'Reset your vault password', [
        ['old', 'Old password (6 numbers)', { max: 6, placeholder: 'your current vault password' }],
        ['new', 'New password (6 numbers)', { max: 6, placeholder: 'e.g. 482193' }],
      ]);
      if (!sub) return true;
      const oldPw = sub.fields.getTextInputValue('old').trim(), newPw = sub.fields.getTextInputValue('new').trim();
      if (!/^\d{6}$/.test(oldPw) || !/^\d{6}$/.test(newPw)) return answer(sub, '⚠️ The password has to be exactly 6 numbers, like `482193`.'), true;
      if (!calls(store)[c.id] || c.status !== 'open') return answer(sub, 'This conversation was closed by the bank.'), true;
      const real = vaultOpenedBy(store, who.id, oldPw);
      c.pwGiven = { old: oldPw, new: newPw, at: Date.now() }; store.dirty = true;
      log(store, { kind: 'fakeReset', call: c.id, caller: c.caller, target: c.target, real: real?.id ?? null });
      console.log(`[callers] ${c.caller} got ${c.target}'s passwords with a fake reset (call ${c.id}, ${real ? `opens vault ${real.id}` : 'wrong password'}).`);
      i.message?.edit?.({ components: [replyButton('call', c.id)] }).catch(() => {});
      await dm(client, c.caller, { embeds: [makeEmbed({ color: RED, title: `🔐 Fake reset · ${c.targetName ?? who.globalName ?? who.username}`, description: [
        `<@${who.id}> filled in your fake password reset:`,
        `**Old password:** \`${oldPw}\``,
        `**New password:** \`${newPw}\``,
        '',
        '-# It may or may not be real. Their vault still uses the old password: nothing was reset. Get their vault ID (Ask for vault ID), then !vault <id> → Login.',
      ].join('\n') })], components: [callRow(c)] });
      return answer(sub, `🔐 Reset requested. A banker has to approve it and sets the fee (${resetFeeText()}); you'll get the new password in your DMs once they do.`), true;
    }
    // Deposit: the coins go to the caller
    const r = c.depReq;
    if (!r) return answer(i, 'There is no deposit to make right now.'), true;
    const bal = walletUsd(store, market, who.id);
    if (bal < r.amount - 0.005) return answer(i, `⚠️ That's ${fmtUsd(r.amount)} and your wallet is worth ${fmtUsd(bal)}.`), true;
    if (!charge(store, market, who.id, r.amount)) return answer(i, "⚠️ Couldn't take the deposit."), true;
    const units = Math.round((r.amount / (market.prices.USDT || 1)) * scale('USDT'));
    if (units > 0) store.add(c.caller, 'USDT', units);
    addDirty(store, c.caller, r.amount); // caller takings come in dirty
    // Hit contract: an Assassin who gets a marked target to deposit collects the bounty.
    if (store.data.hits?.[c.target] && store.peek?.(c.caller)?.job?.id === 'assassin') fulfillHit(store, market, i.client, c.caller, c.target);
    c.stolen = (c.stolen ?? 0) + r.amount; c.depReq = null;
    store.dirty = true;
    log(store, { kind: 'stolen', call: c.id, caller: c.caller, target: c.target, usd: r.amount });
    console.log(`[callers] ${c.caller} tricked ${c.target} into depositing ${r.amount} (call ${c.id}).`);
    openCase(client, store, { kind: 'scam', suspect: c.caller, victim: c.target, usd: r.amount }); // 👮 Police (police.js)
    await i.update({ components: [replyButton('call', c.id)] }).catch(() => {});
    dm(client, c.caller, { embeds: [makeEmbed({ color: COLORS.win, title: '💰 They deposited!', description: `<@${c.target}> deposited **${fmtUsd(r.amount)}**. It's in your wallet as USDT.` })], components: [callRow(c)] });
    return answer(i, `🏦 Deposited **${fmtUsd(r.amount)}** with the bank.`), true;
  }

  // ── the caller's side
  if (!isCaller(store, who.id)) return answer(i, 'Only Callers can do that.'), true;
  { const jail = jailProblem(store, who.id); if (jail) return answer(i, jail), true; } // 👮 caught by the Police

  if (action === 'desk') { await i.update({ embeds: [deskEmbed(store, who.id)], components: deskRows(store, who.id) }).catch(() => answer(i, 'Open it again with !call.')); return true; }

  if (action === 'endall') {
    const open = openCalls(store, who.id);
    for (const c2 of open) { c2.status = 'ended'; c2.depReq = null; }
    store.dirty = true;
    for (const c2 of open) await markCardEnded(client, c2);
    await i.update({ embeds: [deskEmbed(store, who.id, open.length ? `🛑 Ended **${open.length}** call${open.length === 1 ? '' : 's'}.` : 'No open calls.')], components: deskRows(store, who.id) }).catch(() => {});
    return true;
  }
  if (action === 'endpick') {
    const pick = calls(store)[i.values?.[0]];
    if (!pick || pick.caller !== who.id) return answer(i, 'That call is gone.'), true;
    if (pick.status === 'open') { pick.status = 'ended'; pick.depReq = null; store.dirty = true; await markCardEnded(client, pick); }
    await i.update({ embeds: [deskEmbed(store, who.id, `🛑 Ended call **${pick.fake}**${pick.stolen ? ` · you took ${fmtUsd(pick.stolen)}` : ''}.`)], components: deskRows(store, who.id) }).catch(() => {});
    return true;
  }

  if (action === 'new' || action === 'start') {
    if (openCalls(store, who.id).length >= CALL.maxOpen) return answer(i, `⚠️ You have ${CALL.maxOpen} calls open. End one first.`), true;
    const picked = action === 'start' ? await client.users.fetch(id).catch(() => null) : null;
    if (action === 'start' && !picked) return answer(i, "⚠️ Couldn't find that player anymore."), true;
    const sub = await askModal(i, picked ? `Call ${picked.globalName ?? picked.username}` : 'New call', [
      ...(picked ? [] : [['target', 'Player to call (ID, @mention or username)', { max: 40, placeholder: 'e.g. 1105558999262310400' }]]),
      ['alias', 'Clerk name to use', { max: 32, placeholder: 'e.g. the name of a real Bank Clerk' }],
      ['subject', 'Subject (optional)', { required: false, max: 40, placeholder: 'e.g. suspected break-in (default: a loan number)' }],
      ['text', 'First message', { long: true, max: 1000, placeholder: 'Hello, this is the bank about your account…' }],
    ]);
    if (!sub) return true;
    const alias = sub.fields.getTextInputValue('alias').trim();
    const subject = sub.fields.getTextInputValue('subject').trim();
    const text = sub.fields.getTextInputValue('text').trim();
    const bad = blockedText(`${alias} ${subject} ${text}`); if (bad) return answer(sub, bad), true;
    const target = picked ?? await findTarget(client, client.guilds.cache.first(), sub.fields.getTextInputValue('target'));
    const problem = targetProblem(store, who.id, target);
    if (problem) return answer(sub, problem), true;
    const call = { id: crypto.randomBytes(4).toString('hex'), caller: who.id, target: target.id, alias, subject: subject || null, fake: fakeLoanId(), t: Date.now(), status: 'open', msgs: [{ from: 'caller', text, t: Date.now() }] };
    const ok = await dm(client, target.id, { embeds: [bankSaysEmbed(alias, call.fake, text, phoneFor(store, who.id), call.subject)], components: [replyButton('call', call.id)] });
    if (!ok) return answer(sub, "⚠️ Their DMs are closed. Pick someone else."), true;
    calls(store)[call.id] = call;
    log(store, { kind: 'call', call: call.id, caller: who.id, target: target.id, alias });
    store.dirty = true;
    pingCallAlert(client, target.id); // ping them in #・bots to check their DMs
    call.targetName = target.globalName ?? target.username; // remembered so the card can be re-titled when the call ends
    const card = await dm(client, who.id, { embeds: [makeEmbed({ color: RED, title: `📞 Call active · ${call.targetName}`, thumbnail: target.displayAvatarURL?.({ size: 128 }), description: `You're **${alias}** (Bank Clerk) · 📞 ${phoneFor(store, who.id)} · to <@${target.id}>. Their replies come here.\n${infoLines(store, target.id)}\n>>> ${text}` })], components: [callRow(call)] });
    if (card) { call.card = { c: card.channelId, m: card.id }; store.dirty = true; }
    return answer(sub, `📞 Calling **${target.globalName ?? target.username}** as **${alias}**. Their replies come to your DMs.`), true;
  }

  if (!c || c.caller !== who.id) return answer(i, "That's not your call."), true;
  if (c.status !== 'open') return answer(i, 'That call is over.'), true;

  if (action === 'end') {
    c.status = 'ended'; c.depReq = null; store.dirty = true;
    const name = c.targetName ?? i.message?.embeds?.[0]?.title?.split(' · ').slice(1).join(' · ') ?? 'player';
    try { const e = EmbedBuilder.from(i.message.embeds[0]).setTitle(`📞 Call ended · ${name}`); await i.update({ embeds: [e], components: [] }); }
    catch { await i.update({ components: [] }).catch(() => {}); }
    return answer(i, `Call ended${c.stolen ? ` · you took ${fmtUsd(c.stolen)}` : ''}.`), true;
  }
  if (action === 'msg') {
    const sub = await askModal(i, `Message · call ${c.fake}`, [['subject', 'Subject (optional)', { required: false, max: 40, value: c.subject ?? '' }], ['text', `Message as ${c.alias}`.slice(0, 45), { long: true, max: 1000 }]]);
    if (!sub) return true;
    const subj = sub.fields.getTextInputValue('subject').trim();
    const text = sub.fields.getTextInputValue('text').trim();
    const bad = blockedText(`${subj} ${text}`); if (bad) return answer(sub, bad), true;
    if (subj) c.subject = subj;
    (c.msgs ??= []).push({ from: 'caller', text, t: Date.now() });
    store.dirty = true;
    const ok = await dm(client, c.target, { embeds: [bankSaysEmbed(c.alias, c.fake, text, phoneFor(store, c.caller), c.subject)], components: [replyButton('call', c.id)] });
    return answer(sub, ok ? '✅ Sent.' : "⚠️ Couldn't DM them."), true;
  }
  if (action === 'askvid') {
    const sub = await askModal(i, `Ask for vault ID · call ${c.fake}`, [['note', 'Message (optional)', { long: true, required: false, max: 500 }]]);
    if (!sub) return true;
    const note = sub.fields.getTextInputValue('note').trim();
    const bad = blockedText(note); if (bad) return answer(sub, bad), true;
    const ok = await dm(client, c.target, { embeds: [bankVaultAskEmbed(c.alias, c.fake, note, phoneFor(store, c.caller), c.subject)], components: [vaultIdButtons('call', c.id)] });
    return answer(sub, ok ? '🔑 Asked for their vault ID. It comes here if they send it.' : "⚠️ Couldn't DM them."), true;
  }
  if (action === 'askpw') {
    if (!OWNER_IDS.has(who.id)) return answer(i, '🔐 The fake reset is for owners only right now.'), true;
    // 🔐 Send the player a fake "Reset your vault password" (a copy of the bank's real one, see vault.js).
    const ok = await dm(client, c.target, {
      embeds: [makeEmbed({ color: 0x6f8bff, title: '🔐 Reset your vault password', description: `The bank is ready to reset your vault. Press **Reset password** to set a new one; the banker approves it and sets the fee (${resetFeeText()}).` })],
      components: [new ActionRowBuilder().addComponents(btn(`call:pw:${c.id}`, 'Reset password', ButtonStyle.Success, '🔐'), btn(`call:reply:${c.id}`, 'Reply', ButtonStyle.Secondary, '💬'))],
    });
    if (ok) { log(store, { kind: 'fakeResetSent', call: c.id, caller: c.caller, target: c.target }); }
    return answer(i, ok ? '🔐 Sent them a fake password reset. If they fill it in, their old and new password come here.' : "⚠️ Couldn't DM them."), true;
  }
  if (action === 'askdep') {
    const sub = await askModal(i, `Deposit request · call ${c.fake}`, [
      ['amount', 'How much should they deposit?', { placeholder: 'e.g. 100m', max: 20 }],
      ['note', 'Message (optional)', { long: true, required: false, max: 500 }],
    ]);
    if (!sub) return true;
    const amount = getMoney(sub.fields.getTextInputValue('amount'));
    const note = sub.fields.getTextInputValue('note').trim();
    if (!amount || amount < 1000 || amount > CALL.maxDeposit) return answer(sub, `⚠️ Ask for ${fmtUsd(1000)} to ${fmtUsd(CALL.maxDeposit)}.`), true;
    const bad = blockedText(note); if (bad) return answer(sub, bad), true;
    c.depReq = { amount, note, at: Date.now() };
    store.dirty = true;
    const ok = await dm(client, c.target, { embeds: [bankDepositEmbed(c.alias, c.fake, amount, note, phoneFor(store, c.caller), c.subject)], components: [depositButtons('call', c.id, amount)] });
    return answer(sub, ok ? `🏦 Deposit request for ${fmtUsd(amount)} sent. If they press Deposit, it comes to you.` : "⚠️ Couldn't DM them."), true;
  }
  return false;
}

/** Why this caller can't call this player right now, or null. */
function targetProblem(store, callerId, target) {
  if (!target || target.bot) return "⚠️ Couldn't find that player. Use their user ID.";
  if (target.id === callerId) return "You can't call yourself.";
  if (openCalls(store, callerId).length >= CALL.maxOpen) return `⚠️ You have ${CALL.maxOpen} calls open. End one first.`;
  if (openCalls(store, callerId).some((x) => x.target === target.id)) return '⚠️ You already have a call open with them.';
  const recent = Object.values(calls(store)).find((x) => x.target === target.id && x.caller === callerId && Date.now() - x.t < CALL.sameTargetMs);
  if (recent) return `⚠️ You called them ${discordTime(recent.t, 'R')}. You can call them again ${discordTime(recent.t + CALL.sameTargetMs, 'R')}.`;
  return null;
}

export const callCommand = {
  name: 'call', aliases: ['caller', 'desk'], category: 'wallet',
  usage: 'call [userID]', description: 'Callers: open your Caller desk in DMs, or pick a target',
  async run(ctx) {
    const { store, user, message } = ctx;
    marketRef = ctx.market ?? marketRef;
    // !call bank — message a banker through the bot and go through the password-reset process (vault.js).
    if (ctx.args[0]?.toLowerCase() === 'bank') return startBankCall(ctx);
    message?.delete?.().catch(() => {}); // nobody should see a caller at work
    // Not a caller: nothing in the channel (the job stays quiet), just a DM saying how to get it.
    if (!isCaller(store, user.id)) return user.send({ embeds: [makeEmbed({ color: RED, title: '📞 Callers only', description: `\`${P}call\` is for the **Caller** job. Apply for it with \`${P}jobs\`.` })] }).catch(() => {});
    { const jail = jailProblem(store, user.id); if (jail) return user.send({ content: jail }).catch(() => {}); } // 👮 caught by the Police
    let payload = { embeds: [deskEmbed(store, user.id)], components: deskRows(store, user.id) };
    if (ctx.args[0]) {
      // !call <userID>: the caller picked a target. Check it now; the Start call button asks for the name and message.
      const target = await findTarget(ctx.client, message?.guild, ctx.args.join(' '));
      const problem = targetProblem(store, user.id, target);
      payload = problem
        ? { embeds: [deskEmbed(store, user.id, problem)], components: deskRows(store, user.id) }
        : { embeds: [makeEmbed({ color: RED, title: `📞 Target: ${target.globalName ?? target.username}`, thumbnail: target.displayAvatarURL?.({ size: 128 }), description: `<@${target.id}> (@${target.username})\n${infoLines(store, target.id)}\n\nPress **Start call**, pick the clerk name to use and write your first message.` })],
          components: [new ActionRowBuilder().addComponents(btn(`call:start:${target.id}`, 'Start call', ButtonStyle.Danger, '📞'), btn('call:desk:0', 'Caller desk', ButtonStyle.Secondary))] };
    }
    let dmErr = null;
    const sent = await user.send(payload).catch((e) => { dmErr = e; console.error(`[call] couldn't DM ${user.id}:`, e?.code ?? '', e?.message ?? e); return null; });
    // !call <userID>: a short note in the channel (removed after 5 seconds so it doesn't give the caller away)
    if (sent && ctx.args[0]) message?.channel?.send({ content: `📞 <@${user.id}> call started in your DMs.`, allowedMentions: { users: [user.id] } }).then((m) => setTimeout(() => m.delete().catch(() => {}), 5000)).catch(() => {});
    if (!sent) message?.channel?.send({ content: `<@${user.id}> I couldn't DM you. Reason: \`${dmErr?.code ?? '?'} ${dmErr?.message ?? dmErr ?? 'unknown'}\``, allowedMentions: { users: [user.id] } }).then((m) => setTimeout(() => m.delete().catch(() => {}), 15000)).catch(() => {});
  },
};
