// Gifts arrive closed: a "you got a gift" picture with an Open button. Only the person who got the gift can
// open it; opening reveals what it is. Works in the channel post and the DM, and after a bot restart
// (the button is handled by index.js, and what's inside is saved in store.data.giftReveals).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { PREFIX as P } from './config.js';
import { makeEmbed, fmtUsd, badgeFor } from './util.js';
import { renderGift } from './giftchart.js';
import { renderCatGift } from './catchart.js';

const CLOSED = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'gift_closed.png');
const closedPng = fs.existsSync(CLOSED) ? fs.readFileSync(CLOSED) : null;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const short = (usd) => (usd >= 1e6 ? `$${+(usd / 1e6).toFixed(1)}M` : usd >= 1e3 ? `$${+(usd / 1e3).toFixed(1)}K` : `$${usd}`);

/**
 * Saves what's inside a gift and returns its id.
 * g = { from: {id, name}, to: {id, name}, kind, title, cost, subtitle, use, cat?, tier?, guildId?, channelId?, messageId? }
 */
export function createGift(store, g) {
  const all = (store.data.giftReveals ??= {});
  const cutoff = Date.now() - KEEP_MS;
  for (const [id, x] of Object.entries(all)) if (x.t < cutoff) delete all[id];
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  all[id] = { ...g, t: Date.now() };
  store.dirty = true;
  return id;
}

/** The closed gift: picture + Open button. `where` is 'c' (channel post) or 'd' (DM). */
export function closedGift(id, where, text) {
  const e = makeEmbed({ color: 0x1b2330, description: text });
  if (closedPng) e.setImage('attachment://gift_closed.png');
  return {
    embeds: [e],
    files: closedPng ? [new AttachmentBuilder(closedPng, { name: 'gift_closed.png' })] : [],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`giftopen:${id}:${where}`).setLabel('Open').setEmoji('🎁').setStyle(ButtonStyle.Success),
    )],
  };
}

/** What the gift looks like once opened. */
function openedGift(g, where) {
  const forYou = where === 'd';
  const png = g.kind === 'cat' && g.cat
    ? renderCatGift({ from: g.from.name, to: forYou ? null : g.to.name, cat: g.cat, tier: g.tier ?? 'common', value: short(g.cat.price) })
    : renderGift({ from: g.from.name, price: fmtUsd(g.cost), title: g.title, subtitle: g.subtitle });
  const jump = g.guildId && g.channelId ? `[Jump to the gift](https://discord.com/channels/${g.guildId}/${g.channelId}${g.messageId ? `/${g.messageId}` : ''}) · ` : '';
  const text = forYou
    ? `🎁 **${g.from.name}**${badgeFor(g.from.id)} sent you **${g.title}** · worth **${short(g.cost)}**\n${g.use ? `${g.use}\n` : ''}${jump ? jump.replace(/ · $/, '') : ''}`
    : `🎁 **${g.from.name}**${badgeFor(g.from.id)} sent <@${g.to.id}> **${g.title}** · worth **${short(g.cost)}**`;
  const e = makeEmbed({ color: 0x2b3a4a, description: text.trim() });
  if (png) e.setImage('attachment://gift.png');
  return { embeds: [e], files: png ? [new AttachmentBuilder(png, { name: 'gift.png' })] : [], attachments: [], components: [], allowedMentions: { parse: [] } };
}

/** Handles an Open click (from index.js). Returns true if it was a gift button. */
export async function handleGiftOpen(interaction, store) {
  if (!interaction.isButton?.() || !interaction.customId.startsWith('giftopen:')) return false;
  const [, id, where] = interaction.customId.split(':');
  const g = store.data.giftReveals?.[id];
  if (!g) {
    await interaction.reply({ content: 'This gift is too old to open here. Check what you got with `!inv`, `!username` or `!rat`.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (interaction.user.id !== g.to.id) {
    await interaction.reply({ content: `🎁 This gift is for <@${g.to.id}>. Only they can open it.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }
  g.opened = true;
  store.dirty = true;
  await interaction.update(openedGift(g, where)).catch((err) => console.warn('[gift] open failed:', err.message));
  return true;
}

export const giftUse = (kind) => ({
  cat: `See it in your inventory with \`${P}inv\`.`,
}[kind] ?? null);
