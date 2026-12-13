// !lottery: a 12-hour lottery. Players put in any amount; your chance of winning is your share of the pot.
// When the round ends, one winner is drawn (weighted by how much each player put in), gets the whole pot as USDT,
// the result is posted in the channel where the last ticket was bought, and a new round starts.
// Everything is saved in data.json, so a restart carries on and a round that ended while the bot was off is drawn
// as soon as it starts again.
//
//   !lottery              pot, time left, your chance, top players
//   !lottery buy $1m      put money in (as many times as you like)
//   !lottery buy all      put in your whole wallet (asks to confirm)
//   !lottery history      last winners
//
// Event Hosts (the !jobs job, id 'host') and owners control the lottery:
//   !lottery draw         draw the winner now
//   !lottery time 2h      set the time left in this round (1m to 7d)
//   !lottery length 6h    set how long new rounds last (10m to 7d)
//   !lottery bonus $50m   the house adds to the pot (up to $1B per round; doesn't change anyone's chance)
//   !lottery here         announce the winner in this channel

import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { OWNER_IDS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, scale } from './util.js';
import { charge, walletUsd } from './usernames.js';

export const LOTTERY = {
  roundMs: 12 * 3600_000, // each round lasts 12 hours
  minBuy: 1_000,          // smallest buy-in
  houseCut: 0,            // share of the pot the bot keeps (0 = winner gets everything; 0.05 = 5%)
  checkMs: 15_000,
  maxBonus: 1_000_000_000, // most the house can add to one round's pot (!lottery bonus)
  keepHistory: 20,
};

let started = false;

function lot(store) {
  const L = (store.data.lottery ??= {});
  L.round ??= 1;
  L.endsAt ??= Date.now() + roundMsOf(L);
  L.entries ??= {};
  L.history ??= [];
  return L;
}
const entryTotal = (L) => Object.values(L.entries).reduce((t, x) => t + x, 0); // what players put in (decides chances)
const potOf = (L) => entryTotal(L) + (L.bonus ?? 0); // what the winner gets (players + house bonus)
const roundMsOf = (L) => L.roundMs ?? LOTTERY.roundMs;
const canHost = (store, uid) => OWNER_IDS.has(uid) || store.peek(uid)?.job?.id === 'host';
function parseDur(t) {
  const m = String(t ?? '').trim().toLowerCase().match(/^(\d+\.?\d*)\s*(m|min|mins|h|hr|hrs|d|day|days)$/);
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2].startsWith('d') ? 86_400_000 : m[2].startsWith('h') ? 3_600_000 : 60_000));
}
const durText = (ms) => (ms >= 86_400_000 && ms % 86_400_000 === 0 ? `${ms / 86_400_000}d` : ms >= 3_600_000 && ms % 3_600_000 === 0 ? `${ms / 3_600_000}h` : `${Math.round(ms / 60_000)}m`);
const left = (ms) => {
  if (ms <= 0) return 'drawing now…';
  const h = Math.floor(ms / 3600_000), m = Math.floor((ms % 3600_000) / 60_000);
  return h ? `${h}h ${m}m` : `${Math.max(1, m)}m`;
};
const pct = (part, whole) => (whole > 0 ? `${+((part / whole) * 100).toFixed(part / whole < 0.01 ? 3 : 1)}%` : '0%');
function parseMoney(text) {
  const m = String(text ?? '').trim().toLowerCase().replace(/[,$]/g, '').match(/^(\d+\.?\d*|\.\d+)(k|m|b)?$/);
  return m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]] ?? 1) * 100) / 100 : null;
}
function payUsd(store, market, uid, usd) {
  const units = Math.round((usd / (market.prices.USDT || 1)) * scale('USDT'));
  if (units > 0) store.add(uid, 'USDT', units);
  store.dirty = true;
}

/** Picks a winner weighted by how much each player put in. */
function draw(entries) {
  const list = Object.entries(entries).filter(([, usd]) => usd > 0);
  const total = list.reduce((t, [, usd]) => t + usd, 0);
  let r = Math.random() * total;
  for (const [uid, usd] of list) { if ((r -= usd) < 0) return uid; }
  return list.at(-1)?.[0] ?? null;
}

/** Ends the round if its time is up: draws, pays, announces, starts the next round. */
async function settle({ store, market, client }) {
  const L = lot(store);
  if (Date.now() < L.endsAt) return;
  const entries = L.entries;
  const pot = potOf(L);
  const playerPot = entryTotal(L);
  const players = Object.keys(entries).length;
  const round = L.round;
  const channelId = L.channelId;
  // start the next round first, so nothing can be drawn twice
  L.round = round + 1;
  L.endsAt = Date.now() + roundMsOf(L);
  L.entries = {};
  store.dirty = true;
  if (!players) return; // nobody played: just restart (a house bonus carries over to the next round)
  L.bonus = 0;

  const winner = draw(entries);
  const prize = Math.floor(pot * (1 - LOTTERY.houseCut) * 100) / 100;
  payUsd(store, market, winner, prize);
  L.history.unshift({ round, winner, prize, pot: playerPot, players, put: entries[winner], at: Date.now() });
  L.history = L.history.slice(0, LOTTERY.keepHistory);
  store.dirty = true;
  console.log(`[lottery] round ${round}: ${winner} won ${prize} from ${players} players.`);

  if (!client || !channelId) return;
  const ch = await client.channels.fetch(channelId).catch(() => null);
  if (!ch?.send) return;
  const e = makeEmbed({
    color: COLORS.gold,
    title: `🎟️ Lottery round ${round}: we have a winner!`,
    description: [
      `<@${winner}> won **${fmtUsd(prize)}**!`,
      `They put in ${fmtUsd(entries[winner])} (${pct(entries[winner], playerPot)} chance) against ${players - 1} other player${players === 2 ? '' : 's'}.`,
      '',
      `Round ${round + 1} has started and ends <t:${Math.floor(L.endsAt / 1000)}:R>. Join with \`${P}lottery buy $1m\`.`,
    ].join('\n'),
  });
  await ch.send({ content: `<@${winner}>`, embeds: [e], allowedMentions: { users: [winner] } }).catch(() => {});
}

/** Starts the 12-hour timer. Call once when the bot is ready. */
export function startLottery({ store, market, client }) {
  if (started) return;
  started = true;
  lot(store);
  const run = () => settle({ store, market, client }).catch((err) => console.error('[lottery] error:', err));
  run();
  setInterval(run, LOTTERY.checkMs);
}

function lotteryEmbed(store, user) {
  const L = lot(store);
  const pot = potOf(L);
  const chanceOf = entryTotal(L);
  const mine = L.entries[user.id] ?? 0;
  const top = Object.entries(L.entries).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const last = L.history[0];
  return makeEmbed({
    user, color: COLORS.gold, title: `🎟️ Lottery · round ${L.round}`,
    description: [
      `## Pot: ${fmtUsd(pot * (1 - LOTTERY.houseCut))}`,
      L.bonus ? `🎁 Includes a **${fmtUsd(L.bonus)}** house bonus` : null,
      `Draw <t:${Math.floor(L.endsAt / 1000)}:R> · ${Object.keys(L.entries).length} player${Object.keys(L.entries).length === 1 ? '' : 's'}`,
      '',
      mine ? `**You:** ${fmtUsd(mine)} in · **${pct(mine, chanceOf)} chance** to win` : `You're not in yet. The more you put in, the higher your chance.`,
      top.length ? `\n**Top players**\n${top.map(([uid, usd], i) => `${['🥇', '🥈', '🥉', '4.', '5.'][i]} <@${uid}> · ${fmtUsd(usd)} · ${pct(usd, chanceOf)}`).join('\n')}` : null,
      last ? `\n**Last winner:** <@${last.winner}> won ${fmtUsd(last.prize)} (round ${last.round})` : null,
    ].filter((x) => x !== null).join('\n'),
    footer: `${P}lottery buy <amount> · your chance = your share of what players put in · one winner every ${durText(roundMsOf(L))}`,
  });
}

const buyRow = () => new ActionRowBuilder().addComponents(
  ...[100_000, 1_000_000, 10_000_000].map((usd) => new ButtonBuilder().setCustomId(`lot_buy_${usd}`).setLabel(`Buy ${fmtUsd(usd).replace('.00', '')}`).setStyle(ButtonStyle.Primary)),
  new ButtonBuilder().setCustomId('lot_refresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
);

/** Puts `usd` into the current round for `user`. Returns an error text, or null. */
function buyIn(ctx, usd) {
  const { store, market, user } = ctx;
  const L = lot(store);
  if (Date.now() >= L.endsAt) return 'This round is being drawn right now. Try again in a few seconds.';
  if (!usd || usd < LOTTERY.minBuy) return `The smallest buy-in is ${fmtUsd(LOTTERY.minBuy)}.`;
  const bal = walletUsd(store, market, user.id);
  if (bal < usd - 0.005) return `That costs **${fmtUsd(usd)}** and your wallet is worth ${fmtUsd(bal)}.`;
  if (!charge(store, market, user.id, usd)) return `You don't have ${fmtUsd(usd)}.`;
  L.entries[user.id] = (L.entries[user.id] ?? 0) + usd;
  if (ctx.channelId) L.channelId = ctx.channelId; // the winner is announced where the last ticket was bought
  store.dirty = true;
  return null;
}

async function panel(ctx, note) {
  const { store, user } = ctx;
  const msg = await ctx.reply({ content: note ?? undefined, embeds: [lotteryEmbed(store, user)], components: [buyRow()] });
  const collector = msg.createMessageComponentCollector({ time: 3 * 60_000 });
  collector.on('collect', async (i) => {
    if (i.customId === 'lot_refresh') return i.update({ content: null, embeds: [lotteryEmbed(store, i.user)] }).catch(() => {});
    const usd = Number(i.customId.split('_')[2]);
    const err = buyIn({ ...ctx, user: i.user, channelId: i.channelId }, usd);
    if (err) return i.reply({ content: err, ephemeral: true }).catch(() => {});
    return i.update({ content: `🎟️ <@${i.user.id}> put **${fmtUsd(usd)}** into the lottery.`, embeds: [lotteryEmbed(store, i.user)], allowedMentions: { parse: [] } }).catch(() => {});
  });
  collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));
}

export const lotteryCommand = {
  name: 'lottery', aliases: ['lotto', 'raffle'], category: 'games',
  usage: 'lottery [buy <amount>|history]  ·  Event Hosts: lottery draw|time <2h>|length <6h>|bonus <$50m>|here',
  description: 'One winner every 12 hours · put in more for a higher chance',
  details: [
    `\`${P}lottery\` shows the pot, when it's drawn, your chance and the top players.`,
    `\`${P}lottery buy $1m\` puts money in. You can buy in as many times as you like; **your chance is your share of the pot** (put in $1m of a $10m pot = 10%).`,
    `Every **12 hours** one winner is drawn and gets the whole pot. The winner is announced in the channel where the last ticket was bought, and a new round starts right away.`,
    `\`${P}lottery history\` shows the last winners.`,
    `**Event Hosts** (\`${P}jobs\`) control it: \`draw\` (draw now), \`time 2h\` (time left this round), \`length 6h\` (how long rounds last), \`bonus $50m\` (the house adds to the pot, up to ${fmtUsd(LOTTERY.maxBonus)} per round) and \`here\` (announce the winner in this channel).`,
  ].join('\n'),
  async run(ctx) {
    const { store, market, user, args } = ctx;
    if (!started) startLottery({ store, market, client: ctx.client });
    const sub = args[0]?.toLowerCase();
    const L = lot(store);

    if (sub === 'history' || sub === 'winners') {
      if (!L.history.length) return ctx.reply({ embeds: [makeEmbed({ user, title: '🎟️ Lottery winners', description: 'No winners yet. The first draw is coming up!' })] });
      return ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.gold, title: '🎟️ Lottery winners',
        description: L.history.slice(0, 10).map((h) => `**Round ${h.round}** · <@${h.winner}> won **${fmtUsd(h.prize)}** · ${pct(h.put, h.pot)} chance · ${h.players} players · <t:${Math.floor(h.at / 1000)}:R>`).join('\n') })] });
    }

    if (['draw', 'time', 'length', 'bonus', 'here'].includes(sub)) {
      if (!canHost(store, user.id)) return ctx.fail('Only **Event Hosts** can control the lottery. Apply with `!jobs`.');
      const host = (text) => ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.gold, title: '🎤 Lottery control', description: text })], allowedMentions: { parse: [] } });
      if (sub === 'draw') {
        if (!Object.keys(L.entries).length) return ctx.fail('Nobody has bought in yet, so there is no one to draw.');
        if (ctx.message?.channelId && !L.channelId) L.channelId = ctx.message.channelId;
        L.endsAt = Date.now();
        await settle({ store, market, client: ctx.client });
        return host(`Round ${L.round - 1} was drawn early by <@${user.id}>. Round ${L.round} has started.`);
      }
      if (sub === 'time') {
        const ms = parseDur(args[1]);
        if (!ms || ms < 60_000 || ms > 7 * 86_400_000) return ctx.fail(`How long should this round have left? e.g. \`${P}lottery time 2h\` (1m to 7d).`);
        L.endsAt = Date.now() + ms; store.dirty = true;
        return host(`Round ${L.round} now draws <t:${Math.floor(L.endsAt / 1000)}:R>.`);
      }
      if (sub === 'length') {
        const ms = parseDur(args[1]);
        if (!ms || ms < 10 * 60_000 || ms > 7 * 86_400_000) return ctx.fail(`How long should rounds last? e.g. \`${P}lottery length 6h\` (10m to 7d).`);
        L.roundMs = ms; store.dirty = true;
        return host(`New rounds now last **${durText(ms)}** (the current round still draws <t:${Math.floor(L.endsAt / 1000)}:R>; change that with \`${P}lottery time\`).`);
      }
      if (sub === 'bonus') {
        const usd = parseMoney(args[1]);
        const room = LOTTERY.maxBonus - (L.bonus ?? 0);
        if (!usd || usd <= 0) return ctx.fail(`How much should the house add? e.g. \`${P}lottery bonus $50m\` (up to ${fmtUsd(LOTTERY.maxBonus)} per round).`);
        if (usd > room) return ctx.fail(`The house can add up to ${fmtUsd(LOTTERY.maxBonus)} per round; ${fmtUsd(Math.max(0, room))} is left this round.`);
        L.bonus = (L.bonus ?? 0) + usd; store.dirty = true;
        console.log(`[lottery] ${user.id} added a ${usd} house bonus to round ${L.round}.`);
        return panel(ctx, `🎁 <@${user.id}> added a **${fmtUsd(usd)}** house bonus to the pot!`);
      }
      if (sub === 'here') {
        if (!ctx.message?.channelId) return ctx.fail('Use this in a server channel.');
        L.channelId = ctx.message.channelId; store.dirty = true;
        return host('The winner will be announced in this channel.');
      }
    }

    if (sub === 'buy' || sub === 'join' || sub === 'enter') {
      const arg = args[1]?.toLowerCase();
      let usd = parseMoney(arg);
      if (arg === 'all' || arg === 'max') {
        usd = Math.floor(walletUsd(store, market, user.id) * 100) / 100;
        const msg = await ctx.reply({
          embeds: [makeEmbed({ user, color: COLORS.pending, title: '🎟️ Put your whole wallet in?', description: `That's **${fmtUsd(usd)}** into round ${L.round}.` })],
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('lot_yes').setLabel(`Put in ${fmtUsd(usd)}`).setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId('lot_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary))],
        });
        const i = await msg.awaitMessageComponent({ time: 30_000, filter: (x) => x.user.id === user.id }).catch(() => null);
        if (!i || i.customId === 'lot_no') return msg.edit({ embeds: [makeEmbed({ user, title: '🎟️ Cancelled' })], components: [] }).catch(() => {});
        const err = buyIn({ ...ctx, channelId: ctx.message?.channelId }, Math.floor(walletUsd(store, market, user.id) * 100) / 100);
        if (err) return i.update({ embeds: [makeEmbed({ user, color: COLORS.lose, title: '🎟️ Lottery', description: err })], components: [] }).catch(() => {});
        return i.update({ embeds: [lotteryEmbed(store, user)], components: [] }).catch(() => {});
      }
      if (!usd) return ctx.fail(`How much? e.g. \`${P}lottery buy $1m\``);
      const err = buyIn({ ...ctx, channelId: ctx.message?.channelId }, usd);
      if (err) return ctx.fail(err);
      return panel(ctx, `🎟️ You put **${fmtUsd(usd)}** into the lottery.`);
    }

    return panel(ctx);
  },
};
