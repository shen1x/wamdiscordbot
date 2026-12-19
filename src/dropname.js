// Owner force-drop: !drop <name> takes a username away from whoever owns it and makes it unclaimed again.
// Any active !frag listing on it is cancelled first (the top bidder is refunded). Owner-only; the former
// owner gets nothing back. This is the moderation counterpart to the player's own `!username drop <name>`.
import { OWNER_IDS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, iconImage } from './util.js';
import { table, clean, namesOf, equippedName, setEquipped } from './usernames.js';
import { _frag } from './frag.js';

export const dropNameCommand = {
  name: 'drop', aliases: ['forcedrop', 'takename'], category: 'owner', ownerOnly: true,
  usage: 'drop <name>', description: 'Owner: take a username away from whoever owns it',
  details: `\`${P}drop <name>\` force-releases a username from its current owner and makes it unclaimed. Any \`${P}frag\` listing on it is cancelled first (the top bidder is refunded). Owner-only — the former owner gets nothing back. Players give up their own names with \`${P}username drop <name>\`.`,
  async run(ctx) {
    const { store, user } = ctx;
    if (!OWNER_IDS.has(user.id)) return;
    const name = clean(ctx.args[0]);
    if (!name) return ctx.fail(`Which username? \`${P}drop <name>\`.`);
    const entry = table(store)[name];
    if (!entry?.owner) return ctx.fail(`**@${name}** isn't claimed by anyone.`);
    const owner = entry.owner;

    // Cancel any frag listing first (refunds the top bidder if it was an auction).
    const listing = _frag.listings(store)[name];
    let refunded = null;
    if (listing) { const r = _frag.cancel(store, listing.seller, name); refunded = r?.refunded ?? null; }

    // Clear it from the owner's equipped slot if they were wearing it, then remove ownership.
    if (equippedName(store, owner) === name) setEquipped(store, owner, null);
    delete table(store)[name];
    store.dirty = true;

    return ctx.reply({
      embeds: [makeEmbed({
        user, color: COLORS.push, thumbnail: iconImage('pencil'), title: 'Username dropped',
        description: `Took **@${name}** from <@${owner}> — it's unclaimed now and anyone can claim it.`
          + (listing ? `\nIts \`${P}frag\` listing was cancelled.` : '')
          + (refunded ? ` The top bid by <@${refunded.bidder}> was refunded.` : '')
          + `\n<@${owner}> now has ${namesOf(store, owner).length} name${namesOf(store, owner).length === 1 ? '' : 's'}.`,
      })],
      allowedMentions: { parse: [] },
    });
  },
};
