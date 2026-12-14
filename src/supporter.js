// Early Supporter badge: owners give a player the orange Early Supporter badge with !supporter @user. Like the
// verified tick and the star, it shows after the player's name in their wallet (!bal) and after their @mention in
// the bot's cards. The picture is assets/icons/supporter.png (uploaded as an emoji on start).
// Saved in data.json as store.data.supporters.
import { PREFIX as P, VERIFY_IDS } from './config.js';
import { COLORS, makeEmbed, iconEmoji, setSupporterLookup } from './util.js';

export const isSupporter = (store, id) => Boolean(store.data.supporters?.[id]);
/** Call once at startup, so every card can put the badge after Early Supporters' names. */
export function initSupporters(store) { setSupporterLookup((id) => isSupporter(store, id)); }
const badge = () => iconEmoji('supporter', '🧡');
const target = (ctx) => ctx.args.find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a))?.match(/\d{17,20}/)[0];

export const supporterCommand = {
  name: 'supporter', aliases: ['earlysupporter', 'es'], category: 'owner', ownerOnly: true,
  usage: 'supporter @user  ·  supporter list', description: 'Give a player the Early Supporter badge',
  details: `\`${P}supporter @user\` gives a player the Early Supporter badge next to their name. \`${P}unsupporter @user\` takes it away. \`${P}supporter list\` shows every Early Supporter.`,
  async run(ctx) {
    if (!VERIFY_IDS.has(ctx.user.id)) return;
    const list = ctx.store.data.supporters ?? {};
    if (ctx.args[0]?.toLowerCase() === 'list') {
      const ids = Object.keys(list);
      return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: `${badge()} Early Supporters`, color: COLORS.gold, description: ids.length ? ids.map((id) => `<@${id}>`).join('\n') : 'Nobody is an Early Supporter yet.' })], allowedMentions: { parse: [] } });
    }
    const id = target(ctx);
    if (!id) return ctx.fail(`Use \`${P}supporter @user\`.`);
    if (list[id]) return ctx.fail(`<@${id}> already has the Early Supporter badge.`);
    (ctx.store.data.supporters ??= {})[id] = Date.now();
    ctx.store.dirty = true;
    return ctx.reply({ content: `${badge()} <@${id}> now has the **Early Supporter** badge.`, allowedMentions: { parse: [] } });
  },
};

export const unsupporterCommand = {
  name: 'unsupporter', aliases: ['unearlysupporter', 'unes'], category: 'owner', ownerOnly: true,
  usage: 'unsupporter @user', description: "Take away a player's Early Supporter badge",
  async run(ctx) {
    if (!VERIFY_IDS.has(ctx.user.id)) return;
    const id = target(ctx);
    if (!id) return ctx.fail(`Use \`${P}unsupporter @user\`.`);
    if (!ctx.store.data.supporters?.[id]) return ctx.fail(`<@${id}> doesn't have the Early Supporter badge.`);
    delete ctx.store.data.supporters[id];
    ctx.store.dirty = true;
    return ctx.reply({ content: `<@${id}> no longer has the Early Supporter badge.`, allowedMentions: { parse: [] } });
  },
};
