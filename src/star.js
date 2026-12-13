// Star badge: owners give a player the white ⭐ badge with !star @user. Like the verified tick, it shows after the
// player's name in their wallet (!bal) and after their @mention in the bot's cards (both badges if they have both).
// The picture is assets/icons/star.png (uploaded as an emoji on start). Saved in data.json as store.data.starred.
import { PREFIX as P, VERIFY_IDS } from './config.js';
import { COLORS, makeEmbed, iconEmoji, setStarLookup } from './util.js';

export const isStarred = (store, id) => Boolean(store.data.starred?.[id]);
/** Call once at startup, so every card can put the star after starred players' names. */
export function initStars(store) { setStarLookup((id) => isStarred(store, id)); }
const star = () => iconEmoji('star', '⭐');
const target = (ctx) => ctx.args.find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a))?.match(/\d{17,20}/)[0];

export const starCommand = {
  name: 'star', aliases: ['premium'], category: 'owner', ownerOnly: true,
  usage: 'star @user  ·  star list', description: 'Give a player the star badge',
  details: `\`${P}star @user\` gives a player the star badge next to their name (with their verified tick if they have one). \`${P}unstar @user\` takes it away. \`${P}star list\` shows everyone with a star.`,
  async run(ctx) {
    if (!VERIFY_IDS.has(ctx.user.id)) return;
    const list = ctx.store.data.starred ?? {};
    if (ctx.args[0]?.toLowerCase() === 'list') {
      const ids = Object.keys(list);
      return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: `${star()} Star players`, color: COLORS.gold, description: ids.length ? ids.map((id) => `<@${id}>`).join('\n') : 'Nobody has a star yet.' })], allowedMentions: { parse: [] } });
    }
    const id = target(ctx);
    if (!id) return ctx.fail(`Use \`${P}star @user\`.`);
    if (list[id]) return ctx.fail(`<@${id}> already has a star.`);
    (ctx.store.data.starred ??= {})[id] = Date.now();
    ctx.store.dirty = true;
    return ctx.reply({ content: `${star()} <@${id}> now has the star badge.`, allowedMentions: { parse: [] } });
  },
};

export const unstarCommand = {
  name: 'unstar', aliases: ['unpremium'], category: 'owner', ownerOnly: true,
  usage: 'unstar @user', description: "Take away a player's star badge",
  async run(ctx) {
    if (!VERIFY_IDS.has(ctx.user.id)) return;
    const id = target(ctx);
    if (!id) return ctx.fail(`Use \`${P}unstar @user\`.`);
    if (!ctx.store.data.starred?.[id]) return ctx.fail(`<@${id}> doesn't have a star.`);
    delete ctx.store.data.starred[id];
    ctx.store.dirty = true;
    return ctx.reply({ content: `<@${id}> no longer has the star badge.`, allowedMentions: { parse: [] } });
  },
};
