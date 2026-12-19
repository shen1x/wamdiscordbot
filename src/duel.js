// Player-vs-player wagers. A shared challenge flow (Accept/Decline, stakes held by the bot,
// payout, refund after restarts) plus four game modes: dice, coinflip, rock-paper-scissors, blackjack.
// Connect 4 duels live in connect4.js and use the same flow.
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder } from 'discord.js';
import { COINS } from './config.js';
import {
  COLORS, makeEmbed, fmtAmount, fmtUsd, coinAmount, coinAmountSigned, coinImage, parseAmount, resolveCoin,
  randInt, shuffle, sleep, safeHandler,
} from './util.js';
import { recordBet } from './history.js';
import { announceRankUps } from './ranked.js';
import { coinProblem, biggestCoin, isAllWord, confirmAllIn } from './gamekit.js';
import { topUpFromVault, vaultSpendUsd } from './usernames.js';
import { handValue } from './blackjack.js';
import { renderBjDuel } from './bjchart.js';
import { renderRpsDuel } from './rpschart.js';
import { dec10 } from './live.js';

const ACCEPT_MS = 60_000;
const duels = new Map(); // userId -> active duel (both players point at the same object)

const isUserArg = (a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a ?? '');
export const looksLikeDuel = (args) => args.some(isUserArg);
const nameOf = (u) => u.displayName ?? u.username;
const btn = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
/** Each player's own coin + stake in a duel (players may stake different coins of equal value). */
const wagerOf = (d, uid) => d.wager?.[uid] ?? { coin: d.coin, stake: d.stake };

/** Refund stakes from duels that were still running when the bot stopped. Call once at startup. */
export function refundOpenDuels(store) {
  const open = store.data.duelEscrow ?? {};
  const refunds = []; // for the refund messages (inplay.js announceRefunds)
  for (const d of Object.values(open)) {
    // Newer escrow stores a per-player wager; older ones stored one coin/stake with a/b or a players array.
    const items = d.wager ?? (d.players ? d.players.map((uid) => ({ uid, coin: d.coin, stake: d.stake })) : [{ uid: d.a, coin: d.coin, stake: d.stake }, { uid: d.b, coin: d.coin, stake: d.stake }]);
    for (const it of items) {
      store.add(it.uid, it.coin, it.stake);
      refunds.push({ uid: it.uid, coin: it.coin, units: it.stake, game: (d.game ?? 'duel').toLowerCase(), channelId: d.channelId ?? null, t: Date.now() });
    }
  }
  if (Object.keys(open).length) console.log(`Refunded ${Object.keys(open).length} unfinished duel(s).`);
  store.data.duelEscrow = {};
  store.dirty = true;
  return refunds;
}

// ───────────────────────────── Shared challenge flow ─────────────────────────────

// Wallet short? The rest of a stake can come from the player's vault (like casino bets, usernames.js topUpFromVault).
/** Can this player cover `stake` of `coin` with their wallet plus their vault? */
function canCover(store, market, uid, coin, stake) {
  const short = stake - store.get(uid, coin);
  return short <= 0 || vaultSpendUsd(store, market, uid) + 0.005 >= market.usd(coin, short);
}
/** Takes the stake, moving whatever the wallet is missing in from the vault first. Returns true if taken. */
function takeStake(store, market, uid, coin, stake) {
  const short = stake - store.get(uid, coin);
  if (short > 0 && canCover(store, market, uid, coin, stake)) topUpFromVault(store, market, uid, coin, short);
  return store.take(uid, coin, stake);
}
const shortText = (store, market, uid, coin, stake) => {
  const inVault = vaultSpendUsd(store, market, uid);
  return `You need ${fmtAmount(stake, coin)} (${fmtUsd(market.usd(coin, stake))}). You have ${fmtAmount(store.get(uid, coin), coin)} in your wallet${inVault > 0 ? ` and ${fmtUsd(inVault)} in your vault` : ''}.`;
};

/** Reads "@user coin amount [extras…]" in any order. Returns null after replying with an error. */
async function parseChallenge(ctx) {
  const userArg = ctx.args.find(isUserArg);
  const target = await ctx.resolveUser(userArg);
  if (!target) { await ctx.fail("I couldn't find that user."); return null; }
  if (target.bot || target.id === ctx.user.id) { await ctx.fail('Challenge another (human) player.'); return null; }
  const rest = ctx.args.filter((a) => a !== userArg);
  const coinArg = rest.find((a) => resolveCoin(a));
  // "@user all" with no coin: stake whichever coin you hold the most of
  const coin = resolveCoin(coinArg) ?? (rest.some(isAllWord) ? biggestCoin(ctx, ctx.command?.name) : null);
  if (!coin) { await ctx.fail('Which coin? Example: `@user sol $10`'); return null; }
  const problem = coinProblem(ctx.command?.name, coin, ctx.user.id);
  if (problem) { await ctx.fail(problem); return null; }
  const others = rest.filter((a) => a !== coinArg);
  const balance = ctx.store.get(ctx.user.id, coin);
  const stake = parseAmount(others[0], coin, balance, ctx.market.prices[coin]);
  if (!stake) { await ctx.fail('Enter a stake like `$10`, `0.5` or `all`.'); return null; }
  if (!canCover(ctx.store, ctx.market, ctx.user.id, coin, stake)) { await ctx.fail(shortText(ctx.store, ctx.market, ctx.user.id, coin, stake)); return null; }
  if (duels.has(ctx.user.id)) { await ctx.fail("You're already in a duel. Finish it first."); return null; }
  if (duels.has(target.id)) { await ctx.fail(`${target} is already in a duel.`); return null; }
  if (/^(all|max)$/i.test(others[0] ?? '') && !(await confirmAllIn(ctx, coin, stake, 'stake'))) return null;
  return { target, coin, stake, extras: others.slice(1) };
}

/**
 * Posts the wager, waits for the opponent to accept, takes both stakes.
 * Resolves to { d, i } (i = the Accept click, not yet answered) or null if declined/expired.
 */
async function challenge(ctx, p, { game, title, rules }) {
  const { store, market, user } = ctx;
  const { target, coin: aCoin, stake: aStake } = p;
  const usd = market.usd(aCoin, aStake);            // the stake's value; the opponent matches this in their coin
  const bStakeOf = (c) => usd / market.prices[c];   // units of coin c worth the same value
  let bCoin = aCoin;                                // the opponent's coin (defaults to the challenger's)
  const stakeText = `${coinAmount(aStake, aCoin)} ${aCoin} (${fmtUsd(usd)})`;

  // The opponent's coin menu: coins they can cover the matching value in, challenger's coin always first.
  const coinMenu = () => {
    const list = Object.keys(COINS).filter((c) => c === aCoin || canCover(store, market, target.id, c, bStakeOf(c)));
    if (!list.includes(aCoin)) list.unshift(aCoin);
    const opts = list.slice(0, 25).map((c) => ({ label: `${c.toUpperCase()} · ${coinAmount(bStakeOf(c), c)}`, value: c, default: c === bCoin }));
    return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('duel_coin').setPlaceholder(`Your coin: ${bCoin.toUpperCase()}`).addOptions(opts));
  };
  const btnRow = new ActionRowBuilder().addComponents(btn('duel_accept', 'Accept', ButtonStyle.Success), btn('duel_decline', 'Decline', ButtonStyle.Danger));
  const render = () => ({
    content: `${target}, you've been challenged to a wager!`,
    allowedMentions: { users: [target.id] },
    embeds: [makeEmbed({
      user, title: `⚔️ ${title}`, color: COINS[aCoin].color, thumbnail: coinImage(aCoin),
      description: [
        `${user} stakes ${stakeText}.`,
        `You match the **value** — currently **${coinAmount(bStakeOf(bCoin), bCoin)} ${bCoin.toUpperCase()}** (${fmtUsd(usd)}). Pick a different coin below if you like.`,
        `Winner takes both stakes · ${rules}`,
        '',
        `${target}, do you accept? *(expires in 60s)*`,
      ].join('\n'),
    })],
    components: [coinMenu(), btnRow],
  });
  const msg = await ctx.reply(render());

  return new Promise((resolve) => {
    const collector = msg.createMessageComponentCollector({ time: ACCEPT_MS });
    let settled = false;
    const close = (text) => msg.edit({ content: '', embeds: [makeEmbed({ color: COLORS.push, description: text })], components: [] }).catch(() => {});

    collector.on('collect', safeHandler('duel-accept', async (i) => {
      if (settled) return i.deferUpdate();
      if (i.customId === 'duel_decline' && (i.user.id === target.id || i.user.id === user.id)) {
        settled = true;
        collector.stop();
        await i.deferUpdate();
        await close(i.user.id === target.id ? `${target} declined the wager.` : `${user} cancelled the wager.`);
        return resolve(null);
      }
      if (i.customId === 'duel_coin') {
        if (i.user.id !== target.id) return i.reply({ content: 'Only the challenged player picks their coin.', flags: MessageFlags.Ephemeral });
        const c = i.values[0];
        if (!COINS[c]) return i.deferUpdate();
        if (!canCover(store, market, target.id, c, bStakeOf(c))) return i.reply({ content: shortText(store, market, target.id, c, bStakeOf(c)), flags: MessageFlags.Ephemeral });
        bCoin = c;
        return i.update(render());
      }
      if (i.user.id !== target.id) {
        return i.reply({ content: i.user.id === user.id ? `Waiting for ${nameOf(target)} to accept.` : "This wager isn't for you.", flags: MessageFlags.Ephemeral });
      }
      if (duels.has(user.id) || duels.has(target.id)) return i.reply({ content: 'One of you is already in another duel.', flags: MessageFlags.Ephemeral });
      const bStake = bStakeOf(bCoin);
      if (!canCover(store, market, target.id, bCoin, bStake)) {
        return i.reply({ content: shortText(store, market, target.id, bCoin, bStake), flags: MessageFlags.Ephemeral });
      }
      settled = true;
      collector.stop();
      if (!takeStake(store, market, user.id, aCoin, aStake)) {
        await i.deferUpdate();
        await close(`${user} no longer has enough ${aCoin}. Wager cancelled.`);
        return resolve(null);
      }
      if (!takeStake(store, market, target.id, bCoin, bStake)) { // never take one stake only
        store.add(user.id, aCoin, aStake);
        await i.deferUpdate();
        await close(`${target} no longer has enough ${bCoin}. Wager cancelled.`);
        return resolve(null);
      }

      const wager = { [user.id]: { coin: aCoin, stake: aStake }, [target.id]: { coin: bCoin, stake: bStake } };
      const d = { id: msg.id, game, title, a: user, b: target, coin: aCoin, stake: aStake, wager, store, market, msg, channel: msg.channel, timer: null };
      duels.set(user.id, d);
      duels.set(target.id, d);
      store.data.duelEscrow = { ...(store.data.duelEscrow ?? {}), [d.id]: { wager: [{ uid: user.id, coin: aCoin, stake: aStake }, { uid: target.id, coin: bCoin, stake: bStake }], game: title, channelId: msg.channelId ?? msg.channel?.id ?? null } };
      store.dirty = true;
      resolve({ d, i });
    }));
    collector.on('end', () => {
      if (!settled) { close(`${target} didn't accept in time. Wager expired.`); resolve(null); }
    });
  });
}

function cleanup(d) {
  clearTimeout(d.timer);
  d.collector?.stop('done');
  for (const u of (d.players ?? [d.a, d.b])) duels.delete(u.id);
  if (d.store.data.duelEscrow) delete d.store.data.duelEscrow[d.id];
  d.store.dirty = true;
}

const duelEmbed = (d, title, lines) => makeEmbed({
  title, color: COINS[d.coin].color, thumbnail: coinImage(d.coin), description: lines.filter((l) => l != null).join('\n'),
});

/** Games with a picture (blackjack) set d.picture(winner|null) → png; it's shown on the final card. */
function finalPicture(d, embed, winner) {
  const png = d.picture?.(winner);
  if (!png) return {};
  embed.setImage(`attachment://${d.pictureName}`);
  return { files: [new AttachmentBuilder(png, { name: d.pictureName })], attachments: [] };
}

/** Pays the pot to the winner. `show` displays the final card (defaults to editing the duel message). */
async function finish(d, winner, lines, show) {
  if (d.over) return;
  d.over = true;
  cleanup(d);
  const loser = winner.id === d.a.id ? d.b : d.a;
  const w = wagerOf(d, winner.id), l = wagerOf(d, loser.id);
  d.store.add(winner.id, w.coin, w.stake); // own stake back
  d.store.add(winner.id, l.coin, l.stake); // plus the loser's stake (same coin → just stacks to 2×)
  recordBet({ store: d.store, market: d.market, user: winner }, d.game, w.coin, w.stake, w.stake * 2);
  recordBet({ store: d.store, market: d.market, user: loser }, d.game, l.coin, l.stake, 0);
  const wonLine = w.coin === l.coin
    ? `${winner} won ${coinAmountSigned(l.stake, l.coin)} ${l.coin}`
    : `${winner} won ${coinAmount(l.stake, l.coin)} ${l.coin} and kept their ${coinAmount(w.stake, w.coin)} ${w.coin}`;
  const embed = duelEmbed(d, `🏆 ${nameOf(winner)} wins the ${d.title.toLowerCase()}!`, [
    `### +${fmtUsd(d.market.usd(l.coin, l.stake))}`, ...lines, wonLine,
  ]);
  const out = await (show ?? ((x) => d.msg.edit(x)))({ content: '', embeds: [embed], components: [], allowedMentions: { parse: [] }, ...finalPicture(d, embed, winner) });
  await announceRankUps(d.channel ?? d.msg?.channel); // "ranked up to Silver 3!"
  return out;
}

/** Refunds both players (a draw). */
async function draw(d, lines, show) {
  if (d.over) return;
  d.over = true;
  cleanup(d);
  for (const u of [d.a, d.b]) {
    const g = wagerOf(d, u.id);
    d.store.add(u.id, g.coin, g.stake);
    recordBet({ store: d.store, market: d.market, user: u }, d.game, g.coin, g.stake, g.stake);
  }
  const embed = duelEmbed(d, `🤝 ${d.title}: draw`, [...lines, '', 'Both stakes were returned.']);
  const out = await (show ?? ((x) => d.msg.edit(x)))({ content: '', embeds: [embed], components: [], allowedMentions: { parse: [] }, ...finalPicture(d, embed, null) });
  await announceRankUps(d.channel ?? d.msg?.channel);
  return out;
}

// ───────────────────────────── Dice duel (!dice @user → !roll) ─────────────────────────────

const DICE_WINS = 3;
const DICE_TURN_MS = 120_000;
const scoreLine = (d) => `**${nameOf(d.a)}** ${d.score[d.a.id]} – ${d.score[d.b.id]} **${nameOf(d.b)}**`;

// 2v2 dice duels are held back (not live yet). Flip TEAM_DUELS_LIVE to true to release them.
const TEAM_DUELS_LIVE = true;
export async function startDuel(ctx) {
  const mentions = ctx.args.filter(isUserArg);
  if (TEAM_DUELS_LIVE && mentions.length === 3) return startTeamDuel(ctx);
  if (mentions.length > 1) return ctx.fail(TEAM_DUELS_LIVE ? 'Dice duel is 1v1 (`!dice @user sol $10`) or 2v2 (`!dice @teammate @opp1 @opp2 sol $10`).' : 'Dice duel is 1v1: `!dice @user sol $10`.');
  const p = await parseChallenge(ctx);
  if (!p) return;
  const r = await challenge(ctx, p, { game: 'duel', title: 'Dice duel', rules: `first to **${DICE_WINS}** · higher \`!roll\` (1–100) wins each round` });
  if (!r) return;
  const { d, i } = r;
  Object.assign(d, { score: { [d.a.id]: 0, [d.b.id]: 0 }, round: 1, order: [d.a, d.b], turn: 0, rolls: {} });
  armDiceTimer(d);
  await i.update({
    content: '', components: [],
    embeds: [duelEmbed(d, '⚔️ Dice duel on!', [`Pot: ${coinAmount(d.stake * 2, d.coin)} ${d.coin} · first to ${DICE_WINS}`, '', `**Round 1** · ${d.order[0]}, type \`!roll\``, '', scoreLine(d)])],
  });
}

function armDiceTimer(d) {
  clearTimeout(d.timer);
  d.timer = setTimeout(() => {
    const quitter = d.order[d.turn];
    const winner = quitter.id === d.a.id ? d.b : d.a;
    finish(d, winner, [`⏰ ${quitter} didn't roll in time and forfeits.`, scoreLine(d)], (x) => d.channel.send(x))
      .catch((e) => console.error('[duel] timeout error:', e));
  }, DICE_TURN_MS);
}

export const rollCommand = {
  name: 'roll', aliases: ['r'], category: 'games',
  usage: 'roll', description: 'Roll your turn in a dice duel',
  async run(ctx) {
    const d = duels.get(ctx.user.id);
    if (!d || (d.game !== 'duel' && d.game !== 'duel2')) return ctx.fail('You\'re not in a dice duel. Start one with `!dice @user sol $10`.');
    if (d.game === 'duel2') return teamRoll(ctx, d);
    const current = d.order[d.turn];
    if (current.id !== ctx.user.id) return ctx.fail(`It's ${current}'s turn to roll.`);

    const n = randInt(1, 100);
    d.rolls[ctx.user.id] = n;
    armDiceTimer(d);
    const reply = (title, lines) => ctx.reply({ embeds: [duelEmbed(d, title, [...lines, '', scoreLine(d)])], allowedMentions: { parse: [] } });

    if (d.turn === 0) {
      d.turn = 1;
      return reply(`🎲 ${n}`, [`${ctx.user} rolled **${n}** · Round ${d.round}`, `${d.order[1]}, type \`!roll\``]);
    }
    const [p1, p2] = d.order;
    const r1 = d.rolls[p1.id];
    const r2 = d.rolls[p2.id];
    d.rolls = {};
    d.turn = 0;
    if (r1 === r2) return reply(`🎲 ${n} · Tie!`, [`${p1} ${r1} – ${r2} ${p2}`, `Round ${d.round} replays. ${d.order[0]}, type \`!roll\``]);

    const winner = r1 > r2 ? p1 : p2;
    d.score[winner.id]++;
    if (d.score[winner.id] >= DICE_WINS) {
      return finish(d, winner, [`${p1} ${r1} – ${r2} ${p2} · ${winner} takes the final round.`, scoreLine(d)], (x) => ctx.message.channel.send(x));
    }
    d.round++;
    d.order = [p2, p1];
    return reply(`🎲 ${n} · ${nameOf(winner)} wins the round`, [`${p1} ${r1} – ${r2} ${p2}`, `**Round ${d.round}** · ${d.order[0]}, type \`!roll\``]);
  },
};

// ───────────────────────────── Coinflip duel ─────────────────────────────

// ───────────────────────────── 2v2 Dice duel (!dice @mate @o1 @o2 → !roll) ─────────────────────────────
// Four players, two teams. Everyone stakes the same; each round all four `!roll` (1–100) and the higher
// TEAM TOTAL (sum of the pair) wins the round. First team to DICE_WINS takes the pot; the winning pair
// splits it (each gets back 2× their stake). Ties replay the round.
const teamNames = (team) => team.map(nameOf).join(' & ');
const TEAM_OF = (d, uid) => (d.teamA.some((u) => u.id === uid) ? 'A' : 'B');
const teamEmbed = (d, title, lines) => makeEmbed({ title, color: COINS[d.coin].color, thumbnail: coinImage(d.coin), description: lines.filter((l) => l != null).join('\n') });
const teamScoreLine = (d) => `**${teamNames(d.teamA)}** ${d.score.A} – ${d.score.B} **${teamNames(d.teamB)}**`;
const teamReply = (ctx, d, title, lines) => ctx.reply({ embeds: [teamEmbed(d, title, [...lines, '', teamScoreLine(d)])], allowedMentions: { parse: [] } });

async function startTeamDuel(ctx) {
  const { store, market, user } = ctx;
  const users = [];
  for (const a of ctx.args.filter(isUserArg)) { const u = await ctx.resolveUser(a); if (!u) { await ctx.fail("I couldn't find one of those users."); return; } users.push(u); }
  const [mate, o1, o2] = users;
  const all = [user, mate, o1, o2];
  if (all.some((u) => u.bot)) return ctx.fail('Everyone in a 2v2 must be a (human) player.');
  if (new Set(all.map((u) => u.id)).size !== 4) return ctx.fail('Pick three different players: `!dice @teammate @opp1 @opp2 sol $10`.');
  for (const u of all) if (duels.has(u.id)) return ctx.fail(`${u.id === user.id ? 'You are' : `${nameOf(u)} is`} already in a duel.`);

  const rest = ctx.args.filter((a) => !isUserArg(a));
  const coinArg = rest.find((a) => resolveCoin(a));
  const aCoin = resolveCoin(coinArg) ?? (rest.some(isAllWord) ? biggestCoin(ctx, 'dice') : null);
  if (!aCoin) return ctx.fail('Which coin? Example: `@teammate @opp1 @opp2 sol $10`');
  const problem = coinProblem('dice', aCoin, user.id);
  if (problem) return ctx.fail(problem);
  const amtArg = rest.filter((a) => a !== coinArg)[0];
  const aStake = parseAmount(amtArg, aCoin, store.get(user.id, aCoin), market.prices[aCoin]);
  if (!aStake) return ctx.fail('Enter a stake like `$10`, `0.5` or `all`.');
  if (!canCover(store, market, user.id, aCoin, aStake)) return ctx.fail(shortText(store, market, user.id, aCoin, aStake));
  if (/^(all|max)$/i.test(amtArg ?? '') && !(await confirmAllIn(ctx, aCoin, aStake, 'stake'))) return;

  const usd = market.usd(aCoin, aStake);          // everyone matches this value in their own coin
  const bStakeOf = (c) => usd / market.prices[c];
  const teamA = [user, mate], teamB = [o1, o2];
  const need = new Set([mate.id, o1.id, o2.id]);
  const got = new Set();
  const idset = new Set(all.map((u) => u.id));
  const picks = {}; // acceptor uid -> chosen coin (defaults to the challenger's)
  const coinFor = (uid) => picks[uid] ?? aCoin;

  const coinMenu = () => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('duel_coin')
    .setPlaceholder('Pick your coin (optional)').addOptions(Object.keys(COINS).slice(0, 25).map((c) => ({ label: `${c.toUpperCase()} · ${coinAmount(bStakeOf(c), c)}`, value: c }))));
  const btnRow = new ActionRowBuilder().addComponents(btn('duel_accept', 'Accept', ButtonStyle.Success), btn('duel_decline', 'Decline', ButtonStyle.Danger));
  const pickLine = () => [mate, o1, o2].map((u) => `${nameOf(u)} **${coinFor(u.id).toUpperCase()}**${got.has(u.id) ? ' ✓' : ''}`).join(' · ');
  const render = (footer) => ({
    content: `${mate} ${o1} ${o2} — you've been pulled into a 2v2!`,
    allowedMentions: { users: [mate.id, o1.id, o2.id] },
    embeds: [makeEmbed({ user, title: '⚔️ Dice duel · 2v2', color: COINS[aCoin].color, thumbnail: coinImage(aCoin), description: [
      `**${teamNames(teamA)}**  vs  **${teamNames(teamB)}**`,
      `Everyone stakes **${fmtUsd(usd)}** worth · ${user} put in ${coinAmount(aStake, aCoin)} ${aCoin.toUpperCase()}. Pick your own coin below if you like.`,
      `Each round all four \`!roll\` (1–100); higher **team total** wins, first to **${DICE_WINS}** · winning pair splits the pot.`,
      '', `Coins — ${pickLine()}`, '', footer].join('\n') })],
    components: [coinMenu(), btnRow],
  });
  const msg = await ctx.reply(render(`${mate}, ${o1} and ${o2} — pick a coin (optional) and click **Accept**. *(expires in 60s)*`));

  let settled = false;
  const collector = msg.createMessageComponentCollector({ time: ACCEPT_MS });
  const close = (text) => msg.edit({ content: '', embeds: [makeEmbed({ color: COLORS.push, description: text })], components: [] }).catch(() => {});
  collector.on('collect', safeHandler('team-accept', async (i) => {
    if (settled) return i.deferUpdate();
    if (i.customId === 'duel_decline' && idset.has(i.user.id)) {
      settled = true; collector.stop(); await i.deferUpdate();
      return close(i.user.id === user.id ? `${user} cancelled the 2v2.` : `${nameOf(i.user)} declined — 2v2 cancelled.`);
    }
    if (!need.has(i.user.id)) return i.reply({ content: i.user.id === user.id ? 'Waiting for the other three.' : "This duel isn't for you.", flags: MessageFlags.Ephemeral });
    if (i.customId === 'duel_coin') {
      const c = i.values[0];
      if (!COINS[c]) return i.deferUpdate();
      if (!canCover(store, market, i.user.id, c, bStakeOf(c))) return i.reply({ content: shortText(store, market, i.user.id, c, bStakeOf(c)), flags: MessageFlags.Ephemeral });
      picks[i.user.id] = c;
      return i.update(render(`Accepted: **${got.size}/3**. Pick a coin (optional) and click **Accept**.`));
    }
    if (duels.has(i.user.id)) return i.reply({ content: "You're already in another duel.", flags: MessageFlags.Ephemeral });
    const myCoin = coinFor(i.user.id);
    if (!canCover(store, market, i.user.id, myCoin, bStakeOf(myCoin))) return i.reply({ content: shortText(store, market, i.user.id, myCoin, bStakeOf(myCoin)), flags: MessageFlags.Ephemeral });
    got.add(i.user.id);
    if (got.size < need.size) {
      await i.deferUpdate();
      return msg.edit(render(`Accepted: **${got.size}/3** · waiting on ${[...need].filter((x) => !got.has(x)).map((x) => `<@${x}>`).join(', ')}`)).catch(() => {});
    }
    settled = true; collector.stop();
    const wager = { [user.id]: { coin: aCoin, stake: aStake } };
    for (const u of [mate, o1, o2]) wager[u.id] = { coin: coinFor(u.id), stake: bStakeOf(coinFor(u.id)) };
    const taken = [];
    for (const u of all) { const g = wager[u.id]; if (takeStake(store, market, u.id, g.coin, g.stake)) taken.push(u); else break; }
    if (taken.length !== 4) { for (const u of taken) { const g = wager[u.id]; store.add(u.id, g.coin, g.stake); } await i.deferUpdate(); return close('Someone no longer has enough to stake — 2v2 cancelled.'); }
    const d = { id: msg.id, game: 'duel2', title: 'Dice duel (2v2)', teamA, teamB, players: all, coin: aCoin, stake: aStake, wager, store, market, msg, channel: msg.channel, timer: null, score: { A: 0, B: 0 }, round: 1, rolls: {} };
    for (const u of all) duels.set(u.id, d);
    store.data.duelEscrow = { ...(store.data.duelEscrow ?? {}), [d.id]: { wager: all.map((u) => ({ uid: u.id, coin: wager[u.id].coin, stake: wager[u.id].stake })), game: d.title, channelId: msg.channelId ?? msg.channel?.id ?? null } };
    store.dirty = true;
    armTeamTimer(d);
    await i.update({ content: '', components: [], embeds: [teamEmbed(d, '⚔️ 2v2 on!', [`Pot: ${fmtUsd(usd * 4)} · first to ${DICE_WINS}`, '', '**Round 1** — all four type `!roll`', '', teamScoreLine(d)])] });
  }));
  collector.on('end', () => { if (!settled) close('Not everyone accepted in time — 2v2 expired.'); });
}

function armTeamTimer(d) {
  clearTimeout(d.timer);
  d.timer = setTimeout(() => {
    const missing = d.players.filter((u) => d.rolls[u.id] == null);
    const names = missing.map(nameOf).join(', ');
    const aMiss = missing.some((u) => TEAM_OF(d, u.id) === 'A');
    const bMiss = missing.some((u) => TEAM_OF(d, u.id) === 'B');
    const p = (aMiss && bMiss)
      ? drawTeam(d, [`⏰ ${names} didn't roll in time.`], (x) => d.channel.send(x))
      : finishTeam(d, aMiss ? 'B' : 'A', [`⏰ ${names} didn't roll in time and forfeit${missing.length > 1 ? '' : 's'}.`], (x) => d.channel.send(x));
    p.catch((e) => console.error('[duel2] timeout error:', e));
  }, DICE_TURN_MS);
}

function teamRoll(ctx, d) {
  if (d.rolls[ctx.user.id] != null) return ctx.fail(`You already rolled **${d.rolls[ctx.user.id]}** this round — waiting on the others.`);
  const n = randInt(1, 100);
  d.rolls[ctx.user.id] = n;
  armTeamTimer(d);
  const left = d.players.filter((u) => d.rolls[u.id] == null);
  if (left.length) return ctx.reply({ embeds: [teamEmbed(d, `🎲 ${nameOf(ctx.user)} rolled ${n}`, [`Round ${d.round} · waiting on: ${left.map(nameOf).join(', ')}`, '', teamScoreLine(d)])], allowedMentions: { parse: [] } });

  const totalA = d.teamA.reduce((s, u) => s + d.rolls[u.id], 0);
  const totalB = d.teamB.reduce((s, u) => s + d.rolls[u.id], 0);
  const detail = `${teamNames(d.teamA)} **${totalA}** (${d.teamA.map((u) => d.rolls[u.id]).join('+')}) — **${totalB}** (${d.teamB.map((u) => d.rolls[u.id]).join('+')}) ${teamNames(d.teamB)}`;
  d.rolls = {};
  if (totalA === totalB) { armTeamTimer(d); return teamReply(ctx, d, '🎲 Tie!', [detail, `Round ${d.round} replays — all four \`!roll\`.`]); }
  const team = totalA > totalB ? 'A' : 'B';
  d.score[team]++;
  if (d.score[team] >= DICE_WINS) return finishTeam(d, team, [detail], (x) => ctx.message.channel.send(x));
  d.round++;
  armTeamTimer(d);
  return teamReply(ctx, d, `🎲 ${teamNames(team === 'A' ? d.teamA : d.teamB)} win the round`, [detail, `**Round ${d.round}** — all four \`!roll\``]);
}

async function finishTeam(d, team, lines, show) {
  if (d.over) return;
  d.over = true;
  cleanup(d);
  const winners = team === 'A' ? d.teamA : d.teamB;
  const losers = team === 'A' ? d.teamB : d.teamA;
  // Each winner gets their own stake back plus one loser's stake (paired by index) — all in their own coins.
  const wonLines = winners.map((w, idx) => {
    const wg = wagerOf(d, w.id), lg = wagerOf(d, losers[idx].id);
    d.store.add(w.id, wg.coin, wg.stake);
    d.store.add(w.id, lg.coin, lg.stake);
    recordBet({ store: d.store, market: d.market, user: w }, 'duel', wg.coin, wg.stake, wg.stake * 2);
    return `${nameOf(w)} won ${coinAmount(lg.stake, lg.coin)} ${lg.coin.toUpperCase()}`;
  });
  for (const u of losers) { const g = wagerOf(d, u.id); recordBet({ store: d.store, market: d.market, user: u }, 'duel', g.coin, g.stake, 0); }
  const perWin = d.market.usd(wagerOf(d, losers[0].id).coin, wagerOf(d, losers[0].id).stake);
  const embed = teamEmbed(d, `🏆 ${teamNames(winners)} win the 2v2!`, [
    `### +${fmtUsd(perWin)} each`, ...lines, ...wonLines, '', teamScoreLine(d)]);
  const out = await (show ?? ((x) => d.msg.edit(x)))({ content: '', embeds: [embed], components: [], allowedMentions: { parse: [] } });
  await announceRankUps(d.channel ?? d.msg?.channel);
  return out;
}

async function drawTeam(d, lines, show) {
  if (d.over) return;
  d.over = true;
  cleanup(d);
  for (const u of d.players) { const g = wagerOf(d, u.id); d.store.add(u.id, g.coin, g.stake); recordBet({ store: d.store, market: d.market, user: u }, 'duel', g.coin, g.stake, g.stake); }
  const embed = teamEmbed(d, '🤝 2v2: draw', [...lines, '', 'All four stakes were returned.']);
  const out = await (show ?? ((x) => d.msg.edit(x)))({ content: '', embeds: [embed], components: [], allowedMentions: { parse: [] } });
  await announceRankUps(d.channel ?? d.msg?.channel);
  return out;
}

export async function startCoinflipDuel(ctx) {
  const p = await parseChallenge(ctx);
  if (!p) return;
  const side = { h: 'heads', heads: 'heads', t: 'tails', tails: 'tails' }[(p.extras[0] ?? 'heads').toLowerCase()];
  if (!side) return ctx.fail('Pick `heads` or `tails`, e.g. `!cf @user btc $10 tails`.');
  const other = side === 'heads' ? 'tails' : 'heads';
  const r = await challenge(ctx, p, { game: 'cf_duel', title: 'Coinflip duel', rules: `${ctx.user} is **${side}**, you're **${other}** · one flip decides it` });
  if (!r) return;
  const { d, i } = r;
  await i.update({ content: '', components: [], embeds: [duelEmbed(d, '🪙 Coinflip duel', [`${d.a} **${side}** vs ${d.b} **${other}**`, '', 'Flipping...'])] });
  await sleep(1500);
  const result = randInt(0, 1) ? 'heads' : 'tails';
  const winner = result === side ? d.a : d.b;
  return finish(d, winner, [`🪙 It landed on **${result}**.`, `${d.a} ${side} vs ${d.b} ${other}`]);
}

// ───────────────────────────── Rock Paper Scissors duel ─────────────────────────────

const RPS_NEW = { rock: '✊', paper: '✋', scissors: '✌️' }; // the same hands as solo !rps (Dec 10 update)
const RPS_OLD = { rock: '🪨', paper: '📄', scissors: '✂️' };
const BEATS = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
const RPS_PICK_MS = 60_000;

export async function startRpsDuel(ctx) {
  const p = await parseChallenge(ctx);
  if (!p) return;
  const r = await challenge(ctx, p, { game: 'rps_duel', title: 'RPS duel', rules: 'both pick in secret, then reveal · ties replay' });
  if (!r) return;
  const { d, i } = r;
  const live = dec10(); // the new look comes with the Dec 10 update (held until !release all)
  const RPS = live ? RPS_NEW : RPS_OLD;
  let picks = {};
  let round = 1;
  const ties = [];      // earlier rounds that tied: { a, b }
  let shown = null;     // the round on show: { a, b, result: 'a' | 'b' | 'tie' }

  // Same picture as solo RPS: both players' cards, tied rounds on the left, the hand buttons at the bottom.
  const picture = (winner) => !live ? null : renderRpsDuel({
    a: nameOf(d.a), b: nameOf(d.b), ties,
    current: winner === undefined ? (shown?.result === 'tie' ? null : shown) : shown,
    picked: { a: !!picks[d.a.id], b: !!picks[d.b.id] },
    status: winner === undefined ? `Round ${round}` : winner === null ? 'Draw' : `${nameOf(winner)} wins`,
  });
  d.picture = picture;
  d.pictureName = 'rps.png';
  const view = (note) => {
    const embed = duelEmbed(d, '✊ Rock Paper Scissors duel', [
      note,
      `Round ${round} · pick with the buttons (nobody else can see your choice)`,
      `${d.a} ${picks[d.a.id] ? '✅ picked' : '⏳ choosing'} · ${d.b} ${picks[d.b.id] ? '✅ picked' : '⏳ choosing'}`,
    ]);
    const png = picture(undefined);
    if (!png) return { embeds: [embed] };
    embed.setImage('attachment://rps.png');
    return { embeds: [embed], files: [new AttachmentBuilder(png, { name: 'rps.png' })], attachments: [] };
  };
  const rows = [new ActionRowBuilder().addComponents(
    ...Object.entries(RPS).map(([k, e]) => new ButtonBuilder().setCustomId(`rpsd_${k}`).setLabel(k[0].toUpperCase() + k.slice(1)).setEmoji(e).setStyle(ButtonStyle.Primary)),
  )];

  await i.update({ content: '', ...view(null), components: rows });
  d.collector = d.msg.createMessageComponentCollector({ time: RPS_PICK_MS });

  d.collector.on('collect', safeHandler('rps-duel', async (b) => {
    if (b.user.id !== d.a.id && b.user.id !== d.b.id) return b.reply({ content: "You're not in this duel.", flags: MessageFlags.Ephemeral });
    if (d.over) return b.deferUpdate();
    if (picks[b.user.id]) return b.reply({ content: `You already picked ${RPS[picks[b.user.id]]} ${picks[b.user.id]}.`, flags: MessageFlags.Ephemeral });
    picks[b.user.id] = b.customId.slice(5);

    if (!picks[d.a.id] || !picks[d.b.id]) {
      return b.update({ ...view(null), components: rows });
    }
    const pa = picks[d.a.id];
    const pb = picks[d.b.id];
    const reveal = `${d.a} ${RPS[pa]} ${pa} vs ${pb} ${RPS[pb]} ${d.b}`;
    if (pa === pb) {
      ties.push({ a: pa, b: pb });
      shown = { a: pa, b: pb, result: 'tie' };
      picks = {};
      round++;
      d.collector.resetTimer();
      return b.update({ ...view(`Tie! ${reveal}`), components: rows });
    }
    const aWins = BEATS[pa] === pb;
    shown = { a: pa, b: pb, result: aWins ? 'a' : 'b' };
    return finish(d, aWins ? d.a : d.b, [reveal], (x) => b.update(x));
  }));
  d.collector.on('end', (_, reason) => {
    if (reason === 'done' || d.over) return;
    const pickedA = !!picks[d.a.id];
    const pickedB = !!picks[d.b.id];
    shown = null;
    if (pickedA && !pickedB) finish(d, d.a, [`⏰ ${d.b} didn't pick in time and forfeits.`]).catch(() => {});
    else if (pickedB && !pickedA) finish(d, d.b, [`⏰ ${d.a} didn't pick in time and forfeits.`]).catch(() => {});
    else draw(d, ['⏰ Nobody picked in time.']).catch(() => {});
  });
}

// ───────────────────────────── Blackjack duel ─────────────────────────────

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];
const BJ_TURN_MS = 60_000;
const cards = (hand) => hand.map((c) => `\`${c}\``).join(' ');
const label = (hand) => { const v = handValue(hand); return v > 21 ? `${v} · Bust` : hand.length === 2 && v === 21 ? 'Blackjack' : String(v); };

export async function startBlackjackDuel(ctx) {
  const p = await parseChallenge(ctx);
  if (!p) return;
  const r = await challenge(ctx, p, { game: 'bj_duel', title: 'Blackjack duel', rules: 'each plays a hand (Hit/Stand) · closest to 21 wins, bust loses' });
  if (!r) return;
  const { d, i } = r;
  const deck = shuffle(Array.from({ length: 2 }, () => RANKS.flatMap((x) => SUITS.map((s) => x + s))).flat());
  const hands = { [d.a.id]: [deck.pop(), deck.pop()], [d.b.id]: [deck.pop(), deck.pop()] };
  const order = [d.a, d.b];
  let turn = 0;

  // Same table picture as solo blackjack: both hands, a green bar under whoever's turn it is.
  const bubble = (hand) => { const v = handValue(hand); return v > 21 ? `${v} BUST` : hand.length === 2 && v === 21 ? 'BJ' : String(v); };
  const picture = (winner) => renderBjDuel({
    players: order.map((u, k) => ({
      name: nameOf(u), cards: hands[u.id], value: bubble(hands[u.id]),
      active: winner === undefined && turn === k,
      outcome: winner === undefined ? null : winner === null ? 'push' : winner.id === u.id ? 'win' : 'lose',
    })),
    status: winner === undefined ? `${nameOf(order[turn])}'s turn: Hit or Stand` : winner === null ? 'Draw: both stakes returned' : `${nameOf(winner)} wins ${fmtUsd(d.market.usd(d.coin, d.stake))}`,
    outcome: winner === undefined ? null : winner === null ? 'push' : 'win',
  });
  d.picture = picture;
  d.pictureName = 'blackjack.png';
  const view = (note) => duelEmbed(d, '🃏 Blackjack duel', [
    `${d.a}: ${cards(hands[d.a.id])} **${label(hands[d.a.id])}**`,
    `${d.b}: ${cards(hands[d.b.id])} **${label(hands[d.b.id])}**`,
    '',
    note ?? `${order[turn]}, your move: Hit or Stand.`,
  ]);
  const withPicture = (embed) => {
    const png = picture(undefined);
    if (!png) return { embeds: [embed] };
    embed.setImage('attachment://blackjack.png');
    return { embeds: [embed], files: [new AttachmentBuilder(png, { name: 'blackjack.png' })], attachments: [] };
  };
  const rows = () => [new ActionRowBuilder().addComponents(btn('bjd_hit', 'Hit', ButtonStyle.Primary), btn('bjd_stand', 'Stand'))];

  const settle = (show) => {
    const va = handValue(hands[d.a.id]);
    const vb = handValue(hands[d.b.id]);
    const summary = [`${d.a}: ${cards(hands[d.a.id])} **${label(hands[d.a.id])}**`, `${d.b}: ${cards(hands[d.b.id])} **${label(hands[d.b.id])}**`];
    const bustA = va > 21;
    const bustB = vb > 21;
    if ((bustA && bustB) || va === vb) return draw(d, summary, show);
    if (bustA) return finish(d, d.b, summary, show);
    if (bustB) return finish(d, d.a, summary, show);
    return finish(d, va > vb ? d.a : d.b, summary, show);
  };

  // Skip anyone already at 21 or bust, then wait for the next move or settle.
  const advance = (show) => {
    while (turn < 2 && handValue(hands[order[turn].id]) >= 21) turn++;
    if (turn >= 2) return settle(show);
    armTimer();
    return show({ content: '', ...withPicture(view()), components: rows() });
  };
  const armTimer = () => {
    clearTimeout(d.timer);
    d.timer = setTimeout(() => {
      if (d.over) return;
      turn++; // auto-stand
      advance((x) => d.msg.edit(x)).catch((e) => console.error('[bj duel] timeout', e));
    }, BJ_TURN_MS);
  };

  d.collector = d.msg.createMessageComponentCollector({ time: 10 * 60_000 });
  d.collector.on('collect', safeHandler('bj-duel', async (b) => {
    if (d.over) return b.deferUpdate();
    if (b.user.id !== order[turn]?.id) {
      const inDuel = b.user.id === d.a.id || b.user.id === d.b.id;
      return b.reply({ content: inDuel ? `It's ${nameOf(order[turn])}'s turn.` : "You're not in this duel.", flags: MessageFlags.Ephemeral });
    }
    if (b.customId === 'bjd_hit') hands[b.user.id].push(deck.pop());
    else turn++;
    return advance((x) => b.update(x));
  }));
  d.collector.on('end', (_, reason) => {
    if (reason !== 'done' && !d.over) settle((x) => d.msg.edit(x)).catch(() => {});
  });

  return advance((x) => i.update(x));
}

// Shared with other duel games (Connect 4)
export { parseChallenge, challenge, finish, draw, duelEmbed, nameOf };
