// !qs (quick sell): sell a username ticket or a Scared Cat straight back to the bot for a bit less than it's worth.
//   Cats:    QS.rate × the cat's price (what it costs in the shop).
//   Tickets: QS.rate × what a name of that length costs to claim with !username.
// Paid as USDT. Always asks to confirm. A quick-sold cat is gone for good (like !cats drop), a ticket is used up.
//
//   !qs                 what you can sell and for how much, pick one from the dropdown
//   !qs cat 123         sell Scared Cat #123
//   !qs ticket 5        sell one 5-letter ticket (9 = 9+ letters)

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder } from 'discord.js';
import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, scale } from './util.js';
import { ticketsOf, ticketLabel, claimPrice } from './usernames.js';
import { tierOfModel } from './cats.js';
import { catNo, parseCatNo } from './catchart.js';
import { kindName } from './ribits.js';
import { logActivity } from './activity.js';

export const QS = { rate: 0.8 }; // 80% of the value

const catsOf = (store, uid) => (store.data.cats?.owned ?? []).filter((c) => c.owner === uid).sort((a, b) => b.price - a.price || a.number - b.number);
const ticketValue = (key) => claimPrice('x'.repeat(Number(key)));
const offerFor = (usd) => Math.floor(usd * QS.rate * 100) / 100;

/** Everything a player can quick sell, most valuable first. */
function itemsOf(store, uid) {
  const cats = catsOf(store, uid).map((c) => ({
    id: `c${c.number}`, kind: 'cat', number: c.number, worth: c.price, offer: offerFor(c.price),
    label: `${kindName(c)} #${catNo(c.number)} ${c.model}`, sub: `${tierOfModel(c.model)} ${kindName(c) === 'Scared Cat' ? 'cat' : kindName(c).toLowerCase()}`,
  }));
  const tickets = Object.entries(ticketsOf(store, uid)).filter(([, n]) => n > 0).map(([k, n]) => ({
    id: `t${k}`, kind: 'ticket', key: Number(k), count: n, worth: ticketValue(k), offer: offerFor(ticketValue(k)),
    label: `${ticketLabel(Number(k))} username ticket`, sub: `you have ${n}`,
  }));
  return [...cats, ...tickets].sort((a, b) => b.offer - a.offer);
}

function payUsd(store, market, uid, usd) {
  const units = Math.round((usd / (market.prices.USDT || 1)) * scale('USDT'));
  if (units > 0) store.add(uid, 'USDT', units);
}

/** Sells one item (checked again right now). Returns { usd, text } or { error }. */
function sell(store, market, uid, item) {
  if (item.kind === 'cat') {
    const s = store.data.cats ?? {};
    const idx = (s.owned ?? []).findIndex((c) => c.number === item.number && c.owner === uid);
    if (idx < 0) return { error: `You don't own #${catNo(item.number)} anymore.` };
    const [cat] = s.owned.splice(idx, 1);
    const usd = offerFor(cat.price);
    (s.dropped ??= []).push({ ...cat, droppedAt: Date.now(), quickSold: usd });
    payUsd(store, market, uid, usd);
    logActivity(store, { type: 'cat', how: 'quicksell', user: uid, number: cat.number, model: cat.model, usd });
    store.dirty = true;
    return { usd, text: `${kindName(cat)} #${catNo(cat.number)} ${cat.model}` };
  }
  const t = store.user(uid).nameTickets ?? {};
  if (!(t[item.key] > 0)) return { error: `You don't have a ${ticketLabel(item.key)} ticket anymore.` };
  if (--t[item.key] <= 0) delete t[item.key];
  const usd = offerFor(ticketValue(item.key));
  payUsd(store, market, uid, usd);
  store.dirty = true;
  return { usd, text: `a ${ticketLabel(item.key)} username ticket` };
}

const confirmRow = (item) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`qs_yes_${item.id}`).setLabel(`Sell for ${fmtUsd(item.offer)}`).setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId('qs_back').setLabel('Back').setStyle(ButtonStyle.Secondary),
);
const small = (description, color = COLORS.info) => makeEmbed({ color, title: '⚡ Quick sell', description });
const confirmView = (item) => ({
  embeds: [small(`Sell **${item.label}** for **${fmtUsd(item.offer)}**?\n-# Worth ${fmtUsd(item.worth)} · pays ${Math.round(QS.rate * 100)}% in USDT${item.kind === 'cat' ? ' · gone for good' : ''}`, COLORS.pending)],
  components: [confirmRow(item)],
});

/** The private panel: one short line and a dropdown (25 per page, with Back/Next if there are more). */
function listView(store, user, page = 0) {
  const items = itemsOf(store, user.id);
  if (!items.length) return { embeds: [small(`Nothing to sell. Get items from \`${P}shop\` or \`${P}packs\`.`)], components: [] };
  const pages = Math.ceil(items.length / 25);
  page = Math.min(page, pages - 1);
  const shown = items.slice(page * 25, page * 25 + 25);
  const menu = new StringSelectMenuBuilder().setCustomId('qs_pick').setPlaceholder('Pick something to sell')
    .addOptions(shown.map((it) => ({ label: `${it.label}${it.kind === 'ticket' && it.count > 1 ? ` ×${it.count}` : ''}`.slice(0, 100), description: `Sells for ${fmtUsd(it.offer)} · ${it.sub}`.slice(0, 100), value: it.id })));
  const rows = [new ActionRowBuilder().addComponents(menu)];
  if (pages > 1) rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('qs_prev').setLabel('◀').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
    new ButtonBuilder().setCustomId('qs_next').setLabel('▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages - 1)));
  return { embeds: [small(`**${items.length}** item${items.length === 1 ? '' : 's'} · pays **${Math.round(QS.rate * 100)}%** of value in USDT${pages > 1 ? ` · page ${page + 1}/${pages}` : ''}`)], components: rows };
}

async function run(ctx) {
  const { store, market, user, args } = ctx;
  const sub = args[0]?.toLowerCase();
  const find = (id) => itemsOf(store, user.id).find((x) => x.id === id);

  let start = null;
  if (sub === 'cat' || sub === 'cats') {
    const n = parseCatNo(args[1] ?? '');
    if (n == null || Number.isNaN(n)) return ctx.fail(`Which item? \`${P}qs cat 123\` (see \`${P}inv\`).`);
    start = find(`c${n}`);
    if (!start) return ctx.fail(`You don't own #${String(args[1]).replace('#', '')}.`);
  } else if (sub === 'ticket' || sub === 'tickets' || sub === 't') {
    const len = Math.min(9, parseInt(args[1], 10));
    if (!len) return ctx.fail(`Which ticket? \`${P}qs ticket 5\` sells a 5-letter ticket.`);
    start = find(`t${len}`);
    if (!start) return ctx.fail(`You don't have a ${ticketLabel(len)} ticket.`);
  } else if (sub) {
    return ctx.fail(`Use \`${P}qs\`, \`${P}qs cat <number>\` or \`${P}qs ticket <length>\`.`);
  }

  // A bot can't answer a ! command privately, so the public reply is just a button; pressing it opens the
  // quick sell panel that only this player can see.
  const prompt = await ctx.reply({
    content: `⚡ <@${user.id}>, your quick sell is ready (only you will see it).`,
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('qs_open').setLabel('Open quick sell').setStyle(ButtonStyle.Primary))],
    allowedMentions: { parse: [] },
  });
  if (!prompt?.createMessageComponentCollector) return;
  const opener = prompt.createMessageComponentCollector({ time: 2 * 60_000 });
  opener.on('collect', async (o) => {
    if (o.user.id !== user.id) return o.reply({ content: `Run \`${P}qs\` yourself.`, flags: MessageFlags.Ephemeral }).catch(() => {});
    opener.stop('opened');
    let page = 0;
    await o.reply({ ...(start ? confirmView(start) : listView(store, user)), flags: MessageFlags.Ephemeral }).catch(() => {});
    prompt.delete().catch(() => {}); // the public line isn't needed anymore
    const panel = await o.fetchReply().catch(() => null);
    if (!panel) return;
    const collector = panel.createMessageComponentCollector({ time: 3 * 60_000 });
    collector.on('collect', async (i) => {
      if (i.customId === 'qs_back') return i.update(listView(store, user, page)).catch(() => {});
      if (i.customId === 'qs_prev' || i.customId === 'qs_next') { page += i.customId === 'qs_next' ? 1 : -1; return i.update(listView(store, user, page)).catch(() => {}); }
      if (i.customId === 'qs_pick') {
        const it = find(i.values[0]);
        return i.update(it ? confirmView(it) : listView(store, user, page)).catch(() => {});
      }
      if (i.customId.startsWith('qs_yes_')) {
        const it = find(i.customId.slice(7));
        const r = it ? sell(store, market, user.id, it) : { error: "You don't have that anymore." };
        if (r.error) return i.update({ embeds: [small(r.error, COLORS.lose)], components: [] }).catch(() => {});
        // Sold: one line, with the dropdown still there so they can keep selling.
        const next = listView(store, user, page);
        const left = itemsOf(store, user.id).length;
        return i.update({ embeds: [small(`✅ Sold ${r.text} for **${fmtUsd(r.usd)}** (USDT).${left ? `\n-# ${left} item${left === 1 ? '' : 's'} left` : ''}`, COLORS.win)], components: next.components }).catch(() => {});
      }
    });
    collector.on('end', () => o.editReply({ components: [] }).catch(() => {}));
  });
  opener.on('end', (_, why) => { if (why !== 'opened') prompt.edit({ content: '⚡ Quick sell timed out.', components: [] }).catch(() => {}); });
}

export const qsCommand = {
  name: 'qs', aliases: ['quicksell', 'sell'], category: 'wallet',
  usage: 'qs [cat <number> | ticket <length>]',
  description: `Quick sell cats and username tickets for ${Math.round(QS.rate * 100)}% of their value`,
  details: `\`${P}qs\` opens a private panel (only you see it) with a dropdown of every Scared Cat, Ribit, Doll and username ticket you own with what the bot pays for it: **${Math.round(QS.rate * 100)}%** of its value (a cat's shop price, or what a name of that length costs to claim). Pick one and confirm; you're paid in USDT right away. \`${P}qs cat 123\` or \`${P}qs ticket 5\` go straight to one. A quick-sold cat is gone for good.`,
  run,
};
