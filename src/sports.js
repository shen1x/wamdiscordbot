// Sports betting on real games, using ESPN's free public scoreboard feed (no API key).
// Moneyline / spread / total at the listed DraftKings odds. Bets close at kickoff and are
// settled automatically from final scores.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, StringSelectMenuBuilder,
  TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { COINS, GAME_COINS, COIN_EXEMPT_IDS } from './config.js';
import {
  COLORS, makeEmbed, fmtAmount, fmtUsd, coinAmount, coinAmountSigned, coinImage, parseAmount, resolveCoin,
  discordTime, safeHandler, downDot, iconEmojiData,
} from './util.js';
import { recordBet } from './history.js';
import { topUpFromVault } from './usernames.js';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';
export const LEAGUES = {
  nfl: { name: 'NFL', path: 'football/nfl', icon: '🏈' },
  nba: { name: 'NBA', path: 'basketball/nba', icon: '🏀' },
  nhl: { name: 'NHL', path: 'hockey/nhl', icon: '🏒' },
  mlb: { name: 'MLB', path: 'baseball/mlb', icon: '⚾' },
  ncaaf: { name: 'College Football', path: 'football/college-football', icon: '🏈' },
  ncaab: { name: 'College Basketball', path: 'basketball/mens-college-basketball', icon: '🏀' },
  wnba: { name: 'WNBA', path: 'basketball/wnba', icon: '🏀' },
  epl: { name: 'Premier League', path: 'soccer/eng.1', icon: '⚽', draws: true },
  laliga: { name: 'La Liga', path: 'soccer/esp.1', icon: '⚽', draws: true },
  ucl: { name: 'Champions League', path: 'soccer/uefa.champions', icon: '⚽', draws: true },
  mls: { name: 'MLS', path: 'soccer/usa.1', icon: '⚽', draws: true },
};
const LEAGUE_ALIASES = { football: 'nfl', basketball: 'nba', hockey: 'nhl', baseball: 'mlb', cfb: 'ncaaf', cbb: 'ncaab', soccer: 'epl', premier: 'epl', pl: 'epl', champions: 'ucl' };
const resolveLeague = (t) => { const k = (t ?? '').toLowerCase(); return LEAGUES[k] ? k : LEAGUE_ALIASES[k] ?? null; };

// ───────────────────────────── Data feed ─────────────────────────────

const cache = new Map(); // url -> { at, data }
async function getJSON(url, maxAgeMs = 30_000) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.data;
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`ESPN answered ${res.status}`);
  const data = await res.json();
  cache.set(url, { at: Date.now(), data });
  return data;
}

const etDate = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + offsetDays * 86_400_000)).replace(/-/g, '');

/** American odds ("+300", "-378", "EVEN", 240) → decimal multiplier (4.00, 1.26, 2.00, 3.40). */
export function toDecimal(american) {
  if (american == null) return null;
  const s = String(american).trim().toUpperCase();
  if (s === 'EVEN' || s === 'EV') return 2;
  const n = Number(s.replace('+', ''));
  if (!Number.isFinite(n) || n === 0) return null;
  const d = n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n);
  return Math.round(d * 100) / 100;
}
const lineNum = (s) => { const n = Number(String(s ?? '').replace(/^[ou]/i, '')); return Number.isFinite(n) ? n : null; };
const pick = (side) => side?.current ?? side?.close ?? side?.open ?? null;

function parseTeam(c) {
  return {
    id: c.id ?? c.team?.id,
    abbr: c.team?.abbreviation ?? '???',
    name: c.team?.displayName ?? c.team?.name ?? 'Team',
    score: c.score != null && c.score !== '' ? Number(typeof c.score === 'object' ? c.score.value ?? c.score.displayValue : c.score) : null,
    winner: c.winner === true,
    record: c.records?.[0]?.summary ?? null,
    leaders: (c.leaders ?? []).slice(0, 3).map((cat) => {
      const top = cat.leaders?.[0];
      return top ? `${cat.abbreviation ?? cat.shortDisplayName ?? cat.name}: ${top.athlete?.shortName ?? top.athlete?.displayName ?? '?'} ${top.displayValue}` : null;
    }).filter(Boolean),
  };
}

/** Normalises one ESPN event into what the bot needs. */
export function parseEvent(ev, league) {
  const comp = ev.competitions?.[0] ?? {};
  const cs = comp.competitors ?? [];
  const home = parseTeam(cs.find((c) => c.homeAway === 'home') ?? cs[0] ?? {});
  const away = parseTeam(cs.find((c) => c.homeAway === 'away') ?? cs[1] ?? {});
  const st = comp.status?.type ?? ev.status?.type ?? {};
  const o = comp.odds?.[0];
  let markets = [];
  if (o) {
    const ml = o.moneyline ?? {};
    const sp = o.pointSpread ?? {};
    const tot = o.total ?? {};
    const add = (key, label, american, line = null) => {
      const price = toDecimal(american);
      if (price && price > 1.01) markets.push({ key, label, american: String(american), price, line });
    };
    add('ml_away', `${away.abbr} to win`, pick(ml.away)?.odds ?? o.awayTeamOdds?.moneyLine);
    add('ml_home', `${home.abbr} to win`, pick(ml.home)?.odds ?? o.homeTeamOdds?.moneyLine);
    if (LEAGUES[league]?.draws) add('ml_draw', 'Draw', pick(ml.draw)?.odds ?? o.drawOdds?.moneyLine);
    const spA = pick(sp.away); const spH = pick(sp.home);
    if (lineNum(spA?.line) != null) add('sp_away', `${away.abbr} ${spA.line}`, spA.odds, lineNum(spA.line));
    if (lineNum(spH?.line) != null) add('sp_home', `${home.abbr} ${spH.line}`, spH.odds, lineNum(spH.line));
    const tO = pick(tot.over); const tU = pick(tot.under);
    const totLine = lineNum(tO?.line) ?? o.overUnder;
    if (totLine != null) {
      add('tot_over', `Over ${totLine}`, tO?.odds ?? -110, totLine);
      add('tot_under', `Under ${totLine}`, tU?.odds ?? -110, totLine);
    }
  }
  return {
    id: String(ev.id),
    league,
    name: ev.name ?? `${away.name} at ${home.name}`,
    short: ev.shortName ?? `${away.abbr} @ ${home.abbr}`,
    date: new Date(ev.date ?? comp.date).getTime(),
    state: st.state ?? 'pre', // pre | in | post
    completed: st.completed === true,
    statusName: st.name ?? '',
    detail: st.shortDetail ?? st.detail ?? st.description ?? '',
    home, away, markets,
    provider: o?.provider?.displayName ?? o?.provider?.name ?? null,
  };
}

export async function leagueGames(league) {
  // ESPN rejects date ranges, so fetch each day (yesterday → 3 days ahead) and merge.
  const base = `${ESPN}/${LEAGUES[league].path}/scoreboard`;
  const days = [-1, 0, 1, 2, 3].map((d) => etDate(d));
  const results = await Promise.allSettled(days.map((day) => getJSON(`${base}?dates=${day}`)));
  const ok = results.filter((r) => r.status === 'fulfilled');
  if (!ok.length) throw results[0].reason ?? new Error('ESPN unavailable');
  const seen = new Set();
  const events = ok.flatMap((r) => r.value.events ?? []).filter((e) => !seen.has(String(e.id)) && seen.add(String(e.id)));
  const games = events.map((e) => parseEvent(e, league));
  const rank = { in: 0, pre: 1, post: 2 };
  // Live first, then upcoming (soonest first), then finished (most recent first); drop old finals
  return games
    .filter((g) => g.state !== 'post' || Date.now() - g.date < 36 * 3_600_000)
    .sort((a, b) => rank[a.state] - rank[b.state] || (a.state === 'post' ? b.date - a.date : a.date - b.date));
}

async function fetchGame(league, id) {
  const games = await leagueGames(league).catch(() => []);
  const found = games.find((g) => g.id === id);
  if (found) return found;
  // Fallback for older games: the per-game summary
  const s = await getJSON(`${ESPN}/${LEAGUES[league].path}/summary?event=${id}`, 60_000);
  const comp = s.header?.competitions?.[0];
  if (!comp) return null;
  return parseEvent({ id, name: s.header?.name, date: comp.date, competitions: [comp] }, league);
}

// ───────────────────────────── Display ─────────────────────────────

const scoreLine = (g) => `${g.away.abbr} ${g.away.score ?? 0} – ${g.home.score ?? 0} ${g.home.abbr}`;
function gameLine(g) {
  if (g.state === 'in') return `${downDot()} **${scoreLine(g)}** · ${g.detail}`;
  if (g.state === 'post') return `✅ ${scoreLine(g)} · ${g.detail || 'Final'}`;
  const fav = g.markets.find((m) => m.key.startsWith('sp_') && m.line < 0);
  const tot = g.markets.find((m) => m.key === 'tot_over');
  return `🕗 **${g.short}** · ${discordTime(g.date, 'R')}${fav ? ` · ${fav.label}` : ''}${tot ? ` · o/u ${tot.line}` : ''}`;
}

function gameEmbed(g, note) {
  const L = LEAGUES[g.league];
  const lines = [];
  if (g.state === 'pre') lines.push(`🕗 Starts ${discordTime(g.date, 'F')} (${discordTime(g.date, 'R')})`);
  else lines.push(`## ${scoreLine(g)}`, `${g.state === 'in' ? `${downDot()} LIVE · ` : '✅ '}${g.detail}`);
  lines.push(`${g.away.name}${g.away.record ? ` (${g.away.record})` : ''} @ ${g.home.name}${g.home.record ? ` (${g.home.record})` : ''}`);
  const leaders = [g.away, g.home].filter((t) => t.leaders.length).map((t) => `**${t.abbr}** ${t.leaders.join(' · ')}`);
  if (leaders.length) lines.push('', '**Top performers**', ...leaders);
  if (g.markets.length) {
    lines.push('', `**Odds**${g.provider ? ` (${g.provider})` : ''}`);
    lines.push(g.markets.map((m) => `${m.label} \`${m.american > 0 && !m.american.startsWith('+') ? '+' + m.american : m.american}\` ${m.price.toFixed(2)}x`).join('\n'));
  }
  if (g.state !== 'pre') lines.push('', '*Betting is closed for this game.*');
  else if (!g.markets.length) lines.push('', '*No odds posted yet. Check back closer to game time.*');
  if (note) lines.push('', note);
  return makeEmbed({ title: `${L.icon} ${g.name}`, color: g.state === 'in' ? COLORS.lose : COLORS.info, description: lines.join('\n') });
}

const leagueMenu = (current) => new StringSelectMenuBuilder().setCustomId('sp_league').setPlaceholder('Switch league').addOptions(
  Object.entries(LEAGUES).map(([k, l]) => ({ label: l.name, value: k, emoji: l.icon, default: k === current })),
);

// ───────────────────────────── Bets ─────────────────────────────

function placeBet(ctx, g, market, coin, stake, channelId) {
  const bets = (ctx.store.data.sportsBets ??= []);
  const bet = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    user: ctx.user.id, channel: channelId, league: g.league, event: g.id, game: g.short, starts: g.date,
    market: market.key, label: market.label, line: market.line, price: market.price, american: market.american,
    coin, stake, t: Date.now(), status: 'open',
  };
  bets.push(bet);
  ctx.store.dirty = true;
  return bet;
}

/** Works out a finished game's result for one bet: 'won' | 'lost' | 'push'. */
export function gradeBet(bet, g) {
  const h = g.home.score ?? 0;
  const a = g.away.score ?? 0;
  const cmp = (x) => (x > 0 ? 'won' : x < 0 ? 'lost' : 'push');
  switch (bet.market) {
    case 'ml_home': return h === a ? (LEAGUES[bet.league]?.draws ? 'lost' : 'push') : h > a ? 'won' : 'lost';
    case 'ml_away': return h === a ? (LEAGUES[bet.league]?.draws ? 'lost' : 'push') : a > h ? 'won' : 'lost';
    case 'ml_draw': return h === a ? 'won' : 'lost';
    case 'sp_home': return cmp(h + bet.line - a);
    case 'sp_away': return cmp(a + bet.line - h);
    case 'tot_over': return cmp(h + a - bet.line);
    case 'tot_under': return cmp(bet.line - (h + a));
    default: return 'push';
  }
}

/** Settles every open bet whose game is final. Runs on a timer from index.js. */
export async function settleSportsBets({ store, market, client }) {
  const open = (store.data.sportsBets ?? []).filter((b) => b.status === 'open');
  if (!open.length) return;
  const byEvent = new Map();
  for (const b of open) byEvent.set(`${b.league}:${b.event}`, [...(byEvent.get(`${b.league}:${b.event}`) ?? []), b]);

  for (const [key, bets] of byEvent) {
    const [league, id] = key.split(':');
    let g;
    try { g = await fetchGame(league, id); } catch (err) { console.warn(`[sports] couldn't check ${key}: ${err.message}`); continue; }
    if (!g) continue;
    const cancelled = /POSTPONED|CANCELED|CANCELLED|ABANDONED|FORFEIT/i.test(g.statusName);
    const overdue = Date.now() - bets[0].starts > 4 * 86_400_000 && g.state !== 'post';
    if (!(g.completed || cancelled || overdue)) continue;

    for (const bet of bets) {
      const result = cancelled || overdue ? 'push' : gradeBet(bet, g);
      const payout = result === 'won' ? Math.floor(bet.stake * bet.price) : result === 'push' ? bet.stake : 0;
      if (payout) store.add(bet.user, bet.coin, payout);
      Object.assign(bet, { status: result, payout, settledAt: Date.now(), final: cancelled ? g.detail || 'Cancelled' : scoreLine(g) });
      recordBet({ store, market, user: { id: bet.user } }, 'sports', bet.coin, bet.stake, payout);
      store.dirty = true;

      const embed = makeEmbed({
        title: `${result === 'won' ? '✅ Bet won' : result === 'lost' ? '❌ Bet lost' : '↩️ Bet refunded'} · ${bet.game}`,
        color: COINS[bet.coin].color, thumbnail: coinImage(bet.coin),
        description: [
          `<@${bet.user}> · ${bet.label} @ ${bet.price.toFixed(2)}x`,
          `Final: ${bet.final}`,
          result === 'won' ? `Won ${coinAmountSigned(payout - bet.stake, bet.coin)} ${bet.coin} (${fmtUsd(market.usd(bet.coin, payout - bet.stake))})`
            : result === 'lost' ? `Lost ${coinAmount(bet.stake, bet.coin)} ${bet.coin}` : `Stake of ${coinAmount(bet.stake, bet.coin)} ${bet.coin} returned`,
        ].join('\n'),
      });
      client?.channels.fetch(bet.channel).then((ch) => ch?.send({ content: `<@${bet.user}>`, embeds: [embed], allowedMentions: { users: [bet.user] } })).catch(() => {});
    }
  }
  // keep 30 days of settled bets
  const cutoff = Date.now() - 30 * 86_400_000;
  store.data.sportsBets = store.data.sportsBets.filter((b) => b.status === 'open' || b.settledAt > cutoff);
}

// ───────────────────────────── Commands ─────────────────────────────

export const sportsCommand = {
  name: 'sports', aliases: ['sport', 'sb', 'games'], category: 'sports',
  usage: 'sports [nfl|nba|nhl|mlb|ncaaf|ncaab|wnba|epl|laliga|ucl|mls]', description: 'Live scores, stats and betting on real games',
  details: 'Shows live, upcoming and finished games. Pick a game for scores, records, top performers and odds, then bet on the winner, the spread or the total with any coin (`$10`, `0.5`, `all`). Bets close at game time and pay out automatically when the game ends.',
  async run(ctx) {
    let league = resolveLeague(ctx.args[0]) ?? 'nba';
    if (ctx.args[0] && !resolveLeague(ctx.args[0])) return ctx.fail(`Unknown league. Try: ${Object.keys(LEAGUES).map((k) => `\`${k}\``).join(' ')}`);
    let games = [];
    let view = null; // event id when looking at one game
    let note = null;

    const load = async () => {
      try { games = await leagueGames(league); note = null; } catch (err) { games = []; note = `⚠️ Couldn't reach the live feed (${err.message}).`; }
    };
    const board = () => {
      const L = LEAGUES[league];
      const list = games.slice(0, 20).map(gameLine);
      const live = games.filter((g) => g.state === 'in').length;
      return makeEmbed({
        title: `${L.icon} ${L.name}`, color: COLORS.info,
        description: (note ? `${note}\n` : '') + (list.join('\n') || '*No games in the next few days.*') +
          `\n\n${live ? `${downDot()} ${live} live · ` : ''}Pick a game below for stats and betting.`,
      });
    };
    const boardRows = () => {
      const rows = [];
      if (games.length) {
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('sp_game').setPlaceholder('Pick a game').addOptions(
          games.slice(0, 25).map((g) => ({
            label: (g.state === 'pre' ? g.short : scoreLine(g)).slice(0, 100),
            value: g.id,
            description: (g.state === 'in' ? `LIVE · ${g.detail}` : g.state === 'post' ? `Final` : new Date(g.date).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' ET').slice(0, 100),
            emoji: g.state === 'in' ? (iconEmojiData('red') ?? '🔴') : g.state === 'post' ? '✅' : '🕗',
          })),
        )));
      }
      rows.push(new ActionRowBuilder().addComponents(leagueMenu(league)));
      rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('sp_refresh').setLabel('Refresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary)));
      return rows;
    };
    const current = () => games.find((g) => g.id === view);
    const gameRows = (g) => {
      const rows = [];
      if (g.state === 'pre' && g.markets.length) {
        const btns = g.markets.map((m) => new ButtonBuilder().setCustomId(`sp_bet_${m.key}`).setLabel(`${m.label} ${m.price.toFixed(2)}x`.slice(0, 80)).setStyle(ButtonStyle.Success));
        for (let i = 0; i < btns.length; i += 4) rows.push(new ActionRowBuilder().addComponents(...btns.slice(i, i + 4)));
      }
      rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('sp_back').setLabel('Back').setEmoji('◀️').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('sp_refresh').setLabel('Refresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
      ));
      return rows;
    };
    const render = () => {
      const g = view && current();
      return g ? { embeds: [gameEmbed(g)], components: gameRows(g) } : { embeds: [board()], components: boardRows() };
    };

    await load();
    const msg = await ctx.reply(render());
    const collector = msg.createMessageComponentCollector({ time: 300_000 });

    collector.on('collect', safeHandler('sports', async (i) => {
      if (i.user.id !== ctx.user.id) return i.reply({ content: 'Open your own board with `!sports`.', flags: MessageFlags.Ephemeral });
      collector.resetTimer();
      if (i.customId === 'sp_league') { league = i.values[0]; view = null; await load(); return i.update(render()); }
      if (i.customId === 'sp_game') { view = i.values[0]; return i.update(render()); }
      if (i.customId === 'sp_back') { view = null; return i.update(render()); }
      if (i.customId === 'sp_refresh') { cache.clear(); await load(); return i.update(render()); }

      if (i.customId.startsWith('sp_bet_')) {
        const key = i.customId.slice(7);
        const g = current();
        const m = g?.markets.find((x) => x.key === key);
        if (!g || !m) return i.reply({ content: 'That market is gone. Press Refresh.', flags: MessageFlags.Ephemeral });
        const modalId = `sp_modal_${i.id}`;
        await i.showModal(new ModalBuilder().setCustomId(modalId).setTitle(`${m.label} @ ${m.price.toFixed(2)}x`.slice(0, 45)).addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('coin').setLabel('Coin').setPlaceholder((GAME_COINS.sports ?? ['btc', 'eth', 'usdt']).join(', ').toLowerCase()).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(12)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('Amount (coins or $)').setPlaceholder('e.g. $10, 0.5, all').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20)),
        ));
        const sub = await i.awaitModalSubmit({ time: 120_000, filter: (s) => s.customId === modalId && s.user.id === ctx.user.id }).catch(() => null);
        if (!sub) return;
        const coin = resolveCoin(sub.fields.getTextInputValue('coin'));
        if (!coin) return sub.reply({ content: `⚠️ Unknown coin. Sports bets take ${(GAME_COINS.sports ?? Object.keys(COINS)).join(', ')}.`, flags: MessageFlags.Ephemeral });
        if (GAME_COINS.sports?.length && !COIN_EXEMPT_IDS.has(ctx.user.id) && !GAME_COINS.sports.includes(coin)) return sub.reply({ content: `⚠️ Sports bets only take ${GAME_COINS.sports.join(', ')}. Use \`!swap\` first.`, flags: MessageFlags.Ephemeral });

        // Re-check the game is still open and use the latest price
        cache.clear();
        await load();
        const fresh = games.find((x) => x.id === g.id);
        const fm = fresh?.markets.find((x) => x.key === key);
        if (!fresh || fresh.state !== 'pre' || Date.now() >= fresh.date) return sub.reply({ content: '⚠️ Betting has closed for this game.', flags: MessageFlags.Ephemeral });
        if (!fm) return sub.reply({ content: '⚠️ That line was taken down. Pick another.', flags: MessageFlags.Ephemeral });

        const have = ctx.store.get(ctx.user.id, coin);
        const stake = parseAmount(sub.fields.getTextInputValue('amount'), coin, have, ctx.market.prices[coin]);
        if (!stake) return sub.reply({ content: '⚠️ Enter an amount like `$10`, `0.5` or `all`.', flags: MessageFlags.Ephemeral });
        if (stake > have) topUpFromVault(ctx.store, ctx.market, ctx.user.id, coin, stake - have); // the rest from their vault
        if (!ctx.store.take(ctx.user.id, coin, stake)) return sub.reply({ content: `⚠️ You only have ${fmtAmount(have, coin)}.`, flags: MessageFlags.Ephemeral });

        const bet = placeBet(ctx, fresh, fm, coin, stake, msg.channelId ?? msg.channel?.id);
        const changed = fm.price !== m.price ? ` (odds moved from ${m.price.toFixed(2)}x)` : '';
        return sub.reply({
          embeds: [makeEmbed({
            user: ctx.user, title: `🎟️ Bet placed · ${fresh.short}`, color: COINS[coin].color, thumbnail: coinImage(coin),
            description: [
              `**${fm.label}** @ ${fm.price.toFixed(2)}x${changed}`,
              `Stake ${coinAmount(stake, coin)} ${coin} (${fmtUsd(ctx.market.usd(coin, stake))}) · to win ${coinAmount(Math.floor(stake * fm.price) - stake, coin)} ${coin}`,
              `Starts ${discordTime(fresh.date, 'R')} · pays out automatically when it ends · \`!mybets\``,
              `Bet ID \`${bet.id}\``,
            ].join('\n'),
          })],
        });
      }
    }));
    collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));
  },
};

export const myBetsCommand = {
  name: 'mybets', aliases: ['slip', 'betslip', 'sportsbets'], category: 'sports',
  usage: 'mybets [@user]', description: 'Your open and settled sports bets',
  async run(ctx) {
    let target = ctx.user;
    if (ctx.args[0]) { target = await ctx.resolveUser(ctx.args[0]); if (!target) return ctx.fail("I couldn't find that user."); }
    const all = (ctx.store.data.sportsBets ?? []).filter((b) => b.user === target.id);
    const open = all.filter((b) => b.status === 'open').sort((a, b) => a.starts - b.starts);
    const done = all.filter((b) => b.status !== 'open').sort((a, b) => b.settledAt - a.settledAt).slice(0, 8);
    const openLines = open.slice(0, 10).map((b) =>
      `🕗 **${b.game}** · ${b.label} @ ${b.price.toFixed(2)}x · ${coinAmount(b.stake, b.coin)} ${b.coin} → ${coinAmount(Math.floor(b.stake * b.price), b.coin)} · ${discordTime(b.starts, 'R')}`);
    const doneLines = done.map((b) =>
      `${b.status === 'won' ? '✅' : b.status === 'lost' ? '❌' : '↩️'} **${b.game}** · ${b.label} · ${b.final ?? ''} · ${b.status === 'won' ? coinAmountSigned(b.payout - b.stake, b.coin) : b.status === 'lost' ? coinAmountSigned(-b.stake, b.coin) : 'refunded'}`);
    const atRisk = open.reduce((s, b) => s + ctx.market.usd(b.coin, b.stake), 0);
    return ctx.reply({
      embeds: [makeEmbed({
        user: target, title: '🎟️ Sports bets', color: COLORS.info,
        description: [
          `**Open** · ${open.length} bet${open.length === 1 ? '' : 's'} · ${fmtUsd(atRisk)} at stake`,
          openLines.join('\n') || '*None. Find games with `!sports`.*',
          '',
          '**Recent results**',
          doneLines.join('\n') || '*None yet.*',
        ].join('\n'),
      })],
      allowedMentions: { parse: [] },
    });
  },
};
