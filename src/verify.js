// Verified players: owners give a player a blue ✔ badge with !verify @user. It shows next to their name in their
// wallet (!bal). Stored in data.json as store.data.verified = { userId: timestamp }.
import { PREFIX as P, VERIFY_IDS } from './config.js';
import { COLORS, makeEmbed, iconEmoji, setVerifiedLookup, badgesOf } from './util.js';

export const isVerified = (store, id) => Boolean(store.data.verified?.[id]);
/** Call once at startup: lets every embed put the badge after verified players' mentions (see util.js). */
export function initVerified(store) {
  // One-time (Dec 10): everyone's verified badge is cleared (players could verify themselves before the owner check).
  if (store.data.verifyResetId !== 'verify-reset-2026-12-10') {
    store.data.verifyResetId = 'verify-reset-2026-12-10';
    store.data.verified = {};
    store.dirty = true;
  }
  setVerifiedLookup((id) => isVerified(store, id));
}
/** For cards headed by a player's name (the small top line can't show custom emojis): verified players get their
 *  name moved to the first line of the card with the badge after it. Others are left as they are. */
export function badgeAuthor(store, embed, user, name = user.displayName ?? user.username) {
  const badge = verifiedBadge(store, user.id);
  if (!badge) return embed;
  embed.setAuthor(null);
  return embed.setDescription(`**${name}** ${badge}\n${embed.data.description ?? ''}`);
}
/** The player's badges after their name: the verified tick (assets/icons/verified.png) and/or the star
 *  (assets/icons/star.png, see star.js). '' if they have neither. */
export const verifiedBadge = (store, id) => badgesOf(id) || (isVerified(store, id) ? iconEmoji('verified', '☑️') : '');

const target = (ctx) => ctx.args.find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a))?.match(/\d{17,20}/)[0];

export const verifyCommand = {
  name: 'verify', aliases: ['verified'], category: 'owner', ownerOnly: true,
  usage: 'verify @user  ·  verify list', description: 'Give a player the verified badge',
  details: `\`${P}verify @user\` gives a player the blue verified badge next to their name in their wallet. \`${P}unverify @user\` takes it away. \`${P}verify list\` shows everyone verified.`,
  async run(ctx) {
    if (!VERIFY_IDS.has(ctx.user.id)) return;
    const list = ctx.store.data.verified ?? {};
    if (ctx.args[0]?.toLowerCase() === 'list') {
      const ids = Object.keys(list);
      return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: `${iconEmoji('verified', '☑️')} Verified players`, color: COLORS.info, description: ids.length ? ids.map((id) => `<@${id}>`).join('\n') : 'Nobody is verified yet.' })], allowedMentions: { parse: [] } });
    }
    const id = target(ctx);
    if (!id) return ctx.fail(`Use \`${P}verify @user\`.`);
    if (list[id]) return ctx.fail(`<@${id}> is already verified.`);
    (ctx.store.data.verified ??= {})[id] = Date.now();
    ctx.store.dirty = true;
    return ctx.reply({ content: `${iconEmoji('verified', '☑️')} <@${id}> is now verified.`, allowedMentions: { parse: [] } });
  },
};

export const unverifyCommand = {
  name: 'unverify', aliases: [], category: 'owner', ownerOnly: true,
  usage: 'unverify @user', description: 'Take away a player\'s verified badge',
  async run(ctx) {
    if (!VERIFY_IDS.has(ctx.user.id)) return;
    const id = target(ctx);
    if (!id) return ctx.fail(`Use \`${P}unverify @user\`.`);
    if (!ctx.store.data.verified?.[id]) return ctx.fail(`<@${id}> isn't verified.`);
    delete ctx.store.data.verified[id];
    ctx.store.dirty = true;
    return ctx.reply({ content: `<@${id}> is no longer verified.`, allowedMentions: { parse: [] } });
  },
};
