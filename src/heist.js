// 🏦 Bank heist — a group game. A player starts one with !heist <ante>; others ante the same amount to join the crew
// during a short window. When it goes off, the whole crew shares one success roll: the bigger the crew the better the
// odds (more hands on the job), but everyone's ante is on the line. Pull it off and each member walks away with their
// ante back several times over — as DIRTY money (it's a robbery), so it has to be laundered by swapping. Get caught
// and the crew loses their antes and lands a short cooldown. Antes are escrowed and refunded if the bot restarts
// mid-heist (refundHeists, called at startup like duels).

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, discordTime, safeHandler, scale } from './util.js';
import { charge, walletUsd, spendableUsd } from './usernames.js';
import { addDirty } from './launder.js';

const M = 1, B = 1000;

export const HEIST = {
  minAnte: 25 * M,
  maxAnte: 5 * B,
  joinMs: 60_000,                 // how long the crew has to join
  cooldownMs: 15 * 60_000,        // after a heist, before you can be in another
  payout: 2.0,                    // each surviving member gets ante × this (dirty) on success
  baseChance: 0.40,               // success odds for a lone robber
  perMember: 0.06,                // +6% per extra crew member
  maxChance: 0.80,                // capped here
};

export const heistChance = (n) => Math.min(HEIST.maxChance, HEIST.baseChance + HEIST.perMember * (Math.max(1, n) - 1));

const escrows = (store) => (store.data.heistEscrow ??= {});
const money = (text) => { const m = String(text ?? '').trim().toLowerCase().replace(/[,$\s]/g, '').match(/^(\d+\.?\d*|\.\d+)(k|m|b|t)?$/); return m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2]] ?? 1) * 100) / 100 : null; };
const cdOf = (store, uid) => store.peek?.(uid)?.heistCd ?? 0;
function payUsd(store, market, uid, usd) { const units = Math.round((usd / (market.prices.USDT || 1)) * scale('USDT')); if (units > 0) store.add(uid, 'USDT', units); }

/** Refund antes from heists that were still forming when the bot stopped. Call once at startup. */
export function refundHeists(store) {
  const open = escrows(store);
  const refunds = [];
  for (const h of Object.values(open)) {
    for (const m of h.crew ?? []) for (const { c, units } of m.taken ?? []) {
      store.add(m.uid, c, units);
      refunds.push({ uid: m.uid, coin: c, units, game: 'heist', channelId: h.channelId ?? null, t: Date.now() });
    }
  }
  if (Object.keys(open).length) console.log(`Refunded ${Object.keys(open).length} unfinished heist(s).`);
  store.data.heistEscrow = {};
  store.dirty = true;
  return refunds;
}

function lobbyEmbed(heist) {
  const n = heist.crew.length;
  const p = heistChance(n);
  return makeEmbed({
    title: '🏦 Bank Heist', color: COLORS.info,
    description: [
      `**${heist.starterName}** is putting a crew together. Ante **${fmtUsd(heist.ante)}** to get in on it.`,
      '',
      `**Crew (${n}):** ${heist.crew.map((m) => `<@${m.uid}>`).join(', ')}`,
      `**Odds at this size:** ${Math.round(p * 100)}% · **each member takes** ${fmtUsd(heist.ante * HEIST.payout)} if it lands`,
      `-# Bigger crew = better odds. Payout is **dirty money** — launder it by swapping. Lose and you're out your ante.`,
      '',
      `Closes ${discordTime(heist.endsAt, 'R')}.`,
    ].join('\n'),
    allowedMentions: { parse: [] },
  });
}

const lobbyRow = () => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('heist_join').setLabel('Join the crew').setEmoji('🦹').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId('heist_start').setLabel('Pull it now').setStyle(ButtonStyle.Primary),
  new ButtonBuilder().setCustomId('heist_cancel').setLabel('Call it off').setStyle(ButtonStyle.Danger),
);

export const heistCommand = {
  name: 'heist', aliases: ['bankheist', 'rob'], category: 'games',
  usage: 'heist <ante>',
  description: 'Start a bank heist — rally a crew and split the score',
  details: `\`${P}heist <ante>\` starts a bank heist. Others ante the same amount to join your crew within ${HEIST.joinMs / 1000}s. When it goes off, the whole crew shares one roll — a bigger crew means better odds (up to ${Math.round(HEIST.maxChance * 100)}%). Win and everyone takes **${HEIST.payout}×** their ante in **dirty money** (launder it by swapping); lose and the crew loses their antes and gets a ${HEIST.cooldownMs / 60000}-minute cooldown.`,
  async run(ctx) {
    const { store, market, user } = ctx;
    const channelId = ctx.message?.channel?.id ?? ctx.message?.channelId ?? null;

    // Already a heist forming in this channel?
    if (Object.values(escrows(store)).some((h) => h.channelId === channelId && !h.done)) {
      return ctx.fail('There is already a heist forming in this channel. Join that one, or wait for it to go off.');
    }
    const cd = cdOf(store, user.id);
    if (cd > Date.now()) return ctx.fail(`You're laying low after the last job — you can run another heist ${discordTime(cd, 'R')}.`);

    const ante = money(ctx.args[0]);
    if (ante == null) return ctx.fail(`How much is the ante? \`${P}heist <amount>\` (min ${fmtUsd(HEIST.minAnte)}).`);
    if (ante < HEIST.minAnte) return ctx.fail(`The minimum ante is ${fmtUsd(HEIST.minAnte)}.`);
    if (ante > HEIST.maxAnte) return ctx.fail(`The maximum ante is ${fmtUsd(HEIST.maxAnte)}.`);
    if (spendableUsd(store, market, user.id) < ante - 0.005) return ctx.fail(`You can't cover a ${fmtUsd(ante)} ante (wallet + vault).`);

    const taken = charge(store, market, user.id, ante);
    if (!taken) return ctx.fail("Couldn't take your ante.");

    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const heist = { id, starter: user.id, starterName: user.globalName ?? user.username, ante, channelId, crew: [{ uid: user.id, name: user.globalName ?? user.username, taken }], endsAt: Date.now() + HEIST.joinMs, done: false };
    escrows(store)[id] = { crew: heist.crew.map((m) => ({ uid: m.uid, taken: m.taken })), channelId };
    store.dirty = true;

    const msg = await ctx.reply({ embeds: [lobbyEmbed(heist)], components: [lobbyRow()], allowedMentions: { parse: [] } });
    const collector = msg.createMessageComponentCollector({ time: HEIST.joinMs });

    const finishEscrow = () => { delete escrows(store)[id]; store.dirty = true; };
    const syncEscrow = () => { escrows(store)[id] = { crew: heist.crew.map((m) => ({ uid: m.uid, taken: m.taken })), channelId }; store.dirty = true; };

    collector.on('collect', safeHandler('heist', async (i) => {
      if (heist.done) return i.deferUpdate().catch(() => {});
      if (i.customId === 'heist_join') {
        if (heist.crew.some((m) => m.uid === i.user.id)) return i.reply({ content: "You're already in the crew.", flags: MessageFlags.Ephemeral });
        if (cdOf(store, i.user.id) > Date.now()) return i.reply({ content: `You're on a heist cooldown until ${discordTime(cdOf(store, i.user.id), 'R')}.`, flags: MessageFlags.Ephemeral });
        if (spendableUsd(store, market, i.user.id) < heist.ante - 0.005) return i.reply({ content: `You can't cover the ${fmtUsd(heist.ante)} ante.`, flags: MessageFlags.Ephemeral });
        const t = charge(store, market, i.user.id, heist.ante);
        if (!t) return i.reply({ content: "Couldn't take your ante.", flags: MessageFlags.Ephemeral });
        heist.crew.push({ uid: i.user.id, name: i.user.globalName ?? i.user.username, taken: t });
        syncEscrow();
        return i.update({ embeds: [lobbyEmbed(heist)], components: [lobbyRow()] });
      }
      if (i.user.id !== heist.starter) return i.reply({ content: 'Only the crew leader can do that.', flags: MessageFlags.Ephemeral });
      if (i.customId === 'heist_cancel') {
        heist.done = true;
        for (const m of heist.crew) for (const { c, units } of m.taken) store.add(m.uid, c, units); // refund antes
        finishEscrow();
        collector.stop('cancelled');
        return i.update({ embeds: [makeEmbed({ title: '🏦 Heist called off', color: COLORS.push, description: 'The crew walked. Everyone got their ante back.' })], components: [] });
      }
      if (i.customId === 'heist_start') { collector.stop('go'); return i.deferUpdate().catch(() => {}); }
    }));

    collector.on('end', (_c, reason) => {
      if (heist.done || reason === 'cancelled') return;
      heist.done = true;
      try {
        const n = heist.crew.length;
        const p = heistChance(n);
        const win = Math.random() < p;
        const cdUntil = Date.now() + HEIST.cooldownMs;
        for (const m of heist.crew) store.user(m.uid).heistCd = cdUntil;
        if (win) {
          const take = heist.ante * HEIST.payout;
          for (const m of heist.crew) { payUsd(store, market, m.uid, take); addDirty(store, m.uid, take); }
          store.dirty = true;
          const body = makeEmbed({ title: '🏦 Heist success!', color: COLORS.win, description: [
            `The crew cracked the vault and got away. 💰`,
            '',
            `**Crew (${n}):** ${heist.crew.map((m) => `<@${m.uid}>`).join(', ')}`,
            `Each member took **${fmtUsd(take)}** — but it's **dirty**. Launder it by swapping (\`${P}swap\`).`,
          ].join('\n'), allowedMentions: { parse: [] } });
          msg.edit({ embeds: [body], components: [] }).catch(() => {});
          msg.channel?.send({ content: heist.crew.map((m) => `<@${m.uid}>`).join(' '), embeds: [body], allowedMentions: { users: heist.crew.map((m) => m.uid) } }).catch(() => {});
        } else {
          store.dirty = true; // antes are already taken (forfeit)
          const body = makeEmbed({ title: '🚨 Heist busted!', color: COLORS.lose, description: [
            `The alarm tripped and the crew scattered empty-handed. The antes are gone.`,
            '',
            `**Crew (${n}):** ${heist.crew.map((m) => `<@${m.uid}>`).join(', ')}`,
            `-# ${HEIST.cooldownMs / 60000}-minute cooldown before your next job.`,
          ].join('\n'), allowedMentions: { parse: [] } });
          msg.edit({ embeds: [body], components: [] }).catch(() => {});
          msg.channel?.send({ content: heist.crew.map((m) => `<@${m.uid}>`).join(' '), embeds: [body], allowedMentions: { users: heist.crew.map((m) => m.uid) } }).catch(() => {});
        }
      } catch (err) {
        console.error('[heist] resolve error:', err);
      } finally {
        finishEscrow();
      }
    });
  },
};
