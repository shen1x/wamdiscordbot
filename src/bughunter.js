// Bug Hunter badge: owners give a player the Bug Hunter badge with !bughunter @user. Like the verified tick,
// the star and the Early Supporter badge, it shows after the player's name in their wallet (!bal) and after their
// @mention in the bot's cards. The picture is assets/icons/bughunter.png (uploaded as an emoji on start).
// Saved in data.json as store.data.bugHunters.
import { PREFIX as P, VERIFY_IDS } from './config.js';
import { COLORS, makeEmbed, iconEmoji, setBugHunterLookup } from './util.js';

export const isBugHunter = (store, id) => Boolean(store.data.bugHunters?.[id]);
/** Call once at startup, so every card can put the badge after Bug Hunters' names. */
export function initBugHunters(store) { setBugHunterLookup((id) => isBugHunter(store, id)); }
const badge = () => iconEmoji('bughunter', '🐛');
const target = (ctx) => ctx.args.find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a))?.match(/\d{17,20}/)[0];

export const bugHunterCommand = {
  name: 'bug', aliases: ['bughunter', 'bh'], category: 'owner', ownerOnly: true,
  usage: 'bug @user  ·  bug list', description: 'Give a player the Bug Hunter badge',
  details: `\`${P}bug @user\` gives a player the Bug Hunter badge next to their name. \`${P}unbug @user\` takes it away. \`${P}bug list\` shows every Bug Hunter.`,
  async run(ctx) {
    if (!VERIFY_IDS.has(ctx.user.id)) return;
    const list = ctx.store.data.bugHunters ?? {};
    if (ctx.args[0]?.toLowerCase() === 'list') {
      const ids = Object.keys(list);
      return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: `${badge()} Bug Hunters`, color: COLORS.info, description: ids.length ? ids.map((id) => `<@${id}>`).join('\n') : 'Nobody is a Bug Hunter yet.' })], allowedMentions: { parse: [] } });
    }
    const id = target(ctx);
    if (!id) return ctx.fail(`Use \`${P}bug @user\`.`);
    if (list[id]) return ctx.fail(`<@${id}> already has the Bug Hunter badge.`);
    (ctx.store.data.bugHunters ??= {})[id] = Date.now();
    ctx.store.dirty = true;
    return ctx.reply({ content: `${badge()} <@${id}> now has the **Bug Hunter** badge.`, allowedMentions: { parse: [] } });
  },
};

export const unBugHunterCommand = {
  name: 'unbug', aliases: ['unbughunter', 'unbh'], category: 'owner', ownerOnly: true,
  usage: 'unbug @user', description: "Take away a player's Bug Hunter badge",
  async run(ctx) {
    if (!VERIFY_IDS.has(ctx.user.id)) return;
    const id = target(ctx);
    if (!id) return ctx.fail(`Use \`${P}unbug @user\`.`);
    if (!ctx.store.data.bugHunters?.[id]) return ctx.fail(`<@${id}> doesn't have the Bug Hunter badge.`);
    delete ctx.store.data.bugHunters[id];
    ctx.store.dirty = true;
    return ctx.reply({ content: `<@${id}> no longer has the Bug Hunter badge.`, allowedMentions: { parse: [] } });
  },
};
