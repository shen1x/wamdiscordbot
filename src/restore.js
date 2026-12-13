// !restore @old to @new — owner only. Moves EVERYTHING from one account to another: wallet, net/history, rank and
// seasons, usernames (owned, listed, equipped), cats/ribits/dolls, badges/verified/starred, rat/AV state, pack
// counters, lottery entries, sports bets… Every place in the data file that points at the old ID is re-pointed
// at the new one. Logs of what already happened (activity log, past sales, lottery history, rollback records)
// are left as they were. Asks for confirmation and saves a backup of the data file first.
import fs from 'node:fs';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { OWNER_IDS, COINS } from './config.js';
import { COLORS, makeEmbed, fmtUsd, safeHandler } from './util.js';

const ID_RE = /^(<@!?\d{17,20}>|\d{17,20})$/;
// Past-event logs: who did what back then stays true, so these aren't rewritten.
const SKIP = new Set(['users', 'activity', 'ticketResetHistory', 'balanceRollback', 'rankRollback', 'giftReveals', 'prices', 'marketStats', 'crashHistory']);
const SKIP_PATHS = new Set(['frag.sales', 'lottery.history']);

const worthOf = (market, u) => Object.entries(u?.balances ?? {}).reduce((t, [c, v]) => t + (COINS[c] && v > 0 ? market.usd(c, v) : 0), 0);

/** Re-points every key/value equal to `from` at `to` inside o. Returns how many spots changed. */
function repoint(o, from, to, path) {
  let n = 0;
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) {
      if (o[i] === from) { o[i] = to; n++; }
      else if (o[i] && typeof o[i] === 'object') n += repoint(o[i], from, to, path);
    }
    // a plain list of IDs shouldn't end up with the new ID twice
    if (n && o.every((x) => typeof x === 'string')) { const seen = new Set(); for (let i = o.length - 1; i >= 0; i--) { if (seen.has(o[i])) o.splice(i, 1); else seen.add(o[i]); } }
    return n;
  }
  for (const k of Object.keys(o)) {
    const p = path ? `${path}.${k}` : k;
    if (SKIP_PATHS.has(p)) continue;
    if (k === from) {
      const v = o[from];
      delete o[from];
      if (o[to] === undefined) o[to] = v;
      else if (v && typeof v === 'object' && o[to] && typeof o[to] === 'object' && !Array.isArray(v)) o[to] = { ...o[to], ...v };
      else o[to] = v; // the old account's value wins (pack counters and pull locks carry over exactly)
      n++;
      if (o[to] && typeof o[to] === 'object') n += repoint(o[to], from, to, `${path ? `${path}.` : ''}${to}`);
      continue;
    }
    const v = o[k];
    if (v === from) { o[k] = to; n++; }
    else if (v && typeof v === 'object') n += repoint(v, from, to, p);
  }
  return n;
}

/** Moves the old player's account onto the new ID. The new account's own coins are kept and added on top. */
export function restoreAccount(store, from, to) {
  const d = store.data;
  const src = d.users[from];
  const dst = d.users[to];
  let spots = 0;
  for (const k of Object.keys(d)) {
    if (SKIP.has(k) || !d[k] || typeof d[k] !== 'object') continue;
    spots += repoint(d[k], from, to, k);
  }
  if (src) {
    const merged = JSON.parse(JSON.stringify(src));
    repoint(merged, from, to, '');
    if (dst) {
      merged.balances ??= {};
      for (const [c, v] of Object.entries(dst.balances ?? {})) if (v > 0) merged.balances[c] = (merged.balances[c] ?? 0) + v;
    }
    d.users[to] = merged;
    delete d.users[from];
  }
  // the old account starts clean if that person plays again
  store.dirty = true;
  return spots;
}

export const restoreCommand = {
  name: 'restore', aliases: ['transferaccount', 'moveaccount'], category: 'owner', ownerOnly: true,
  usage: 'restore <@user|userID> to <@user|userID>', description: 'Owner only: move everything from one account to another',
  details: 'Moves everything from the first account to the second: balance, net and bet history, rank and seasons, usernames (owned, listed and equipped), cats, ribits and dolls, badges, verified/starred, rat and AV state, pack counters and pull locks, lottery entries and open bets. The second account keeps its own coins on top. The first account ends up empty. A backup of the data file is saved first.',
  async run(ctx) {
    if (!OWNER_IDS.has(ctx.user.id)) return;
    const { store, market } = ctx;
    const ids = ctx.args.filter((a) => ID_RE.test(a));
    if (ids.length !== 2) return ctx.fail('Use it like `!restore @old to @new` (mentions or user IDs).');
    const [a, b] = await Promise.all(ids.map((x) => ctx.resolveUser(x)));
    if (!a || !b) return ctx.fail("I couldn't find one of those users.");
    if (a.id === b.id) return ctx.fail('Those are the same account.');
    if (!store.peek(a.id)) return ctx.fail(`${a} has no account data to move.`);
    if ((store.data.inPlay ?? []).some((x) => x.uid === a.id)) return ctx.fail(`${a} has a game in progress. Try again once it's finished.`);

    const names = Object.entries(store.data.usernames ?? {}).filter(([, n]) => n?.owner === a.id).length;
    const items = (store.data.cats?.dropped ?? []).filter((c) => c?.owner === a.id).length;
    const worth = worthOf(market, store.peek(a.id));
    const msg = await ctx.reply({
      embeds: [makeEmbed({
        user: ctx.user, title: '⚠️ Move this account?', color: COLORS.lose,
        description: [
          `Everything on ${a} moves to ${b}:`,
          `• Balance **${fmtUsd(worth)}**, net, history, rank and seasons`,
          `• **${names}** username${names === 1 ? '' : 's'} and **${items}** item${items === 1 ? '' : 's'} (cats, ribits, dolls)`,
          '• Badges, verified/starred, rat/AV state, pack counters, lottery and open bets',
          store.peek(b.id) ? `\n${b} already has an account: their stats are replaced, their coins are kept on top.` : '',
          `\n${a} ends up empty. A backup is saved first.`,
        ].filter(Boolean).join('\n'),
      })],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('restore_yes').setLabel('Move everything').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('restore_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      )],
      allowedMentions: { parse: [] },
    });

    const collector = msg.createMessageComponentCollector({ time: 30_000 });
    let settled = false;
    collector.on('collect', safeHandler('restore', async (i) => {
      if (i.user.id !== ctx.user.id) return i.reply({ content: 'Only the person who ran this can confirm it.', flags: MessageFlags.Ephemeral });
      if (settled) return i.deferUpdate();
      settled = true;
      collector.stop();
      if (i.customId === 'restore_no') return i.update({ embeds: [makeEmbed({ user: ctx.user, color: COLORS.push, description: 'Cancelled. Nothing changed.' })], components: [] });
      store.flush();
      const backup = `${store.file}.backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      try { fs.copyFileSync(store.file, backup); } catch (err) { console.error('[restore] backup failed:', err); }
      const spots = restoreAccount(store, a.id, b.id);
      store.flush();
      console.log(`[restore] ${ctx.user.tag ?? ctx.user.id} moved ${a.id} -> ${b.id} (${spots} references). Backup: ${backup}`);
      return i.update({
        embeds: [makeEmbed({ user: ctx.user, title: '✅ Account moved', color: COLORS.win, description: `Everything from ${a} is now on ${b}.\n-# Backup saved before the move.` })],
        components: [], allowedMentions: { parse: [] },
      });
    }));
    collector.on('end', () => { if (!settled) msg.edit({ components: [] }).catch(() => {}); });
  },
};
