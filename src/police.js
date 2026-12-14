// 👮 Police: a job (see jobs.js) that solves mysteries to catch the criminal jobs.
//
// A case opens by itself whenever:
//   • a Caller tricks a player into depositing coins (callers.js), or
//   • someone withdraws coins from a vault that isn't theirs (vault.js: a breach).
// Every Police officer gets the case in their DMs, but NOT who did it. The first officer to press "Investigate" takes
// the case and gets a mystery:
//   • a LINEUP of suspects: the real criminal plus innocent players (other players with the same job when possible),
//   • CLUES about the criminal, one at a time: their job, letters in their name, whether they own a vault, how much is
//     in their wallet, how old their Discord account is, the end of their user ID… Every clue is true about the
//     criminal and rules out at least one innocent suspect, so with every clue revealed exactly one suspect fits.
//   • ACCUSE one suspect. The fewer clues used, the bigger the bounty (BOUNTY_BY_CLUES). One accusation per case.
// Right person → caught: fined up to POLICE.fineRate × what they took (only what they have right now), the victim gets
// back what was taken out of the fine, the officer gets the bounty, and the criminal is jailed for POLICE.jailMs (no
// Caller desk, Hacker desk or vault breaches). Wrong person → the criminal gets away. Innocent suspects never lose
// anything and nobody is told they were in a lineup. Taking longer than POLICE.solveMs → the trail goes cold.
//
//   !police   (Police) your desk in DMs: open cases with Investigate buttons, and your record.
//
// Saved in data.json: store.data.policeCases = { id: { id, kind, suspect, victim, usd, t, status, by, at, result, mystery } }
//                     users[uid].police = { busts, misses, earned }   users[uid].jailUntil = timestamp
// Buttons use the ids "cop:..." and are handled globally (handlePoliceButton in index.js), so they work after a restart.

import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, scale, discordTime } from './util.js';
import { charge, spendableUsd } from './usernames.js';

export const POLICE = {
  lineupSize: 4,              // suspects in the lineup (the criminal + up to 3 innocents)
  solveMs: 10 * 60_000,       // 10 minutes to accuse someone after taking the case
  fineRate: 1.25,             // the fine: up to 125% of what was taken
  bountyRate: 0.20,           // full bounty: 20% of what was recovered…
  minBounty: 15_000_000,      // …and at least $15M
  jailMs: 6 * 3_600_000,      // jailed criminals can't use Caller / Hacker / breaches for 6 hours
  cooldownMs: 5 * 60_000,     // one case every 5 minutes per officer
  caseTtlMs: 24 * 3_600_000,  // cases nobody takes go cold after a day
  minCaseUsd: 1_000_000,      // smaller thefts don't open a case
};
// Bounty share by how many clues were showing when the officer accused: 1 clue = full bounty, 2 = 80%, …
const BOUNTY_BY_CLUES = [1, 1, 0.8, 0.6, 0.45, 0.35];
const bountyShare = (n) => BOUNTY_BY_CLUES[Math.min(n, BOUNTY_BY_CLUES.length - 1)];

const BLUE = 0x1f4fbf;
const cases = (store) => (store.data.policeCases ??= {});
const isCop = (store, uid) => store.peek?.(uid)?.job?.id === 'police';
const cops = (store) => Object.entries(store.data.users ?? {}).filter(([, u]) => u?.job?.id === 'police').map(([uid]) => uid);
const record = (store, uid) => (store.user(uid).police ??= { busts: 0, misses: 0, earned: 0 });
const dm = (client, uid, payload) => client?.users?.fetch(uid).then((u) => u.send({ allowedMentions: { parse: [] }, ...payload })).catch(() => null);
const answer = (i, content) => (i.replied || i.deferred ? i.followUp.bind(i) : i.reply.bind(i))({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
const payUsd = (store, market, uid, usd) => { const units = Math.round((usd / (market.prices.USDT || 1)) * scale('USDT')); if (units > 0) store.add(uid, 'USDT', units); };
const KIND = { scam: '📞 Phone scam', theft: '💣 Vault theft' };
const crimeWord = (c) => (KIND[c.kind] ?? '🚨 crime').replace(/^\S+ /, '').toLowerCase();
const JOB_NAMES = { caller: 'Caller', hacker: 'Hacker', clerk: 'Bank Clerk', banker: 'Banker', cyber: 'Cybersecurity', host: 'Event Host', support: 'Support', designer: 'Designer', police: 'Police' };
const shuffle = (a) => { for (let k = a.length - 1; k > 0; k--) { const j = crypto.randomInt(k + 1); [a[k], a[j]] = [a[j], a[k]]; } return a; };
const takeRow = (id, disabled = false, label = 'Investigate') => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`cop:take:${id}`).setLabel(label).setEmoji('🔍').setStyle(ButtonStyle.Primary).setDisabled(disabled));

/** Is this player in jail? Returns a message to show them, or null if they're free. */
export function jailProblem(store, uid) {
  const until = store.peek?.(uid)?.jailUntil ?? 0;
  return until > Date.now() ? `🚔 You're in jail until ${discordTime(until, 'R')}. You were caught by the Police: no Caller desk, Hacker desk or vault breaches until you're out.` : null;
}

// The suspect is never shown until the case is solved.
const caseText = (c) => `**${KIND[c.kind] ?? '🚨 Crime'}** · case \`${c.id}\`\nVictim: <@${c.victim}> · Taken: **${fmtUsd(c.usd)}** · ${discordTime(c.t, 'R')}`;

/**
 * Opens a case and DMs every officer. Called by callers.js (scam deposits) and vault.js (vault thefts).
 * Never throws: a problem here must not break the game action that triggered it.
 */
export function openCase(client, store, { kind, suspect, victim, usd }) {
  try {
    if (!suspect || !victim || suspect === victim || !(usd >= POLICE.minCaseUsd)) return null;
    // Same suspect + victim + kind within a minute (e.g. several withdrawals in one breach) → add to that case.
    const recent = Object.values(cases(store)).find((c) => c.status === 'open' && c.kind === kind && c.suspect === suspect && c.victim === victim && Date.now() - c.t < 60_000);
    if (recent) { recent.usd += usd; store.dirty = true; return recent; }
    const c = { id: crypto.randomBytes(3).toString('hex'), kind, suspect, victim, usd, t: Date.now(), status: 'open' };
    cases(store)[c.id] = c;
    store.dirty = true;
    console.log(`[police] case ${c.id} opened: ${kind} by ${suspect} on ${victim} for ${usd}.`);
    for (const uid of cops(store)) {
      if (uid === suspect || uid === victim) continue;
      dm(client, uid, { embeds: [makeEmbed({ color: BLUE, title: '🚨 New case', description: `${caseText(c)}\n\nSomeone did this, and nobody knows who. First officer to press **Investigate** gets the mystery: a lineup of suspects and clues. You have ${POLICE.solveMs / 60_000} minutes to accuse the right one.` })], components: [takeRow(c.id)] });
    }
    return c;
  } catch (err) { console.error('[police] openCase failed:', err); return null; }
}

/** Closes cases nobody took (cold) and mysteries that ran out of time (escaped). */
function expireCases(store) {
  for (const c of Object.values(cases(store))) {
    if (c.status === 'open' && Date.now() - c.t > POLICE.caseTtlMs) { c.status = 'cold'; store.dirty = true; }
    if (c.status === 'working' && Date.now() - (c.mystery?.started ?? c.t) > POLICE.solveMs) {
      c.status = 'closed'; c.result = 'timeout'; c.at = Date.now(); store.dirty = true;
      record(store, c.by).misses++;
    }
  }
  const all = Object.values(cases(store)); // keep the newest 300
  if (all.length > 300) for (const c of all.sort((a, b) => a.t - b.t).slice(0, all.length - 300)) delete cases(store)[c.id];
}

// ───────────────────────────── The mystery ─────────────────────────────

/** What we know about a player, for clues. */
async function profile(client, store, market, uid) {
  const user = await client?.users?.fetch(uid).catch(() => null);
  const name = String(user?.globalName ?? user?.username ?? `player${uid.slice(-4)}`);
  const u = store.peek?.(uid) ?? {};
  return {
    uid,
    real: Boolean(user && !user.bot),
    name,
    letters: name.toLowerCase().replace(/[^a-z]/g, ''),
    job: u.job?.id ?? null,
    wallet: Math.max(0, spendableUsd(store, market, uid) || 0),
    vault: Object.values(store.data.vaults ?? {}).some((v) => v.owner === uid),
    ageDays: user?.createdTimestamp ? Math.floor((Date.now() - user.createdTimestamp) / 86_400_000) : null,
  };
}

/** Picks innocent suspects: same job as the criminal first, then other players. Never the victim or the officer. */
function pickDecoys(store, c, officer, count) {
  const skip = new Set([c.suspect, c.victim, officer]);
  const users = Object.entries(store.data.users ?? {}).filter(([uid, u]) => !skip.has(uid) && /^\d{15,21}$/.test(uid) && u);
  const job = store.peek?.(c.suspect)?.job?.id;
  const same = shuffle(users.filter(([, u]) => job && u.job?.id === job).map(([uid]) => uid));
  const rest = shuffle(users.filter(([, u]) => !(job && u.job?.id === job)).map(([uid]) => uid));
  return [...same, ...rest].slice(0, count);
}

// Exact (no rounding), so a clue's line is exactly what's shown: $1.25B, $340M, $2.5M, $800K.
const usdShort = (n) => (n >= 1e9 ? `$${+(n / 1e9).toFixed(3)}B` : n >= 1e6 ? `$${+(n / 1e6).toFixed(3)}M` : n >= 1e3 ? `$${+(n / 1e3).toFixed(3)}K` : `$${+n.toFixed(2)}`);
/** A round-ish number between a and b (a < b). */
function between(a, b) {
  const mid = (a + b) / 2;
  for (const step of [1e10, 1e9, 1e8, 5e7, 1e7, 1e6, 1e5, 1e4, 1e3]) { const r = Math.round(mid / step) * step; if (r > a && r < b) return r; }
  return mid;
}

/** Every clue that's TRUE about the criminal, each with the innocent suspects it rules out. */
function possibleClues(crim, decoys) {
  const out = [];
  let cat = '';
  const add = (text, fits) => { const rules = decoys.filter((d) => !fits(d)).map((d) => d.uid); if (rules.length && !out.some((o) => o.text === text)) out.push({ text, rules, cat }); };
  cat = 'job';
  if (crim.job) add(`Witnesses say the criminal works as a **${JOB_NAMES[crim.job] ?? crim.job}**.`, (d) => d.job === crim.job);
  else add("The criminal **doesn't have a job**.", (d) => !d.job);
  cat = 'vault';
  add(crim.vault ? 'The criminal **owns a vault**.' : "The criminal **doesn't own a vault**.", (d) => d.vault === crim.vault);
  // name letters
  if (crim.letters) {
    const first = crim.letters[0];
    cat = 'first';
    add(`The criminal's name **starts with "${first.toUpperCase()}"**.`, (d) => d.letters[0] === first);
    cat = 'has';
    for (const ch of new Set(crim.letters)) add(`The criminal's name has the letter **"${ch.toUpperCase()}"** in it.`, (d) => d.letters.includes(ch));
    cat = 'hasnot';
    for (const ch of 'aeiourstnlkmxzjq') if (!crim.letters.includes(ch)) add(`The criminal's name has **no "${ch.toUpperCase()}"** in it.`, (d) => !d.letters.includes(ch));
    cat = 'length';
    add(`The criminal's name is **${crim.letters.length} letters** long.`, (d) => d.letters.length === crim.letters.length);
  }
  cat = 'wallet';
  for (const d of decoys) {
    if (Math.abs(d.wallet - crim.wallet) < 1e6) continue;
    const line = between(Math.min(d.wallet, crim.wallet), Math.max(d.wallet, crim.wallet));
    if (crim.wallet > line) add(`The criminal has **more than ${usdShort(line)}** in their wallet right now.`, (x) => x.wallet > line);
    else add(`The criminal has **less than ${usdShort(line)}** in their wallet right now.`, (x) => x.wallet < line);
  }
  cat = 'age';
  if (crim.ageDays != null) for (const d of decoys) {
    if (d.ageDays == null || Math.abs(d.ageDays - crim.ageDays) < 30) continue;
    const months = Math.round((Math.min(d.ageDays, crim.ageDays) + Math.max(d.ageDays, crim.ageDays)) / 2 / 30);
    if (months < 1) continue;
    if (crim.ageDays > months * 30) add(`The criminal's Discord account is **over ${months} month${months === 1 ? '' : 's'} old**.`, (x) => x.ageDays != null && x.ageDays > months * 30);
    else add(`The criminal's Discord account is **under ${months} month${months === 1 ? '' : 's'} old**.`, (x) => x.ageDays != null && x.ageDays < months * 30);
  }
  cat = 'id'; // last resort: always tells everyone apart
  add(`The criminal's user ID **ends in ${crim.uid.slice(-4)}**.`, (d) => d.uid.slice(-4) === crim.uid.slice(-4));
  return out;
}

/**
 * Orders clues so each one rules out at least one innocent who's still possible, starting with the weakest, until
 * only the criminal is left. So: one clue leaves a guess, all clues give the answer.
 */
function planClues(crim, decoys) {
  const pool = shuffle(possibleClues(crim, decoys));
  const left = new Set(decoys.map((d) => d.uid));
  const chosen = [];
  while (left.size && chosen.length < 6) {
    const useful = pool.filter((cl) => !chosen.includes(cl) && cl.rules.some((u) => left.has(u)));
    if (!useful.length) break;
    // Mix the kinds of clue (job, vault, wallet, account age, name…), keep the user-ID clue for last, and rule out
    // as few suspects as possible per clue so the mystery takes a few clues to crack.
    const used = (cl) => chosen.filter((x) => x.cat === cl.cat).length + (cl.cat === 'id' ? 10 : 0) + (['has', 'hasnot'].includes(cl.cat) ? chosen.filter((x) => ['has', 'hasnot'].includes(x.cat)).length : 0);
    useful.sort((a, b) => used(a) - used(b) || a.rules.filter((u) => left.has(u)).length - b.rules.filter((u) => left.has(u)).length);
    const pick = useful[0];
    chosen.push(pick);
    for (const u of pick.rules) left.delete(u);
  }
  // Still someone who fits every clue (same everything, even the last 4 ID digits): use as many ID digits as it takes.
  if (left.size) {
    const others = decoys.filter((d) => left.has(d.uid));
    let n = 5;
    while (n < crim.uid.length && others.some((d) => d.uid.slice(-n) === crim.uid.slice(-n))) n++;
    chosen.push({ text: `The criminal's user ID **ends in ${crim.uid.slice(-n)}**.`, rules: others.map((d) => d.uid), cat: 'id' });
  }
  return chosen.map((cl) => cl.text);
}

async function buildMystery(client, store, market, c, officer) {
  // Look up a few extra candidates and keep only real (non-bot) Discord players for the lineup.
  const decoyIds = pickDecoys(store, c, officer, (POLICE.lineupSize - 1) * 3);
  const crim = await profile(client, store, market, c.suspect);
  const decoys = [];
  for (const uid of decoyIds) {
    if (decoys.length >= POLICE.lineupSize - 1) break;
    const p = await profile(client, store, market, uid);
    if (p.real) decoys.push(p);
  }
  return {
    started: Date.now(),
    lineup: shuffle([crim, ...decoys].map((p) => ({ uid: p.uid, name: p.name.slice(0, 40) }))),
    clues: decoys.length ? planClues(crim, decoys) : ['There was only one person it could have been.'],
    shown: 1,
  };
}

function mysteryView(c, note = null) {
  const m = c.mystery;
  const clues = m.clues.slice(0, m.shown).map((t, k) => `**${k + 1}.** ${t}`).join('\n');
  const share = bountyShare(m.shown);
  const embed = makeEmbed({ color: BLUE, title: `🕵️ Case ${c.id}: who did it?`, description: [
    caseText(c),
    note,
    '',
    `**Suspects**\n${m.lineup.map((s) => `• ${s.name}`).join('\n')}`,
    '',
    `**Clues (${m.shown}/${m.clues.length})**\n${clues}`,
    '',
    `Accuse now for **${Math.round(share * 100)}%** of the bounty. Each extra clue lowers it. One accusation only: a wrong one lets the criminal get away.`,
    `⏳ Solve it ${discordTime(m.started + POLICE.solveMs, 'R')}.`,
  ].filter((l) => l != null).join('\n') });
  const accuse = new ActionRowBuilder().addComponents(m.lineup.map((s, k) =>
    new ButtonBuilder().setCustomId(`cop:accuse:${c.id}:${k}`).setLabel(`Accuse ${s.name}`.slice(0, 80)).setEmoji('👉').setStyle(ButtonStyle.Danger)));
  const more = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cop:clue:${c.id}`).setLabel(m.shown < m.clues.length ? `Next clue (bounty → ${Math.round(bountyShare(m.shown + 1) * 100)}%)` : 'No more clues')
      .setEmoji('🔎').setStyle(ButtonStyle.Secondary).setDisabled(m.shown >= m.clues.length));
  return { embeds: [embed], components: [accuse, more] };
}

/** Caught: fine, refund, bounty, jail, DMs. Returns the officer's result text. */
function arrest(client, store, market, officer, c) {
  const fine = Math.floor(Math.min(c.usd * POLICE.fineRate, spendableUsd(store, market, c.suspect)) * 100) / 100;
  const paid = fine > 0.01 && charge(store, market, c.suspect, fine) ? fine : 0;
  const refund = Math.min(paid, c.usd);
  if (refund > 0) payUsd(store, market, c.victim, refund);
  const share = bountyShare(c.mystery?.shown ?? 1);
  const bounty = Math.round(Math.max(POLICE.minBounty, paid * POLICE.bountyRate) * share);
  payUsd(store, market, officer, bounty);
  const sus = store.user(c.suspect);
  sus.jailUntil = Math.max(sus.jailUntil ?? 0, Date.now()) + POLICE.jailMs;
  const rec = record(store, officer);
  rec.busts++; rec.earned = (rec.earned ?? 0) + bounty;
  Object.assign(c, { result: 'caught', fine: paid, refund, bounty });
  store.dirty = true;
  console.log(`[police] case ${c.id}: ${officer} caught ${c.suspect} with ${c.mystery?.shown} clue(s) · fine ${paid} · refund ${refund} · bounty ${bounty}.`);

  dm(client, c.suspect, { embeds: [makeEmbed({ color: COLORS.lose, title: '🚔 You got caught', description: [
    `The Police solved the case and caught you for a **${crimeWord(c)}** (case \`${c.id}\`).`,
    paid > 0 ? `Fine: **${fmtUsd(paid)}**, taken from your wallet.` : "You didn't have anything to pay a fine with.",
    `You're in jail until ${discordTime(sus.jailUntil, 'R')}: no Caller desk, Hacker desk or vault breaches until then.`,
  ].join('\n') })] });
  dm(client, c.victim, { embeds: [makeEmbed({ color: COLORS.win, title: '👮 The Police caught them', description: [
    `An officer solved the case and caught <@${c.suspect}> for the **${fmtUsd(c.usd)}** they took from you (${crimeWord(c)}).`,
    refund > 0 ? `You got **${fmtUsd(refund)}** back as USDT.${refund < c.usd ? " That's all they had." : ''}` : "They had nothing left to pay you back with, but they're in jail.",
  ].join('\n') })] });
  return [
    `🚔 **Solved!** It was <@${c.suspect}>. They're in jail for ${Math.round(POLICE.jailMs / 3_600_000)} hours.`,
    `Fine: **${fmtUsd(paid)}** · returned to the victim: **${fmtUsd(refund)}**`,
    `Your bounty: **${fmtUsd(bounty)}** (${Math.round(share * 100)}% for solving it with ${c.mystery?.shown ?? 1} clue${(c.mystery?.shown ?? 1) === 1 ? '' : 's'}), in your wallet as USDT.`,
  ].join('\n');
}

// ───────────────────────────── Desk ─────────────────────────────

const openFor = (store, uid) => Object.values(cases(store)).filter((c) => c.status === 'open' && c.victim !== uid && c.suspect !== uid).sort((a, b) => b.t - a.t);
function deskEmbed(store, uid, note = null) {
  expireCases(store);
  const rec = record(store, uid);
  const open = openFor(store, uid);
  const mine = Object.values(cases(store)).find((c) => c.status === 'working' && c.by === uid);
  const cd = store.peek(uid)?.policeCd ?? 0;
  return makeEmbed({ color: BLUE, title: '👮 Police desk', description: [
    note,
    `**Your record:** ${rec.busts} solved · ${rec.misses} got away · ${fmtUsd(rec.earned ?? 0)} in bounties`,
    mine ? `🕵️ You're working case \`${mine.id}\`. Press **Back to my case** to keep going.` : cd > Date.now() ? `⏳ You can take a case again ${discordTime(cd, 'R')}.` : '✅ Ready for a case.',
    '',
    `**Open cases (${open.length})**`,
    open.length ? open.slice(0, 10).map((c) => `\`${c.id}\` ${KIND[c.kind] ?? '🚨'} · **${fmtUsd(c.usd)}** taken from <@${c.victim}> · ${discordTime(c.t, 'R')}`).join('\n') : 'No open cases. You get a DM when a crime happens.',
    '',
    `-# Take a case, read the clues, accuse a suspect. Full bounty (${Math.round(POLICE.bountyRate * 100)}% of what's recovered, at least ${fmtUsd(POLICE.minBounty)}) if you solve it with 1 clue, less for each extra clue. A wrong accusation lets them get away.`,
  ].filter((l) => l != null).join('\n') });
}
function deskRows(store, uid) {
  const rows = [];
  const mine = Object.values(cases(store)).find((c) => c.status === 'working' && c.by === uid);
  const open = openFor(store, uid).slice(0, 5);
  if (open.length && !mine) rows.push(new ActionRowBuilder().addComponents(open.map((c) =>
    new ButtonBuilder().setCustomId(`cop:take:${c.id}`).setLabel(`Investigate ${c.id}`).setEmoji('🔍').setStyle(ButtonStyle.Primary))));
  const nav = new ActionRowBuilder();
  if (mine) nav.addComponents(new ButtonBuilder().setCustomId(`cop:view:${mine.id}`).setLabel('Back to my case').setEmoji('🕵️').setStyle(ButtonStyle.Success));
  nav.addComponents(new ButtonBuilder().setCustomId('cop:desk').setLabel('Refresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary));
  rows.push(nav);
  return rows;
}

// ───────────────────────────── Buttons ─────────────────────────────

/** Buttons with ids starting "cop:". */
export async function handlePoliceButton(i, store, market) {
  if (!i.isButton?.() || !i.customId?.startsWith('cop:')) return false;
  const [, action, id, arg] = i.customId.split(':');
  const who = i.user.id;
  if (!isCop(store, who)) return answer(i, `👮 Only Police can do that. Apply with \`${P}jobs\`.`), true;
  expireCases(store);
  if (action === 'desk') { await i.update({ embeds: [deskEmbed(store, who)], components: deskRows(store, who) }).catch(() => {}); return true; }

  const c = cases(store)[id];
  if (!c) return answer(i, 'That case is gone.'), true;

  if (action === 'take') {
    if (c.status === 'working' && c.by === who) { await i.update(mysteryView(c)).catch(() => {}); return true; }
    if (c.status !== 'open') {
      await i.update({ components: [takeRow(c.id, true, c.status === 'cold' ? 'Gone cold' : 'Taken')] }).catch(() => {});
      return answer(i, c.status === 'cold' ? '🧊 That case went cold.' : '🚓 Another officer already took that case.'), true;
    }
    if (c.victim === who) return answer(i, "You can't work your own case."), true;
    if (c.suspect === who) return answer(i, "🤐 You can't take this one."), true;
    const busy = Object.values(cases(store)).find((x) => x.status === 'working' && x.by === who);
    if (busy) return answer(i, `🕵️ Finish case \`${busy.id}\` first (\`${P}police\` → Back to my case).`), true;
    const cd = store.peek(who)?.policeCd ?? 0;
    if (cd > Date.now()) return answer(i, `⏳ You can take a case again ${discordTime(cd, 'R')}.`), true;

    // Claim it before the (slow) lineup lookup so two officers can't both take it.
    c.status = 'working'; c.by = who; c.mystery = { started: Date.now(), lineup: [], clues: [], shown: 0 };
    store.user(who).policeCd = Date.now() + POLICE.cooldownMs;
    store.dirty = true;
    await i.deferUpdate().catch(() => {});
    try { c.mystery = await buildMystery(i.client, store, market, c, who); }
    catch (err) { console.error('[police] mystery failed:', err); c.status = 'open'; delete c.by; delete c.mystery; return answer(i, 'Something went wrong opening that case. Try again.'), true; }
    store.dirty = true;
    console.log(`[police] case ${c.id} taken by ${who}: ${c.mystery.lineup.length} suspects, ${c.mystery.clues.length} clues.`);
    await i.editReply(mysteryView(c)).catch(() => {});
    return true;
  }

  if (c.by !== who) return answer(i, "That's another officer's case."), true;
  if (c.status !== 'working') {
    const why = c.result === 'timeout' ? '⏳ You ran out of time. The trail went cold and the criminal got away.' : 'That case is closed.';
    await i.update({ embeds: [makeEmbed({ color: COLORS.lose, title: `🧊 Case ${c.id} closed`, description: `${caseText(c)}\n\n${why}` })], components: [] }).catch(() => {});
    return true;
  }
  if (action === 'view') { await i.update(mysteryView(c)).catch(() => {}); return true; }
  if (action === 'clue') {
    if (c.mystery.shown < c.mystery.clues.length) { c.mystery.shown++; store.dirty = true; }
    await i.update(mysteryView(c)).catch(() => {});
    return true;
  }
  if (action === 'accuse') {
    const pick = c.mystery.lineup[Number(arg)];
    if (!pick) return answer(i, 'Pick someone from the lineup.'), true;
    c.status = 'closed'; c.at = Date.now(); c.accused = pick.uid;
    store.dirty = true;
    if (pick.uid === c.suspect) {
      const text = arrest(i.client, store, market, who, c);
      await i.update({ embeds: [makeEmbed({ color: COLORS.win, title: `🚔 Case ${c.id} solved`, description: `${caseText(c)}\n\n${text}` })], components: [] }).catch(() => {});
    } else {
      c.result = 'wrong'; record(store, who).misses++;
      console.log(`[police] case ${c.id}: ${who} accused the wrong person (${pick.uid}); ${c.suspect} got away.`);
      await i.update({ embeds: [makeEmbed({ color: COLORS.lose, title: `🏃 Case ${c.id}: wrong person`, description: `${caseText(c)}\n\n**${pick.name}** didn't do it. While you were busy with them, the real criminal got away. Case closed.` })], components: [] }).catch(() => {});
    }
    return true;
  }
  return false;
}

export const policeCommand = {
  name: 'police', aliases: ['cop', 'cases'], category: 'wallet',
  usage: 'police', description: 'Police: solve crimes, catch Callers and vault thieves',
  async run(ctx) {
    const { store, user, message } = ctx;
    message?.delete?.().catch(() => {});
    if (!isCop(store, user.id)) return user.send({ embeds: [makeEmbed({ color: BLUE, title: '👮 Police only', description: `\`${P}police\` is for the **Police** job. Apply for it with \`${P}jobs\`.` })] }).catch(() => {});
    const sent = await user.send({ embeds: [deskEmbed(store, user.id)], components: deskRows(store, user.id) }).catch(() => null);
    if (!sent) message?.channel?.send({ content: `<@${user.id}> I couldn't DM you. Turn on DMs from this server.`, allowedMentions: { users: [user.id] } }).then((m) => setTimeout(() => m.delete().catch(() => {}), 15000)).catch(() => {});
  },
};
