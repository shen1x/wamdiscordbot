// Ranked: a rank from your DUEL results only (dice, coinflip, RPS, blackjack and Connect 4 duels, !b4b, and Black Tea with a buy-in).
//
//   Unranked until your first duel, then Bronze 3.
//   Bronze 2 / Bronze 1 come from duel WAGERED ($150k / $300k) or duel WON ($300k / $557k), whichever is higher.
//   Silver 3 and up come from duel WON: the money taken from opponents in duels you won.
//   Between two ranks (e.g. $1m–$1.1m won) you keep the lower one until you reach the next.
//
//   !rank [@user]   rank card with progress to the next rank
//   The leaderboard has a "Ranked" board too.

import { PREFIX as P, OWNER_IDS } from './config.js';
import { COLORS, makeEmbed, fmtUsd, bar, iconEmoji, iconImage, discordTime, scale } from './util.js';
import { AttachmentBuilder } from 'discord.js';
import { renderRanks, clearRanksChart } from './rankschart.js';
import { renderProgress, renderRankUp } from './progresschart.js';

const M = 1_000_000;
// `won` = the duel winnings needed for each rank. Bronze 2/1 can also be reached by `wagered`.
// `reward` = USDT paid at the end of the season for the rank you finish on. Every reward is more than the
// least you'd have to gamble in duels to reach that rank (about 1.25x its requirement).
export const RANKS = [
  { name: 'Bronze 3', emoji: '🥉', color: 0xcd7f32, won: 0, reward: 25_000 },
  { name: 'Bronze 2', emoji: '🥉', color: 0xcd7f32, won: 300_000, wagered: 150_000, reward: 400_000 },
  { name: 'Bronze 1', emoji: '🥉', color: 0xcd7f32, won: 557_000, wagered: 300_000, reward: 750_000 },
  { name: 'Silver 3', emoji: '🥈', color: 0xc0c7d0, won: 1.1 * M, reward: 1.5 * M },
  { name: 'Silver 2', emoji: '🥈', color: 0xc0c7d0, won: 3.1 * M, reward: 4 * M },
  { name: 'Silver 1', emoji: '🥈', color: 0xc0c7d0, won: 5.1 * M, reward: 6.5 * M },
  { name: 'Gold 3', emoji: '🥇', color: 0xf1c40f, won: 8.6 * M, reward: 11 * M },
  { name: 'Gold 2', emoji: '🥇', color: 0xf1c40f, won: 12.1 * M, reward: 15.5 * M },
  { name: 'Gold 1', emoji: '🥇', color: 0xf1c40f, won: 18.1 * M, reward: 23 * M },
  { name: 'Platinum 3', emoji: '💠', color: 0x5ad1c8, won: 28.1 * M, reward: 35 * M },
  { name: 'Platinum 2', emoji: '💠', color: 0x5ad1c8, won: 44.1 * M, reward: 55 * M },
  { name: 'Platinum 1', emoji: '💠', color: 0x5ad1c8, won: 66.1 * M, reward: 82 * M },
  { name: 'Diamond 3', emoji: '💎', color: 0x3b82f6, won: 90.1 * M, reward: 112 * M },
  { name: 'Diamond 2', emoji: '💎', color: 0x3b82f6, won: 131 * M, reward: 164 * M },
  { name: 'Diamond 1', emoji: '💎', color: 0x3b82f6, won: 170 * M, reward: 212 * M },
  // Mythic and above come from TOP_NOW or TOP_NEXT (see below).
];
// The top ranks. TOP_NOW is what this season uses; TOP_NEXT (Mythic 3/2/1, Divine, Infinity, Celestial)
// switches on by itself when the season ends (store.data.released.ranks), after that season's rewards are paid
// on the old ranks. The new ranks are announced with the season results.
const TOP_NOW = [
  { name: 'Mythic', emoji: '🔮', color: 0xa855f7, won: 255 * M, reward: 320 * M },
  { name: 'Divine', emoji: '👑', color: 0xfacc15, won: 400 * M, reward: 500 * M },
  { name: 'Infinity', emoji: '♾️', color: 0xff3d8b, won: 650 * M, reward: 800 * M },
];
const TOP_NEXT = [
  { name: 'Mythic 3', emoji: '🔮', color: 0xf05a28, won: 250 * M, reward: 315 * M },
  { name: 'Mythic 2', emoji: '🔮', color: 0xf05a28, won: 375 * M, reward: 470 * M },
  { name: 'Mythic 1', emoji: '🔮', color: 0xf05a28, won: 575 * M, reward: 720 * M },
  { name: 'Divine', emoji: '👑', color: 0xfacc15, won: 875 * M, reward: 1100 * M },
  { name: 'Infinity', emoji: '♾️', color: 0xff3d8b, won: 1300 * M, reward: 1625 * M, column: 'Divine' }, // shown under Divine on the ranks chart
  { name: 'Celestial', emoji: '🌌', color: 0x9b8cff, won: 2000 * M, reward: 2500 * M },
];
const BASE = RANKS.slice();
let topIsNew = null;
/** Puts the right top ranks into RANKS (old ones until the season that brings the new ranks has started). */
export function syncRanks(store) {
  const next = !!store?.data?.released?.ranks;
  if (next === topIsNew) return;
  topIsNew = next;
  RANKS.splice(0, RANKS.length, ...BASE, ...(next ? TOP_NEXT : TOP_NOW));
  clearRanksChart();
}
syncRanks(null);
/** Every rank name there has ever been (for past-season lookups). */
const findRank = (name) => RANKS.find((t) => t.name === name) ?? [...TOP_NOW, ...TOP_NEXT].find((t) => t.name === name) ?? RANKS[0];
/** "Bronze → Silver → … → Celestial" for help text. */
export const rankLadder = () => [...new Set(RANKS.map((r) => r.name.split(' ')[0]))].join(' → ');

export const UNRANKED = { name: 'Unranked', emoji: '⚪', color: 0x6b7280 };

/** Index into RANKS (or -1 for unranked). */
export function rankIndex(r) {
  if (!r?.matches) return -1;
  let i = 0;
  RANKS.forEach((t, k) => {
    if (r.won >= t.won || (t.wagered != null && r.wagered >= t.wagered)) i = Math.max(i, k);
  });
  return i;
}
export const rankOf = (r) => (rankIndex(r) < 0 ? UNRANKED : RANKS[rankIndex(r)]);

// Custom rank icons: put assets/icons/rank_<name>.png (e.g. rank_bronze3.png, rank_silver1.png, rank_mythic1.png)
// and the bot uploads it as an emoji on start. Ranks without one use their regular emoji.
const iconKey = (rank) => `rank_${rank.name.toLowerCase().replace(/\s+/g, '')}`;
export const rankEmoji = (rank) => iconEmoji(iconKey(rank), rank.emoji);
export const rankImage = (rank) => iconImage(iconKey(rank));
export const rankLabel = (r) => `${rankEmoji(rankOf(r))} ${rankOf(r).name}`;

// Rank-ups waiting to be announced by the duel that caused them.
const pending = [];

/** Called from recordBet for every duel result. */
export function recordRanked(store, market, uid, coin, bet, payout, game = 'duel') {
  syncRanks(store);
  const u = store.user(uid);
  const r = (u.ranked ??= { matches: 0, wins: 0, losses: 0, wagered: 0, won: 0 });
  const before = rankIndex(r);
  r.matches++;
  r.wagered += market.usd(coin, bet);
  const g = ((r.games ??= {})[game] ??= { w: 0, l: 0, d: 0 });
  if (payout > bet) {
    const profit = market.usd(coin, payout - bet);
    r.wins++; r.won += profit; g.w++;
    r.streak = Math.max(0, r.streak ?? 0) + 1;
    r.bestStreak = Math.max(r.bestStreak ?? 0, r.streak);
    r.biggestWin = Math.max(r.biggestWin ?? 0, profit);
  } else if (payout < bet) {
    r.losses++; g.l++;
    r.streak = Math.min(0, r.streak ?? 0) - 1;
    r.lost = (r.lost ?? 0) + market.usd(coin, bet - payout);
  } else g.d++;
  store.dirty = true;
  const after = rankIndex(r);
  if (after > before) pending.push({ uid, rank: RANKS[after], first: before < 0 });
}

/** Posts any rank-ups from the duel that just finished, as a rank-up picture. */
let lastRankedChannel = null;
export async function announceRankUps(channel) {
  if (channel?.send) lastRankedChannel = channel;
  const list = pending.splice(0);
  if (!channel?.send || !list.length) return;
  for (const x of list) {
    const text = x.first
      ? `<@${x.uid}> played their first duel and is now ranked ${rankEmoji(x.rank)} **${x.rank.name}**!`
      : `<@${x.uid}> ranked up to ${rankEmoji(x.rank)} **${x.rank.name}**!`;
    let name = 'player';
    try { const u = await channel.client?.users?.fetch(x.uid); name = u?.globalName ?? u?.username ?? name; } catch {}
    const png = await renderRankUp(x.rank, name, x.first).catch(() => null);
    await channel.send(png
      ? { content: `<@${x.uid}>`, embeds: [makeEmbed({ color: x.rank.color, description: text }).setImage('attachment://rankup.png')], files: [new AttachmentBuilder(png, { name: 'rankup.png' })], allowedMentions: { users: [x.uid] } }
      : { embeds: [makeEmbed({ color: x.rank.color, thumbnail: rankImage(x.rank) ?? undefined, description: text })], allowedMentions: { users: [x.uid] } },
    ).catch(() => {});
  }
}

/** What's needed for the next rank, as text + a 0–1 progress value. */
function nextStep(r) {
  const i = rankIndex(r);
  const next = RANKS[i + 1];
  if (!next) return { text: 'Top rank reached.', progress: 1 };
  const cur = i < 0 ? { won: 0, wagered: 0 } : RANKS[i];
  const byWon = Math.max(0, next.won - (r?.won ?? 0));
  const wonProgress = (r.won - cur.won) / Math.max(1, next.won - cur.won);
  if (next.wagered != null) {
    const byWag = Math.max(0, next.wagered - (r?.wagered ?? 0));
    const wagProgress = (r.wagered - (cur.wagered ?? 0)) / Math.max(1, next.wagered - (cur.wagered ?? 0));
    return { text: `${fmtUsd(byWag)} more wagered **or** ${fmtUsd(byWon)} more won in duels`, progress: Math.max(wonProgress, wagProgress) };
  }
  return { text: `${fmtUsd(byWon)} more won in duels`, progress: wonProgress };
}


// ───────────────────────────── Seasons ─────────────────────────────
// A season lasts SEASON_DAYS. When it ends, everyone ranked gets their rank's reward in USDT,
// their ranked stats are saved to their season history and reset, and a new season starts.
export const SEASON_DAYS = 14;
/** Season 10 is called "Season X". */
export const seasonName = (n) => `Season ${n === 10 ? 'X' : n}`;
const DAY_MS = 24 * 60 * 60 * 1000;
const short = (usd) => (usd >= 1e6 ? `$${+(usd / 1e6).toFixed(2)}m` : `$${Math.round(usd / 1000)}k`);

export function season(store) {
  syncRanks(store);
  if (!store.data.season) {
    const now = Date.now();
    store.data.season = { n: 1, start: now, end: now + SEASON_DAYS * DAY_MS };
    store.dirty = true;
  }
  // Keep the current season at SEASON_DAYS long (e.g. after the length was changed).
  const se = store.data.season;
  if (se.end - se.start !== SEASON_DAYS * DAY_MS) { se.end = se.start + SEASON_DAYS * DAY_MS; store.dirty = true; }
  return se;
}
export const seasonReward = (r) => (r?.matches ? RANKS[rankIndex(r)].reward : 0);

const NEW_RANKS_TEXT = '**Mythic is now 3 ranks** and there is a new top rank, **Celestial**: Diamond 1 → Mythic 3 **$250M** → Mythic 2 **$375M** → Mythic 1 **$575M** → Divine **$875M** → Infinity **$1.3B** → Celestial **$2B** duel winnings.';

/** Pays everyone their season reward, resets ranked stats and starts the next season. */
// Seasons whose rewards are paid on the old top ranks (Mythic, Divine, Infinity before the Dec 10 rank change),
// even if the new ranks were released during that season. Season 1: the owner asked for the old ranks.
const OLD_RANK_SEASONS = new Set([1]);
export async function endSeason({ store, client }) {
  const se = season(store);
  const oldRanks = OLD_RANK_SEASONS.has(se.n);
  if (oldRanks) RANKS.splice(0, RANKS.length, ...BASE, ...TOP_NOW); // pay on the old ladder (restored below)
  const results = [];
  for (const [uid, u] of Object.entries(store.data.users)) {
    const r = u?.ranked;
    if (!r?.matches) continue;
    const rank = RANKS[rankIndex(r)];
    const units = Math.round(rank.reward * scale('USDT'));
    store.add(uid, 'USDT', units);
    (u.seasons ??= []).push({ season: se.n, rank: rank.name, reward: rank.reward, won: r.won, wagered: r.wagered, matches: r.matches });
    delete u.ranked;
    results.push({ uid, rank, won: r.won });
  }
  results.sort((a, b) => RANKS.indexOf(b.rank) - RANKS.indexOf(a.rank) || b.won - a.won);
  if (oldRanks) { topIsNew = null; syncRanks(store); } // back to the live ranks for the new season
  const ended = se.n;
  const now = Date.now();
  store.data.season = { n: ended + 1, start: now, end: now + SEASON_DAYS * DAY_MS, channelId: se.channelId };
  store.dirty = true;
  // The new ranks start with the new season (rewards above were paid on the old ones).
  const newRanks = !store.data.released?.ranks;
  if (newRanks) { (store.data.released ??= {}).ranks = now; syncRanks(store); }
  const total = results.reduce((t, x) => t + x.rank.reward, 0);
  console.log(`[season] ${seasonName(ended)} ended: paid ${results.length} player(s) $${total.toLocaleString('en-US')} USDT.`);

  // DM everyone their reward.
  for (const x of results) {
    try {
      const user = await client?.users?.fetch(x.uid);
      await user?.send({
        embeds: [makeEmbed({
          title: `${seasonName(ended)} is over`, color: x.rank.color, thumbnail: rankImage(x.rank) ?? undefined,
          description: `You finished **${x.rank.name}** and got **${fmtUsd(x.rank.reward)} USDT**.
${seasonName(ended + 1)} has started and everyone's rank is reset. Duel to climb again!${newRanks ? `\n\n**New ranks this season:** ${NEW_RANKS_TEXT}` : ''}`,
        })],
      });
    } catch {}
  }
  // Post the results where ranked duels were last played.
  const channel = (se.channelId && (await client?.channels?.fetch(se.channelId).catch(() => null))) || null;
  if (channel?.send) {
    const lines = results.slice(0, 15).map((x, k) => `**${k + 1}.** <@${x.uid}> · ${rankEmoji(x.rank)} ${x.rank.name} · **${short(x.rank.reward)}**`);
    await channel.send({
      embeds: [makeEmbed({
        title: `🏁 ${seasonName(ended)} is over`, color: 0x6d3ae0,
        description: [
          results.length ? `Paid **${fmtUsd(total)} USDT** to ${results.length} player${results.length === 1 ? '' : 's'}.` : 'Nobody was ranked this season.',
          ...lines, results.length > 15 ? `…and ${results.length - 15} more` : null,
          '', `**${seasonName(ended + 1)}** starts now and ends ${discordTime(store.data.season.end, 'R')}. Everyone is unranked again. \`${P}rank season\` for rewards.`,
        ].filter((l) => l != null).join('\n'),
      })],
      allowedMentions: { parse: [] },
    }).catch(() => {});
    // Announce the new ranks with the ranks picture.
    if (newRanks) {
      const png = await renderRanks(RANKS, RULES).catch(() => null);
      await channel.send({
        embeds: [makeEmbed({
          title: `🆕 New ranks for ${seasonName(ended + 1)}`, color: 0x9b8cff,
          description: `${NEW_RANKS_TEXT}\n\nSee them anytime with \`${P}ranks\` · what's new: \`${P}updates\``,
        }).setImage(png ? 'attachment://ranks.png' : null)],
        files: png ? [new AttachmentBuilder(png, { name: 'ranks.png' })] : [],
      }).catch(() => {});
    }
  }
  return { ended, results, total };
}

/** One-time fix (Dec 10): Season 1 was ended on the new ranks and then Season 2 was ended by mistake.
 *  Puts the bot back on Season 2 (keeping its current start/end), and pays every Season 1 player their Season 1
 *  reward again, worked out on the OLD ranks, in USDT (on top of what they already got). DMs are not sent. */
const SEASON_FIX_ID = 'season-fix-2026-12-10';
export function fixSeasonOnce(store) {
  if (store.data.seasonFixId === SEASON_FIX_ID) return;
  store.data.seasonFixId = SEASON_FIX_ID;
  const se = season(store);
  if (se.n > 2) se.n = 2;
  RANKS.splice(0, RANKS.length, ...BASE, ...TOP_NOW); // old ladder for the repay
  let paid = 0, total = 0;
  for (const [uid, u] of Object.entries(store.data.users ?? {})) {
    u.seasons = (u.seasons ?? []).filter((s) => s.season !== 2 || s.matches); // nothing real was played in Season 2
    const s1 = u.seasons.find((s) => s.season === 1);
    if (!s1 || s1.repaidOld != null) continue;
    const rank = RANKS[rankIndex({ won: s1.won, wagered: s1.wagered, matches: s1.matches })];
    store.add(uid, 'USDT', Math.round(rank.reward * scale('USDT')));
    s1.repaidOld = rank.reward;
    s1.repaidRank = rank.name;
    paid++; total += rank.reward;
  }
  topIsNew = null; syncRanks(store); // back to the live ranks
  store.dirty = true;
  console.log(`[season fix] back on ${seasonName(se.n)}; repaid Season 1 on the old ranks: ${paid} players, $${total.toLocaleString('en-US')} USDT.`);
}

/** Called every minute: remembers where ranked is played and ends the season when it's time. */
export async function checkSeason({ store, client }) {
  const se = season(store);
  if (lastRankedChannel?.id && se.channelId !== lastRankedChannel.id) { se.channelId = lastRankedChannel.id; store.dirty = true; }
  if (Date.now() >= se.end) await endSeason({ store, client });
}

async function seasonView(ctx) {
  const se = season(ctx.store);
  const sub = ctx.args[1]?.toLowerCase();
  if (sub === 'end') {
    if (!OWNER_IDS.has(ctx.user.id)) return ctx.fail('Only bot owners can end the season.');
    if (ctx.args[2]?.toLowerCase() !== 'confirm') {
      return ctx.fail(`This pays everyone their ${seasonName(se.n)} reward and resets every rank. Type \`${P}rank season end confirm\` to do it.`);
    }
    const { ended, results, total } = await endSeason({ store: ctx.store, client: ctx.client });
    return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: `${seasonName(ended)} ended`, color: COLORS.win, description: `Paid ${fmtUsd(total)} USDT to ${results.length} player${results.length === 1 ? '' : 's'}. ${seasonName(ended + 1)} has started.` })] });
  }
  const r = ctx.store.peek(ctx.user.id)?.ranked;
  const mine = r?.matches ? RANKS[rankIndex(r)] : null;
  return ctx.reply({
    embeds: [makeEmbed({
      user: ctx.user, title: `Ranked · ${seasonName(se.n)}`, color: 0x6d3ae0,
      description: [
        `Ends ${discordTime(se.end, 'R')} (${discordTime(se.end, 'f')}). When it ends, you get the **USDT reward for the rank you're on**, then every rank resets.`,
        mine ? `You're ${rankEmoji(mine)} **${mine.name}** · reward right now: **${fmtUsd(mine.reward)}**` : `You're unranked. One duel gets you ${rankEmoji(RANKS[0])} Bronze 3 and a ${short(RANKS[0].reward)} reward.`,
        '',
        '**Rewards**',
        ...[...RANKS].reverse().map((t) => `${rankEmoji(t)} ${t.name} · **${short(t.reward)}**`),
        '',
        `-# Every reward is more than the least you'd need to gamble in duels to reach that rank.${OWNER_IDS.has(ctx.user.id) ? ` Owners: \`${P}rank season end\` ends it early.` : ''}`,
      ].join('\n'),
    })],
    allowedMentions: { parse: [] },
  });
}

// !ranked games: which games count toward your rank.
export const RANKED_GAMES = [
  { emoji: '🎲', name: 'Dice duel', how: '!dice @user <coin> <amount>', what: 'take turns with !roll (1-100); higher roll wins the round, first to 3 rounds takes the pot' },
  { emoji: '🪙', name: 'Coinflip duel', how: '!cf @user <coin> <amount> [side]', what: 'one flip, pick heads or tails' },
  { emoji: '✊', name: 'Rock paper scissors duel', how: '!rps @user <coin> <amount>', what: 'both pick in secret' },
  { emoji: '🃏', name: 'Blackjack duel', how: '!bj @user <coin> <amount>', what: 'take turns, closest to 21 wins' },
  { emoji: '🔴', name: 'Connect 4 duel', how: '!c4 @user <coin> <amount>', what: 'first to connect four wins' },
  { emoji: '🍵', name: 'Black Tea (with a buy-in)', how: '!bl <coin> <amount>', what: 'word race for 2+ players; everyone pays the buy-in, last one standing takes the pot (free games don\'t count)' },
  { emoji: '⚔️', name: 'B4B', how: '!b4b @user [coin]', what: 'bet for bet: take turns adding coins to the pot, whoever puts in more takes it all' },
];
function rankedGamesView(ctx) {
  return ctx.reply({
    embeds: [makeEmbed({
      user: ctx.user, title: 'Ranked games', color: 0x6d3ae0,
      description: [
        'Only **games against other players** count toward your rank. Win money from your opponents to climb.',
        '',
        ...RANKED_GAMES.map((g) => `${g.emoji} **${g.name}** · \`${g.how}\`\n-# ${g.what}`),
        '',
        "❌ **Don't count:** solo games against the bot (crash, mines, slots, roulette, solo blackjack, Connect 4 vs the bot and the rest).",
        `See your rank with \`${P}rank\`, all ranks with \`${P}ranks\`, and season rewards with \`${P}rank season\`.`,
      ].join('\n'),
    })],
  });
}

export const rankCommand = {
  name: 'rank', aliases: ['ranked', 'elo'], category: 'games',
  usage: 'rank [@user|userID]  ·  rank season  ·  ranked games', get description() { return `Your duel rank (${rankLadder().split(' → ').at(0)} → ${rankLadder().split(' → ').at(-1)}), progress to the next, and season rewards`; },
  get details() { return [
    'Ranks come from **duels only** (dice, coinflip, RPS, blackjack, Connect 4 duels, `!b4b` and paid Black Tea). Your first duel makes you **Bronze 3**.',
    'Bronze 2 / 1: **$150k / $300k wagered** in duels, or **$300k / $557k won**. From Silver up, rank goes by duel **won** (what you took from opponents):',
    RANKS.slice(3).map((t) => `${rankEmoji(t)} ${t.name} · ${fmtUsd(t.won).replace(/\.00$/, '')}`).join('\n'),
    `See the top ranked players with \`${P}lb ranked\`.`,
  ].join('\n'); },
  async run(ctx) {
    if (ctx.args[0]?.toLowerCase() === 'season') return seasonView(ctx);
    if (['games', 'game', 'modes'].includes(ctx.args[0]?.toLowerCase())) return rankedGamesView(ctx);
    const target = ctx.args[0] ? await ctx.resolveUser(ctx.args[0]) : ctx.user;
    if (!target) return ctx.fail("I couldn't find that user.");
    const r = ctx.store.peek(target.id)?.ranked;
    const rank = rankOf(r);
    if (!r?.matches) {
      return ctx.reply({
        embeds: [makeEmbed({
          user: target, color: UNRANKED.color, title: `${UNRANKED.emoji} Unranked`,
          description: `${target.id === ctx.user.id ? "You haven't" : `${target} hasn't`} played a duel yet. One duel gets you ranked ${rankEmoji(RANKS[0])} **Bronze 3**.\nChallenge someone: \`${P}dice @user usdt 10\`, \`${P}cf @user\`, \`${P}b4b @user\`…`,
        })],
        allowedMentions: { parse: [] },
      });
    }
    const step = nextStep(r);
    const next = RANKS[rankIndex(r) + 1];
    return ctx.reply({
      embeds: [makeEmbed({
        // Custom icons don't show in titles, so a rank with its own icon shows it big in the corner instead.
        user: target, color: rank.color, title: rankImage(rank) ? rank.name : `${rank.emoji} ${rank.name}`,
        thumbnail: rankImage(rank) ?? undefined,
        description: [
          next ? `Next: ${rankEmoji(next)} **${next.name}** · ${step.text}` : '**Top rank reached.**',
          next ? `\`${bar(Math.max(0, Math.min(1, step.progress)), 14)}\` ${Math.floor(Math.max(0, Math.min(1, step.progress)) * 100)}%` : null,
          '',
          `**Duels** ${r.matches} · **W/L** ${r.wins}/${r.losses}`,
          `**Wagered** ${fmtUsd(r.wagered)} · **Won** ${fmtUsd(r.won)}`,
          `**${seasonName(season(ctx.store).n)} reward** ${fmtUsd(rank.reward)} USDT · ends ${discordTime(season(ctx.store).end, 'R')} (\`${P}rank season\`)`,
        ].filter((l) => l != null).join('\n'),
      })],
      allowedMentions: { parse: [] },
    });
  },
};

// How to climb, shown on the !ranks picture (**bold** = highlighted) and in the message under it.
const RULES = [
  '**Win duels** to climb: dice, coinflip, RPS, blackjack, Connect 4, !b4b and paid Black Tea.',
  'Your **first duel** makes you Bronze III. Bronze II and I also unlock by **duel wagered**.',
  'From Silver up, your rank is the **money you\'ve won** from opponents in duels.',
  `Check yours with **${P}rank** · see the top players with **${P}lb ranked**.`,
];

export const ranksCommand = {
  name: 'ranks', aliases: ['tiers', 'ranklist'], category: 'games',
  usage: 'ranks', description: 'All duel ranks and how to get them',
  async run(ctx) {
    const png = await renderRanks(RANKS, RULES);
    const e = makeEmbed({
      title: '🎖️ Ranks',
      color: 0x6d3ae0,
      description: [
        ...RULES.map((l) => `• ${l}`),
        '',
        `**Bronze** III first duel · II ${fmtUsd(RANKS[1].won).replace(/\.00$/, '')} won or ${fmtUsd(RANKS[1].wagered).replace(/\.00$/, '')} wagered · I ${fmtUsd(RANKS[2].won).replace(/\.00$/, '')} won or ${fmtUsd(RANKS[2].wagered).replace(/\.00$/, '')} wagered`,
      ].join('\n'),
    });
    if (!png) { // no picture support: list every rank as text
      e.addFields({ name: 'All ranks', value: RANKS.map((t) => `${rankEmoji(t)} ${t.name} · ${t.won ? `${fmtUsd(t.won).replace(/\.00$/, '')} won` : 'first duel'}`).join('\n') });
      return ctx.reply({ embeds: [e] });
    }
    e.setImage('attachment://ranks.png');
    return ctx.reply({ embeds: [e], files: [new AttachmentBuilder(png, { name: 'ranks.png' })] });
  },
};

const shortUsd = (usd) => (usd >= 1e9 ? `$${+(usd / 1e9).toFixed(2)}B` : usd >= 1e6 ? `$${+(usd / 1e6).toFixed(1)}M` : usd >= 1000 ? `$${+(usd / 1000).toFixed(1)}K` : `$${Math.round(usd)}`);

export const progressCommand = {
  name: 'progress', aliases: ['rankprogress', 'rp'], category: 'games',
  usage: 'progress [@user|userID]', description: 'Picture of your rank and how close you are to the next one',
  async run(ctx) {
    const target = ctx.args[0] ? await ctx.resolveUser(ctx.args[0]) : ctx.user;
    if (!target) return ctx.fail("I couldn't find that user.");
    const r = ctx.store.peek(target.id)?.ranked;
    const ranked = !!r?.matches;
    const i = ranked ? rankIndex(r) : -1;
    const rank = ranked ? RANKS[i] : null;
    const next = RANKS[i + 1] ?? null;
    let progress = 0, need, spot = null, of = 0;
    if (!ranked) need = 'Play your first duel to get ranked Bronze III';
    else if (!next) {
      // Top rank: place among every player at the top rank, by duel money won.
      progress = 1;
      const top = Object.entries(ctx.store.data?.users ?? {})
        .filter(([, u]) => u?.ranked?.matches && rankIndex(u.ranked) === RANKS.length - 1)
        .sort((a, b) => b[1].ranked.won - a[1].ranked.won);
      let k = top.findIndex(([id]) => id === target.id);
      if (k < 0) { top.push([target.id, { ranked: r }]); k = top.length - 1; }
      spot = k + 1; of = top.length;
      need = k === 0 ? `The #1 ${RANKS[RANKS.length - 1].name} player` : `${shortUsd(top[k - 1][1].ranked.won - r.won + 1)} more won in duels to pass #${k}`;
    }
    else {
      progress = Math.max(0, Math.min(1, nextStep(r).progress));
      const byWon = Math.max(0, next.won - r.won);
      need = next.wagered != null
        ? `${shortUsd(Math.max(0, next.wagered - r.wagered))} more wagered or ${shortUsd(byWon)} more won in duels`
        : `${shortUsd(byWon)} more won in duels to rank up`;
    }
    const png = await renderProgress({
      rank, next, progress, need, spot, of,
      left: [String(r?.wins ?? 0), 'Duel wins'],
      right: [shortUsd(r?.won ?? 0), 'Money won'],
      player: target.globalName ?? target.username ?? 'player',
    });
    const pct = Math.floor(progress * 100);
    const line = ranked
      ? `${rankEmoji(rank)} **${rank.name}** · ${next ? `${pct}% to ${rankEmoji(next)} **${next.name}** · ${need}` : `**#${spot}** of ${of} · ${need}`}`
      : `${UNRANKED.emoji} **Unranked** · ${need}`;
    if (!png) return ctx.reply({ embeds: [makeEmbed({ user: target, color: (rank ?? UNRANKED).color, description: line })], allowedMentions: { parse: [] } });
    return ctx.reply({
      embeds: [makeEmbed({ user: target, color: (rank ?? UNRANKED).color, description: line }).setImage('attachment://progress.png')],
      files: [new AttachmentBuilder(png, { name: 'progress.png' })],
      allowedMentions: { parse: [] },
    });
  },
};

// ───────────────────────────── !stats ─────────────────────────────
const GAME_NAMES = { duel: '🎲 Dice', cf_duel: '🪙 Coinflip', rps_duel: '✊ RPS', bj_duel: '🃏 Blackjack', c4_duel: '🔴 Connect 4', b4b_duel: '⚔️ B4B', blacktea: '🍵 Black Tea' };

export const statsCommand = {
  name: 'stats', aliases: ['duelstats', 'rankstats', 'record'], category: 'games',
  usage: 'stats [@user|userID]', description: 'Ranked stats: rank, wins, losses, win rate, streaks and more',
  async run(ctx) {
    const target = ctx.args[0] ? await ctx.resolveUser(ctx.args[0]) : ctx.user;
    if (!target) return ctx.fail("I couldn't find that user.");
    const u = ctx.store.peek(target.id);
    const r = u?.ranked;
    const se = season(ctx.store);
    const past = (u?.seasons ?? []).slice(-3).reverse();
    const pastLine = past.length ? past.map((x) => `${seasonName(x.season)} · ${rankEmoji(findRank(x.rank))} ${x.rank} · ${short(x.reward)}`).join('\n') : null;
    if (!r?.matches) {
      return ctx.reply({
        embeds: [makeEmbed({
          user: target, title: `Ranked stats · ${seasonName(se.n)}`, color: UNRANKED.color,
          description: `${UNRANKED.emoji} **Unranked** · no duels this season yet.\nOne duel gets you ${rankEmoji(RANKS[0])} **Bronze 3**.${pastLine ? `\n\n**Past seasons**\n${pastLine}` : ''}`,
        })],
        allowedMentions: { parse: [] },
      });
    }
    const rank = RANKS[rankIndex(r)];
    const next = RANKS[rankIndex(r) + 1];
    const draws = Math.max(0, r.matches - r.wins - r.losses);
    const rate = r.wins + r.losses ? Math.round((r.wins / (r.wins + r.losses)) * 100) : 0;
    const streak = r.streak ?? 0;
    const streakText = streak > 0 ? `🔥 ${streak} win${streak === 1 ? '' : 's'}` : streak < 0 ? `🧊 ${-streak} loss${streak === -1 ? '' : 'es'}` : '—';
    const step = nextStep(r);
    const games = Object.entries(r.games ?? {}).sort((a, b) => (b[1].w + b[1].l + b[1].d) - (a[1].w + a[1].l + a[1].d))
      .map(([g, x]) => `${GAME_NAMES[g] ?? g} · **${x.w}**W ${x.l}L${x.d ? ` ${x.d}D` : ''}`);
    const e = makeEmbed({
      user: target, title: `Ranked stats · ${seasonName(se.n)}`, color: rank.color, thumbnail: rankImage(rank) ?? undefined,
      description: [
        `${rankEmoji(rank)} **${rank.name}**${next ? ` · ${Math.floor(Math.max(0, Math.min(1, step.progress)) * 100)}% to ${rankEmoji(next)} ${next.name}` : ' · top rank'}`,
        next ? `\`${bar(Math.max(0, Math.min(1, step.progress)), 14)}\`` : null,
      ].filter((l) => l != null).join('\n'),
    }).addFields(
      { name: 'Record', value: `**${r.wins}**W · **${r.losses}**L${draws ? ` · ${draws}D` : ''}`, inline: true },
      { name: 'Win rate', value: `**${rate}%**`, inline: true },
      { name: 'Duels', value: `**${r.matches}**`, inline: true },
      { name: 'Money won', value: fmtUsd(r.won), inline: true },
      { name: 'Money lost', value: fmtUsd(r.lost ?? 0), inline: true },
      { name: 'Wagered', value: fmtUsd(r.wagered), inline: true },
      { name: 'Streak', value: streakText, inline: true },
      { name: 'Best streak', value: r.bestStreak ? `${r.bestStreak} win${r.bestStreak === 1 ? '' : 's'}` : '—', inline: true },
      { name: 'Biggest win', value: r.biggestWin ? fmtUsd(r.biggestWin) : '—', inline: true },
      ...(games.length ? [{ name: 'By game', value: games.join('\n') }] : []),
      { name: 'Season reward', value: `${fmtUsd(rank.reward)} USDT · ends ${discordTime(se.end, 'R')}` },
      ...(pastLine ? [{ name: 'Past seasons', value: pastLine }] : []),
    );
    return ctx.reply({ embeds: [e], allowedMentions: { parse: [] } });
  },
};
