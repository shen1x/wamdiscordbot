// 👾 Hacker: a job (see jobs.js). Hackers buy a "database" of vault passwords — each buy costs $450M and gives a
// RANDOM player's vault password, DMed as "@owner - password". Hackers CAN'T breach vaults (blocked in vault.js);
// they make their money by selling the passwords to Callers for play money. A Caller who buys one gets the owner's
// vault ID and password and can log into that vault with `!vault <id>`.
//
//   !hack   (Hackers) opens the Hacker desk in your DMs (the command message is deleted).
//           Buy password ($450M) · your passwords · Sell to a caller (pick a caller, set a price).
//
// Buttons are global (handleHackButton in index.js), so they work after a restart.

import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, scale, discordTime } from './util.js';
import { charge, walletUsd , spendableUsd } from './usernames.js';
import { addDirty } from './launder.js';
import { randomVaultPassword } from './vault.js';
import { jailProblem } from './police.js';

export const HACK = { buyCost: 750, noRepeat: 10 }; // no buy cooldown; can't re-buy the same vault within the last 10 buys
const PURPLE = 0x7a1fa2;

const isHacker = (store, uid) => store.peek?.(uid)?.job?.id === 'hacker';
const isCaller = (store, uid) => store.peek?.(uid)?.job?.id === 'caller';
const pwsOf = (store, uid) => ((store.user(uid).hackPasswords ??= []));
const offers = (store) => (store.data.hackOffers ??= {});
const shop = (store) => (store.data.hackMarket ??= {});
const listingsFor = (store, uid) => Object.values(shop(store)).filter((l) => l.hacker === uid);
const btn = (id, label, style, emoji) => { const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style); if (emoji) b.setEmoji(emoji); return b; };
const flagBtn = (vaultId) => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`vtflag:${vaultId}`).setLabel('Flag vault').setEmoji('🚩').setStyle(ButtonStyle.Danger));
/** Tell every banker a vault password was bought, so they can flag the vault. */
function tellBankersCompromised(client, store, vaultId, ownerId) {
  for (const [uid, u] of Object.entries(store.data.users ?? {})) if (u?.job?.id === 'banker') {
    dm(client, uid, { embeds: [makeEmbed({ color: 0x8b0000, title: '🚩 Vault password compromised', description: `A hacker bought the password to <@${ownerId}>'s vault. **Flag it** to warn the owner to reset their password.` })], components: [flagBtn(vaultId)] });
  }
}
const dm = (client, uid, payload) => client.users.fetch(uid).then((u) => u.send({ allowedMentions: { parse: [] }, ...payload })).catch(() => null);
const answer = (i, content) => (i.replied || i.deferred ? i.followUp.bind(i) : i.reply.bind(i))({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
function payUsd(store, market, uid, usd) { const units = Math.round((usd / (market.prices.USDT || 1)) * scale('USDT')); if (units > 0) store.add(uid, 'USDT', units); addDirty(store, uid, usd); } // hacker sale proceeds come in dirty
function money(text) { const m = String(text ?? '').trim().toLowerCase().replace(/[,$\s]/g, '').match(/^(\d+\.?\d*|\.\d+)(k|m|b|t)?$/); return m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2]] ?? 1) * 100) / 100 : null; }

function deskEmbed(store, uid, note = null) {
  const pws = pwsOf(store, uid);
  const earned = store.peek(uid)?.hackEarned ?? 0;
  const list = pws.length
    ? pws.map((p, i) => `\`${i + 1}.\` <@${p.owner}> · password **${p.password}**${p.sold ? ` · 💸 sold to <@${p.sold}>` : p.listed ? ' · 🏷️ on sale' : ''}`).join('\n')
    : '_None yet. Press **Buy password**._';
  return makeEmbed({ color: PURPLE, title: '👾 Hacker desk', description: [
    note,
    `Buy a random player's vault password for **${fmtUsd(HACK.buyCost)}**, then sell it to a **Caller** for whatever you can get.`,
    'You can\'t breach vaults yourself — you deal in passwords.',
    '',
    `**Your passwords:**\n${list}`,
    '',
    `**Sold so far:** ${fmtUsd(earned)}`,
    `-# A password lets a caller open that vault with \`${P}vault <id>\`. If the owner changes it, it stops working.`,
  ].filter((x) => x != null).join('\n') });
}
const deskRows = (store, uid) => {
  const rows = [new ActionRowBuilder().addComponents(
    btn('hack:buy', `Buy password · ${fmtUsd(HACK.buyCost).replace('.00', '')}`, ButtonStyle.Danger, '🛒'),
    btn('hack:desk', 'Refresh', ButtonStyle.Secondary, '🔄'),
  )];
  const sellable = pwsOf(store, uid).map((p, i) => ({ p, i })).filter((x) => !x.p.sold && !x.p.listed);
  if (sellable.length) {
    const opts = sellable.slice(0, 25).map(({ p, i }) => ({ label: `#${i + 1} · password ${p.password}`.slice(0, 100), description: `owner ${p.owner}`.slice(0, 100), value: String(i) }));
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('hack:sellpick').setPlaceholder('Sell a password to a specific caller…').addOptions(opts)));
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('hack:salepick').setPlaceholder('Put a password on the open market (any caller)…').addOptions(opts)));
  }
  return rows;
};

const offerEmbed = (store, o) => makeEmbed({ color: PURPLE, title: '👾 A hacker is selling a vault password', description: [
  `A hacker offers you a **vault password** for **${fmtUsd(o.price)}**.`,
  `Vault \`${o.vaultId}\` · owner <@${o.owner}>.`,
  'Buy it and you can open that vault with `!vault ' + o.vaultId + '` and the password.',
  '-# The password is only revealed after you buy. It may stop working if the owner changes it.',
].join('\n') });
const offerRow = (o) => new ActionRowBuilder().addComponents(
  btn(`hack:accept:${o.id}`, `Buy · ${fmtUsd(o.price).replace('.00', '')}`, ButtonStyle.Success, '💰'),
  btn(`hack:decline:${o.id}`, 'Decline', ButtonStyle.Danger),
);

export async function handleHackButton(i, store, market) {
  if ((!i.isButton?.() && !i.isStringSelectMenu?.()) || !i.customId.startsWith('hack:')) return false;
  const [, action, id] = i.customId.split(':');
  const client = i.client;
  const who = i.user;

  // ── caller side: accept / decline a password offer
  if (action === 'accept' || action === 'decline') {
    const o = offers(store)[id];
    if (!o || o.caller !== who.id) return answer(i, "That offer isn't for you."), true;
    if (o.status !== 'open') { await i.update({ components: [] }).catch(() => {}); return answer(i, 'That offer is no longer open.'), true; }
    if (action === 'decline') {
      o.status = 'declined'; store.dirty = true;
      await i.update({ components: [] }).catch(() => {});
      dm(client, o.hacker, { embeds: [makeEmbed({ color: COLORS.lose, title: '👾 Offer declined', description: `<@${o.caller}> declined your password offer.` })] });
      return answer(i, 'Declined.'), true;
    }
    if (spendableUsd(store, market, who.id) < o.price - 0.005) return answer(i, `⚠️ That costs ${fmtUsd(o.price)} and you have ${fmtUsd(spendableUsd(store, market, who.id))} (wallet + vault).`), true;
    if (!charge(store, market, who.id, o.price)) return answer(i, "⚠️ Couldn't take the payment."), true;
    payUsd(store, market, o.hacker, o.price);
    const hu = store.user(o.hacker); hu.hackEarned = (hu.hackEarned ?? 0) + o.price;
    const pw = pwsOf(store, o.hacker)[o.pwIndex];
    if (pw) pw.sold = who.id;
    o.status = 'sold'; store.dirty = true;
    console.log(`[hacker] ${o.hacker} sold vault ${o.vaultId} password to caller ${who.id} for ${o.price}.`);
    await i.update({ components: [] }).catch(() => {});
    await dm(client, who.id, { embeds: [makeEmbed({ color: PURPLE, title: '👾 Password bought', description: `<@${o.owner}> - **${o.password}**\nFind their vault ID yourself, then \`!vault <id>\` and enter the password.` })] });
    dm(client, o.hacker, { embeds: [makeEmbed({ color: COLORS.win, title: '💸 Password sold', description: `<@${o.caller}> bought a password from you for **${fmtUsd(o.price)}**.` })] });
    tellBankersCompromised(client, store, o.vaultId, o.owner);
    return answer(i, `✅ Bought. The password is in your DMs.`), true;
  }

  // ── caller side: buy a database the hacker put on the open market (!data)
  if (action === 'databuy') {
    if (!isCaller(store, who.id)) return answer(i, 'Only Callers can buy databases.'), true;
    const l = shop(store)[id];
    if (!l) { await i.update({ components: [] }).catch(() => {}); return answer(i, 'That database was already sold or pulled.'), true; }
    if (spendableUsd(store, market, who.id) < l.price - 0.005) return answer(i, `⚠️ That costs ${fmtUsd(l.price)} and you have ${fmtUsd(spendableUsd(store, market, who.id))} (wallet + vault).`), true;
    if (!charge(store, market, who.id, l.price)) return answer(i, "⚠️ Couldn't take the payment."), true;
    payUsd(store, market, l.hacker, l.price);
    const hu = store.user(l.hacker); hu.hackEarned = (hu.hackEarned ?? 0) + l.price;
    const pw = pwsOf(store, l.hacker)[l.pwIndex];
    if (pw) { pw.sold = who.id; pw.listed = null; }
    delete shop(store)[id];
    store.dirty = true;
    console.log(`[hacker] caller ${who.id} bought market database ${l.vaultId} from ${l.hacker} for ${l.price}.`);
    await i.update({ components: [] }).catch(() => {});
    await dm(client, who.id, { embeds: [makeEmbed({ color: PURPLE, title: '👾 Database bought', description: `<@${l.owner}> - **${l.password}**\nFind their vault ID yourself, then \`!vault <id>\` and enter the password.` })] });
    dm(client, l.hacker, { embeds: [makeEmbed({ color: COLORS.win, title: '💸 Database sold', description: `<@${who.id}> bought a password off the market for **${fmtUsd(l.price)}**.` })] });
    tellBankersCompromised(client, store, l.vaultId, l.owner);
    return answer(i, '✅ Bought. The data is in your DMs.'), true;
  }

  // ── hacker side
  if (!isHacker(store, who.id)) return answer(i, 'Only Hackers can do that.'), true;
  { const jail = jailProblem(store, who.id); if (jail) return answer(i, jail), true; } // 👮 caught by the Police

  if (action === 'desk') { await i.update({ embeds: [deskEmbed(store, who.id)], components: deskRows(store, who.id) }).catch(() => answer(i, 'Open it again with `!hack`.')); return true; }

  if (action === 'buy') {
    if (spendableUsd(store, market, who.id) < HACK.buyCost - 0.005) return answer(i, `⚠️ Buying a password costs ${fmtUsd(HACK.buyCost)} and you have ${fmtUsd(spendableUsd(store, market, who.id))} (wallet + vault).`), true;
    const recent = new Set(pwsOf(store, who.id).slice(-HACK.noRepeat).map((p) => p.id)); // vaults bought in the last 10 buys
    const hit = randomVaultPassword(store, who.id, market, recent);
    if (!hit) return answer(i, '⚠️ No vault passwords are available right now.'), true;
    if (!charge(store, market, who.id, HACK.buyCost)) return answer(i, "⚠️ Couldn't take the payment."), true;
    pwsOf(store, who.id).push({ id: hit.id, owner: hit.owner, password: hit.password, boughtAt: Date.now(), sold: null });
    store.dirty = true;
    console.log(`[hacker] ${who.id} bought vault ${hit.id} (owner ${hit.owner}) password.`);
    await dm(client, who.id, { content: `<@${hit.owner}> - ${hit.password}`, allowedMentions: { parse: [] } });
    await i.update({ embeds: [deskEmbed(store, who.id, `✅ Bought a password for ${fmtUsd(HACK.buyCost)} — it's in your DMs.`)], components: deskRows(store, who.id) }).catch(() => {});
    return true;
  }

  if (action === 'sellpick') {
    const idx = Number(i.values?.[0]);
    const pw = pwsOf(store, who.id)[idx];
    if (!pw || pw.sold) return answer(i, 'That password is gone or already sold.'), true;
    const mid = `hack_sell_${i.id}`;
    await i.showModal(new ModalBuilder().setCustomId(mid).setTitle('Sell a password to a caller').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('caller').setLabel('Caller to sell to (user ID)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(40).setPlaceholder('their Discord user ID')),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('price').setLabel('Price (play money)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20).setPlaceholder('e.g. 600m')),
    ));
    const sub = await i.awaitModalSubmit({ time: 300_000, filter: (m) => m.customId === mid && m.user.id === who.id }).catch(() => null);
    if (!sub) return true;
    if (pw.sold) return answer(sub, 'That password was already sold.'), true;
    const callerId = sub.fields.getTextInputValue('caller').replace(/[^0-9]/g, '');
    const price = money(sub.fields.getTextInputValue('price'));
    if (!/^\d{15,22}$/.test(callerId)) return answer(sub, '⚠️ Give the caller\'s user ID (a long number).'), true;
    if (callerId === who.id) return answer(sub, "You can't sell to yourself."), true;
    if (!isCaller(store, callerId)) return answer(sub, '⚠️ You can only sell passwords to players with the **Caller** job.'), true;
    if (!price) return answer(sub, 'Type a price like `600m`.'), true;
    if (price <= HACK.buyCost) return answer(sub, `\u26A0\uFE0F You paid ${fmtUsd(HACK.buyCost)} for it \u2014 sell it for **more than ${fmtUsd(HACK.buyCost)}** (e.g. \`500m\`).`), true;
    const o = { id: crypto.randomBytes(4).toString('hex'), hacker: who.id, caller: callerId, pwIndex: idx, owner: pw.owner, vaultId: pw.id, password: pw.password, price, t: Date.now(), status: 'open' };
    offers(store)[o.id] = o; store.dirty = true;
    const sent = await dm(client, callerId, { embeds: [offerEmbed(store, o)], components: [offerRow(o)] });
    return answer(sub, sent ? `✅ Offered the password to <@${callerId}> for ${fmtUsd(price)}. You'll be paid if they buy it.` : "⚠️ Couldn't DM that caller (their DMs may be closed)."), true;
  }

  if (action === 'salepick') {
    const idx = Number(i.values?.[0]);
    const pw = pwsOf(store, who.id)[idx];
    if (!pw || pw.sold || pw.listed) return answer(i, 'That password is gone, sold or already on sale.'), true;
    const mid = `hack_sale_${i.id}`;
    await i.showModal(new ModalBuilder().setCustomId(mid).setTitle('Put a password on the market').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('price').setLabel('Price (play money) any caller pays').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20).setPlaceholder('e.g. 600m')),
    ));
    const sub = await i.awaitModalSubmit({ time: 300_000, filter: (m) => m.customId === mid && m.user.id === who.id }).catch(() => null);
    if (!sub) return true;
    if (pw.sold || pw.listed) return answer(sub, 'That password was already sold or listed.'), true;
    const price = money(sub.fields.getTextInputValue('price'));
    if (!price) return answer(sub, 'Type a price like `600m`.'), true;
    if (price <= HACK.buyCost) return answer(sub, `\u26A0\uFE0F You paid ${fmtUsd(HACK.buyCost)} for it \u2014 sell it for **more than ${fmtUsd(HACK.buyCost)}** (e.g. \`500m\`).`), true;
    const l = { id: crypto.randomBytes(4).toString('hex'), hacker: who.id, pwIndex: idx, owner: pw.owner, vaultId: pw.id, password: pw.password, price, t: Date.now() };
    shop(store)[l.id] = l; pw.listed = l.id; store.dirty = true;
    return answer(sub, `🏷️ Put the password on the market for **${fmtUsd(price)}**. Any caller can buy it with \`${P}data\`.`), true;
  }
  return false;
}

export const dataCommand = {
  name: 'data', aliases: ['databases', 'buydata', 'market'], category: 'wallet',
  usage: 'data', description: 'Callers: buy vault-password databases hackers put on sale',
  async run(ctx) {
    const { store, user, message } = ctx;
    message?.delete?.().catch(() => {});
    if (!isCaller(store, user.id)) return user.send({ embeds: [makeEmbed({ color: PURPLE, title: '\uD83D\uDCC0 Callers only', description: `\`${P}data\` is for the **Caller** job \u2014 buy databases hackers put on sale. Apply with \`${P}jobs\`.` })] }).catch(() => {});
    const listings = Object.values(shop(store));
    const header = await user.send({ embeds: [makeEmbed({ color: PURPLE, title: '\uD83D\uDCC0 Database market',
      description: listings.length ? `**${listings.length}** vault password${listings.length === 1 ? '' : 's'} for sale. Pay the amount shown and you get the owner and password.` : 'No databases are for sale right now. Check back once a hacker lists one.' })] }).catch(() => null);
    if (!header) { message?.channel?.send({ content: `<@${user.id}> open your DMs to see the database market.`, allowedMentions: { users: [user.id] } }).then((m) => setTimeout(() => m.delete().catch(() => {}), 5000)).catch(() => {}); return; }
    for (const l of listings.sort((a, b) => a.price - b.price).slice(0, 10)) {
      await user.send({ embeds: [makeEmbed({ color: PURPLE, title: `\uD83D\uDCBE Vault password for sale`, description: [`Owner: <@${l.owner}>`, `**Amount to pay: ${fmtUsd(l.price)}**`, `Buy it to get the vault ID and password, then open the vault with \`${P}vault\`.`].join('\n') })],
        components: [new ActionRowBuilder().addComponents(btn(`hack:databuy:${l.id}`, `Pay ${fmtUsd(l.price).replace('.00', '')}`, ButtonStyle.Success, '\uD83D\uDCB0'))], allowedMentions: { parse: [] } }).catch(() => {});
    }
  },
};

export const hackCommand = {
  name: 'hack', aliases: ['hacker', 'database'], category: 'wallet',
  usage: 'hack', description: 'Hackers: buy vault passwords and sell them to callers',
  async run(ctx) {
    const { store, user, message } = ctx;
    message?.delete?.().catch(() => {});
    if (!isHacker(store, user.id)) return user.send({ embeds: [makeEmbed({ color: PURPLE, title: '👾 Hackers only', description: `\`${P}hack\` is for the **Hacker** job. Apply for it with \`${P}jobs\`.` })] }).catch(() => {});
    { const jail = jailProblem(store, user.id); if (jail) return user.send({ content: jail }).catch(() => {}); } // 👮 caught by the Police
    let dmErr = null;
    const sent = await user.send({ embeds: [deskEmbed(store, user.id)], components: deskRows(store, user.id) }).catch((e) => { dmErr = e; console.error(`[hack] couldn't DM ${user.id}:`, e?.code ?? '', e?.message ?? e); return null; });
    if (!sent) message?.channel?.send({ content: `<@${user.id}> I couldn't DM you. Reason: \`${dmErr?.code ?? '?'} ${dmErr?.message ?? dmErr ?? 'unknown'}\``, allowedMentions: { users: [user.id] } }).then((m) => setTimeout(() => m.delete().catch(() => {}), 15000)).catch(() => {});
  },
};
