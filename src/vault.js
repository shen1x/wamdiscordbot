// !vault: locked wallets. A player moves coins out of their wallet into a vault that's locked with a password.
// Anyone who knows the vault's ID and password can open it and take coins out (or put more in), the creator too.
//
//   !vault   a button row: "Create vault" and "Open vault". Passwords are typed in a pop-up (never in chat), and the
//            vault opens in a panel only that player can see: a wallet-style picture (balance, value chart, coins,
//            latest activity) with Deposit / Withdraw / Refresh / Lock buttons.
//
// Saved in data.json as data.vaults[id] = { id, name, owner, salt, hash, balances, netIn, hist, log, created }.
// Passwords are 6 numbers (4 before Dec 12: owners must reset an old 4-number one the next time they log in), stored only as a salted scrypt hash. 5 wrong passwords lock that player out of opening vaults for
// 10 minutes. 

import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { COINS, CONVERT_FEE, OWNER_IDS, PREFIX as P } from './config.js';
import { charge, walletUsd, equippedName, namesOf , spendableUsd } from './usernames.js';
import { typingCheck, checkFailed, clearCheckFails } from './jobcheck.js';
import { VAULT_TIERS, vaultBoost, nextVaultTier, ownVaultUsd } from './vaultboost.js';
import { sendKeep } from './dmreap.js';
import { COLORS, makeEmbed, badgesOf, scale, fmtUsd, fmtAmount, fmtPrice, fmtPct, parseAmount, resolveCoin, coinImage, coinEmoji, coinEmojiData, iconEmojiData, iconImage, upDot, downDot, sparkline, discordTime, safeHandler } from './util.js';
import { openCase, jailProblem } from './police.js';

const HEX = '0123456789abcdef';
// !vault only works in channels with this name (any server). Was channel 1581063777682460793 until Dec 11.
export const VAULT_CHANNEL_NAME = 'ㆍbots';
// the dot can be any of the look-alike middle dots Discord names use (ㆍ ・ · • ∙ ⋅ ･)
const isVaultChannel = (ch) => /^[\u318D\u30FB\u00B7\u2022\u2219\u22C5\uFF65]bots$/u.test((ch?.name ?? '').trim().toLowerCase());
const FAIL_LIMIT = 5, FAIL_WINDOW = 10 * 60_000;
const SESSION_MS = 10 * 60_000;

const vaults = (store) => (store.data.vaults ??= {});
// Vault IDs look like a7f2c9 / e82b4: 5 or 6 lowercase hex characters, starting with a letter (a-f), with at least
// one number in them. (Vaults made before Dec 11 keep their old 6-letter IDs like K7Q2MX.)
function newId(store) {
  let id;
  do {
    const len = 5 + crypto.randomInt(2);
    id = 'abcdef'[crypto.randomInt(6)] + Array.from({ length: len - 1 }, () => HEX[crypto.randomInt(16)]).join('');
  } while (vaults(store)[id] || !/\d/.test(id));
  return id;
}
/** Finds the vault id someone typed: new ids are lowercase (a7f2c9), old ones uppercase (K7Q2MX). */
function cleanId(t) {
  const raw = String(t ?? '').trim().replace(/^#/, '').replace(/[^A-Za-z0-9]/g, '');
  return [raw.toLowerCase(), raw.toUpperCase()].find((k) => storeRef?.data?.vaults?.[k]) ?? raw.toLowerCase();
}
let storeRef = null; // set by run() so cleanId can look both spellings up
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
// The code is also kept sealed (AES-256-GCM, key made from the bot token) so a breach can give hints.
// If the token changes, old seals can't be read and those vaults can't be breached until someone opens them again.
const SEAL_KEY = crypto.createHash('sha256').update(`vault-pin:${process.env.DISCORD_TOKEN ?? ''}`).digest();
function seal(pin) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', SEAL_KEY, iv);
  const enc = Buffer.concat([c.update(pin, 'utf8'), c.final()]);
  return `${iv.toString('hex')}.${c.getAuthTag().toString('hex')}.${enc.toString('hex')}`;
}
function unseal(v) {
  try {
    const [iv, tag, enc] = String(v.sealed ?? '').split('.');
    const d = crypto.createDecipheriv('aes-256-gcm', SEAL_KEY, Buffer.from(iv, 'hex'));
    d.setAuthTag(Buffer.from(tag, 'hex'));
    const pin = Buffer.concat([d.update(Buffer.from(enc, 'hex')), d.final()]).toString('utf8');
    return /^(\d{4}|\d{6})$/.test(pin) ? pin : null;
  } catch { return null; }
}
const PW_LEN = 6;
const PW_RE = /^\d{6}$/;
/** Old vaults still have a 4-number password until their owner resets it. */
const needsReset = (v) => v.pwLen !== PW_LEN;
// 🔓 Unlock: the owner can let Login skip the password for UNLOCK_MS. Only the owner, only while the password hasn't
// changed (a reset ends it), never on a frozen vault. Lock ends it early. Stored as v.unlock = { until, hash }.
const UNLOCK_MS = 30 * 60_000;
const unlockedFor = (v, uid) => Boolean(v && uid === v.owner && !v.frozen && !v.pendingTransfer && v.unlock?.until > Date.now() && v.unlock.hash === v.hash && !needsReset(v));
function setPassword(v, pw) {
  v.salt = crypto.randomBytes(16).toString('hex');
  v.hash = hashPw(pw, v.salt);
  v.sealed = seal(pw);
  v.pwLen = PW_LEN;
  v.pwChangedAt = Date.now();
}
function checkPw(v, pw) {
  const a = Buffer.from(hashPw(pw, v.salt), 'hex'), b = Buffer.from(v.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Wrong-password limits (in memory): per player, and per vault (so many accounts can't guess one vault).
const fails = new Map();
function blocked(key) { const f = fails.get(key); return f && f.n >= FAIL_LIMIT && Date.now() - f.t < FAIL_WINDOW ? f.t + FAIL_WINDOW : 0; }
function failed(key) { const f = fails.get(key); if (!f || Date.now() - f.t >= FAIL_WINDOW) fails.set(key, { n: 1, t: Date.now() }); else f.n++; }

const valueOf = (market, v) => Object.entries(v.balances ?? {}).reduce((t, [c, u]) => t + (COINS[c] && u > 0 ? market.usd(c, u) : 0), 0);
function snapshot(market, v) {
  (v.hist ??= []).push({ t: Date.now(), usd: valueOf(market, v) });
  if (v.hist.length > 500) v.hist.splice(0, v.hist.length - 500);
}

const names = new Map();
async function nameOf(client, uid) {
  if (names.has(uid)) return names.get(uid);
  const u = await client?.users?.fetch(uid).catch(() => null);
  const n = u ? (u.globalName ?? u.username) : 'someone';
  names.set(uid, n);
  return n;
}

const BLACK = 0x010101; // Discord treats 0 as "no colour", so this is the darkest black it shows

/** The private panel, in the same style as the !bal wallet: Portfolio (every coin) or one coin, a dropdown to
 *  switch, and Deposit / Withdraw / Lock buttons. Black embed. */
async function panel(ctx, v, who, view = 'portfolio', note = null, breached = null) {
  const { market, client } = ctx;
  const bal = (c) => v.balances?.[c] ?? 0;
  const held = Object.keys(COINS).filter((c) => bal(c) > 0).sort((a, b) => market.usd(b, bal(b)) - market.usd(a, bal(a)));
  const total = held.reduce((t, c) => t + market.usd(c, bal(c)), 0);
  if (view !== 'portfolio' && !held.includes(view)) view = 'portfolio';
  const hello = `Hello, ${equippedName(ctx.store, who.id) ?? namesOf(ctx.store, who.id)[0]?.[0] ?? who.globalName ?? who.username}`;
  const e = makeEmbed({ color: BLACK, thumbnail: view === 'portfolio' ? iconImage('wallet') : coinImage(view) })
    .setAuthor(breached
      // Someone else's vault (breached, or opened with the password): the OWNER's picture and name on top, their
      // badges in the text. Only the owner gets "Hello, name".
      ? { name: `${breached.breached ? 'Breached · ' : ''}${breached.user.globalName ?? breached.user.username}'s vault`, iconURL: breached.user.displayAvatarURL?.({ size: 64 }) }
      : { name: hello, iconURL: who.displayAvatarURL?.({ size: 64 }) });
  // The owner's own vault: "Hello, <claimed username>" like the wallet. Discord can't show custom emojis in the small
  // top line, so a player with badges gets the greeting (with badges) as the first line of the text instead.
  if (!breached && badgesOf(who.id)) {
    e.setAuthor(null);
    note = [`**${hello}** ${badgesOf(who.id)}`, note].filter(Boolean).join('\n');
  }
  if (breached) note = [`${breached.breached ? '🔓' : '🔐'} Vault of **${breached.user.globalName ?? breached.user.username}** (@${breached.user.username})${badgesOf(breached.user.id) ? ` ${badgesOf(breached.user.id)}` : ''}`, note].filter(Boolean).join('\n');
  if (!breached && unlockedFor(v, who.id)) note = [`🔓 **Unlocked** until <t:${Math.ceil(v.unlock.until / 1000)}:t>: **Login** won't ask for your password. **Lock** to lock it now.`, note].filter(Boolean).join('\n');
  if (!breached && who.id === v.owner && v.flagged) note = ['🚩 **Your vault has been flagged** — call the bank to reset your password (`!call bank`).', note].filter(Boolean).join('\n');
  if (view === 'portfolio') {
    const lines = held.map((c) => {
      const ch = market.change?.(c, '24h') ?? 0;
      return `${coinEmoji(c)} **${c}** · ${fmtUsd(market.usd(c, bal(c)))} · \`${fmtAmount(bal(c), c).replace(` ${c}`, '')}\` · ${ch >= 0 ? upDot() : downDot()} ${fmtPct(ch)}`;
    });
    e.setTitle(`Vault ${v.id}${v.name ? ` · ${v.name}` : ''}`)
      .setDescription([note, `### ${fmtUsd(total)}`, `Total balance · ${held.length} coin${held.length === 1 ? '' : 's'}`, '', lines.join('\n') || 'Empty. Press **Deposit** to move coins in.'].filter((l) => l != null).join('\n'));
  } else {
    const c = view;
    const ch = market.change?.(c, '24h') ?? 0;
    const acts = [];
    for (const x of (v.log ?? []).filter((x) => x.coin === c).slice(-6).reverse()) {
      if (x.kind === 'swap') { acts.push(`🔄 ${await nameOf(client, x.uid)} converted ${fmtUsd(x.usd)} into ${fmtAmount(x.units, c)} · ${discordTime(x.t, 'R')}`); continue; }
      acts.push(`${x.kind === 'in' ? '📥' : '📤'} ${await nameOf(client, x.uid)} ${x.kind === 'in' ? 'deposited' : 'withdrew'} ${fmtAmount(x.units, c)} · ${discordTime(x.t, 'R')}`);
    }
    e.setTitle(`${COINS[c].name} · Vault ${v.id} ${fmtUsd(total)}`).setDescription([
      note,
      `## ${coinEmoji(c)} ${fmtAmount(bal(c), c)}`,
      `### ${fmtUsd(market.usd(c, bal(c)))}`,
      `1 ${c} = ${fmtPrice(market.prices[c])} · ${ch >= 0 ? upDot() : downDot()} ${fmtPct(ch)} today`,
      market.spark ? `\`${sparkline(market.spark(c), 26)}\` 7d` : null,
      '',
      '**Activity**',
      acts.join('\n') || '*No activity yet.*',
    ].filter((l) => l != null).join('\n'));
  }
  // Vault interest (the owner's own vault only): the bonus they get right now (the full tier table was removed).
  if (v.owner === who.id && !v.frozen) {
    const boost = vaultBoost(ctx.store, market, who.id);
    const money = (m) => (m >= 1e12 ? `$${m / 1e12}T` : m >= 1e9 ? `$${m / 1e9}B` : m >= 1e6 ? `$${m / 1e6}M` : m >= 1e3 ? `$${+(m / 1e3).toFixed(1)}k` : `$${+(+m).toFixed(2)}`);
    const rows = VAULT_TIERS.slice().reverse().map(([m, b]) => (b === boost ? `▶ **${money(m)}+ · +${Math.round(b * 100)}%** ← you` : `${money(m)}+ · +${Math.round(b * 100)}%`));
    e.addFields({ name: '📈 Vault interest · extra on gambling wins & job pay', value: [
      boost ? `You get **+${Math.round(boost * 100)}%** right now.` : 'Keep **$100M+** in here to start earning.',
    ].join('\n') });
    void rows;
  }
  e.setFooter({ text: 'Anyone with the vault ID and password can open it' });
  const menu = new StringSelectMenuBuilder().setCustomId('vt_view').addOptions(
    { label: 'Portfolio', value: 'portfolio', description: `Total ${fmtUsd(total)}`, emoji: iconEmojiData('wallet') ?? '👛', default: view === 'portfolio' },
    ...held.slice(0, 24).map((c) => ({ label: COINS[c].name, value: c, description: `${fmtAmount(bal(c), c)} · ${fmtUsd(market.usd(c, bal(c)))}`.slice(0, 100), emoji: coinEmojiData(c), default: view === c })),
  );
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('vt_dep').setLabel('Deposit').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('vt_wd').setLabel('Withdraw').setStyle(ButtonStyle.Secondary),
    ...(who.id === v.owner ? [new ButtonBuilder().setCustomId('vt_pwreset').setLabel('Reset password').setEmoji('🔐').setStyle(ButtonStyle.Secondary)] : []),
    new ButtonBuilder().setCustomId('vt_lock').setLabel('Lock').setEmoji('🔒').setStyle(ButtonStyle.Primary),
    ...(who.id === v.owner && !breached ? [new ButtonBuilder().setCustomId('vt_unlock').setLabel(unlockedFor(v, who.id) ? 'Unlocked · reset to 30 min' : 'Unlock 30 min').setEmoji('🔓').setStyle(ButtonStyle.Success)] : []),
  );
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(menu), buttons], files: [], attachments: [] };
}

function modal(id, title, inputs) {
  const m = new ModalBuilder().setCustomId(id).setTitle(title);
  for (const [cid, label, opts = {}] of inputs) {
    const t = new TextInputBuilder().setCustomId(cid).setLabel(label).setStyle(opts.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(opts.required ?? true).setMaxLength(opts.max ?? 64);
    if (opts.min) t.setMinLength(opts.min);
    if (opts.placeholder) t.setPlaceholder(opts.placeholder.slice(0, 100));
    if (opts.value) t.setValue(opts.value);
    m.addComponents(new ActionRowBuilder().addComponents(t));
  }
  return m;
}

/** Moves coins between the player's wallet and the vault. dir 'in' = deposit, 'out' = withdraw. */
function move(ctx, v, uid, dir, coinText, amountText) {
  const { store, market } = ctx;
  const coin = resolveCoin(coinText?.trim());
  if (!coin) return { error: `\`${coinText}\` isn't a coin. Use one of: ${Object.keys(COINS).join(', ')}.` };
  const have = dir === 'in' ? store.get(uid, coin) : (v.balances?.[coin] ?? 0);
  const units = parseAmount(amountText, coin, have, market.prices[coin]);
  if (!units) return { error: `\`${amountText}\` isn't a valid amount. Try \`0.5\`, \`$100\`, \`half\` or \`all\`.` };
  if (units > have) return { error: dir === 'in' ? `You only have ${fmtAmount(have, coin)} in your wallet.` : `The vault only has ${fmtAmount(have, coin)}.` };
  if (dir === 'in') {
    if (!store.take(uid, coin, units)) return { error: "You don't have that much." };
    (v.balances ??= {})[coin] = (v.balances[coin] ?? 0) + units;
  } else {
    v.balances[coin] -= units;
    if (v.balances[coin] <= 0) delete v.balances[coin];
    store.add(uid, coin, units);
  }
  const usd = market.usd(coin, units);
  v.netIn = (v.netIn ?? 0) + (dir === 'in' ? usd : -usd);
  (v.log ??= []).push({ t: Date.now(), uid, kind: dir, coin, units, usd });
  if (v.log.length > 100) v.log.splice(0, v.log.length - 100);
  snapshot(market, v);
  store.dirty = true;
  return { coin, units, usd };
}

/** Opens the private vault panel for `who` (after create or login) and handles its buttons. */
async function openSession(ctx, sub, v, note, followUp = false, wasBreached = false) {
  const { store } = ctx;
  const who = sub.user;
  // Not the owner's own vault: show the owner's info, not the person who opened it.
  let breached = null;
  if (v.owner !== who.id) {
    const owner = await ctx.client?.users?.fetch(v.owner).catch(() => null);
    if (owner) breached = { user: owner, breached: wasBreached };
  }
  let view = 'portfolio';
  let msg;
  if (followUp) msg = await sub.followUp({ ...(await panel(ctx, v, who, view, note, breached)), flags: MessageFlags.Ephemeral }).catch(() => null);
  else {
    await sub.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
    msg = await sub.editReply(await panel(ctx, v, who, view, note, breached)).catch(() => null);
  }
  if (!msg?.createMessageComponentCollector) return;
  const collector = msg.createMessageComponentCollector({ time: SESSION_MS });
  collector.on('collect', safeHandler('vault', async (i) => {
    const live = vaults(store)[v.id];
    if (live?.frozen) { collector.stop(); return i.update({ embeds: [makeEmbed({ color: BLACK, description: frozenText(live) })], components: [], files: [], attachments: [] }); }
    if (!live || live.hash !== v.hash) { collector.stop(); return i.update({ embeds: [makeEmbed({ color: BLACK, description: '🔒 This vault was closed or its password changed. Open it again.' })], components: [], files: [], attachments: [] }); }
    if (i.customId === 'vt_unlock') {
      if (who.id !== live.owner) return i.reply({ content: 'Only the vault owner can unlock it.', flags: MessageFlags.Ephemeral });
      live.unlock = { until: Date.now() + UNLOCK_MS, hash: live.hash };
      store.dirty = true;
      return i.update(await panel(ctx, live, who, view, null, breached));
    }
    if (i.customId === 'vt_lock' && who.id === live.owner && live.unlock) { delete live.unlock; store.dirty = true; } // 🔒 locking ends an unlock
    if (i.customId === 'vt_lock') { collector.stop('locked'); return i.update({ embeds: [makeEmbed({ color: BLACK, description: `🔒 Vault **${v.id}** locked. You can dismiss this message.` })], components: [], files: [], attachments: [] }); }
    if (i.customId === 'vt_view') { view = i.values[0]; return i.update(await panel(ctx, live, who, view, null, breached)); }
    if (i.customId === 'vt_pwreset') {
      if (who.id !== live.owner) return i.reply({ content: 'Only the vault owner can reset the password.', flags: MessageFlags.Ephemeral });
      if (live.pwReset) return i.reply({ content: '🔐 A reset is already pending for this vault (waiting for a banker).', flags: MessageFlags.Ephemeral });
      const rmid = `vt_rpm_${i.id}`;
      await i.showModal(modal(rmid, 'Reset your vault password', [
        ['pw', 'New password (6 numbers)', { placeholder: 'e.g. 482193', min: 6, max: 6 }],
        ['pw2', 'New password again', { min: 6, max: 6 }],
      ]));
      const rs = await i.awaitModalSubmit({ time: 180_000, filter: (m) => m.customId === rmid && m.user.id === who.id }).catch(() => null);
      if (!rs) return;
      const npw = rs.fields.getTextInputValue('pw').trim();
      if (!PW_RE.test(npw)) return rs.reply({ content: '⚠️ The password has to be exactly 6 numbers, like `482193`.', flags: MessageFlags.Ephemeral });
      if (npw !== rs.fields.getTextInputValue('pw2').trim()) return rs.reply({ content: "⚠️ The two passwords don't match.", flags: MessageFlags.Ephemeral });
      const fresh = vaults(store)[v.id];
      if (!fresh || fresh.frozen) return rs.reply({ content: fresh ? frozenText(fresh) : '⚠️ That vault is gone.', flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      if (fresh.pwReset) return rs.reply({ content: '🔐 A reset is already pending for this vault.', flags: MessageFlags.Ephemeral });
      fresh.pwReset = { pw: npw, at: Date.now(), by: who.id };
      store.dirty = true;
      tellBankers(ctx, makeEmbed({ color: 0x6f8bff, title: '🔐 Password reset request', thumbnail: who.displayAvatarURL?.({ size: 128 }), description: [
        `**${who.globalName ?? who.username}** (<@${who.id}>) wants to reset their vault password.`, // vault ID hidden from bankers
        `Approve it, set a fee (${feeRangeText()}) and you earn **${Math.round(PW_RESET_CUT * 100)}%** of it.`,
      ].join('\n') }), [resetRow(fresh.id)]);
      return rs.reply({ content: `🔐 Reset requested for vault \`${fresh.id}\`. A banker has to approve it and sets the fee (${feeRangeText()}); you'll get the new password in your DMs once they do.`, flags: MessageFlags.Ephemeral });
    }
    const dir = i.customId === 'vt_dep' ? 'in' : 'out';
    const mid = `vt_amt_${i.id}`;
    const held = dir === 'out' ? Object.keys(live.balances ?? {}).filter((c) => live.balances[c] > 0) : [];
    await i.showModal(modal(mid, dir === 'in' ? 'Deposit into vault' : 'Withdraw from vault', [
      ['coin', 'Coin', { placeholder: dir === 'out' && held.length ? held.join(', ') : 'BTC, ETH, USDT, SOL…', max: 12, value: view !== 'portfolio' ? view : held.length === 1 ? held[0] : '' }],
      ['amount', 'Amount (coins, $ amount, half or all)', { placeholder: 'e.g. 0.5, $100, half, all', max: 24 }],
    ]));
    const s = await i.awaitModalSubmit({ time: 120_000, filter: (m) => m.customId === mid && m.user.id === who.id }).catch(() => null);
    if (!s) return;
    const r = move(ctx, live, who.id, dir, s.fields.getTextInputValue('coin'), s.fields.getTextInputValue('amount'));
    if (r.error) return s.update(await panel(ctx, live, who, view, `⚠️ ${r.error}`, breached)).catch(() => {});
    // (no DM to the creator when someone else withdraws: owner request, Dec 11)
    if (dir === 'out' && who.id !== live.owner) openCase(ctx.client, store, { kind: 'theft', suspect: who.id, victim: live.owner, usd: r.usd }); // 👮 Police (police.js)
    // Bankers (the !jobs Banker job) get a DM about every deposit and withdrawal.
    tellBankers(ctx, makeEmbed({ color: dir === 'in' ? COLORS.win : COLORS.lose, title: dir === 'in' ? '📥 Vault deposit' : '📤 Vault withdrawal', description: [
      `**${who.globalName ?? who.username}** (<@${who.id}>) ${dir === 'in' ? 'deposited' : 'withdrew'} **${fmtAmount(r.units, r.coin)}** (${fmtUsd(r.usd)}) ${dir === 'in' ? 'into' : 'from'} a vault.`, // vault ID hidden from bankers
      `Owner: <@${live.owner}>${live.owner === who.id ? ' (their own vault)' : breached?.breached ? ' · **breached vault**' : ''} · vault now holds ${fmtUsd(valueOf(ctx.market, live))} · ${discordTime(Date.now(), 'R')}`,
    ].join('\n') }));
    return s.update(await panel(ctx, live, who, view, `✅ ${dir === 'in' ? 'Deposited' : 'Withdrew'} ${fmtAmount(r.units, r.coin)} (${fmtUsd(r.usd)}).`, breached)).catch(() => {});
  }));
  collector.on('end', (_, why) => { if (why === 'time') (followUp ? sub.webhook.editMessage(msg, { components: [] }) : sub.editReply({ components: [] })).catch(() => {}); });
}

// ── Breaching ──
// Crack someone else's vault code like Wordle: 3 guesses at the code (6 numbers; 4 on old vaults not reset yet). After each guess every number gets
// 🟩 (right number, right spot), 🟨 (in the code, other spot) or ⬛ (not in the code). Crack it and the vault opens
// for you (you can withdraw). One breach every BREACH_COOLDOWN per player; one breach at a time per vault; you
// can't breach your own vault. The creator isn't DMed about breaches.
const BREACH = { guesses: 3, timeMs: 3 * 60_000, cooldownMs: 10 * 60_000, sameVaultMs: 2 * 24 * 60 * 60_000 }; // 2 days before the same person can try the same vault again
const breaching = new Set(); // vault ids being breached right now

/** Wordle-style marks for a guess against the code (handles repeated numbers). */
export function marks(code, guess) {
  const n = code.length;
  const out = Array(n).fill('⬛');
  const left = {};
  for (let k = 0; k < n; k++) { if (guess[k] === code[k]) out[k] = '🟩'; else left[code[k]] = (left[code[k]] ?? 0) + 1; }
  for (let k = 0; k < n; k++) if (out[k] !== '🟩' && left[guess[k]] > 0) { out[k] = '🟨'; left[guess[k]]--; }
  return out;
}

/** DMs everyone who has the Banker job (see jobs.js). */
const BANKER_WARNING = '\u26A0\uFE0F Keep vault IDs secret. Leaking a vault ID = banned from the vault (job removed).';
function tellBankers(ctx, embed, components = []) {
  try { if (embed && !embed.data?.footer) embed.setFooter({ text: BANKER_WARNING }); } catch { /* ignore */ }
  for (const [uid, u] of Object.entries(ctx.store.data.users ?? {})) {
    if (u?.job?.id !== 'banker') continue;
    ctx.client?.users?.fetch(uid).then((b) => b.send({ embeds: [embed], components, allowedMentions: { parse: [] } })).catch(() => {});
  }
}

// ── Freezing (Bankers) ──
// After a vault is breached, every Banker's DM has a "Freeze vault" button (it keeps working after a restart).
// The first Banker to press it freezes the vault: nobody can open, deposit, withdraw or breach it any more. The owner
// gets their coins back by making a new vault (the $660M new-vault fee): the frozen vault's coins move into the new
// one, and the Banker who froze it gets FREEZE_CUT of that fee.
const FREEZE_CUT = 0.45;
const frozenText = (v) => (v.pendingTransfer
  ? `🧊 Vault **${v.id}** is frozen and waiting for a Banker to transfer its coins into vault **${v.pendingTransfer.to}**. If no Banker does, they move automatically ${discordTime((v.pendingTransfer.at ?? Date.now()) + TRANSFER_AUTO_MS, 'R')}.`
  : `🧊 Vault **${v.id}** is frozen by a Banker after a breach. Nobody can open it. The owner can get its coins back by making a new vault with **Create vault** in \`${P}vault\` (a Banker then transfers them).`);
const freezeRow = (id, disabled = false, label = 'Freeze vault') => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`vtfreeze:${id}`).setLabel(label).setEmoji('🧊').setStyle(ButtonStyle.Primary).setDisabled(disabled),
);
const resetRow = (id, disabled = false, label = 'Approve reset') => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`vtresetok:${id}`).setLabel(label).setEmoji('🔐').setStyle(ButtonStyle.Success).setDisabled(disabled),
);
const flagRow = (id, disabled = false, label = 'Flag vault') => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`vtflag:${id}`).setLabel(label).setEmoji('🚩').setStyle(ButtonStyle.Danger).setDisabled(disabled),
);
/** A banker flags a vault whose password was bought: marks it and warns the owner to reset. */
async function handleFlag(i, store) {
  const id = i.customId.slice('vtflag:'.length);
  const v = vaults(store)[id];
  const say = (c) => i.reply({ content: c, flags: MessageFlags.Ephemeral }).catch(() => {});
  if (store.peek(i.user.id)?.job?.id !== 'banker') { await say('Only Bankers can flag vaults.'); return true; }
  if (!v) { await i.update({ components: [flagRow(id, true, 'Vault closed')] }).catch(() => {}); return true; }
  if (v.flagged) { await i.update({ components: [flagRow(id, true, v.flagged.by === i.user.id ? 'You flagged it' : 'Already flagged')] }).catch(() => {}); return true; }
  v.flagged = { by: i.user.id, at: Date.now() };
  store.dirty = true;
  console.log(`[vault] ${i.user.id} flagged vault ${id} (password compromised).`);
  await i.update({ components: [flagRow(id, true, 'You flagged it')] }).catch(() => {});
  await i.followUp({ content: `🚩 You flagged that vault. The owner will see the warning when they log in.`, flags: MessageFlags.Ephemeral }).catch(() => {});
  return true;
}

const transferRow = (id, disabled = false, label = 'Transfer now') => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`vttransfer:${id}`).setLabel(label).setEmoji('🏦').setStyle(ButtonStyle.Success).setDisabled(disabled),
);

/** Transfer now in a Banker's DM: moves a frozen vault's coins into the owner's new vault, then closes it. */
// A frozen vault waiting for a transfer (its owner made a new vault) gets moved automatically if no Banker presses
// Transfer now within TRANSFER_AUTO_MS, so the money can never get stuck (no Bankers online, a Banker failed the check…).
const TRANSFER_AUTO_MS = 10 * 60_000;

/** The owner's vault the coins should go to: the one the transfer was made for, else their newest open vault. */
function transferTarget(store, old) {
  const named = vaults(store)[old.pendingTransfer?.to];
  if (named && named.owner === old.owner && !named.pendingTransfer && !named.frozen) return named;
  return Object.values(vaults(store)).filter((x) => x.owner === old.owner && !x.pendingTransfer && !x.frozen && x.id !== old.id).sort((a, b) => (b.created ?? 0) - (a.created ?? 0))[0] ?? null;
}

/** Moves every coin from frozen vault `id` into its owner's new vault and closes it. Returns { target, moved, usd } or null. */
function completeTransfer(store, market, id, by) {
  const old = vaults(store)[id];
  if (!old?.pendingTransfer) return null;
  const target = transferTarget(store, old);
  if (!target) return null;
  const moved = Object.entries(old.balances ?? {}).filter(([c, u]) => COINS[c] && u > 0);
  for (const [c, u] of moved) target.balances[c] = (target.balances[c] ?? 0) + u;
  const usd = market ? moved.reduce((t, [c, u]) => t + market.usd(c, u), 0) : 0;
  target.netIn = (target.netIn ?? 0) + usd;
  (target.log ??= []).push(...moved.map(([c, u]) => ({ t: Date.now(), uid: by, kind: 'in', coin: c, units: u, usd: market ? market.usd(c, u) : 0, transfer: old.id })));
  if (target.log.length > 100) target.log.splice(0, target.log.length - 100);
  if (market) snapshot(market, target);
  delete vaults(store)[id];
  store.dirty = true;
  console.log(`[vault] ${by} transferred frozen vault ${id} into ${target.id} (${usd.toFixed(2)} USD).`);
  return { target, moved, usd };
}

/** Called every minute (index.js): finishes transfers no Banker handled in time. */
export function autoTransfers(store, market, client) {
  for (const v of Object.values(vaults(store))) {
    if (!v.pendingTransfer || Date.now() - (v.pendingTransfer.at ?? 0) < TRANSFER_AUTO_MS) continue;
    const r = completeTransfer(store, market, v.id, 'auto');
    if (!r) continue; // the owner has no open vault right now: it waits until they make one
    client?.users?.fetch(v.owner).then((u) => u.send({ embeds: [makeEmbed({ color: COLORS.win, title: '🏦 Coins moved to your new vault', description: `The coins from your frozen vault (${r.moved.map(([c, u]) => fmtAmount(u, c)).join(', ') || 'nothing'}, ${fmtUsd(r.usd)}) are now in your vault **${r.target.id}**.` })] })).catch(() => {});
  }
}

async function handleTransfer(i, store, market) {
  const id = i.customId.slice('vttransfer:'.length);
  const say = (content) => i.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
  if (store.peek(i.user.id)?.job?.id !== 'banker') { await say('Only Bankers can transfer vault funds.'); return true; }
  const old = vaults(store)[id];
  if (!old?.pendingTransfer) { await i.update({ components: [transferRow(id, true, 'Already transferred')] }).catch(() => {}); return true; }
  // typing check: one try per vault
  const key = `transfer:${i.user.id}:${id}`;
  if (checkFailed(store, key)) { await say(`You failed the check for this transfer, so you can't do it.`); return true; }
  const chk = await typingCheck(i, store, key, 'Transfer funds: security check');
  if (!chk.ok) return true;
  i = chk.sub;
  if (!vaults(store)[id]?.pendingTransfer) { await i.update({ components: [transferRow(id, true, 'Already transferred')] }).catch(() => {}); return true; }
  const r = completeTransfer(store, market, id, i.user.id);
  if (!r) { await say(`<@${old.owner}> doesn't have a vault to move the coins into right now.`); return true; }
  const { moved, usd } = r;
  await i.update({ components: [transferRow(id, true, 'Transferred')] }).catch(() => {});
  await i.followUp({ content: `🏦 Moved ${moved.map(([c, u]) => fmtAmount(u, c)).join(', ') || 'nothing'} (${fmtUsd(usd)}) from <@${old.owner}>'s frozen vault into their new vault.`, allowedMentions: { parse: [] } }).catch(() => {});
  return true;
}

/** The Freeze and Transfer buttons in a Banker's DM. Returns true if it handled the interaction. */
async function handleResetApprove(i, store, market) {
  const id = i.customId.slice('vtresetok:'.length);
  const v = vaults(store)[id];
  const say = (c) => i.reply({ content: c, flags: MessageFlags.Ephemeral }).catch(() => {});
  if (store.peek(i.user.id)?.job?.id !== 'banker') { await say('Only Bankers can approve password resets.'); return true; }
  if (!v) { await i.update({ components: [resetRow(id, true, 'Vault closed')] }).catch(() => {}); return true; }
  if (!v.pwReset) { await i.update({ components: [resetRow(id, true, 'Already handled')] }).catch(() => {}); return true; }
  if (v.owner === i.user.id) { await say("You can't approve your own reset."); return true; }
  // the banker picks the fee ($15M–$60M); the player is charged it now
  const fmid = `vt_fee_${i.id}`;
  await i.showModal(modal(fmid, `Reset fee · ${feeRangeText()}`, [['fee', `Fee in $ (${PW_RESET_MIN}–${PW_RESET_MAX})`, { placeholder: 'e.g. 30' }]]));
  const fs = await i.awaitModalSubmit({ time: 180_000, filter: (m) => m.customId === fmid && m.user.id === i.user.id }).catch(() => null);
  if (!fs) return true;
  const fee = Math.round(Number(fs.fields.getTextInputValue('fee').replace(/[^0-9.]/g, '')) * 100) / 100;
  if (!(fee >= PW_RESET_MIN && fee <= PW_RESET_MAX)) return fs.reply({ content: `⚠️ Pick a fee between ${feeRangeText()} (e.g. \`30\`).`, flags: MessageFlags.Ephemeral }).catch(() => {}), true;
  const fresh = vaults(store)[id];
  if (!fresh?.pwReset) return fs.reply({ content: 'This reset was already handled.', flags: MessageFlags.Ephemeral }).catch(() => {}), true;
  const { pw } = fresh.pwReset;
  if (!charge(store, market, fresh.owner, fee)) return fs.reply({ content: `⚠️ The player can't afford ${fmtUsd(fee)} right now. Pick a lower fee or ask them to top up.`, flags: MessageFlags.Ephemeral }).catch(() => {}), true;
  setPassword(fresh, pw);
  delete fresh.pwReset;
  const cut = Math.floor(fee * PW_RESET_CUT * 100) / 100;
  const units = Math.round((cut / (market?.prices?.USDT || 1)) * scale('USDT'));
  if (units > 0) store.add(i.user.id, 'USDT', units);
  store.dirty = true;
  console.log(`[vault] ${i.user.id} approved password reset for vault ${id}, fee ${fee}, earned ${cut}.`);
  await i.editReply?.({ components: [resetRow(id, true, 'You approved it')] }).catch(() => {});
  await fs.reply({ content: `🔐 You approved <@${fresh.owner}>'s vault password reset, charged them **${fmtUsd(fee)}** and earned **${fmtUsd(cut)}**.`, flags: MessageFlags.Ephemeral }).catch(() => {});
  i.client?.users?.fetch(fresh.owner).then((o) => sendKeep(o, { content: `**This is your vault info** only the bank will ask for your vault id.\nID: ${fresh.id}\npassword: ${pw}\n-# Reset fee charged: ${fmtUsd(fee)}.` })).catch(() => {});
  return true;
}

/** A player calling the bank (!call bank) presses this to reset their vault password (a banker then approves). */
async function handleCallReset(i, store, market) {
  const id = i.customId.slice('vtcallreset:'.length);
  const v = vaults(store)[id];
  const who = i.user;
  if (!v) return i.reply({ content: '⚠️ That vault is gone.', flags: MessageFlags.Ephemeral }).catch(() => {}), true;
  if (v.owner !== who.id) return i.reply({ content: "⚠️ Only the vault's owner can do this.", flags: MessageFlags.Ephemeral }).catch(() => {}), true;
  if (v.frozen) return i.reply({ content: frozenText(v), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {}), true;
  if (v.pwReset) return i.reply({ content: '🔐 A reset is already pending for this vault (waiting for a banker).', flags: MessageFlags.Ephemeral }).catch(() => {}), true;
  const mid = `vt_crm_${i.id}`;
  await i.showModal(modal(mid, 'Reset your vault password', [
    ['pw', 'New password (6 numbers)', { placeholder: 'e.g. 482193', min: 6, max: 6 }],
    ['pw2', 'New password again', { min: 6, max: 6 }],
  ]));
  const rs = await i.awaitModalSubmit({ time: 180_000, filter: (m) => m.customId === mid && m.user.id === who.id }).catch(() => null);
  if (!rs) return true;
  const npw = rs.fields.getTextInputValue('pw').trim();
  if (!PW_RE.test(npw)) return rs.reply({ content: '⚠️ The password has to be exactly 6 numbers, like `482193`.', flags: MessageFlags.Ephemeral }).catch(() => {}), true;
  if (npw !== rs.fields.getTextInputValue('pw2').trim()) return rs.reply({ content: "⚠️ The two passwords don't match.", flags: MessageFlags.Ephemeral }).catch(() => {}), true;
  const fresh = vaults(store)[id];
  if (!fresh || fresh.frozen) return rs.reply({ content: fresh ? frozenText(fresh) : '⚠️ That vault is gone.', flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {}), true;
  if (fresh.pwReset) return rs.reply({ content: '🔐 A reset is already pending.', flags: MessageFlags.Ephemeral }).catch(() => {}), true;
  fresh.pwReset = { pw: npw, at: Date.now(), by: who.id };
  store.dirty = true;
  const ctx = { store, client: i.client, market };
  tellBankers(ctx, makeEmbed({ color: 0x6f8bff, title: '🔐 Password reset request', thumbnail: who.displayAvatarURL?.({ size: 128 }), description: [
    `**${who.globalName ?? who.username}** (<@${who.id}>) called the bank to reset their vault password.`, // vault ID hidden from bankers
    `Approve it, set a fee (${feeRangeText()}) and you earn **${Math.round(PW_RESET_CUT * 100)}%** of it.`,
  ].join('\n') }), [resetRow(fresh.id)]);
  return rs.reply({ content: `🔐 You called the bank to reset vault \`${fresh.id}\`. A banker has to approve it and sets the fee (${feeRangeText()}); you'll get the new password in your DMs once they do.`, flags: MessageFlags.Ephemeral }).catch(() => {}), true;
}

// ── Bank call (!call bank): a player messages a banker through the bot and goes through a password reset ──
const bankCalls = (store) => (store.data.bankCalls ??= {});
const bankerUids = (store) => Object.entries(store.data.users ?? {}).filter(([, u]) => u?.job?.id === 'banker').map(([uid]) => uid);
const dmUser = (client, uid, payload) => client?.users?.fetch(uid).then((u) => u.send({ allowedMentions: { parse: [] }, ...payload })).catch(() => null);
const bcPlayerRow = (c) => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`bc:reply:${c.id}`).setLabel('Message banker').setEmoji('💬').setStyle(ButtonStyle.Secondary));
const bcBankerRow = (c) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`bc:msgp:${c.id}`).setLabel('Message player').setEmoji('💬').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(`bc:askvid:${c.id}`).setLabel('Ask for vault ID').setEmoji('🔑').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(`bc:reset:${c.id}`).setLabel('Start reset').setEmoji('🔐').setStyle(ButtonStyle.Success),
);
const bcSendVidRow = (c) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`bc:sendvid:${c.id}`).setLabel('Send vault ID').setEmoji('🔑').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId(`bc:reply:${c.id}`).setLabel('Message banker').setEmoji('💬').setStyle(ButtonStyle.Secondary),
);
const bcBankerEmbed = (c, player) => makeEmbed({ color: 0x6f8bff, title: '📞 A player called the bank', thumbnail: player?.displayAvatarURL?.({ size: 128 }), description: [
  `**${player?.globalName ?? player?.username ?? c.uid}** (<@${c.uid}>) wants help resetting their vault password.`, // vault ID hidden from bankers
  `Get their **vault ID** first (**Ask for vault ID**), then press **Start reset** to send them the reset (they set a new password; you approve it, set the fee ${feeRangeText()} and earn ${Math.round(PW_RESET_CUT * 100)}%).`,
].join('\n') });

/** !call bank — open a conversation with the bankers to reset a password. */
export async function startBankCall(ctx) {
  const { store, user, client } = ctx;
  const vault = Object.values(vaults(store)).find((v) => v.owner === user.id && !v.frozen && !v.pendingTransfer);
  if (!vault) return ctx.reply({ embeds: [makeEmbed({ user, color: 0x6f8bff, title: '📞 Call the bank', description: `You don't have a vault. Make one with \`${P}vault\`.` })] });
  let call = Object.values(bankCalls(store)).find((c) => c.uid === user.id && c.status !== 'done');
  if (!call) { call = { id: crypto.randomBytes(4).toString('hex'), uid: user.id, vaultId: vault.id, banker: null, status: 'open', t: Date.now(), msgs: [] }; bankCalls(store)[call.id] = call; }
  else call.vaultId = vault.id;
  store.dirty = true;
  const player = await client?.users?.fetch(user.id).catch(() => null);
  tellBankers(ctx, bcBankerEmbed(call, player), [bcBankerRow(call)]);
  return ctx.reply({ embeds: [makeEmbed({ user, color: 0x6f8bff, title: '📞 You called the bank', description: `A banker will message you in your DMs about resetting vault \`${vault.id}\`. You can message them here too, and they'll walk you through the reset.` })], components: [bcPlayerRow(call)], allowedMentions: { parse: [] } });
}

async function bcModal(i, title, inputs) {
  const mid = `bc_m_${i.id}`;
  await i.showModal(modal(mid, title, inputs));
  return i.awaitModalSubmit({ time: 300_000, filter: (m) => m.customId === mid && m.user.id === i.user.id }).catch(() => null);
}

async function handleBankCall(i, store) {
  const [, action, id] = i.customId.split(':');
  const c = bankCalls(store)[id];
  const who = i.user;
  const client = i.client;
  const ephem = (content) => i.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
  if (!c) { await ephem('That bank call is over.'); return true; }
  const isBanker = store.peek(who.id)?.job?.id === 'banker' || OWNER_IDS.has(who.id);

  if (action === 'sendvid') {
    if (who.id !== c.uid) { await ephem("That's not your bank call."); return true; }
    const sub = await bcModal(i, 'Send your vault ID', [['vid', 'Your vault ID', { max: 12, placeholder: 'e.g. a7f2c9' }]]);
    if (!sub) return true;
    const vid = sub.fields.getTextInputValue('vid').trim();
    c.providedVaultId = vid; store.dirty = true;
    const banker = c.banker ? [c.banker] : bankerUids(store);
    for (const uid of banker) dmUser(client, uid, { embeds: [makeEmbed({ color: 0x6f8bff, title: '🔑 Vault ID · bank call', thumbnail: who.displayAvatarURL?.({ size: 128 }), description: `**${who.globalName ?? who.username}** (<@${who.id}>) sent their vault ID: **\`${vid || '(empty)'}\`**` })], components: [bcBankerRow(c)] });
    await sub.reply({ content: '✅ Sent your vault ID to the bank.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (action === 'reply') {
    if (who.id !== c.uid) { await ephem("That's not your bank call."); return true; }
    const sub = await bcModal(i, 'Message the bank', [['text', 'Message to the banker', { long: true, max: 1000 }]]);
    if (!sub) return true;
    const text = sub.fields.getTextInputValue('text').trim();
    (c.msgs ??= []).push({ from: 'player', text, t: Date.now() }); store.dirty = true;
    const targets = c.banker ? [c.banker] : bankerUids(store);
    let sent = 0;
    for (const uid of targets) if (await dmUser(client, uid, { embeds: [makeEmbed({ color: 0x6f8bff, title: '💬 Reply · bank call', thumbnail: who.displayAvatarURL?.({ size: 128 }), description: `**${who.globalName ?? who.username}** (<@${who.id}>) says:\n>>> ${text}` })], components: [bcBankerRow(c)] })) sent++;
    await sub.reply({ content: sent ? '✅ Sent to the bank.' : '⚠️ No banker is available right now.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (!isBanker) { await ephem('Only bankers can do that.'); return true; }
  if (action === 'askvid') {
    const sub = await bcModal(i, 'Ask for vault ID', [['note', 'Message (optional)', { long: true, required: false, max: 500 }]]);
    if (!sub) return true;
    const note = sub.fields.getTextInputValue('note').trim();
    c.banker ??= who.id; store.dirty = true;
    const ok = await dmUser(client, c.uid, { embeds: [makeEmbed({ color: 0x6f8bff, title: '🔑 The bank needs your vault ID', description: `${note ? `>>> ${note}\n\n` : ''}Press **Send vault ID** so the bank can verify you before resetting your password.\n-# Only your vault ID. The bank never asks for your vault password.` })], components: [bcSendVidRow(c)] });
    await i.reply({ content: ok ? '✅ Asked the player for their vault ID.' : "⚠️ Couldn't DM the player.", flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (action === 'msgp') {
    const sub = await bcModal(i, 'Message the player', [['text', 'Message to the player', { long: true, max: 1000 }]]);
    if (!sub) return true;
    const text = sub.fields.getTextInputValue('text').trim();
    c.banker ??= who.id; (c.msgs ??= []).push({ from: 'banker', uid: who.id, text, t: Date.now() }); store.dirty = true;
    const ok = await dmUser(client, c.uid, { embeds: [makeEmbed({ color: 0x6f8bff, title: '🏦 The bank', description: `**${who.globalName ?? who.username}** (Banker) says:\n>>> ${text}` })], components: [bcPlayerRow(c)] });
    await sub.reply({ content: ok ? '✅ Sent to the player.' : "⚠️ Couldn't DM the player.", flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (action === 'reset') {
    const v = vaults(store)[c.vaultId];
    if (!v) { await ephem('That vault is gone.'); return true; }
    if (String(c.providedVaultId ?? '').trim().toLowerCase() !== c.vaultId.toLowerCase()) {
      await ephem(c.providedVaultId ? `⚠️ The vault ID they sent (\`${c.providedVaultId}\`) doesn't match their vault. Ask again before resetting.` : '⚠️ Get the player\'s vault ID first — press **Ask for vault ID**.');
      return true;
    }
    c.banker ??= who.id; store.dirty = true;
    const ok = await dmUser(client, c.uid, { embeds: [makeEmbed({ color: 0x6f8bff, title: '🔐 Reset your vault password', description: `The bank is ready to reset your vault \`${v.id}\`. Press **Reset password** to set a new one; the banker approves it and sets the fee (${feeRangeText()}).` })], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`vtcallreset:${v.id}`).setLabel('Reset password').setEmoji('🔐').setStyle(ButtonStyle.Success))] });
    await i.reply({ content: ok ? '✅ Sent the player the reset button. They set a new password and pay; then you approve it.' : "⚠️ Couldn't DM the player.", flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  return false;
}

export async function handleVaultButton(i, store, market = null) {
  if (i.isButton?.() && i.customId.startsWith('bc:')) return handleBankCall(i, store);
  if (i.isButton?.() && i.customId.startsWith('vtcallreset:')) return handleCallReset(i, store, market);
  if (i.isButton?.() && i.customId.startsWith('vtflag:')) return handleFlag(i, store);
  if (i.isButton?.() && i.customId.startsWith('vtresetok:')) return handleResetApprove(i, store, market);
  if (i.isButton?.() && i.customId.startsWith('vttransfer:')) return handleTransfer(i, store, market);
  if (!i.isButton?.() || !i.customId.startsWith('vtfreeze:')) return false;
  const id = i.customId.slice('vtfreeze:'.length);
  const v = vaults(store)[id];
  const say = (content) => i.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
  if (store.peek(i.user.id)?.job?.id !== 'banker') { await say('Only Bankers can freeze vaults.'); return true; }
  if (!v) { await i.update({ components: [freezeRow(id, true, 'Vault closed')] }).catch(() => {}); return true; }
  if (v.frozen) { await i.update({ components: [freezeRow(id, true, v.frozen.by === i.user.id ? 'You froze it' : 'Already frozen')] }).catch(() => {}); return true; }
  if (!v.breachedAt) { await say('This vault has not been breached.'); return true; }
  if (v.owner === i.user.id) { await say("You can't freeze your own vault."); return true; }
  // typing check: one try per vault (resets if it's breached again)
  const key = `freeze:${i.user.id}:${id}`;
  if (checkFailed(store, key)) { await say("You failed the check for this vault, so you can't freeze it."); return true; }
  const chk = await typingCheck(i, store, key, 'Freeze vault: security check');
  if (!chk.ok) return true;
  i = chk.sub;
  if (v.frozen || !vaults(store)[id]) { await i.update({ components: [freezeRow(id, true, 'Already frozen')] }).catch(() => {}); return true; }
  v.frozen = { by: i.user.id, at: Date.now() };
  store.dirty = true;
  console.log(`[vault] ${i.user.id} froze vault ${id}.`);
  await i.update({ components: [freezeRow(id, true, 'You froze it')] }).catch(() => {});
  await i.followUp({ content: `🧊 You froze <@${v.owner}>'s vault. When they make a new vault, you get **${Math.round(FREEZE_CUT * 100)}%** of the ${fmtUsd(NEW_VAULT_FEE)} fee (${fmtUsd(NEW_VAULT_FEE * FREEZE_CUT)}).`, allowedMentions: { parse: [] } }).catch(() => {});
  return true;
}

async function startBreach(ctx, i, presetId = null) {
  const { store } = ctx;
  const who = i.user;
  const job = store.peek(who.id)?.job?.id;
  if (job === 'banker' || job === 'clerk') return i.reply({ content: "💼 Bankers and Bank Clerks can't breach vaults — it's a conflict of interest with their job.", flags: MessageFlags.Ephemeral });
  if (job === 'hacker') return i.reply({ content: "👾 Hackers can't breach vaults — you buy and sell passwords instead (`!hack`).", flags: MessageFlags.Ephemeral });
  if (job === 'police') return i.reply({ content: "👮 Police can't breach vaults — you catch the people who do (`!police`).", flags: MessageFlags.Ephemeral });
  { const jail = jailProblem(store, who.id); if (jail) return i.reply({ content: jail, flags: MessageFlags.Ephemeral }); } // 👮 caught by the Police
  const cd = store.data.breachCooldowns?.[who.id] ?? 0;
  if (cd > Date.now()) return i.reply({ content: `💣 You can breach again ${discordTime(cd, 'R')}.`, flags: MessageFlags.Ephemeral });
  // From !vault <id> the ID is already known; from the !vault menu it's asked in a pop-up.
  let s = i, typedId = presetId;
  if (!presetId) {
    const mid = `vt_brm_${i.id}`;
    await i.showModal(modal(mid, 'Breach a vault', [['id', 'Vault ID to breach', { max: 10, placeholder: 'e.g. a7f2c9' }]]));
    s = await i.awaitModalSubmit({ time: 120_000, filter: (m) => m.customId === mid && m.user.id === who.id }).catch(() => null);
    if (!s) return;
    typedId = s.fields.getTextInputValue('id');
  }
  const id = cleanId(typedId);
  const v = vaults(store)[id];
  if (!v) return s.reply({ content: "⚠️ There's no vault with that ID.", flags: MessageFlags.Ephemeral });
  if (v.owner === who.id) return s.reply({ content: "⚠️ That's your own vault. Open it with your password.", flags: MessageFlags.Ephemeral });
  if (v.frozen) return s.reply({ content: frozenText(v), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const code = unseal(v);
  if (!code) return s.reply({ content: "⚠️ This vault can't be breached right now.", flags: MessageFlags.Ephemeral });
  const vkey = `${who.id}:${id}`;
  const vcd = store.data.breachVaultCooldowns?.[vkey] ?? 0;
  if (vcd > Date.now()) return s.reply({ content: `💣 You already tried vault **${id}**. You can try this one again ${discordTime(vcd, 'R')}.`, flags: MessageFlags.Ephemeral });
  if (breaching.has(id)) return s.reply({ content: '⚠️ Someone is already breaching this vault. Try again in a few minutes.', flags: MessageFlags.Ephemeral });
  breaching.add(id);
  (store.data.breachCooldowns ??= {})[who.id] = Date.now() + BREACH.cooldownMs;
  (store.data.breachVaultCooldowns ??= {})[vkey] = Date.now() + BREACH.sameVaultMs; // one try per vault per person every 2 days
  store.dirty = true;
  const dmOwner = (embed) => ctx.client?.users?.fetch(v.owner).then((o) => o.send({ embeds: [embed] })).catch(() => {});
  // (no DM when a breach starts: owner request, Dec 11)
  // dmOwner(makeEmbed({ color: BLACK, title: `💣 Someone is breaching vault ${v.id}`, description: `**${who.globalName ?? who.username}** is trying to crack your vault's code.` }));

  const ends = Date.now() + BREACH.timeMs;
  const tries = [];
  const view = (note, done = false) => {
    const board = tries.map((g) => `\`${g.split('').join(' ')}\`  ${marks(code, g).join('')}`);
    for (let k = tries.length; k < BREACH.guesses; k++) board.push(`\`${Array(code.length).fill('_').join(' ')}\`  ${'⬛'.repeat(code.length)}`);
    const e = makeEmbed({ color: BLACK, title: `💣 Breaching vault ${v.id}`, description: [
      note,
      board.join('\n'),
      '',
      done ? null : `**${BREACH.guesses - tries.length}** guess${BREACH.guesses - tries.length === 1 ? '' : 'es'} left · ends ${discordTime(ends, 'R')}`,
      '-# 🟩 right number, right spot · 🟨 in the code, other spot · ⬛ not in the code',
    ].filter((l) => l != null).join('\n') });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('br_guess').setLabel('Guess').setEmoji('🔢').setStyle(ButtonStyle.Success).setDisabled(done),
      new ButtonBuilder().setCustomId('br_quit').setLabel('Give up').setStyle(ButtonStyle.Secondary).setDisabled(done),
    );
    return { embeds: [e], components: done ? [] : [row] };
  };
  await s.reply({ ...view(null), flags: MessageFlags.Ephemeral });
  const msg = await s.fetchReply().catch(() => null);
  if (!msg) { breaching.delete(id); return; }
  let over = false;
  const finish = async (target, won) => {
    over = true;
    breaching.delete(id);
    collector.stop('done');
    (v.breaches ??= []).push({ t: Date.now(), uid: who.id, won, guesses: tries.length });
    if (v.breaches.length > 50) v.breaches.splice(0, v.breaches.length - 50);
    store.dirty = true;
    if (won) {
      // no "vault was breached" DM either (owner request, Dec 11)
      // dmOwner(makeEmbed({ color: COLORS.lose, title: `🔓 Vault ${v.id} was breached`, description: `**${who.globalName ?? who.username}** cracked your code in ${tries.length} guess${tries.length === 1 ? '' : 'es'} and can now take coins out. Make a new vault to keep coins safe.` }));
      const owner = await ctx.client?.users?.fetch(v.owner).catch(() => null);
      // Bankers (the !jobs Banker job) get a DM about every breach.
      v.breachedAt = Date.now();
      clearCheckFails(store, v.id); // a new breach: Bankers get a new try at the freeze check
      tellBankers(ctx, makeEmbed({ color: COLORS.lose, title: `🔓 Vault breached`, thumbnail: owner?.displayAvatarURL?.({ size: 128 }), description: [
        `**${owner?.globalName ?? owner?.username ?? 'Someone'}**'s vault was breached by **${who.globalName ?? who.username}** (<@${who.id}>).`,
        `Owner: <@${v.owner}> · cracked in ${tries.length} guess${tries.length === 1 ? '' : 'es'} · ${discordTime(Date.now(), 'R')}`,
        `-# Press **Freeze vault** to lock it. You get ${Math.round(FREEZE_CUT * 100)}% of the ${fmtUsd(NEW_VAULT_FEE)} fee when the owner makes a new vault.`,
      ].join('\n') }), [freezeRow(v.id)]);
      const board = view(`✅ **Cracked!** The code was \`${code}\`. Opening the vault...`, true);
      if (owner) {
        board.embeds[0].setAuthor({ name: `${owner.globalName ?? owner.username}'s vault breached`, iconURL: owner.displayAvatarURL({ size: 64 }) })
          .setThumbnail(owner.displayAvatarURL({ size: 256 }))
          .setDescription(`🔓 **${owner.globalName ?? owner.username}** (@${owner.username})${badgesOf(owner.id) ? ` ${badgesOf(owner.id)}` : ''}\n${board.embeds[0].data.description}`);
      }
      await target.update(board).catch(() => {});
      return openSession(ctx, target, v, `💣 You breached vault **${v.id}**. Withdraw what you want before it closes.`, true, true);
    }
    // no DM for a failed breach either (owner request, Dec 11)
    // dmOwner(makeEmbed({ color: BLACK, title: `🛡️ Vault ${v.id} held`, description: `**${who.globalName ?? who.username}** failed to crack your code.` }));
    return target.update ? target.update(view('❌ **Breach failed.** The code held.', true)).catch(() => {}) : s.editReply(view('❌ **Breach failed.** Out of time.', true)).catch(() => {});
  };
  const collector = msg.createMessageComponentCollector({ time: BREACH.timeMs });
  collector.on('collect', safeHandler('vault-breach', async (b) => {
    if (over) return b.deferUpdate().catch(() => {});
    if (b.customId === 'br_quit') return finish(b, false);
    const gm = `br_gm_${b.id}`;
    await b.showModal(modal(gm, `Guess ${tries.length + 1} of ${BREACH.guesses}`, [['g', `${code.length} numbers`, { min: code.length, max: code.length, placeholder: code.length === 6 ? 'e.g. 123456' : 'e.g. 1234' }]]));
    const gs = await b.awaitModalSubmit({ time: Math.max(5_000, ends - Date.now()), filter: (m) => m.customId === gm && m.user.id === who.id }).catch(() => null);
    if (!gs || over) return;
    const g = gs.fields.getTextInputValue('g').trim();
    if (!new RegExp(`^\\d{${code.length}}$`).test(g)) return gs.update(view(`⚠️ A guess is exactly ${code.length} numbers, like \`${'123456'.slice(0, code.length)}\`.`)).catch(() => {});
    tries.push(g);
    if (g === code) return finish(gs, true);
    if (tries.length >= BREACH.guesses) return finish(gs, false);
    return gs.update(view(null)).catch(() => {});
  }));
  collector.on('end', (_, why) => { if (why === 'time' && !over) finish({}, false); });
}

/** Asks `i`'s player for the password of vault `typedId` (from \`!vault <id>\`) and opens it. Wrong IDs and wrong
 *  passwords get the same answer, so the bot never says whether an ID exists. */
async function askPassword(ctx, i, typedId) {
  const { store } = ctx;
  const who = i.user;
  const until = blocked(`u:${who.id}`);
  if (until) return i.reply({ content: `🔒 Too many wrong passwords. Try again <t:${Math.ceil(until / 1000)}:R>.`, flags: MessageFlags.Ephemeral });
  { // 🔓 the owner unlocked it: no password until the unlock runs out
    const own = vaults(store)[cleanId(typedId)];
    if (unlockedFor(own, who.id)) return openSession(ctx, i, own); // the panel shows "🔓 Unlocked until …"
  }
  const mid = `vt_pwm_${i.id}`;
  await i.showModal(modal(mid, 'Open vault', [['pw', 'Password', { placeholder: 'e.g. 482193', max: 64 }]]));
  const s = await i.awaitModalSubmit({ time: 180_000, filter: (m) => m.customId === mid && m.user.id === who.id }).catch(() => null);
  if (!s) return;
  const id = cleanId(typedId);
  const v = vaults(store)[id];
  const vUntil = v && blocked(`v:${id}`);
  if (vUntil) return s.reply({ content: `🔒 This vault had too many wrong passwords. Try again <t:${Math.ceil(vUntil / 1000)}:R>.`, flags: MessageFlags.Ephemeral });
  const pw = s.fields.getTextInputValue('pw');
  if (v?.frozen) return s.reply({ content: frozenText(v), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!v || !checkPw(v, pw)) {
    failed(`u:${who.id}`); if (v) failed(`v:${id}`);
    return s.reply({ content: '⚠️ Wrong vault ID or password.', flags: MessageFlags.Ephemeral });
  }
  fails.delete(`u:${who.id}`);
  if (/^\d{4}$/.test(pw) && !unseal(v)) v.sealed = seal(pw); // older vaults: keep the code for breaches
  store.dirty = true;
  if (v.owner === who.id && needsReset(v)) return askReset(ctx, s, v);
  return openSession(ctx, s, v);
}

/** The owner logged in with an old 4-number password: they must set a new 6-number one before the vault opens. */
async function askReset(ctx, s, v) {
  const { store } = ctx;
  const who = s.user;
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('vt_reset').setLabel('Reset password').setEmoji('🔐').setStyle(ButtonStyle.Success));
  await s.reply({ embeds: [makeEmbed({ color: BLACK, title: '🔐 Reset your vault password', description: `Vault passwords are now **6 numbers**. Set a new password for vault **${v.id}** to open it.\n-# Your old 4-number password keeps working until you reset it.` })], components: [row], flags: MessageFlags.Ephemeral });
  const msg = await s.fetchReply().catch(() => null);
  const b = await msg?.awaitMessageComponent({ time: 180_000, filter: (x) => x.user.id === who.id }).catch(() => null);
  if (!b) return s.editReply({ components: [] }).catch(() => {});
  const mid = `vt_rsm_${b.id}`;
  await b.showModal(modal(mid, `New password · vault ${v.id}`, [
    ['pw', 'New password (6 numbers)', { placeholder: 'e.g. 482193', min: 6, max: 6 }],
    ['pw2', 'New password again', { min: 6, max: 6 }],
  ]));
  const r = await b.awaitModalSubmit({ time: 180_000, filter: (m) => m.customId === mid && m.user.id === who.id }).catch(() => null);
  if (!r) return;
  const pw = r.fields.getTextInputValue('pw').trim();
  if (!PW_RE.test(pw)) return r.reply({ content: '⚠️ The password has to be exactly 6 numbers, like `482193`. Log in again to retry.', flags: MessageFlags.Ephemeral });
  if (pw !== r.fields.getTextInputValue('pw2').trim()) return r.reply({ content: "⚠️ The two passwords don't match. Log in again to retry.", flags: MessageFlags.Ephemeral });
  const live = vaults(store)[v.id];
  if (!live || live.frozen) return r.reply({ content: live ? frozenText(live) : '⚠️ That vault is gone.', flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  setPassword(live, pw);
  store.dirty = true;
  s.editReply({ components: [] }).catch(() => {});
  sendKeep(who, { content: `**This is your vault info** only the bank will ask for your vault id.\nID: ${v.id}\npassword: ${pw}` }).catch(() => {});
  return openSession(ctx, r, live, '✅ New 6-number password set. It was sent to your DMs.');
}

const NEW_VAULT_FEE = 660; // a second vault (the first is free)
const PW_RESET_MIN = 15;  // password reset fee: the approving banker picks any amount in this range
const PW_RESET_MAX = 60;
const PW_RESET_CUT = 0.5;          // the approving banker earns 50% of the fee they set
const feeRangeText = () => `${fmtUsd(PW_RESET_MIN)}–${fmtUsd(PW_RESET_MAX)}`;
export const resetFeeText = () => feeRangeText();
/** For a Caller's fake reset (callers.js): which of `uid`'s vaults this password opens, or null. Nothing changes. */
export function vaultOpenedBy(store, uid, pw) {
  return Object.values(store.data.vaults ?? {}).find((v) => v.owner === uid && v.hash && v.salt && checkPw(v, pw)) ?? null;
}

// ── Trading vault funds (trade.js). The vault itself is never shown; only the coin amounts move. ──
/** A player's usable vaults for trading: not frozen and not mid-transfer. */
const tradableVaults = (store, uid) => Object.values(vaults(store)).filter((v) => v.owner === uid && !v.frozen && !v.pendingTransfer);
/** Total units of `coin` this player holds across their usable vaults. */
export function vaultHoldings(store, uid, coin) {
  return tradableVaults(store, uid).reduce((t, v) => t + (v.balances?.[coin] ?? 0), 0);
}
/** Remove `units` of `coin` from the player's usable vaults (spread across them). Returns false (and removes nothing) if short. */
export function takeFromVault(store, uid, coin, units) {
  if (vaultHoldings(store, uid, coin) < units) return false;
  let left = units;
  for (const v of tradableVaults(store, uid)) {
    if (left <= 0) break;
    const have = v.balances?.[coin] ?? 0;
    if (!have) continue;
    const d = Math.min(have, left);
    v.balances[coin] = have - d;
    if (v.balances[coin] <= 0) delete v.balances[coin];
    left -= d;
  }
  store.dirty = true;
  return true;
}

/** Shows the "Create a vault" pop-up and makes the vault. `paid`: it's a replacement, so charge the fee and close
 *  the player's old (empty) vault. */
async function createVault(ctx, i, paid, freeReset = false) {
  const { store, market } = ctx;
  const who = i.user;
  const mid = `vt_newm_${i.id}`;
  await i.showModal(modal(mid, paid ? `New vault · ${fmtUsd(NEW_VAULT_FEE)}` : 'Create a vault', [
    ['name', 'Name (optional)', { required: false, max: 24, placeholder: 'e.g. Savings' }],
    ['pw', 'Password (6 numbers)', { placeholder: 'e.g. 482193', min: 6, max: 6 }],
    ['pw2', 'Password again', { min: 6, max: 6 }],
  ]));
  const s = await i.awaitModalSubmit({ time: 180_000, filter: (m) => m.customId === mid && m.user.id === who.id }).catch(() => null);
  if (!s) return;
  const pw = s.fields.getTextInputValue('pw');
  if (!PW_RE.test(pw)) return s.reply({ content: '⚠️ The password has to be exactly 6 numbers, like `482193`.', flags: MessageFlags.Ephemeral });
  if (pw !== s.fields.getTextInputValue('pw2')) return s.reply({ content: "⚠️ The two passwords don't match.", flags: MessageFlags.Ephemeral });
  const old = Object.values(vaults(store)).filter((v) => v.owner === who.id && !v.pendingTransfer);
  if (old.length && !paid && !freeReset) return s.reply({ content: '⚠️ You already have a vault. Press **Create vault** again.', flags: MessageFlags.Ephemeral });
  const carried = []; // frozen vaults whose coins move into the new vault
  let freeMoved = null; // coins carried from old vaults on a free reset
  if (freeReset) {
    freeMoved = {};
    // every vault they own, including frozen ones still waiting for a Banker transfer
    for (const v of Object.values(vaults(store)).filter((x) => x.owner === who.id)) {
      for (const [c, u] of Object.entries(v.balances ?? {})) if (COINS[c] && u > 0) freeMoved[c] = (freeMoved[c] ?? 0) + u;
      delete vaults(store)[v.id];
    }
    store.user(who.id).freeVaultReset = undefined; // used up
  } else if (paid) {
    // checked again now: someone could have deposited into the old vault meanwhile
    const full = old.find((v) => !v.frozen && Object.values(v.balances ?? {}).some((u) => u > 0)); // a frozen vault's coins move over
    if (full) return s.reply({ content: `⚠️ Vault **${full.id}** has coins in it again. Withdraw everything first.`, flags: MessageFlags.Ephemeral });
    if (!charge(store, market, who.id, NEW_VAULT_FEE)) return s.reply({ content: `⚠️ A new vault costs **${fmtUsd(NEW_VAULT_FEE)}** and you have ${fmtUsd(spendableUsd(store, market, who.id))} (wallet + vault).`, flags: MessageFlags.Ephemeral });
    for (const v of old) {
      if (v.frozen && Object.values(v.balances ?? {}).some((u) => u > 0)) {
        carried.push(v); // kept (frozen) until a Banker presses Transfer now
        // the Banker who froze it gets their cut of the fee
        const cut = Math.floor(NEW_VAULT_FEE * FREEZE_CUT);
        const units = Math.round((cut / (market.prices.USDT || 1)) * scale('USDT'));
        if (units > 0) store.add(v.frozen.by, 'USDT', units);
        ctx.client?.users?.fetch(v.frozen.by).then((b) => b.send({ embeds: [makeEmbed({ color: COLORS.win, title: '🧊 Freeze payout', description: `<@${who.id}> made a new vault, so you got **${fmtUsd(cut)}** (${Math.round(FREEZE_CUT * 100)}% of the fee) for freezing vault \`${v.id}\`.` })], allowedMentions: { parse: [] } })).catch(() => {});
        console.log(`[vault] freeze payout: ${v.frozen.by} got ${cut} for vault ${v.id}.`);
        continue;
      }
      delete vaults(store)[v.id];
    }
  }
  // Frozen vaults still waiting for a transfer into a vault that was just closed: point them at the new vault.
  const stillWaiting = Object.values(vaults(store)).filter((x) => x.owner === who.id && x.pendingTransfer && !vaults(store)[x.pendingTransfer.to]);
  const salt = crypto.randomBytes(16).toString('hex');
  const v = { id: newId(store), name: s.fields.getTextInputValue('name').trim().slice(0, 24), owner: who.id, salt, hash: hashPw(pw, salt), sealed: seal(pw), pwLen: PW_LEN, balances: freeMoved ?? {}, netIn: 0, hist: [], log: [], created: Date.now() };
  if (freeMoved) v.netIn = valueOf(market, v);
  vaults(store)[v.id] = v;
  for (const f of stillWaiting) f.pendingTransfer.to = v.id;
  // Coins in a frozen vault: Bankers get a DM with a Transfer now button that moves them into the new vault.
  for (const f of carried) {
    f.pendingTransfer = { to: v.id, at: Date.now() };
    const worth = valueOf(market, f);
    tellBankers(ctx, makeEmbed({ color: 0x6f8bff, title: '🏦 Vault transfer needed', thumbnail: who.displayAvatarURL?.({ size: 128 }), description: [
      `**${who.globalName ?? who.username}** (<@${who.id}>) made a new vault.`, // vault IDs hidden from bankers
      `Their frozen vault still holds **${fmtUsd(worth)}**: ${Object.entries(f.balances).filter(([, u]) => u > 0).map(([c, u]) => fmtAmount(u, c)).join(', ')}.`,
      `-# Press **Transfer now** to move it all into their new vault. If nobody does within ${TRANSFER_AUTO_MS / 60_000} minutes, it moves automatically.`,
    ].join('\n') }), [transferRow(f.id)]);
  }
  store.dirty = true;
  sendKeep(who, { content: `**This is your vault info** only the bank will ask for your vault id.\nID: ${v.id}\npassword: ${pw}` }).catch(() => {});
  return openSession(ctx, s, v, `✅ Vault **${v.id}** created${freeReset ? ' (free reset — your old vault\'s money moved in)' : paid ? ` (paid ${fmtUsd(NEW_VAULT_FEE)}, old vault closed)` : ''}.${carried.length ? ' A Banker will transfer the coins from your frozen vault into this one.' : ''} Your password was sent to your DMs. **Remember your vault ID:** next time, open it with \`${P}vault ${v.id}\`.`);
}

/**
 * !vault all <coin>: turns every coin in the player's own vault into one coin, at market price with the same fee as
 * !swap (CONVERT_FEE). Owner only, their own (not frozen) vault. The numbers are shown privately (Review) and nothing
 * happens until they press Confirm; prices are re-read at that moment.
 */
async function convertAll(ctx, coinText) {
  const { store, market, user } = ctx;
  const to = resolveCoin(coinText);
  if (!to) return ctx.fail(`Which coin? \`${P}vault all btc\` turns everything in your vault into BTC.\nCoins: ${Object.keys(COINS).join(', ')}`);
  const myVault = () => {
    const mine = Object.values(vaults(store)).filter((x) => x.owner === user.id && !x.pendingTransfer);
    return mine.find((x) => !x.frozen) ?? mine[0];
  };
  const quote = (v) => {
    const from = Object.entries(v.balances ?? {}).filter(([c, u]) => c !== to && COINS[c] && u > 0);
    const usd = from.reduce((t, [c, u]) => t + market.usd(c, u), 0);
    const out = Math.floor(((usd * (1 - CONVERT_FEE)) / market.prices[to]) * scale(to));
    return { from, usd, out, fee: usd * CONVERT_FEE };
  };
  const v0 = myVault();
  if (!v0) return ctx.fail(`You don't have a vault yet. Run \`${P}vault\` and press **Create vault**.`);
  if (v0.frozen) return ctx.reply({ content: frozenText(v0), allowedMentions: { parse: [] } });
  if (!(market.prices[to] > 0)) return ctx.fail(`There's no price for ${to} right now. Try again in a minute.`);
  if (!quote(v0).from.length) return ctx.reply({ embeds: [makeEmbed({ user, color: BLACK, title: `${coinEmoji(to)} Already all ${to}`, description: `Your vault has no other coins to convert.` })] });

  const prompt = await ctx.reply({
    embeds: [makeEmbed({ user, color: BLACK, title: `🔄 Convert your vault to ${to}`, description: `Turns **every coin** in your vault into ${coinEmoji(to)} **${to}** at market price (${+(CONVERT_FEE * 100).toFixed(2)}% fee, same as \`${P}swap\`).\nPress **Review** to see the numbers. Only you can see them.` })],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('vt_all_review').setLabel('Review').setEmoji('🔄').setStyle(ButtonStyle.Primary))],
    allowedMentions: { parse: [] },
  });
  if (!prompt?.createMessageComponentCollector) return;
  const col = prompt.createMessageComponentCollector({ time: 2 * 60_000 });
  col.on('end', () => prompt.edit({ components: [] }).catch(() => {}));
  col.on('collect', safeHandler('vault-all', async (i) => {
    if (i.user.id !== user.id) return i.reply({ content: 'This is for the person who ran the command.', flags: MessageFlags.Ephemeral });
    col.stop('reviewed');
    const v = myVault();
    if (!v || v.frozen) return i.reply({ content: v ? frozenText(v) : '⚠️ Your vault is gone.', flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    const q = quote(v);
    if (!q.from.length) return i.reply({ content: `Your vault has no other coins to convert to ${to}.`, flags: MessageFlags.Ephemeral });
    const list = q.from.sort((a, b) => market.usd(b[0], b[1]) - market.usd(a[0], a[1]))
      .map(([c, u]) => `${coinEmoji(c)} ${fmtAmount(u, c)} · ${fmtUsd(market.usd(c, u))}`);
    await i.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [makeEmbed({ color: BLACK, title: `🔄 Convert vault ${v.id} to ${to}`, description: [
        '**Converting**',
        ...list.slice(0, 15), list.length > 15 ? `…and ${list.length - 15} more` : null,
        '',
        `Total **${fmtUsd(q.usd)}** · fee ${fmtUsd(q.fee)}`,
        `### You get ${coinEmoji(to)} ${fmtAmount(q.out, to)}`,
        (v.balances?.[to] ?? 0) > 0 ? `-# Plus the ${fmtAmount(v.balances[to], to)} already in your vault.` : null,
        '-# Prices can move a little before you confirm.',
      ].filter((l) => l != null).join('\n') })],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('vt_all_ok').setLabel(`Convert to ${to}`).setEmoji('✅').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('vt_all_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      )],
    });
    const msg = await i.fetchReply().catch(() => null);
    const b = await msg?.awaitMessageComponent({ time: 60_000, filter: (x) => x.user.id === user.id }).catch(() => null);
    if (!b) return i.editReply({ components: [] }).catch(() => {});
    if (b.customId !== 'vt_all_ok') return b.update({ embeds: [makeEmbed({ color: BLACK, description: 'Cancelled. Nothing changed.' })], components: [] });
    // Re-read the vault and prices now: it may have changed while they were looking.
    const live = myVault();
    if (!live || live.frozen || live.id !== v.id) return b.update({ embeds: [makeEmbed({ color: BLACK, description: live?.frozen ? frozenText(live) : '⚠️ Your vault changed. Run the command again.' })], components: [], allowedMentions: { parse: [] } });
    const now = quote(live);
    if (!now.from.length || now.out <= 0) return b.update({ embeds: [makeEmbed({ color: BLACK, description: `Nothing left to convert to ${to}.` })], components: [] });
    for (const [c] of now.from) delete live.balances[c];
    live.balances[to] = (live.balances[to] ?? 0) + now.out;
    (live.log ??= []).push({ t: Date.now(), uid: user.id, kind: 'swap', coin: to, units: now.out, usd: now.usd, from: now.from.map(([c]) => c) });
    if (live.log.length > 100) live.log.splice(0, live.log.length - 100);
    store.dirty = true;
    console.log(`[vault] ${user.id} converted vault ${live.id} to ${to}: ${now.from.map(([c, u]) => `${u} ${c}`).join(', ')} -> ${now.out} ${to} (${now.usd} USD, fee ${now.fee}).`);
    return b.update({ embeds: [makeEmbed({ color: COLORS.win, title: `✅ Vault converted to ${to}`, description: [
      `Converted **${fmtUsd(now.usd)}** from ${now.from.length} coin${now.from.length === 1 ? '' : 's'} into ${coinEmoji(to)} **${fmtAmount(now.out, to)}**.`,
      `Your vault now holds ${coinEmoji(to)} **${fmtAmount(live.balances[to], to)}** (${fmtUsd(market.usd(to, live.balances[to]))}).`,
    ].join('\n') })], components: [] });
  }));
}

async function run(ctx) {
  const { store, market, user } = ctx;
  storeRef = store;
  // Vaults can be used in any channel.
  // Released Dec 11: everyone can create, open and breach vaults.
  // Owner-only: !vault reset @user — the target makes a new vault for free and all their old vault's money moves over.
  if (ctx.args[0]?.toLowerCase() === 'all') return convertAll(ctx, ctx.args.slice(1).join(' ')); // !vault all btc
  if (ctx.args[0]?.toLowerCase() === 'reset') {
    if (!OWNER_IDS.has(user.id)) return ctx.reply({ content: 'Only bot owners can use `!vault reset`.' });
    const target = ctx.message?.mentions?.users?.first() ?? (ctx.resolveUser ? await ctx.resolveUser(ctx.args[1]) : null);
    if (!target) return ctx.fail(`Who? \`${P}vault reset @user\``);
    store.user(target.id).freeVaultReset = true;
    store.dirty = true;
    ctx.client?.users?.fetch(target.id).then((u) => u.send({ embeds: [makeEmbed({ color: COLORS.win, title: '🔓 Free vault reset', description: `An owner gave you a **free vault reset**. Run \`${P}vault\` and press **${Object.values(vaults(store)).some((v) => v.owner === target.id && !v.pendingTransfer) ? 'New vault' : 'Create vault'}** — it's free and all the money from your old vault moves into the new one.` })] })).catch(() => {});
    return ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.win, title: '🔓 Vault reset granted', description: `<@${target.id}> can now make a new vault for free, and their old vault's money will move into it. They just press **New vault** in \`${P}vault\`.` })], allowedMentions: { parse: [] } });
  }
  if (ctx.args[0]) {
    // !vault a7f2c9: the ID is typed with the command; the password goes in a pop-up.
    const typed = ctx.args[0];
    const ask = await ctx.reply({
      embeds: [makeEmbed({ user, title: '🔐 Open vault', color: BLACK, description: 'Press **Enter password** to open this vault, or **Breach vault** to try to crack its code.\n-# Anyone can press these: the password and the breach happen in your own private pop-up.' })],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('vt_pw').setLabel('Enter password').setEmoji('🔑').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('vt_brk').setLabel('Breach vault').setEmoji('💣').setStyle(ButtonStyle.Danger),
      )],
      allowedMentions: { parse: [] },
    });
    if (!ask?.createMessageComponentCollector) return;
    const c = ask.createMessageComponentCollector({ time: 2 * 60_000 });
    c.on('collect', safeHandler('vault', async (i) => {
      if (i.customId === 'vt_brk') {
        return startBreach(ctx, i, typed);
      }
      return askPassword(ctx, i, typed);
    }));
    c.on('end', () => ask.edit({ components: [] }).catch(() => {}));
    return;
  }
  const mine = Object.values(vaults(store)).filter((v) => v.owner === user.id && !v.pendingTransfer);
  const mineCount = mine.length;
  const loginId = (mine.find((v) => !v.frozen) ?? mine[0])?.id; // their vault, used by the Login button
  const prompt = await ctx.reply({
    embeds: [makeEmbed({
      user, title: '🔐 Vaults', color: BLACK,
      description: (mineCount
        // Vault owners: point them straight at !vault (ID).
        ? [
          '### Press **Login** to open your vault',
          `Forgot your password? Call the bank for a reset (\`${P}call bank\`).`,
          '',
          `-# **New vault** makes another for ${fmtUsd(NEW_VAULT_FEE)} (your old one has to be empty and gets closed). To open someone else's vault, type its ID: \`${P}vault a7f2c9\`.`,
        ]
        : [
          'Lock coins away behind a password. **Anyone** with the vault ID and password can open it and take coins out, so only share it with people you trust.',
          '',
          `🔑 **Open a vault:** type its ID after the command, like \`${P}vault a7f2c9\`.`,
          `-# Passwords are 6 numbers, typed in a pop-up (never in chat).`,
        ]).join('\n'),
    })],
    components: [new ActionRowBuilder().addComponents(
      ...(mineCount
        ? [new ButtonBuilder().setCustomId('vt_login').setLabel('Login').setEmoji('🔑').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('vt_new').setLabel('New vault').setEmoji('➕').setStyle(ButtonStyle.Secondary)]
        : [new ButtonBuilder().setCustomId('vt_new').setLabel('Create vault').setEmoji('➕').setStyle(ButtonStyle.Success)]),
      new ButtonBuilder().setCustomId('vt_breach').setLabel('Breach vault').setEmoji('💣').setStyle(ButtonStyle.Danger),
    )],
    allowedMentions: { parse: [] },
  });
  if (!prompt?.createMessageComponentCollector) return;
  const collector = prompt.createMessageComponentCollector({ time: 5 * 60_000 });
  collector.on('collect', safeHandler('vault', async (i) => {
    const who = i.user;
    if (i.customId === 'vt_new') {
      // Owner-granted free reset: new vault free, all old vault money carried over.
      if (store.peek(who.id)?.freeVaultReset) return createVault(ctx, i, false, true);
      // One vault per player. To make another, the old one must be empty; the new one costs NEW_VAULT_FEE and the
      // old one is closed.
      const old = Object.values(vaults(store)).filter((v) => v.owner === who.id && !v.pendingTransfer);
      if (old.length) {
        const full = old.find((v) => !v.frozen && Object.values(v.balances ?? {}).some((u) => u > 0));
        if (full) return i.reply({ content: `⚠️ You already have a vault (**${full.id}**). Withdraw all funds from it first with \`${P}vault ${full.id}\`. After that, a new vault costs **${fmtUsd(NEW_VAULT_FEE)}**.`, flags: MessageFlags.Ephemeral });
        await i.reply({
          content: old.some((v) => v.frozen)
            ? `🧊 Your vault **${old.find((v) => v.frozen).id}** was frozen by a Banker after a breach. A new vault costs **${fmtUsd(NEW_VAULT_FEE)}**: its coins move into the new vault and the old one is closed.`
            : `You already have a vault (**${old.map((v) => v.id).join(', ')}**). A new vault costs **${fmtUsd(NEW_VAULT_FEE)}** and your old one will be closed.`,
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('vt_paynew').setLabel(`Pay ${fmtUsd(NEW_VAULT_FEE)} & create`).setStyle(ButtonStyle.Danger),
          )],
          flags: MessageFlags.Ephemeral,
        });
        const conf = await i.fetchReply().catch(() => null);
        const press = await conf?.awaitMessageComponent({ time: 60_000, filter: (b2) => b2.user.id === who.id }).catch(() => null);
        if (!press) return i.editReply({ content: 'Cancelled.', components: [] }).catch(() => {});
        return createVault(ctx, press, true);
      }
      return createVault(ctx, i, false);
    }
    if (i.customId === 'vt_login') {
      const vid = (Object.values(vaults(store)).filter((v) => v.owner === who.id && !v.pendingTransfer).find((v) => !v.frozen) ?? mine[0])?.id ?? loginId;
      if (!vid) return i.reply({ content: `You don't have a vault yet. Press **Create vault**.`, flags: MessageFlags.Ephemeral });
      return askPassword(ctx, i, vid);
    }
    if (i.customId === 'vt_breach') return startBreach(ctx, i);
  }));
  collector.on('end', () => prompt.edit({ components: [] }).catch(() => {}));
}

// One-time vault resets (owner requests): every vault the player owns is closed, any coins still inside go back to
// their wallet, so they can make a new vault for free. Remembered in data.json as vaultResetsDone.
const VAULT_RESETS = [
  { id: 'reset-vaults-1539451674576551946-2026-12-11', uid: '1539451674576551946' },
];
/** A random openable vault's owner + current password, for the Hacker job's "database". Returns {id,owner,password} or null. */
export function randomVaultPassword(store, excludeUid = null, market = null, skipVaultIds = null) {
  const ok = (v) => v.owner !== excludeUid && !v.frozen && !v.pendingTransfer && unseal(v)
    && (!market || valueOf(market, v) > 200_000_000); // must hold more than $200M
  const all = Object.values(vaults(store)).filter(ok);
  // Dec 14 (owner): a hacker can't buy the same vault's password again within their last 10 buys. If every
  // available vault is in that recent list, fall back to all of them so a buy is still possible.
  const fresh = skipVaultIds ? all.filter((v) => !skipVaultIds.has(v.id)) : all;
  const list = fresh.length ? fresh : all;
  if (!list.length) return null;
  const v = list[Math.floor(Math.random() * list.length)];
  return { id: v.id, owner: v.owner, password: unseal(v) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freeResetEmbed = () => makeEmbed({ color: COLORS.win, title: '🔓 Free vault reset', description: `Everyone's vault has been reset. Run \`${P}vault\` and press **New vault** — it's **free** and all the money from your old vault moves into the new one. You'll set a new password and get a new vault ID.` });

// One-time: flag EVERY current vault owner for a free reset. Next time each player opens !vault and presses
// New/Create vault, it's free and all their old vault's money moves into the brand-new vault. Runs once
// (remembered as freeResetAllDone). The DM telling them is sent separately by remindFreeResetOnce (slowly).
const FREE_RESET_ALL_ID = 'free-reset-all-2026-12-12';
export function freeResetAllOnce(store) {
  const done = (store.data.freeResetAllDone ??= []);
  if (done.includes(FREE_RESET_ALL_ID)) return;
  const owners = [...new Set(Object.values(vaults(store)).map((v) => v.owner))];
  for (const uid of owners) store.user(uid).freeVaultReset = true;
  done.push(FREE_RESET_ALL_ID);
  store.dirty = true;
  console.log(`[vault] Free reset flagged for ${owners.length} vault owners.`);
}

// DM every player who still has a pending free reset, slowly (one every ~2s), in the background. The DM is NOT
// auto-deleted (sendKeep). Runs once per reminder id so a restart doesn't spam them again.
const FREE_RESET_REDM_ID = 'free-reset-redm-2026-12-12';
export async function remindFreeResetOnce(store, client) {
  const done = (store.data.freeResetAllDone ??= []);
  if (done.includes(FREE_RESET_REDM_ID)) return;
  done.push(FREE_RESET_REDM_ID); store.dirty = true; // mark up front so a crash mid-send won't restart the whole run
  const uids = Object.entries(store.data.users ?? {}).filter(([, u]) => u?.freeVaultReset).map(([id]) => id);
  let sent = 0;
  for (const uid of uids) {
    try { const u = await client.users.fetch(uid); if (u && !u.bot) { await sendKeep(u, { embeds: [freeResetEmbed()] }); sent++; } } catch { /* DMs closed / left */ }
    await sleep(2000); // slow, to stay well under rate limits and not flood
  }
  console.log(`[vault] Free-reset reminder DM: sent to ${sent}/${uids.length} players (not auto-deleted).`);
}

// One-time owner fixes: give back coins taken from a vault. Runs once at startup (after prices load), remembered in
// data.theftReturnsDone. Takes the exact coins from the taker's vault(s) first, then their wallet; anything they no
// longer hold is taken as the same dollar value from their other coins (wallet + vault). Everything goes back into the
// victim's vault (or their wallet if they have no open vault), and the matching Police case is closed.
const THEFT_RETURNS = [
  // Dec 14, 8:20 AM: 1579950135423664259 opened vault f09506 (owner 1510286260990771281) and took ~$35.4B. Owner asked to return it.
  { id: 'return-f09506-2026-12-14', taker: '1579950135423664259', victim: '1510286260990771281', vault: 'f09506', policeCase: '2212d8',
    coins: { XMR: 9986003734176076, USDT: 83244202670 } },
];
export function returnTheftsOnce(store, market, client) {
  const done = (store.data.theftReturnsDone ??= []);
  for (const r of THEFT_RETURNS) {
    if (done.includes(r.id)) continue;
    const back = {};
    let shortUsd = 0;
    const takerVaults = Object.values(vaults(store)).filter((x) => x.owner === r.taker);
    for (const [c, need] of Object.entries(r.coins)) {
      let left = need;
      for (const v of takerVaults) {
        const u = Math.min(v.balances?.[c] ?? 0, left);
        if (u <= 0) continue;
        v.balances[c] -= u;
        if (v.balances[c] <= 0) delete v.balances[c];
        (v.log ??= []).push({ t: Date.now(), uid: r.taker, kind: 'out', coin: c, units: u, usd: market.usd(c, u), returned: r.id });
        left -= u;
      }
      const w = Math.min(store.get(r.taker, c), left);
      if (w > 0 && store.take(r.taker, c, w)) left -= w;
      back[c] = need - left;
      if (left > 0) shortUsd += market.usd(c, left);
    }
    // Whatever they no longer hold in those coins: the same dollar value from their other coins.
    let extraUsd = 0;
    if (shortUsd > 0.005) {
      const can = Math.min(shortUsd, spendableUsd(store, market, r.taker));
      if (can > 0.005 && charge(store, market, r.taker, can)) extraUsd = can;
    }
    if (extraUsd > 0) back.USDT = (back.USDT ?? 0) + Math.floor((extraUsd / (market.prices.USDT || 1)) * scale('USDT'));
    // Give it back.
    const named = vaults(store)[r.vault];
    const target = named && named.owner === r.victim && !named.frozen && !named.pendingTransfer ? named
      : Object.values(vaults(store)).filter((x) => x.owner === r.victim && !x.frozen && !x.pendingTransfer).sort((a, b) => (b.created ?? 0) - (a.created ?? 0))[0] ?? null;
    let usdBack = 0;
    for (const [c, u] of Object.entries(back)) {
      if (!(u > 0)) continue;
      usdBack += market.usd(c, u);
      if (target) {
        target.balances[c] = (target.balances[c] ?? 0) + u;
        (target.log ??= []).push({ t: Date.now(), uid: r.victim, kind: 'in', coin: c, units: u, usd: market.usd(c, u), returned: r.id });
      } else store.add(r.victim, c, u);
    }
    if (target && target.log.length > 100) target.log.splice(0, target.log.length - 100);
    const pc = store.data.policeCases?.[r.policeCase];
    if (pc && pc.status !== 'closed') { pc.status = 'closed'; pc.result = 'returned'; pc.at = Date.now(); }
    done.push(r.id);
    store.dirty = true;
    const missing = Math.max(0, shortUsd - extraUsd);
    console.log(`[vault] Returned ${usdBack.toFixed(2)} USD from ${r.taker} to ${r.victim} (${Object.entries(back).map(([c, u]) => `${u} ${c}`).join(', ')})${target ? ` into vault ${target.id}` : ' into their wallet'}${missing > 0.005 ? `; ${missing.toFixed(2)} USD could not be recovered` : ''}.`);
    client?.users?.fetch(r.victim).then((u) => u.send({ embeds: [makeEmbed({ color: COLORS.win, title: '🏦 Your coins were returned', description: `An owner returned the coins taken from your vault: **${fmtUsd(usdBack)}** ${target ? `is back in vault **${target.id}**` : 'is in your wallet'}.${missing > 0.005 ? `\n-# ${fmtUsd(missing)} couldn't be recovered.` : ''}\nKeep your vault password to yourself.` })] })).catch(() => {});
    client?.users?.fetch(r.taker).then((u) => u.send({ embeds: [makeEmbed({ color: COLORS.lose, title: '🏦 Withdrawal reversed', description: `An owner reversed the **${fmtUsd(usdBack)}** you took from another player's vault. It was taken from your vault and wallet and returned to them.` })] })).catch(() => {});
  }
}

export function resetVaultsOnce(store) {
  const done = (store.data.vaultResetsDone ??= []);
  for (const r of VAULT_RESETS) {
    if (done.includes(r.id)) continue;
    for (const v of Object.values(vaults(store)).filter((x) => x.owner === r.uid)) {
      for (const [c, u] of Object.entries(v.balances ?? {})) if (COINS[c] && u > 0) store.add(r.uid, c, u);
      delete vaults(store)[v.id];
      console.log(`[vault] Reset: closed vault ${v.id} of ${r.uid} (coins returned to their wallet).`);
    }
    done.push(r.id);
    store.dirty = true;
  }
}

export const vaultCommand = {
  name: 'vault', aliases: ['vaults', 'locker', 'lockedwallet', 'safe'], category: 'wallet',
  usage: 'vault  ·  vault <id>  ·  vault all <coin>', description: 'Lock coins in a password-protected vault · log in from the menu · breach others',
  details: `\`${P}vault\` shows two buttons. **Create vault** makes your vault with a 6-number password (typed in a pop-up, never in chat) and DMs you the password. You can only have one: to make a new one, empty the old one first; the new one costs $660M and the old one is closed. To open a vault, type its ID after the command (\`${P}vault a7f2c9\`) and enter the password in the pop-up. An open vault looks like your wallet (only you see it): its balance and coins, a dropdown to see each coin and who moved it, and **Deposit** (wallet → vault) and **Withdraw** (vault → your wallet) buttons. Anyone who knows the ID and password can open it and take coins out. **Interest:** the more is in your own vault, the more extra you earn on gambling wins and job pay (${VAULT_TIERS.slice().reverse().map(([m, b]) => `${m >= 1e12 ? `$${m / 1e12}T` : m >= 1e9 ? `$${m / 1e9}B` : `$${m / 1e6}M`}+ = +${Math.round(b * 100)}%`).join(', ')}). 5 wrong passwords lock you out for 10 minutes. \`${P}vault all btc\` turns every coin in your vault into one coin (BTC here) at market price, with the same fee as \`${P}swap\`; you review the numbers privately and confirm.`,
  run,
};

// ───────────── !vaultlist (main owner only) ─────────────
// DMs 1539451674576551946 a text file with every vault: ID, name, owner, what's inside, status and its password.
// The password comes from the sealed copy (only the bot can open it). Very old vaults made before the seal existed
// show "unknown" until their owner logs in once.
const VAULT_LIST_ID = '1539451674576551946';
export const vaultListCommand = {
  name: 'vaultlist', aliases: ['allvaults', 'vaultinfo'], category: 'owner', ownerOnly: true,
  usage: 'vaultlist', description: 'Main owner: DMs you every vault with its owner, coins and password',
  async run(ctx) {
    const { store, market, user, client } = ctx;
    if (user.id !== VAULT_LIST_ID) return;
    const vaults = Object.values(store.data.vaults ?? {});
    if (!vaults.length) return ctx.reply({ content: 'There are no vaults.' });
    const usdOf = (v) => Object.entries(v.balances ?? {}).reduce((a, [c, u]) => a + (COINS[c] ? market.usd(c, u) : 0), 0);
    const nameOf = async (id) => (client?.users?.cache?.get(id) ?? await client?.users?.fetch(id).catch(() => null))?.username ?? 'unknown';
    vaults.sort((a, b) => usdOf(b) - usdOf(a));
    const lines = [`Vaults: ${vaults.length}   (made ${new Date().toUTCString()})`, ''];
    let total = 0;
    for (const v of vaults) {
      const usd = usdOf(v); total += usd;
      const coins = Object.entries(v.balances ?? {}).filter(([, u]) => u > 0).map(([c, u]) => fmtAmount(u, c)).join(', ') || 'empty';
      const status = [v.frozen && 'FROZEN', v.pendingTransfer && `waiting for transfer to ${v.pendingTransfer.to}`, v.breachedAt && `breached ${new Date(v.breachedAt).toUTCString()}`].filter(Boolean).join(' · ') || 'normal';
      lines.push(
        `Vault ${v.id}${v.name ? `  "${v.name}"` : ''}`,
        `  Owner:    ${await nameOf(v.owner)} (${v.owner})`,
        `  Password: ${unseal(v) ?? 'unknown (made before passwords were saved; shows after the owner logs in once)'}`,
        `  Worth:    ${fmtUsd(usd)}`,
        `  Coins:    ${coins}`,
        `  Status:   ${status}`,
        `  Created:  ${v.created ? new Date(v.created).toUTCString() : 'unknown'}`,
        '',
      );
    }
    lines.splice(1, 0, `Total in all vaults: ${fmtUsd(total)}`);
    const file = { attachment: Buffer.from(lines.join('\n'), 'utf8'), name: 'vaults.txt' };
    const sent = await user.send({ content: `🔐 **Every vault (${vaults.length})** · keep this private`, files: [file] }).catch(() => null);
    return ctx.reply({ content: sent ? '📬 Sent to your DMs.' : "⚠️ I couldn't DM you. Open your DMs and try again." });
  },
};
