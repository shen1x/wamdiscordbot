// Owners only:
//   !ban @user|userID     ban a player from the bot ("banned @user from wam"); their wallet, cats, usernames and stats are kept
//   !unban @user|userID   let them use the bot again, with everything as it was
//   !ban                  list who is banned
// A banned player who tries any command (or presses a bot button) just gets "you are banned."

import { OWNER_IDS, BAN_IDS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed } from './util.js';
import { ban, unban, isBanned, banList } from './bans.js';

const idOf = (arg) => arg?.match(/^<@!?(\d{17,20})>$/)?.[1] ?? arg?.match(/^\d{17,20}$/)?.[0] ?? null;

export const banCommand = {
  name: 'ban', aliases: ['botban'], category: 'owner', ownerOnly: true,
  usage: 'ban <@user|userID>', description: 'Ban a player from the bot (their stuff is kept)',
  details: `\`${P}ban @user\` stops them using the bot. Their wallet, cats, usernames and stats are saved, so \`${P}unban @user\` gives everything back. \`${P}ban\` on its own lists who is banned.`,
  async run(ctx) {
    if (!BAN_IDS.has(ctx.user.id)) return;
    const arg = ctx.args[0];
    if (!arg) {
      const list = banList(ctx.store);
      return ctx.reply({
        embeds: [makeEmbed({
          user: ctx.user, color: COLORS.info, title: 'Banned players',
          description: list.length ? list.map(([id, b]) => `<@${id}> · \`${id}\` · <t:${Math.floor(b.t / 1000)}:R>`).join('\n').slice(0, 4000) : 'Nobody is banned.',
          footer: `${P}ban @user · ${P}unban @user`,
        })],
        allowedMentions: { parse: [] },
      });
    }
    const id = idOf(arg);
    if (!id) return ctx.fail(`Usage: \`${P}ban @user\` or \`${P}ban <userID>\`.`);
    if (OWNER_IDS.has(id)) return ctx.fail("Bot owners can't be banned.");
    if (isBanned(id)) return ctx.fail(`<@${id}> is already banned. Use \`${P}unban\` to let them back.`);
    ban(ctx.store, id, ctx.user.id);
    console.log(`[ban] ${ctx.user.id} banned ${id}`);
    return ctx.reply({
      embeds: [makeEmbed({ user: ctx.user, color: COLORS.lose, title: 'Banned', description: `banned <@${id}> from wam\n-# Their wallet, cats, usernames and stats are saved. \`${P}unban\` gives everything back.` })],
      allowedMentions: { parse: [] },
    });
  },
};

export const unbanCommand = {
  name: 'unban', aliases: ['botunban'], category: 'owner', ownerOnly: true,
  usage: 'unban <@user|userID>', description: 'Let a banned player use the bot again',
  details: `\`${P}unban @user\` lifts a ban. They get back everything they had.`,
  async run(ctx) {
    if (!BAN_IDS.has(ctx.user.id)) return;
    const id = idOf(ctx.args[0]);
    if (!id) return ctx.fail(`Usage: \`${P}unban @user\` or \`${P}unban <userID>\`.`);
    if (!unban(ctx.store, id)) return ctx.fail(`<@${id}> isn't banned.`);
    console.log(`[ban] ${ctx.user.id} unbanned ${id}`);
    return ctx.reply({
      embeds: [makeEmbed({ user: ctx.user, color: COLORS.win, title: 'Unbanned', description: `unbanned <@${id}> from wam\n-# Everything they had is back.` })],
      allowedMentions: { parse: [] },
    });
  },
};
