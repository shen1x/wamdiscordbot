// 📱 Player phones: every player gets their own random number, a contacts list and a phone menu in DMs, and can
// call other players and text them through the bot.
//
//   !phone             sends your phone menu to your DMs (Dial, Contacts, Save contact)
//   !number            your number · !number @user (theirs) · !number +1 646-073-5182 (who owns it)
//   !hangup            ends your call (also works in DMs, or press Hang up)
//
// Calls ring in the other player's DMs (Answer / Decline). Once answered, both players type in their DMs with the
// bot and it passes each message on. Text only: pictures, files, stickers and links are never passed on, and
// neither is anything about real money or real-world accounts (it stays a game).
// Card colours: blue ringing · green answered · grey ended/missed · red declined/busy/unreachable.
//
// These are NOT the bank caller IDs in phones.js (those belong to Bank Clerks / Callers). Player numbers use
// different area codes and a middle part starting with 0 or 1, so they never match one of those or a real number.
//
// Saved in data.json: store.data.playerPhones = { userId: "+1 AAA-EEE-XXXX" }
//                     store.data.phoneContacts = { userId: { "+1 AAA-EEE-XXXX": "Name" } }
// Buttons, menus and forms use the ids "pphone:..." and "pcall:..." (not "call:", which is the Caller job's),
// and are handled globally in index.js, so the menu keeps working after a restart. Calls themselves live in
// memory: a restart ends them.

import crypto from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ModalBuilder,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { PREFIX as P } from './config.js';
import { COLORS } from './util.js';
import { isBanned } from './bans.js';
import { PHONES } from './phones.js';

export const PHONE = {
  ringMs: 30_000,          // how long a call rings before it's missed
  idleMs: 5 * 60_000,      // an answered call with no messages for this long hangs up by itself
  maxContacts: 25,         // a Discord dropdown shows at most 25 choices
  maxName: 32,
};

const noPing = { allowedMentions: { parse: [] } };
const digitsOf = (s) => String(s ?? '').replace(/\D/g, '');
const last10 = (s) => digitsOf(s).slice(-10);
const card = (title, description, color = COLORS.info) => new EmbedBuilder().setColor(color).setTitle(title).setDescription(description);
const GREEN = COLORS.win, RED = COLORS.lose, GREY = COLORS.push, BLUE = COLORS.info;

// ───────────────────────────── Numbers ─────────────────────────────

// Area codes that none of the bank caller IDs use; the middle part always starts with 0 or 1.
const AREA_CODES = [206, 214, 310, 323, 407, 480, 602, 615, 619, 646, 704, 773, 832, 857, 954, 971];
const BANK_NUMBERS = new Set(PHONES.map(last10));
const phones = (store) => (store.data.playerPhones ??= {});

function randomNumber() {
  const area = AREA_CODES[crypto.randomInt(AREA_CODES.length)];
  const exchange = String(crypto.randomInt(200)).padStart(3, '0');
  const line = String(crypto.randomInt(10_000)).padStart(4, '0');
  return `+1 ${area}-${exchange}-${line}`;
}

/** This player's number, given out (once, and kept) the first time it's needed. */
export function numberOf(store, uid) {
  const map = phones(store);
  if (!map[uid]) {
    const taken = new Set(Object.values(map).map(last10));
    let n;
    do n = randomNumber(); while (taken.has(last10(n)) || BANK_NUMBERS.has(last10(n)));
    map[uid] = n;
    store.dirty = true;
  }
  return map[uid];
}

/** The player who owns a number (typed any way: "+1 646-073-5182", "6460735182", …), or null. */
export function ownerOf(store, text) {
  const want = last10(text);
  if (want.length !== 10) return null;
  for (const [uid, n] of Object.entries(phones(store))) if (last10(n) === want) return uid;
  return null;
}

// ───────────────────────────── Contacts ─────────────────────────────

const contactsOf = (store, uid) => (store.data.phoneContacts ??= {})[uid] ?? {};
const sortedContacts = (store, uid) => Object.entries(contactsOf(store, uid)).sort((a, b) => a[1].localeCompare(b[1]));
/** What `uid` sees for `number`: the name they saved, or the number. */
const label = (store, uid, number) => contactsOf(store, uid)[number] ?? number;

/** A saved contact's number from a typed name or number, or null. */
function findContact(store, uid, text) {
  const want = String(text ?? '').trim().toLowerCase();
  const d = last10(text);
  for (const [number, name] of Object.entries(contactsOf(store, uid))) {
    if (name.toLowerCase() === want || (d.length === 10 && last10(number) === d)) return number;
  }
  return null;
}

function checkName(raw) {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Give the contact a name.' };
  if (name.length > PHONE.maxName) return { error: `Keep the name to ${PHONE.maxName} characters or fewer.` };
  if (/^[\d\s()+.-]+$/.test(name)) return { error: "A name can't be just a number. Try something like `Mom` or `Big Mike`." };
  if (/[<>@*_~`|\\[\]#:]/.test(name)) return { error: 'Use letters, numbers and spaces only, like `Mom` or `Big Mike`.' };
  return { name };
}

/** Saves (or renames) a contact. Returns { ok, number, name, renamed } or { ok: false, error }. */
function saveContact(store, uid, numberText, rawName) {
  const checked = checkName(rawName);
  if (checked.error) return { ok: false, error: checked.error };
  const { name } = checked;
  const owner = ownerOf(store, numberText);
  if (!owner) return { ok: false, error: "That number isn't assigned to any player." };
  if (owner === uid) return { ok: false, error: "That's your own number." };
  const number = phones(store)[owner];
  const all = (store.data.phoneContacts ??= {});
  const mine = (all[uid] ??= {});
  const clash = Object.entries(mine).find(([n, saved]) => n !== number && saved.toLowerCase() === name.toLowerCase());
  if (clash) return { ok: false, error: `You already have **${name}** saved as ${clash[0]}. Pick another name.` };
  const renamed = number in mine;
  if (!renamed && Object.keys(mine).length >= PHONE.maxContacts) return { ok: false, error: `Your contacts are full (${PHONE.maxContacts}). Delete one first.` };
  mine[number] = name;
  store.dirty = true;
  return { ok: true, number, name, renamed };
}

function deleteContact(store, uid, number) {
  const mine = store.data.phoneContacts?.[uid];
  const name = mine?.[number];
  if (!name) return null;
  delete mine[number];
  store.dirty = true;
  return name;
}

// ───────────────────────────── What can't go through a call ─────────────────────────────

// Links: http(s)://, www., Discord invites, or a bare address like "tenor.com/xyz" (dodges like "(dot)" too).
const LINKS = [
  /[a-z][a-z0-9+.-]*:\/\//i,
  /\bwww\s*\./i,
  /discord(?:app)?\s*\.\s*(?:gg|com\s*\/\s*invite|me)\b/i,
  /\b[a-z0-9-]+(?:\.|\s*\(dot\)\s*|\s*\[dot\]\s*)(?:com|net|org|gg|io|co|me|ly|xyz|app|tv|us|uk|ru|info|biz|site|online|link|gif|png|jpe?g|webp|mp4)\b/i,
];
// Real money and real-world accounts: the phone is anonymous, so it must never be a way to scam people for real.
const REAL_WORLD = /\b(?:pay\s*pal|cash\s*app|venmo|zelle|gift\s*cards?|real\s*money|robux|nitro|seed\s*phrase|recovery\s*phrase|private\s*key|crypto\s*wallet|credit\s*card|card\s*number|bank\s*account|routing\s*number|ssn|social\s*security|irl|e-?mail|2fa)\b/i;

function blockedReason(text) {
  if (LINKS.some((re) => re.test(text))) return "🔗 Links can't be sent over calls. That message wasn't sent.";
  if (REAL_WORLD.test(text)) return "⚠️ Calls can't be about real money or real-world accounts. Keep it about the game. That message wasn't sent.";
  return null;
}

// ───────────────────────────── Calls ─────────────────────────────

const live = new Map(); // userId -> call (both players point at the same call)
let nextCallId = 1;

const callButton = (callId, action, text, style) => new ButtonBuilder().setCustomId(`pcall:${action}:${callId}`).setLabel(text).setStyle(style);
const rowOf = (...parts) => new ActionRowBuilder().addComponents(...parts);
const minutes = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`; };

async function setCard(side, embed, components = []) {
  if (side.msg) await side.msg.edit({ embeds: [embed], components, ...noPing }).catch(() => {});
}
function resetIdle(call) {
  clearTimeout(call.timer);
  call.timer = setTimeout(() => endCall(call, 'idle'), PHONE.idleMs);
}

async function endCall(call, reason, byUid) {
  if (call.state === 'ended') return;
  if (call.state === 'ringing' && byUid === call.callee.id) reason = 'declined'; // hanging up on a ringing phone = declining
  const wasActive = call.state === 'active';
  call.state = 'ended';
  clearTimeout(call.timer);
  live.delete(call.caller.id);
  live.delete(call.callee.id);
  const { caller, callee } = call;

  if (reason === 'declined') { // red
    await setCard(caller, card('📵 Call declined', `**${caller.sees}** declined your call.`, RED));
    await setCard(callee, card('📵 Call declined', `You declined the call from **${callee.sees}**.`, RED));
    return;
  }
  if (!wasActive) { // grey: rang out, or the caller hung up first
    const why = reason === 'missed' ? 'No answer.' : 'You hung up.';
    await setCard(caller, card('📞 Call ended', `Call to **${caller.sees}**: ${why}`, GREY));
    await setCard(callee, card('📞 Missed call', `Missed call from **${callee.sees}**.`, GREY));
    return;
  }
  // grey: an answered call that has finished
  const length = minutes(Date.now() - call.answeredAt);
  const who = (side) => (reason === 'idle' ? 'Hung up after 5 minutes of silence.'
    : !byUid ? 'The call ended.' : byUid === side.id ? 'You hung up.' : `${side.sees} hung up.`);
  await setCard(caller, card('📞 Call ended', `Call with **${caller.sees}** · ${length}\n${who(caller)}`, GREY));
  await setCard(callee, card('📞 Call ended', `Call with **${callee.sees}** · ${length}\n${who(callee)}`, GREY));
  await callee.channel.send({ content: `📞 Call with **${callee.sees}** ended.`, ...noPing }).catch(() => {});
  await caller.channel.send({ content: `📞 Call with **${caller.sees}** ended.`, ...noPing }).catch(() => {});
}

/** Rings `number` for `user`. Their call card and conversation are in `channel` (their DMs with the bot). */
async function startCall(client, store, user, channel, number) {
  const fail = (title, text) => channel.send({ embeds: [card(title, text, RED)], ...noPing }).catch(() => {});
  if (live.has(user.id)) return fail('📵 Already on a call', `Hang up first (\`${P}hangup\`).`);
  const calleeId = ownerOf(store, number);
  if (!calleeId) return fail('📵 Not in service', "That number isn't assigned to any player.");
  if (calleeId === user.id) return fail("📵 Can't call yourself", "That's your own number.");
  const myNumber = numberOf(store, user.id);
  const calleeNumber = phones(store)[calleeId];
  const callerSees = label(store, user.id, calleeNumber);
  if (live.has(calleeId)) return fail('📵 Busy', `**${callerSees}** is on another call. Try again later.`);
  const callee = isBanned(calleeId) ? null : await client.users.fetch(calleeId).catch(() => null);
  if (!callee || callee.bot) return fail('📵 Not in service', "That number can't take calls.");

  const id = nextCallId++;
  const call = {
    id, state: 'ringing', timer: null, answeredAt: 0,
    // `sees`: how this side sees the other person (their saved name, or the number).
    caller: { id: user.id, number: myNumber, channel, msg: null, sees: callerSees },
    callee: { id: calleeId, number: calleeNumber, channel: null, msg: null, sees: label(store, calleeId, myNumber) },
  };
  live.set(user.id, call);
  live.set(calleeId, call);

  call.caller.msg = await channel.send({
    embeds: [card('📞 Calling…', `Ringing **${callerSees}**…`)],
    components: [rowOf(callButton(id, 'hangup', 'Hang up', ButtonStyle.Danger))],
    ...noPing,
  }).catch(() => null);
  const saved = call.callee.sees !== myNumber;
  call.callee.msg = await callee.send({
    embeds: [card('📞 Incoming call', saved ? `**${call.callee.sees}** (${myNumber}) is calling you.` : `**${myNumber}** is calling you.`)],
    components: [rowOf(callButton(id, 'answer', 'Answer', ButtonStyle.Success), callButton(id, 'decline', 'Decline', ButtonStyle.Danger))],
  }).catch(() => null);

  if (!call.caller.msg || !call.callee.msg) {
    call.state = 'ended';
    live.delete(user.id);
    live.delete(calleeId);
    if (call.caller.msg) await setCard(call.caller, card("📵 Can't reach them", `**${callerSees}** has DMs turned off, so their phone can't ring.`, RED));
    return;
  }
  call.callee.channel = call.callee.msg.channel;
  call.timer = setTimeout(() => endCall(call, 'missed'), PHONE.ringMs);
}

/** True while this player is ringing or on a call. */
export const onCall = (uid) => live.has(uid);

// ───────────────────────────── Phone menu (DMs) ─────────────────────────────

const menuButton = (id, text, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`pphone:${id}`).setLabel(text).setStyle(style);

function homeScreen(store, uid, note) {
  const count = Object.keys(contactsOf(store, uid)).length;
  const lines = [
    `Your number: **${numberOf(store, uid)}**`,
    `Contacts: ${count}/${PHONE.maxContacts}`,
    live.has(uid) ? `\n📞 You're on a call. Type \`${P}hangup\` to end it.` : '',
    note ? `\n${note}` : '',
  ].filter(Boolean);
  return {
    embeds: [card('📱 Your phone', lines.join('\n'))],
    components: [rowOf(
      menuButton('dial', '📞 Dial', ButtonStyle.Success),
      menuButton('contacts', '📇 Contacts', ButtonStyle.Primary),
      menuButton('save', '➕ Save contact'),
    )],
  };
}

function contactsScreen(store, uid, note) {
  const list = sortedContacts(store, uid);
  const body = list.length ? list.map(([n, name]) => `**${name}** · ${n}`).join('\n') : 'No contacts yet. Press **➕ Save contact** to add one.';
  const components = [];
  if (list.length) {
    components.push(rowOf(new StringSelectMenuBuilder().setCustomId('pphone:pick').setPlaceholder('Pick a contact to call, rename or delete')
      .addOptions(list.map(([n, name]) => ({ label: name, description: n, value: digitsOf(n) })))));
  }
  components.push(rowOf(menuButton('save', '➕ Save contact'), menuButton('home', '⬅ Back')));
  return { embeds: [card(`📇 Contacts (${list.length}/${PHONE.maxContacts})`, `${note ? `${note}\n\n` : ''}${body}`)], components };
}

function contactScreen(number, name) {
  const d = digitsOf(number);
  return {
    embeds: [card(`👤 ${name}`, `**${name}** · ${number}`)],
    components: [rowOf(
      menuButton(`call:${d}`, '📞 Call', ButtonStyle.Success),
      menuButton(`rename:${d}`, '✏️ Rename'),
      menuButton(`delete:${d}`, '🗑️ Delete', ButtonStyle.Danger),
      menuButton('contacts', '⬅ Back'),
    )],
  };
}

const field = (id, text, placeholder, max, value) => {
  const input = new TextInputBuilder().setCustomId(id).setLabel(text).setStyle(TextInputStyle.Short).setPlaceholder(placeholder).setRequired(true).setMaxLength(max);
  if (value) input.setValue(value);
  return rowOf(input);
};
const saveForm = () => new ModalBuilder().setCustomId('pphone:form:save').setTitle('Save contact')
  .addComponents(field('number', 'Number', '+1 602-101-4411', 20), field('name', 'Name', 'Mom', PHONE.maxName));
const dialForm = () => new ModalBuilder().setCustomId('pphone:form:dial').setTitle('Dial')
  .addComponents(field('to', 'Number or contact name', '+1 602-101-4411 or Mom', 40));
const renameForm = (number, name) => new ModalBuilder().setCustomId(`pphone:form:rename:${digitsOf(number)}`).setTitle(`Rename ${number}`)
  .addComponents(field('name', 'New name', 'Mom', PHONE.maxName, name));

const popup = (i, text) => i.reply({ embeds: [card('📵 Phone', text, RED)], flags: MessageFlags.Ephemeral }).catch(() => {});

/** Every button, dropdown and form with an id starting "pphone:" or "pcall:". */
export async function handlePhoneInteraction(i, store) {
  const id = i.customId;
  if (typeof id !== 'string' || !(id.startsWith('pphone:') || id.startsWith('pcall:'))) return false;
  if (isBanned(i.user.id)) return i.reply({ content: 'you are banned.', flags: MessageFlags.Ephemeral }).catch(() => {}), true;
  const parts = id.split(':');
  const me = i.user.id;

  // Answer / Decline / Hang up on a call card.
  if (parts[0] === 'pcall') {
    const [, action, callId] = parts;
    const call = live.get(me);
    if (!call || String(call.id) !== callId) {
      await i.reply({ content: "This call is over.", flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    await i.deferUpdate().catch(() => {});
    if (action === 'hangup') { await endCall(call, 'hangup', me); return true; }
    if (me !== call.callee.id || call.state !== 'ringing') return true; // only the person being called answers
    if (action === 'decline') { await endCall(call, 'declined'); return true; }
    if (action === 'answer') { // green
      call.state = 'active';
      call.answeredAt = Date.now();
      resetIdle(call);
      const hang = [rowOf(callButton(call.id, 'hangup', 'Hang up', ButtonStyle.Danger))];
      const tip = `Type here and the bot passes it on (text only). \`${P}hangup\` to end.`;
      await setCard(call.caller, card('📞 Connected', `On a call with **${call.caller.sees}**.\n${tip}`, GREEN), hang);
      await setCard(call.callee, card('📞 Connected', `On a call with **${call.callee.sees}**.\n${tip}`, GREEN), hang);
    }
    return true;
  }

  const dial = async (number) => startCall(i.client, store, i.user, await i.user.createDM(), number);
  const fromDigits = (d) => findContact(store, me, d);

  if (i.isModalSubmit?.()) {
    const kind = parts[2];
    if (kind === 'save') {
      const r = saveContact(store, me, i.fields.getTextInputValue('number'), i.fields.getTextInputValue('name'));
      if (!r.ok) return popup(i, r.error), true;
      await i.update(contactsScreen(store, me, `✅ ${r.renamed ? 'Renamed' : 'Saved'} **${r.name}** · ${r.number}`)).catch(() => {});
      return true;
    }
    if (kind === 'rename') {
      const number = fromDigits(parts[3]);
      if (!number) return popup(i, "That contact isn't saved anymore."), true;
      const r = saveContact(store, me, number, i.fields.getTextInputValue('name'));
      if (!r.ok) return popup(i, r.error), true;
      await i.update(contactScreen(r.number, r.name)).catch(() => {});
      return true;
    }
    if (kind === 'dial') {
      const to = i.fields.getTextInputValue('to').trim();
      const number = findContact(store, me, to) ?? (last10(to).length === 10 ? to : null);
      if (!number) return popup(i, `No contact called **${to.slice(0, PHONE.maxName).replace(/[*_~`|]/g, '')}**. Type their name exactly, or a full number.`), true;
      await i.deferUpdate().catch(() => {});
      await dial(number);
      return true;
    }
    return true;
  }

  if (i.isStringSelectMenu?.() && parts[1] === 'pick') {
    const number = fromDigits(i.values[0]);
    await i.update(number ? contactScreen(number, contactsOf(store, me)[number]) : contactsScreen(store, me, "That contact isn't saved anymore.")).catch(() => {});
    return true;
  }

  if (!i.isButton?.()) return true;
  const [, action, d] = parts;
  if (action === 'home') await i.update(homeScreen(store, me));
  else if (action === 'contacts') await i.update(contactsScreen(store, me));
  else if (action === 'save') await i.showModal(saveForm());
  else if (action === 'dial') await i.showModal(dialForm());
  else if (['call', 'rename', 'delete'].includes(action)) {
    const number = fromDigits(d);
    if (!number) await i.update(contactsScreen(store, me, "That contact isn't saved anymore."));
    else if (action === 'rename') await i.showModal(renameForm(number, contactsOf(store, me)[number]));
    else if (action === 'delete') { const name = deleteContact(store, me, number); await i.update(contactsScreen(store, me, `🗑️ Deleted **${name}** · ${number}`)); }
    else { await i.deferUpdate(); await dial(number); }
  } else await i.deferUpdate().catch(() => {});
  return true;
}

// ───────────────────────────── DM messages: the conversation and !hangup ─────────────────────────────

/** Handles messages in DMs: !hangup, !phone, and passing call messages on. */
export async function handlePhoneDM(message, store) {
  if (message.author?.bot || message.guild) return false;
  const uid = message.author.id;
  if (isBanned(uid)) return false;
  const text = (message.content ?? '').trim();
  const cmd = text.split(/\s+/)[0]?.toLowerCase();

  if (cmd === `${P}hangup`) {
    const call = live.get(uid);
    if (call) await endCall(call, 'hangup', uid);
    else await message.channel.send({ content: "You're not on a call.", ...noPing }).catch(() => {});
    return true;
  }
  if (cmd === `${P}phone`) {
    await message.channel.send(homeScreen(store, uid)).catch(() => {});
    return true;
  }

  const call = live.get(uid);
  if (!call || call.state !== 'active') return false;
  const me = call.caller.id === uid ? call.caller : call.callee;
  const them = me === call.caller ? call.callee : call.caller;
  if (message.channel.id !== me.channel.id || text.startsWith(P)) return false;

  // Text only: no pictures, GIFs, videos, files or stickers.
  const hadMedia = message.attachments?.size > 0 || message.stickers?.size > 0;
  if (hadMedia) await message.channel.send({ content: `📵 Pictures and files can't be sent over calls.${text ? ' Only your text was sent.' : ''}`, ...noPing }).catch(() => {});
  if (!text) return hadMedia;
  const blocked = blockedReason(text);
  if (blocked) { await message.channel.send({ content: blocked, ...noPing }).catch(() => {}); return true; }

  resetIdle(call);
  await them.channel.send({ content: `📞**${them.sees}:** ${text.slice(0, 1900)}`, flags: MessageFlags.SuppressEmbeds, ...noPing })
    .catch(() => endCall(call, 'hangup'));
  return true;
}

// ───────────────────────────── Commands ─────────────────────────────

export const phoneCommand = {
  name: 'phone', aliases: ['contacts'], category: 'wallet',
  usage: 'phone', description: 'Your phone in DMs: call players, text them, save contacts',
  details: `\`${P}phone\` sends your phone to your DMs. **📞 Dial** a number or a saved name, **📇 Contacts** to call, rename or delete someone, **➕ Save contact** to save a number with a name. Calls ring in the other player's DMs; once they answer, you both type in your DMs and the bot passes it on. Text only: no pictures, files, stickers or links. End a call with \`${P}hangup\`. Turn on DMs from this server so your phone can reach you.`,
  async run(ctx) {
    const sent = await ctx.user.send(homeScreen(ctx.store, ctx.user.id)).catch(() => null);
    return ctx.reply(sent
      ? { content: '📱 Your phone is in your DMs.', ...noPing }
      : { content: "I couldn't DM you. Turn on **Direct Messages** for this server (Server menu → Privacy Settings) and try again.", ...noPing });
  },
};

export const numberCommand = {
  name: 'number', aliases: ['mynumber'], category: 'wallet',
  usage: 'number [@user | number]', description: "Your phone number, someone else's, or who owns a number",
  async run(ctx) {
    const { store, user } = ctx;
    const arg = ctx.args.join(' ').trim();
    if (!arg) return ctx.reply({ embeds: [card('📱 Your number', `Your number is **${numberOf(store, user.id)}**.`)], ...noPing });
    const target = await ctx.resolveUser(ctx.args[0]);
    if (target) {
      if (target.bot) return ctx.fail("Bots don't have numbers.");
      return ctx.reply({ embeds: [card('📱 Player number', `<@${target.id}>'s number is **${numberOf(store, target.id)}**.`)], ...noPing });
    }
    if (last10(arg).length === 10) {
      const owner = ownerOf(store, arg);
      return ctx.reply({ embeds: [card('📱 Number lookup', owner ? `**${phones(store)[owner]}** belongs to <@${owner}>.` : 'No player has that number.')], ...noPing });
    }
    return ctx.fail(`Use \`${P}number\`, \`${P}number @user\` or \`${P}number +1 646-073-5182\`.`);
  },
};

export const hangupCommand = {
  name: 'hangup', aliases: [], category: 'wallet',
  usage: 'hangup', description: 'End your phone call',
  async run(ctx) {
    const call = live.get(ctx.user.id);
    if (!call) return ctx.reply({ content: "You're not on a call.", ...noPing });
    await endCall(call, 'hangup', ctx.user.id);
    return ctx.reply({ content: '📞 Call ended.', ...noPing });
  },
};
