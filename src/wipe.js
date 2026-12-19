// !wipe — owner only. `!wipe` sets every player's wallet to zero; `!wipe @user` wipes just that player.
// Dec 14 (owner): a wipe now also empties vaults — every vault on a full wipe, the player's own vaults on `!wipe @user`.
// Both ask for confirmation first and save a backup of the data file.
import fs from 'node:fs';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { WIPE_IDS, COINS } from './config.js';
import { COLORS, makeEmbed, fmtUsd, safeHandler } from './util.js';

const worthOf = (market, balances) => Object.entries(balances ?? {}).reduce((t, [c, v]) => t + (COINS[c] && v > 0 ? market.usd(c, v) : 0), 0);
/** The vaults a wipe will empty: all of them for a full wipe, or just this player's. */
const vaultsToWipe = (store, targetId) => Object.values(store.data.vaults ?? {}).filter((v) => !targetId || v.owner === targetId);

export const wipeCommand = {
  name: 'wipe', aliases: ['resetwallets'], category: 'owner', ownerOnly: true, // only owners see it in !help
  usage: 'wipe  ·  wipe <@user|userID>', description: 'Owner only: set every wallet (or one player\'s) to zero',
  details: '`!wipe` sets every player\'s wallet AND every vault to 0. `!wipe @user` (or a user ID) wipes just that player\'s wallet and their vaults. Bet history and the swap/send log are kept. A backup of the data file is saved first.',
  async run(ctx) {
    if (!WIPE_IDS.has(ctx.user.id)) return; // owners + WIPE_IDS only; anyone else is ignored silently
    const { store, market } = ctx;

    // Who is being wiped: one player, or everyone
    let target = null;
    if (ctx.args.length) {
      const idArg = ctx.args.find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a));
      if (!idArg) return ctx.fail('Mention a player or paste their user ID, e.g. `!wipe @user`. Use `!wipe` alone to wipe everyone.');
      target = await ctx.resolveUser(idArg);
      if (!target) return ctx.fail("I couldn't find that user.");
      if (!store.peek(target.id)) return ctx.fail(`**${target.displayName ?? target.username}** hasn't played yet, so there's nothing to wipe.`);
    }
    const users = target ? [store.peek(target.id)] : Object.values(store.data.users);
    const holders = users.filter((u) => Object.values(u.balances).some((v) => v > 0)).length;
    const walletTotal = users.reduce((s, u) => s + worthOf(market, u.balances), 0);
    const vaults = vaultsToWipe(store, target?.id);
    const fullVaults = vaults.filter((v) => Object.values(v.balances ?? {}).some((x) => x > 0));
    const vaultTotal = vaults.reduce((s, v) => s + worthOf(market, v.balances), 0);
    const total = walletTotal + vaultTotal;
    if (target && !holders && !fullVaults.length) return ctx.fail(`${target}'s wallet and vault are already empty.`);

    const msg = await ctx.reply({
      embeds: [makeEmbed({
        user: ctx.user, title: target ? '⚠️ Wipe this wallet & vault?' : '⚠️ Wipe every wallet & vault?', color: COLORS.lose,
        description: target
          ? `This sets ${target}'s **wallet and vault** to zero (**${fmtUsd(total)}** total — ${fmtUsd(walletTotal)} wallet, ${fmtUsd(vaultTotal)} vault).\nA backup is saved first. This can't be undone from Discord.`
          : `This sets **${holders}** player${holders === 1 ? '' : 's'}' wallets **and all ${vaults.length} vault${vaults.length === 1 ? '' : 's'}** to zero (${fmtUsd(total)} total — ${fmtUsd(walletTotal)} in wallets, ${fmtUsd(vaultTotal)} in vaults).\nA backup is saved first. This can't be undone from Discord.`,
      })],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('wipe_yes').setLabel(target ? `Wipe ${target.displayName ?? target.username}`.slice(0, 80) : 'Wipe everything').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('wipe_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      )],
      allowedMentions: { parse: [] },
    });

    const collector = msg.createMessageComponentCollector({ time: 30_000 });
    let settled = false;
    collector.on('collect', safeHandler('wipe', async (i) => {
      if (i.user.id !== ctx.user.id) return i.reply({ content: 'Only the person who ran this can confirm it.', flags: MessageFlags.Ephemeral });
      if (settled) return i.deferUpdate();
      settled = true;
      collector.stop();
      if (i.customId === 'wipe_no') {
        return i.update({ embeds: [makeEmbed({ user: ctx.user, color: COLORS.push, description: 'Wipe cancelled. Nothing changed.' })], components: [] });
      }

      // Back up the current data file, then zero the balances.
      store.flush();
      const backup = `${store.file}.backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      try { fs.copyFileSync(store.file, backup); } catch (err) { console.error('[wipe] backup failed:', err); }
      for (const u of users) u.balances = {};
      // Empty the vaults too (keep each vault's id and owner so logins still work; just zero the money and its stats).
      for (const v of vaults) { v.balances = {}; v.netIn = 0; v.log = []; }
      if (!target) store.data.duelEscrow = {}; // a full wipe also clears stakes held in unfinished duels
      store.dirty = true;
      store.flush();
      console.log(`[wipe] ${ctx.user.tag ?? ctx.user.id} wiped ${target ? `${target.tag ?? target.id}'s wallet + vault` : `${holders} wallets + ${vaults.length} vaults`} (${fmtUsd(total)}). Backup: ${backup}`);

      return i.update({
        embeds: [makeEmbed({
          user: ctx.user, title: target ? '🧹 Wallet & vault wiped' : '🧹 All wallets & vaults wiped', color: COLORS.push,
          description: target
            ? `### ${fmtUsd(total)} removed\n${target}'s wallet and vault are now empty.\nBackup saved as \`${backup.split(/[\\/]/).pop()}\` in the bot folder.`
            : `${holders} wallet${holders === 1 ? '' : 's'} and ${vaults.length} vault${vaults.length === 1 ? '' : 's'} set to zero (${fmtUsd(total)} removed).\nBackup saved as \`${backup.split(/[\\/]/).pop()}\` in the bot folder.`,
        })],
        components: [],
        allowedMentions: { parse: [] },
      });
    }));
    collector.on('end', () => {
      if (!settled) msg.edit({ embeds: [makeEmbed({ user: ctx.user, color: COLORS.push, description: 'Timed out. Nothing changed.' })], components: [] }).catch(() => {});
    });
  },
};
