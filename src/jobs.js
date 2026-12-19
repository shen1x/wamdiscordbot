// !jobs: players apply for a job. The application is DMed to the hiring manager (JOB_BOSS) with Accept / Deny
// buttons; the player gets a DM with the answer. A player has at most one job and one open application.
//
//   !jobs        the job list, your job and your application, a dropdown to apply, and Quit job if you have one
//
// Saved in data.json: data.jobApps[id] = { id, uid, job, why, t, status: 'pending'|'accepted'|'denied', by, at }
// and users[uid].job = { id, since }. The Accept / Deny buttons are handled globally (handleJobButton in index.js),
// so they keep working after a restart.

import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { OWNER_IDS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, discordTime, safeHandler, badgesOf, fmtUsd, scale } from './util.js';
import { vaultBoost } from './vaultboost.js';

export const JOB_BOSS = '1539451674576551946'; // gets the applications and accepts or denies them
export const JOBS = [
  { id: 'bouncer', emoji: '💻', name: 'Cybersecurity', about: 'Gets a DM when a player is ratted · press Clear rats in it to remove them and earn $50M–$100M per clear' }, // id kept as 'bouncer' so saved jobs still work
  { id: 'clerk', emoji: '🏛️', name: 'Bank Clerk', about: 'Handles loan requests in DMs: message players, approve or deny, set the interest · one clerk per player · paid only for hours you complete a loan · +10% of the interest paid' },
  { id: 'hacker', emoji: '👾', name: 'Hacker', about: 'Criminal: buy random vault passwords for $450M each (!hack) and sell them to callers · can\'t breach vaults · no wage, you earn from sales' },
  { id: 'caller', emoji: '📞', name: 'Caller', about: 'Criminal: pretend to be the bank in DMs (!call userid) and trick players into depositing coins into your wallet · no wage, you keep what you take' },
  { id: 'assassin', emoji: '🔪', name: 'Assassin', about: 'Criminal: take Hit Contracts (!hit) — call a marked target (!call) and get them to deposit to collect the bounty · paid dirty · no wage' },
  { id: 'banker', emoji: '🏦', name: 'Banker', about: 'Vault DMs (breaches, deposits, withdrawals) · freeze breached vaults and earn 45% of the reset fee · ⚠️ leaking vault IDs = banned from the vault' },
  { id: 'host', emoji: '🎤', name: 'Event Host', about: 'Controls the lottery: draw, timer, round length, house bonus' },
  { id: 'police', emoji: '👮', name: 'Police', about: 'Solve mysteries to catch Callers and vault thieves · read the clues, pick the criminal out of a lineup · catch them and they\'re fined and jailed, the victim is paid back, you earn a bounty (!police)' },
];
const jobOf = (id) => JOBS.find((j) => j.id === id);

// Hourly pay (in USDT), a random amount between min and max every full hour on the job. Missed hours (bot offline)
// are paid when it's back, up to PAY_CATCHUP_HOURS.
export const JOB_PAY = { clerk: { min: 27.5, max: 60 }, banker: { min: 30, max: 75 }, bouncer: { min: 35, max: 72.5 }, host: { min: 29.5, max: 59.5 }, police: { min: 30, max: 100 } }; // halved Dec 14 (owner: jobs paid too much) · Support and Designer removed Dec 14 · bouncer = Cybersecurity, host = Event Host
const PAY_CATCHUP_HOURS = 24;
const HOUR = 3_600_000;
/** Pays every player whose job has a wage for each full hour since they were last paid. Called every minute. */
export function payJobs(store, market) {
  const now = Date.now();
  for (const [uid, u] of Object.entries(store.data.users ?? {})) {
    const pay = u?.job && JOB_PAY[u.job.id];
    if (!pay) continue;
    const last = u.job.paidAt ?? u.job.since;
    const hours = Math.floor((now - last) / HOUR);
    if (hours < 1) continue;
    let usd = 0;
    for (let k = 0; k < Math.min(hours, PAY_CATCHUP_HOURS); k++) {
      // Bank Clerks are only paid for an hour in which they completed a loan (a loan offer the player accepted).
      if (u.job.id === 'clerk') {
        const from = last + k * HOUR, to = from + HOUR;
        if (!(u.job.loansDone ?? []).some((t) => t >= from && t < to)) continue;
      }
      usd += pay.min + Math.random() * (pay.max - pay.min);
    }
    usd = Math.round(usd * (1 + vaultBoost(store, market, uid))); // vault interest raises job pay too
    const units = Math.round((usd / (market.prices.USDT || 1)) * scale('USDT'));
    if (units > 0) store.add(uid, 'USDT', units);
    u.job.paidAt = last + hours * HOUR;
    u.job.earned = (u.job.earned ?? 0) + usd;
    store.dirty = true;
  }
}
const BLACK = 0x010101;
const QUIT_COOLDOWN_MS = 5 * 24 * 60 * 60_000; // after quitting a job, 5 days before you can apply for that same job again
const NO_QUIT_CD = new Set(['1539451674576551946']); // these players have no quit cooldown
const quitCd = (store, uid, jobId) => (NO_QUIT_CD.has(uid) ? 0 : store.peek(uid)?.jobCooldowns?.[jobId] ?? 0);
const apps = (store) => (store.data.jobApps ??= {});
const pendingOf = (store, uid) => Object.values(apps(store)).find((a) => a.uid === uid && a.status === 'pending' && jobOf(a.job)); // applications for a removed job don't count
const hasJob = (store, uid) => !!jobOf(store.peek(uid)?.job?.id);
const label = (j) => (j ? `${j.emoji} ${j.name}` : '🗑️ Removed job');

function view(store, user, note = null) {
  const u = store.peek(user.id);
  const job = u?.job ? jobOf(u.job.id) : null; // a removed job (e.g. Dealer) shows as none
  const pending = pendingOf(store, user.id);
  const e = makeEmbed({
    user, title: '💼 Jobs', color: BLACK,
    description: [
      note,
      job ? `**Your job:** ${label(job)} · since ${discordTime(u.job.since, 'R')}` : '**Your job:** none yet',
      job && JOB_PAY[job.id] ? `**Pay:** ${fmtUsd(JOB_PAY[job.id].min)}–${fmtUsd(JOB_PAY[job.id].max)} every hour in USDT · next ${discordTime((u.job.paidAt ?? u.job.since) + HOUR, 'R')} · earned ${fmtUsd(u.job.earned ?? 0)}` : null,
      pending ? `**Application:** ${label(jobOf(pending.job))} · waiting for an answer (sent ${discordTime(pending.t, 'R')})` : null,
      '',
      ...JOBS.map((j) => `${j.emoji} **${j.name}** · ${j.about}${JOB_PAY[j.id] ? ` · **pays ${fmtUsd(JOB_PAY[j.id].min)}–${fmtUsd(JOB_PAY[j.id].max)}/hour**` : ''}`),
      '',
      job ? '-# You already have a job. Quit it first if you want to apply for a different one.' : pending ? '-# Your application is still pending — you can re-apply below to change it (it replaces the old one).' : '-# Pick a job below to apply. You\'ll get a DM with the answer.',
    ].filter((l) => l != null).join('\n'),
  });
  const rows = [];
  rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('job_pick').setPlaceholder(job ? 'You already have a job' : pending ? 'Re-apply (replaces your pending one)' : 'Apply for a job').setDisabled(!!job)
    .addOptions(JOBS.map((j) => ({ label: j.name, value: j.id, description: j.about.slice(0, 100), emoji: j.emoji })))));
  if (job) rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('job_quit').setLabel(`Quit ${job.name}`).setStyle(ButtonStyle.Danger)));
  return { embeds: [e], components: rows };
}

async function run(ctx) {
  const { store, user, client } = ctx;
  // Owners: !job @user (or a user ID) shows that player's job.
  const lookup = ctx.message?.mentions?.users?.first() ?? (/^\d{15,22}$/.test(ctx.args?.[0] ?? '') ? { id: ctx.args[0] } : null);
  if (lookup && OWNER_IDS.has(user.id)) {
    const tu = store.peek(lookup.id);
    const j = tu?.job ? jobOf(tu.job.id) : null;
    const tgt = await client?.users?.fetch(lookup.id).catch(() => null);
    const name = tgt ? (tgt.globalName ?? tgt.username) : lookup.id;
    const pend = pendingOf(store, lookup.id);
    return ctx.reply({ embeds: [makeEmbed({ color: COLORS.info, title: `💼 ${name}'s job`, thumbnail: tgt?.displayAvatarURL?.({ size: 128 }), description: [
      j ? `**Job:** ${label(j)} · since ${discordTime(tu.job.since, 'R')}${JOB_PAY[j.id] ? ` · earned ${fmtUsd(tu.job.earned ?? 0)}` : ''}` : (tu?.job ? `**Job:** 🗑️ ${tu.job.id} (removed)` : '**Job:** none'),
      pend ? `**Pending application:** ${label(jobOf(pend.job))} · sent ${discordTime(pend.t, 'R')}` : null,
      `-# <@${lookup.id}> · ${lookup.id}`,
    ].filter(Boolean).join('\n') })], allowedMentions: { parse: [] } });
  }
  // The job menu is "eyes only": a small public launcher button opens the real menu as a private
  // ("Only you can see this") message, so nobody else sees the player's jobs/applications.
  const launcher = await ctx.reply({
    embeds: [makeEmbed({ user, color: COLORS.info, title: '💼 Jobs', description: 'Tap **Open** to see the job menu. Only you will see it.' })],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('jobs_open').setLabel('Open').setEmoji('💼').setStyle(ButtonStyle.Primary))],
    allowedMentions: { parse: [] },
  });
  if (!launcher?.createMessageComponentCollector) return;
  const opener = await new Promise((resolve) => {
    const c = launcher.createMessageComponentCollector({ time: 60_000 });
    c.on('collect', safeHandler('jobs-open', async (i) => {
      if (i.user.id !== user.id) return i.reply({ content: `Open your own with \`${P}jobs\`.`, flags: MessageFlags.Ephemeral });
      c.stop('opened'); resolve(i);
    }));
    c.on('end', (_, reason) => { if (reason !== 'opened') resolve(null); });
  });
  if (!opener) return launcher.delete().catch(() => launcher.edit({ components: [] }).catch(() => {}));
  await opener.reply({ ...view(store, user), flags: MessageFlags.Ephemeral });
  const msg = await opener.fetchReply();
  await launcher.delete().catch(() => launcher.edit({ components: [] }).catch(() => {})); // tidy up the public button
  if (!msg?.createMessageComponentCollector) return;
  const collector = msg.createMessageComponentCollector({ time: 5 * 60_000 });
  collector.on('collect', safeHandler('jobs', async (i) => {
    if (i.user.id !== user.id) return i.reply({ content: `Open your own with \`${P}jobs\`.`, flags: MessageFlags.Ephemeral });
    if (i.customId === 'job_quit') {
      const u = store.user(user.id);
      const jobId = u.job?.id;
      const old = jobId ? jobOf(jobId) : null;
      if (jobId && !NO_QUIT_CD.has(user.id)) (u.jobCooldowns ??= {})[jobId] = Date.now() + QUIT_COOLDOWN_MS; // can't re-apply for this job for 5 days
      delete u.job; store.dirty = true;
      return i.update(view(store, user, old ? (NO_QUIT_CD.has(user.id) ? `You quit your job as **${old.name}**.` : `You quit your job as **${old.name}**. You can apply for it again ${discordTime(Date.now() + QUIT_COOLDOWN_MS, 'R')}.`) : null));
    }
    if (i.customId !== 'job_pick') return;
    if (hasJob(store, user.id)) return i.update(view(store, user, '⚠️ You already have a job. Quit it first to apply for another.'));
    const job = jobOf(i.values[0]);
    const cd = quitCd(store, user.id, job.id);
    if (cd > Date.now()) return i.update(view(store, user, `⚠️ You quit **${job.name}** recently. You can apply for it again ${discordTime(cd, 'R')}.`));
    const mid = `job_m_${i.id}`;
    await i.showModal(new ModalBuilder().setCustomId(mid).setTitle(`Apply: ${job.name}`).addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('why').setLabel('Why should we hire you?').setStyle(TextInputStyle.Paragraph).setMinLength(10).setMaxLength(500).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('when').setLabel('When are you usually online?').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(false)),
    ));
    const s = await i.awaitModalSubmit({ time: 5 * 60_000, filter: (m) => m.customId === mid && m.user.id === user.id }).catch(() => null);
    if (!s) return;
    if (hasJob(store, user.id)) return s.reply({ content: '⚠️ You already have a job. Quit it first to apply for another.', flags: MessageFlags.Ephemeral });
    const prev = pendingOf(store, user.id);
    if (prev) { prev.status = 'replaced'; prev.at = Date.now(); store.dirty = true; } // re-applying replaces the old pending one
    const cd2 = quitCd(store, user.id, job.id);
    if (cd2 > Date.now()) return s.reply({ content: `⚠️ You quit **${job.name}** recently. You can apply for it again ${discordTime(cd2, 'R')}.`, flags: MessageFlags.Ephemeral });
    const app = { id: crypto.randomBytes(4).toString('hex'), uid: user.id, job: job.id, why: s.fields.getTextInputValue('why'), when: s.fields.getTextInputValue('when') || null, t: Date.now(), status: 'pending' };
    apps(store)[app.id] = app;
    store.dirty = true;
    const sent = await sendToBoss(client, store, user, app);
    await s.update(view(store, user, sent ? `✅ Applied for **${job.name}**. You'll get a DM when it's answered.` : `✅ Applied for **${job.name}**. (The hiring manager couldn't be DMed right now; they'll see it later.)`));
  }));
  collector.on('end', () => opener.editReply({ components: [] }).catch(() => {}));
}

const appEmbed = (user, app, result = null) => makeEmbed({
  color: result === 'accepted' ? COLORS.win : result === 'denied' ? COLORS.lose : BLACK,
  title: `💼 Job application · ${label(jobOf(app.job))}`,
  thumbnail: user?.displayAvatarURL?.({ size: 256 }),
  description: [
    `**${user?.globalName ?? user?.username ?? 'Player'}** (@${user?.username ?? '?'})${badgesOf(app.uid) ? ` ${badgesOf(app.uid)}` : ''} · <@${app.uid}> · \`${app.uid}\``,
    '',
    '**Why should we hire you?**',
    app.why.slice(0, 1500),
    app.when ? `\n**Online:** ${app.when}` : null,
    '',
    result ? `**${result === 'accepted' ? '✅ Accepted' : '❌ Denied'}** ${discordTime(Date.now(), 'R')}` : `Applied ${discordTime(app.t, 'R')}. Accept or deny?`,
  ].filter((l) => l != null).join('\n'),
});

async function sendToBoss(client, store, user, app) {
  const boss = await client?.users?.fetch(JOB_BOSS).catch(() => null);
  if (!boss) return false;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`jobapp:accept:${app.id}`).setLabel('Accept').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`jobapp:deny:${app.id}`).setLabel('Deny').setStyle(ButtonStyle.Danger),
  );
  return !!(await boss.send({ embeds: [appEmbed(user, app)], components: [row], allowedMentions: { parse: [] } }).catch(() => null));
}

/** DMs everyone who has job `jobId` (e.g. Cybersecurity gets told when someone is ratted). */
export function tellJob(client, store, jobId, embed, components = []) {
  for (const [uid, u] of Object.entries(store.data.users ?? {})) {
    if (u?.job?.id !== jobId) continue;
    client?.users?.fetch(uid).then((m) => m.send({ embeds: [embed], components, allowedMentions: { parse: [] } })).catch(() => {});
  }
}

/** Accept / Deny buttons in the hiring manager's DMs (they work after restarts). Returns true if it handled it. */
export async function handleJobButton(i, store) {
  if (!i.isButton?.() || !i.customId.startsWith('jobapp:')) return false;
  const [, answer, id] = i.customId.split(':');
  if (i.user.id !== JOB_BOSS) { await i.reply({ content: 'Only the hiring manager can answer applications.', flags: MessageFlags.Ephemeral }).catch(() => {}); return true; }
  const app = apps(store)[id];
  const applicant = app ? await i.client.users.fetch(app.uid).catch(() => null) : null;
  if (!app) { await i.update({ components: [] }).catch(() => {}); return true; }
  if (app.status !== 'pending') { await i.update({ embeds: [appEmbed(applicant, app, app.status)], components: [] }).catch(() => {}); return true; }
  const job = jobOf(app.job);
  if (!job) { app.status = 'denied'; store.dirty = true; await i.update({ content: 'That job was removed, so this application was closed.', embeds: [], components: [] }).catch(() => {}); return true; }
  // one job per player: they must be fired (or quit) before they can be hired somewhere else
  const current = jobOf(store.peek(app.uid)?.job?.id);
  if (answer === 'accept' && current) { await i.reply({ content: `<@${app.uid}> already works as ${label(current)}. Fire them first with \`${P}fire\`, or deny this application.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {}); return true; }
  app.status = answer === 'accept' ? 'accepted' : 'denied';
  app.by = i.user.id; app.at = Date.now();
  if (app.status === 'accepted') store.user(app.uid).job = { id: app.job, since: Date.now() };
  store.dirty = true;
  await i.update({ embeds: [appEmbed(applicant, app, app.status)], components: [] }).catch(() => {});
  applicant?.send({ embeds: [makeEmbed({
    color: app.status === 'accepted' ? COLORS.win : COLORS.lose,
    title: app.status === 'accepted' ? `🎉 You got the job: ${label(job)}` : `Job application: ${label(job)}`,
    description: app.status === 'accepted' ? `Your application was **accepted**. Welcome aboard! See it with \`${P}jobs\`.${(app.job === 'banker' || app.job === 'clerk') ? '\n\n\u26A0\uFE0F **Keep vault IDs secret.** Working with other people to giving out bank info / leaking a vault ID gets you **banned from the bot** (job removed).' : ''}` : `Sorry, your application was **denied**. You can apply again with \`${P}jobs\`.`,
  })] }).catch(() => {});
  return true;
}

export const jobsCommand = {
  name: 'jobs', aliases: ['job', 'apply', 'work'], category: 'wallet',
  usage: 'jobs', description: 'Apply for a casino job',
  details: `\`${P}jobs\` lists the jobs (${JOBS.map((j) => j.name).join(', ')}), shows your job and application, and lets you apply from the dropdown. You answer a couple of questions and the hiring manager accepts or denies you; you get a DM with the answer. One job and one open application at a time.`,
  run,
};

// Words that name a job (for !fire @user <job>).
const JOB_WORDS = { hacker: 'hacker', hack: 'hacker', database: 'hacker', caller: 'caller', callers: 'caller', scammer: 'caller', 'bank clerk': 'clerk', clerk: 'clerk', loans: 'clerk', loan: 'clerk', cybersecurity: 'bouncer', cyber: 'bouncer', security: 'bouncer', bouncer: 'bouncer', banker: 'banker', bank: 'banker', 'event host': 'host', host: 'host', event: 'host', support: 'support', designer: 'designer', design: 'designer' };
function jobFromWords(words) {
  const two = words.slice(0, 2).join(' ').toLowerCase();
  if (JOB_WORDS[two]) return { job: jobOf(JOB_WORDS[two]), words: 2 };
  const one = (words[0] ?? '').toLowerCase().replace(/[^a-z]/g, '');
  return JOB_WORDS[one] ? { job: jobOf(JOB_WORDS[one]), words: 1 } : null;
}

// !fire @user: the hiring manager (or an owner) takes a player's job away. They get a DM.
/** !jobcount (owners and the hiring manager): how many players have each job, who they are, and pending applications. */
export const jobCountCommand = {
  name: 'jobcount', aliases: ['jobstats', 'workers'], category: 'owner', ownerOnly: true,
  usage: 'jobcount', description: 'Owners: how many players are in each job',
  async run(ctx) {
    const { store, user } = ctx;
    if (user.id !== JOB_BOSS && !OWNER_IDS.has(user.id)) return;
    const holders = {}; // job id -> [uid]
    for (const [uid, u] of Object.entries(store.data.users ?? {})) if (u?.job?.id) (holders[u.job.id] ??= []).push(uid);
    const waiting = {};  // job id -> pending applications
    for (const a of Object.values(apps(store))) if (a.status === 'pending' && jobOf(a.job)) waiting[a.job] = (waiting[a.job] ?? 0) + 1;
    const names = (ids) => {
      const shown = ids.slice(0, 15).map((id) => `<@${id}>`).join(' ');
      return ids.length > 15 ? `${shown} +${ids.length - 15} more` : shown;
    };
    const rows = JOBS.map((j) => ({ j, ids: holders[j.id] ?? [] })).sort((a, b) => b.ids.length - a.ids.length);
    const lines = rows.map(({ j, ids }) => [
      `${j.emoji} **${j.name}** · **${ids.length}**${waiting[j.id] ? ` · ${waiting[j.id]} applying` : ''}`,
      ids.length ? `-# ${names(ids)}` : null,
    ].filter(Boolean).join('\n'));
    const removed = Object.entries(holders).filter(([id]) => !jobOf(id));
    if (removed.length) lines.push(`🗑️ **Removed jobs** · ${removed.map(([id, ids]) => `${id}: ${ids.length}`).join(' · ')}`);
    const total = Object.values(holders).reduce((n, ids) => n + ids.length, 0);
    const pend = Object.values(waiting).reduce((n, x) => n + x, 0);
    return ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.info, title: '💼 Jobs', description: [
      `**${total}** player${total === 1 ? '' : 's'} with a job${pend ? ` · **${pend}** application${pend === 1 ? '' : 's'} waiting` : ''}`,
      '',
      lines.join('\n'),
    ].join('\n') })], allowedMentions: { parse: [] } });
  },
};

export const fireCommand = {
  name: 'fire', aliases: ['unhire'], category: 'owner', ownerOnly: true,
  usage: 'fire <@user|userID> [job] [reason]', description: 'Hiring manager: fire a player from their job',
  async run(ctx) {
    const { store, user } = ctx;
    if (user.id !== JOB_BOSS && !OWNER_IDS.has(user.id)) return;
    const target = ctx.args[0] ? await ctx.resolveUser(ctx.args[0]) : null;
    if (!target) return ctx.fail(`Who should be fired? \`${P}fire @user\``);
    const u = store.peek(target.id);
    const job = u?.job ? jobOf(u.job.id) : null;
    if (!job) return ctx.fail(`${target} doesn't have a job.`);
    // Optional job name after the user: !fire @user banker · !fire @user event host spamming
    let rest = ctx.args.slice(1);
    const named = jobFromWords(rest);
    if (named) {
      if (named.job.id !== job.id) return ctx.fail(`${target} isn't a **${named.job.name}**: their job is ${label(job)}.`);
      rest = rest.slice(named.words);
    }
    const reason = rest.join(' ').slice(0, 300);
    const earned = u.job.earned ?? 0;
    delete u.job;
    store.dirty = true;
    target.send?.({ embeds: [makeEmbed({ color: COLORS.lose, title: `You were fired from ${label(job)}`, description: [`You no longer have a job${earned ? ` (you earned ${fmtUsd(earned)} in it)` : ''}.`, reason ? `**Reason:** ${reason}` : null, `You can apply for a job again with \`${P}jobs\`.`].filter(Boolean).join('\n') })] }).catch(() => {});
    return ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.lose, title: '💼 Fired', description: `${target} was fired from **${label(job)}**.${reason ? `\n**Reason:** ${reason}` : ''}` })], allowedMentions: { parse: [] } });
  },
};
