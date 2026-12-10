// !b4b — "bet for bet" duel with the bot's play-money coins only.
//
//   !b4b <@user|userID> [coin]      (coin defaults to USDT)
//
// The challenged player accepts or declines. Then the two players alternate, 3 turns each, typing how much of
// their own coin to add to this match's pot. After 6 turns, whoever put in more takes the whole pot; a tie gives
// each player their own coins back. Cancel / timeout / error / bot restart refunds every coin to whoever put it in.
// The pot never pays anyone else (no house cut).

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COINS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtAmount, fmtUsd, coinAmount, coinImage, parseAmount, resolveCoin, safeHandler } from './util.js';
import { coinProblem } from './gamekit.js';
import { recordBet } from './history.js';
import { announceRankUps } from './ranked.js';

const GAME = 'b4b_duel';   // ends in "duel" so recordBet never sends anything to the house wallet
const DEFAULT_COIN = 'USDT';
const TURNS_EACH = 3;
const ACCEPT_MS = 60_000;
const TURN_MS = 60_000;

const busy = new Set(); // players in a pending or running b4b match
const nameOf = (u) => u.displayName ?? u.globalName ?? u.username;

// ───────────────────────────── Pot ledger (saved with the wallets) ─────────────────────────────

const pots = (store) => (store.data.b4bPots ??= {});

function openPot(store, id, coin, ids, channelId = null) {
  pots(store)[id] = { coin, channelId, paidIn: Object.fromEntries(ids.map((x) => [x, 0])) };
  store.dirty = true;
}

/** Moves units from the player's wallet into the pot. Nothing moves (returns false) if they can't cover it. */
function addToPot(store, id, uid, units) {
  const pot = pots(store)[id];
  if (!pot || !(uid in pot.paidIn) || !(units > 0)) return false;
  if (!store.take(uid, pot.coin, units)) return false;
  pot.paidIn[uid] += units;
  store.dirty = true;
  return true;
}

/** Closes the pot and gives every coin back to whoever put it in. */
function refundPot(store, id) {
  const pot = pots(store)[id];
  if (!pot) return null;
  delete pots(store)[id];
  for (const [uid, units] of Object.entries(pot.paidIn)) if (units > 0) store.add(uid, pot.coin, units);
  store.dirty = true;
  return pot;
}

/** Closes the pot: bigger contributor gets all of it, a tie refunds each their own. */
function settlePot(store, id) {
  const pot = pots(store)[id];
  if (!pot) return null;
  const [[a, aIn], [b, bIn]] = Object.entries(pot.paidIn);
  const total = aIn + bIn;
  if (aIn === bIn) { refundPot(store, id); return { ...pot, winner: null, total }; }
  delete pots(store)[id];
  const winner = aIn > bIn ? a : b;
  store.add(winner, pot.coin, total);
  store.dirty = true;
  return { ...pot, winner, total };
}

/** Refund pots from matches that were running when the bot stopped. Call once at startup. */
export function refundB4bPots(store) {
  const ids = Object.keys(pots(store));
  const refunds = []; // for the refund messages (inplay.js announceRefunds)
  for (const id of ids) {
    const pot = refundPot(store, id);
    for (const [uid, units] of Object.entries(pot?.paidIn ?? {})) {
      if (units > 0) refunds.push({ uid, coin: pot.coin, units, game: 'b4b duel', channelId: pot.channelId ?? null, t: Date.now() });
    }
  }
  if (ids.length) console.log(`Refunded ${ids.length} unfinished b4b match(es).`);
  return refunds;
}

// ───────────────────────────── Command ─────────────────────────────

const isUserArg = (a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a ?? '');

export const b4bCommand = {
  name: 'b4b', aliases: [], category: 'games',
  usage: 'b4b <@user|userID> [coin]',
  description: 'Bet-for-bet duel: 3 turns each adding coins to a pot, whoever puts in more takes it',
  async run(ctx) {
    const userArg = ctx.args.find(isUserArg);
    if (!userArg) return ctx.fail('Who do you want to duel? Mention them or use their user ID.');
    const target = await ctx.resolveUser(userArg);
    if (!target) return ctx.fail("I couldn't find that user.");
    if (target.bot || target.id === ctx.user.id) return ctx.fail('Challenge another (human) player.');
    if (ctx.message.guild && !(await ctx.message.guild.members.fetch(target.id).catch(() => null))) {
      return ctx.fail(`${target} isn't in this server.`);
    }

    const coinArg = ctx.args.find((a) => a !== userArg);
    const coin = coinArg ? resolveCoin(coinArg) : DEFAULT_COIN;
    if (!coin) return ctx.fail(`Unknown coin \`${coinArg}\`. Try ${Object.keys(COINS).map((c) => `\`${c.toLowerCase()}\``).join(' ')}.`);
    const problem = coinProblem('b4b', coin, ctx.user.id);
    if (problem) return ctx.fail(problem);

    if (busy.has(ctx.user.id)) return ctx.fail("You're already in a b4b match. Finish it first.");
    if (busy.has(target.id)) return ctx.fail(`${target} is already in a b4b match.`);

    const ids = [ctx.user.id, target.id];
    ids.forEach((x) => busy.add(x));
    try {
      await runMatch(ctx, target, coin);
    } finally {
      ids.forEach((x) => busy.delete(x));
    }
  },
};

async function runMatch(ctx, target, coin) {
  const { store, market, user } = ctx;
  const channel = ctx.message.channel;
  const color = COINS[coin].color;
  const thumbnail = coinImage(coin);
  const card = (title, lines, c = color) => makeEmbed({ title, color: c, thumbnail, description: lines.filter((l) => l != null).join('\n') });
  const amt = (units) => `${coinAmount(units, coin)} ${coin}`;

  // 1. Challenge. Nothing moves until it's accepted.
  const msg = await ctx.reply({
    content: `${target}, you've been challenged to a **b4b** duel!`,
    allowedMentions: { users: [target.id] },
    embeds: [makeEmbed({
      user, title: '⚔️ B4B duel', color, thumbnail,
      description: [
        `${user} vs ${target} · **${coin}**`,
        `Take turns adding your own ${coin} to the pot, ${TURNS_EACH} turns each.`,
        'Whoever puts in more takes the **whole pot**. A tie gives everyone their coins back.',
        '',
        `${target}, do you accept? *(expires in ${ACCEPT_MS / 1000}s)*`,
      ].join('\n'),
    })],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('b4b_accept').setLabel('Accept').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('b4b_decline').setLabel('Decline').setStyle(ButtonStyle.Danger),
    )],
  });

  const accepted = await new Promise((resolve) => {
    const collector = msg.createMessageComponentCollector({ time: ACCEPT_MS });
    let settled = false;
    const close = (text) => msg.edit({ content: '', embeds: [card('⚔️ B4B duel', [text, 'No coins moved.'], COLORS.push)], components: [] }).catch(() => {});
    collector.on('collect', safeHandler('b4b-accept', async (i) => {
      if (settled) return i.deferUpdate();
      const inMatch = i.user.id === user.id || i.user.id === target.id;
      if (i.customId === 'b4b_decline' && inMatch) {
        settled = true;
        collector.stop();
        await i.deferUpdate();
        await close(i.user.id === target.id ? `${target} declined.` : `${user} cancelled the challenge.`);
        return resolve(null);
      }
      if (i.user.id !== target.id) {
        return i.reply({ content: i.user.id === user.id ? `Waiting for ${nameOf(target)} to accept.` : "This duel isn't for you.", flags: MessageFlags.Ephemeral });
      }
      settled = true;
      collector.stop();
      resolve(i);
    }));
    collector.on('end', () => { if (!settled) { settled = true; close(`${target} didn't accept in time.`); resolve(null); } });
  });
  if (!accepted) return;

  const players = [user, target];
  const potId = `b4b-${msg.id}`;
  openPot(store, potId, coin, players.map((p) => p.id), msg.channelId ?? msg.channel?.id ?? null);
  await accepted.update({
    content: '', components: [],
    embeds: [card('⚔️ B4B duel on!', [`${user} vs ${target} · **${coin}** · ${TURNS_EACH} turns each`, `${user} goes first.`])],
  }).catch(() => {});

  try {
    // 2–3. Alternate turns.
    for (let t = 0; t < TURNS_EACH * 2; t++) {
      const player = players[t % 2];
      const pot = pots(store)[potId];
      const potTotal = pot.paidIn[user.id] + pot.paidIn[target.id];
      await channel.send({
        content: `${player}`,
        allowedMentions: { users: [player.id] },
        embeds: [card(`Turn ${Math.floor(t / 2) + 1}/${TURNS_EACH} · ${nameOf(player)}`, [
          `How much ${coin} do you add to the pot? Type it in chat: \`250\`, \`$10\`, \`half\`, \`all\` or \`0\`.`,
          `You have ${amt(store.get(player.id, coin))}`,
          '',
          `${nameOf(user)}: ${amt(pot.paidIn[user.id])} · ${nameOf(target)}: ${amt(pot.paidIn[target.id])}`,
          `**Pot:** ${amt(potTotal)} (${fmtUsd(market.usd(coin, potTotal))})`,
          `*Type \`cancel\` to end the match and refund everyone · ${TURN_MS / 1000}s per turn*`,
        ])],
      });

      const r = await takeTurn(ctx, channel, player, players, potId, coin);
      if (r.type !== 'turn') {
        const back = refundPot(store, potId);
        const why = r.type === 'cancel' ? `${r.by} cancelled the match.` : `${player} didn't play in time.`;
        await channel.send({ embeds: [card('⚔️ B4B duel cancelled', [why, '', refundLines(back, amt)], COLORS.push)], allowedMentions: { parse: [] } });
        return;
      }
    }

    // 4. Compare and pay out.
    const res = settlePot(store, potId);
    const aIn = res.paidIn[user.id];
    const bIn = res.paidIn[target.id];
    const summary = [`${user} put in ${amt(aIn)}`, `${target} put in ${amt(bIn)}`, `**Pot:** ${amt(res.total)}`];
    if (!res.winner) {
      for (const p of players) if (res.paidIn[p.id] > 0) recordBet({ store, market, user: p }, GAME, coin, res.paidIn[p.id], res.paidIn[p.id]);
      await channel.send({ embeds: [card('🤝 B4B duel: tie', [...summary, '', 'Both put in the same amount, so everyone got their own coins back.'], COLORS.push)], allowedMentions: { parse: [] } });
      await announceRankUps(channel);
      return;
    }
    const winner = players.find((p) => p.id === res.winner);
    const loser = players.find((p) => p.id !== res.winner);
    recordBet({ store, market, user: winner }, GAME, coin, res.paidIn[winner.id], res.total);
    if (res.paidIn[loser.id] > 0) recordBet({ store, market, user: loser }, GAME, coin, res.paidIn[loser.id], 0);
    await channel.send({
      embeds: [card(`🏆 ${nameOf(winner)} wins the B4B duel!`, [
        `### +${fmtUsd(market.usd(coin, res.paidIn[loser.id]))}`,
        ...summary,
        '',
        `${winner} put in more and takes the whole pot of ${amt(res.total)}`,
        `Balance ${amt(store.get(winner.id, coin))}`,
      ], COLORS.win)],
      allowedMentions: { parse: [] },
    });
    await announceRankUps(channel);
  } finally {
    // 5. Anything that ends the match without settling it (an error, Discord going down) refunds everyone.
    const leftover = refundPot(store, potId);
    if (leftover) {
      await channel.send({ embeds: [card('⚔️ B4B duel stopped', ['Something went wrong, so the match was stopped.', '', refundLines(leftover, amt)], COLORS.push)], allowedMentions: { parse: [] } }).catch(() => {});
    }
  }
}

function refundLines(pot, amt) {
  const lines = Object.entries(pot?.paidIn ?? {}).filter(([, u]) => u > 0).map(([id, u]) => `<@${id}> got back ${amt(u)}`);
  return lines.length ? `**Refunded**\n${lines.join('\n')}` : 'No coins were in the pot.';
}

/** Waits for the current player to type an amount. Resolves { type: 'turn' | 'cancel' | 'timeout', by? }. */
function takeTurn(ctx, channel, player, players, potId, coin) {
  const { store, market } = ctx;
  const ids = players.map((p) => p.id);
  return new Promise((resolve) => {
    let done = false;
    const collector = channel.createMessageCollector({ filter: (m) => ids.includes(m.author.id), time: TURN_MS });
    const finish = (r) => { if (done) return; done = true; collector.stop(); resolve(r); };
    const say = (m, text) => m.reply({ content: text, allowedMentions: { repliedUser: false } }).catch(() => {});

    collector.on('collect', (m) => {
      if (done) return;
      const text = m.content.trim().toLowerCase();
      if (text === 'cancel' || text === `${P}cancel`) return finish({ type: 'cancel', by: m.author });
      if (m.author.id !== player.id || text.startsWith(P)) return; // other chat and bot commands are ignored

      const balance = store.get(player.id, coin);
      const zero = /^\$?0*\.?0*\$?$/.test(text) && /0/.test(text);
      const units = zero ? 0 : parseAmount(text, coin, balance, market.prices[coin]);
      if (units === null) {
        if (/^\$?[\d.,]+(k|m)?\$?$|^(all|max|half)$/.test(text)) say(m, `That isn't a valid amount. You have ${fmtAmount(balance, coin)}.`);
        return; // normal chat that isn't an amount is ignored
      }
      if (units > balance) return say(m, `❌ You don't have that much. You have ${fmtAmount(balance, coin)}. Try again.`);
      if (units > 0 && !addToPot(store, potId, player.id, units)) return say(m, `❌ That didn't go through. You have ${fmtAmount(store.get(player.id, coin), coin)}. Try again.`);
      m.react('✅').catch(() => {});
      finish({ type: 'turn' });
    });
    collector.on('end', () => finish({ type: 'timeout' }));
  });
}

// Exposed for tests.
export const _pot = { pots, openPot, addToPot, refundPot, settlePot };
