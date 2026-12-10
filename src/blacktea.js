// !blacktea / !bl — a word race. Each round the bot shows a few letters (e.g. "ATE"); everyone still in the
// game types a real word containing them before the timer runs out. Miss and you lose a ❤️. Last one standing wins.
// Free by default; `!bl usdt $10` adds a buy-in and the winner takes the pot.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COINS } from './config.js';
import {
  COLORS, makeEmbed, fmtAmount, fmtUsd, coinAmount, coinAmountSigned, coinImage, parseAmount, resolveCoin,
  randInt, sleep, safeHandler,
} from './util.js';
import { recordBet } from './history.js';
import { announceRankUps } from './ranked.js';
import { holdBet, releaseBet } from './inplay.js';
import { coinProblem, biggestCoin, isAllWord, confirmAllIn } from './gamekit.js';

const LIVES = 2;
const LOBBY_MS = 30_000;
const MAX_PLAYERS = 20;
const turnTime = (turn) => Math.max(5, 10 - Math.floor((turn - 1) / 4)) * 1000; // 10s per turn, slowly down to 5s

// ── Word list (assets/words.txt, ~110k English words incl. plurals and verb forms) ──
let WORDS = null;
let FRAGS = null; // { easy: [...], medium: [...], hard: [...] }
function loadWords() {
  if (WORDS) return;
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'words.txt');
  WORDS = new Set(fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean));
  // How many words contain each 2–3 letter chunk; common chunks are easy, rare ones are hard.
  const count = new Map();
  for (const w of WORDS) {
    const seen = new Set();
    for (let n = 2; n <= 3; n++) for (let i = 0; i + n <= w.length; i++) seen.add(w.slice(i, i + n));
    for (const f of seen) count.set(f, (count.get(f) ?? 0) + 1);
  }
  FRAGS = { easy: [], medium: [], hard: [] };
  for (const [f, c] of count) {
    if (f.length === 3 && c >= 1500) FRAGS.easy.push(f);
    else if (f.length === 3 && c >= 400) FRAGS.medium.push(f);
    else if (f.length === 3 && c >= 120) FRAGS.hard.push(f);
    else if (f.length === 2 && c >= 2500 && c < 6000) FRAGS.medium.push(f); // a few 2-letter ones for variety
  }
}
function pickFragment(round, used) {
  const pool = round <= 3 ? FRAGS.easy : round <= 7 ? FRAGS.medium : FRAGS.hard;
  for (let tries = 0; tries < 50; tries++) {
    const f = pool[randInt(0, pool.length - 1)];
    if (!used.has(f)) { used.add(f); return f; }
  }
  return pool[randInt(0, pool.length - 1)];
}
function exampleWord(frag, usedWords) {
  let best = null;
  for (const w of WORDS) if (w.includes(frag) && !usedWords.has(w) && (!best || w.length < best.length)) { best = w; if (w.length <= frag.length + 2) break; }
  return best;
}

const games = new Map(); // channelId -> game (one game per channel)
const hearts = (n) => (n > 0 ? '❤️'.repeat(n) : '💀');
const nameOf = (u) => u.displayName ?? u.username;

export const blackteaCommand = {
  name: 'blacktea', aliases: ['bl'], category: 'games',
  usage: 'blacktea  ·  blacktea <coin> <amount>', description: 'Word race: type a word with the letters shown. Last one alive wins',
  details: [
    'Players take turns. On your turn the bot pings you with a few letters, like **STR**. Type anything that contains them (e.g. *stream*, or even just *str*) before the countdown ends. **You get one try:** a wrong word costs a ❤️.',
    `Run out of time and you lose a ❤️ (you start with ${LIVES}). Words can't be reused. Turns get faster and the letters harder.`,
    '`!bl` is free. `!bl usdt $10` adds a buy-in: everyone who joins pays it and the last player standing takes the whole pot.',
  ].join('\n'),
  async run(ctx) {
    const { store, market, user } = ctx;
    const channel = ctx.message.channel;
    if (games.has(channel.id)) return ctx.fail('A Black Tea game is already running in this channel.');
    loadWords();

    // Optional buy-in
    let coin = null;
    let stake = 0;
    if (ctx.args.length) {
      const coinArg = ctx.args.find((a) => resolveCoin(a));
      coin = resolveCoin(coinArg) ?? (ctx.args.some(isAllWord) ? biggestCoin(ctx, 'blacktea') : null);
      if (!coin) return ctx.fail('For a buy-in game type a coin and amount, e.g. `!bl usdt $10`. Or just `!bl` for a free game.');
      const problem = coinProblem('blacktea', coin, user.id);
      if (problem) return ctx.fail(problem);
      const amountArg = ctx.args.find((a) => a !== coinArg);
      stake = parseAmount(amountArg, coin, store.get(user.id, coin), market.prices[coin]);
      if (!stake) return ctx.fail('Enter a buy-in like `$10`, `0.5` or `1k`.');
      if (/^(all|max)$/i.test(amountArg ?? '') && !(await confirmAllIn(ctx, coin, stake, 'put in'))) return;
    }
    const paid = coin != null;
    const minPlayers = paid ? 2 : 1;
    const players = new Map(); // id -> { user, lives }
    const game = { players, closed: false };
    games.set(channel.id, game);

    const join = (u) => {
      if (players.has(u.id)) return 'You already joined.';
      if (players.size >= MAX_PLAYERS) return 'The game is full.';
      if (paid && !store.take(u.id, coin, stake)) return `You need ${fmtAmount(stake, coin)} to join (you have ${fmtAmount(store.get(u.id, coin), coin)}).`;
      if (paid) holdBet(store, u.id, coin, stake, 'blacktea', channel.id); // crash protection
      players.set(u.id, { user: u, lives: LIVES });
      return null;
    };
    const leave = (id) => {
      if (!players.delete(id)) return false;
      if (paid) { store.add(id, coin, stake); releaseBet(store, id, coin, stake, 'blacktea'); }
      return true;
    };
    const refundAll = () => { for (const id of [...players.keys()]) leave(id); };

    const err = join(user);
    if (err) { games.delete(channel.id); return ctx.fail(err); }

    const lobbyEmbed = (note) => makeEmbed({
      user, title: '🍵 Black Tea', color: paid ? COINS[coin].color : COLORS.info, thumbnail: paid ? coinImage(coin) : undefined,
      description: [
        paid ? `### Pot ${fmtUsd(market.usd(coin, stake * players.size))}` : '### Free game',
        paid ? `Buy-in ${coinAmount(stake, coin)} ${coin} · winner takes the pot` : 'Last player standing wins',
        `Take turns typing a word with the letters shown. ${LIVES} ❤️ each.`,
        '',
        `**Players (${players.size})**`,
        [...players.values()].map((p) => `• ${p.user}`).join('\n'),
        '',
        note ?? `Starting automatically when the timer ends (needs ${minPlayers}+). The host can press **Start**.`,
      ].join('\n'),
    });
    const lobbyRows = (disabled = false) => [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('bt_join').setLabel(paid ? `Join (${fmtUsd(market.usd(coin, stake))})` : 'Join').setStyle(ButtonStyle.Success).setDisabled(disabled),
      new ButtonBuilder().setCustomId('bt_leave').setLabel('Leave').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
      new ButtonBuilder().setCustomId('bt_start').setLabel('Start').setStyle(ButtonStyle.Primary).setDisabled(disabled),
    )];

    const lobby = await ctx.reply({ embeds: [lobbyEmbed()], components: lobbyRows(), allowedMentions: { parse: [] } });
    const started = await new Promise((resolve) => {
      const c = lobby.createMessageComponentCollector({ time: LOBBY_MS });
      c.on('collect', safeHandler('blacktea-lobby', async (i) => {
        if (i.customId === 'bt_join') {
          const e = join(i.user);
          if (e) return i.reply({ content: e, flags: MessageFlags.Ephemeral });
        } else if (i.customId === 'bt_leave') {
          if (i.user.id === user.id) return i.reply({ content: "You're the host. Let the timer run out with nobody else to cancel.", flags: MessageFlags.Ephemeral });
          if (!leave(i.user.id)) return i.reply({ content: "You're not in this game.", flags: MessageFlags.Ephemeral });
        } else if (i.customId === 'bt_start') {
          if (i.user.id !== user.id) return i.reply({ content: 'Only the host can start early.', flags: MessageFlags.Ephemeral });
          if (players.size < minPlayers) return i.reply({ content: `Need at least ${minPlayers} players.`, flags: MessageFlags.Ephemeral });
          c.stop('start');
          await i.deferUpdate();
          return;
        }
        await i.update({ embeds: [lobbyEmbed()], components: lobbyRows(), allowedMentions: { parse: [] } });
      }));
      c.on('end', () => resolve(players.size >= minPlayers));
    });

    if (!started) {
      refundAll();
      games.delete(channel.id);
      return lobby.edit({ embeds: [lobbyEmbed(`Not enough players joined${paid ? ', so everyone was refunded' : ''}.`)], components: [] }).catch(() => {});
    }
    await lobby.edit({ embeds: [lobbyEmbed('🍵 Game on! Get ready...')], components: lobbyRows(true) }).catch(() => {});
    await sleep(2500);

    // ── Turns: one player at a time, like Mudae's Black Tea ──
    const usedWords = new Set();
    const usedFrags = new Set();
    const solo = players.size === 1;
    const alive = () => [...players.values()].filter((p) => p.lives > 0);
    const startCount = players.size;
    const order = [...players.values()];
    let turn = 0;    // total turns played (drives difficulty and speed)
    let seat = 0;    // whose turn it is in `order`
    let lastOut = [];

    try {
      while (solo ? alive().length === 1 : alive().length > 1) {
        while (order[seat % order.length].lives <= 0) seat++;
        const p = order[seat % order.length];
        seat++;
        turn++;
        const frag = pickFragment(Math.ceil(turn / Math.max(1, alive().length)), usedFrags);
        const ms = turnTime(turn);

        const prompt = await channel.send({
          embeds: [makeEmbed({
            color: COLORS.info,
            description: `${p.user} ☕ Type a **word** containing the letters: **${frag.toUpperCase()}**.`,
          })],
          allowedMentions: { users: [p.user.id] },
        });

        // Countdown reactions on the prompt: 3️⃣ 2️⃣ 1️⃣ in the last three seconds.
        let answeredWith = null;
        let wrong = null; // one chance: the first word they type decides the turn
        const timers = [3, 2, 1].map((n) => setTimeout(() => {
          if (!answeredWith && !wrong) prompt.react(['', '1️⃣', '2️⃣', '3️⃣'][n]).catch(() => {});
        }, ms - n * 1000));

        await new Promise((resolve) => {
          const mc = channel.createMessageCollector({ time: ms, filter: (m) => m.author.id === p.user.id });
          mc.on('collect', (m) => {
            if (answeredWith || wrong) return; // turn already decided
            const w = m.content.trim().toLowerCase();
            if (!/^[a-z]+$/.test(w)) return; // ignore chatter that isn't a single word
            // One chance: a wrong word ends the turn straight away.
            // Anything containing the letters counts (no dictionary check); words can't be reused.
            const bad = !w.includes(frag) ? ['❌', "doesn't contain the letters"]
              : usedWords.has(w) ? ['🔁', 'was already used'] : null;
            if (bad) {
              wrong = { word: w, why: bad[1] };
              m.react(bad[0]).catch(() => {});
              return mc.stop('wrong');
            }
            usedWords.add(w);
            answeredWith = w;
            m.react('✅').catch(() => {});
            mc.stop('answered');
          });
          mc.on('end', resolve);
        });
        timers.forEach(clearTimeout);

        if (!answeredWith) {
          p.lives -= 1;
          const hint = exampleWord(frag, usedWords);
          if (p.lives <= 0) lastOut = [p];
          await channel.send({
            embeds: [makeEmbed({
              color: COLORS.lose,
              description: `${p.lives <= 0 ? `💀 ${p.user} is out!` : `💔 ${p.user} ${wrong ? `got it wrong (**${wrong.word}** ${wrong.why})` : 'ran out of time'} · ${hearts(p.lives)} left`}${hint ? `\nExample: **${hint}**` : ''}`,
            })],
            allowedMentions: { parse: [] },
          });
        }
        await sleep(800);
      }
    } catch (err) {
      console.error('[blacktea] error:', err);
    }
    const round = turn; // used in the results text

    // ── Results ──
    const survivors = alive();
    const winners = solo ? [] : survivors.length ? survivors : lastOut; // everyone out at once → they share it
    games.delete(channel.id);

    if (solo) {
      const p = [...players.values()][0];
      return channel.send({
        embeds: [makeEmbed({ user: p.user, title: '🍵 Black Tea · game over', color: COLORS.info, description: `### ${usedWords.size} word${usedWords.size === 1 ? '' : 's'} found\n${round} turn${round === 1 ? '' : 's'} played.` })],
      });
    }

    let payoutText = '';
    if (paid) {
      const pot = stake * startCount;
      const share = Math.floor(pot / winners.length);
      for (const w of winners) store.add(w.user.id, coin, share);
      for (const p of players.values()) {
        const won = winners.includes(p);
        recordBet({ store, market, user: p.user }, 'blacktea', coin, stake, won ? share : 0);
      }
      announceRankUps(channel).catch(() => {}); // paid Black Tea counts for ranked
      payoutText = winners.length === 1
        ? `Won ${coinAmountSigned(share - stake, coin)} ${coin} (pot ${fmtUsd(market.usd(coin, pot))})`
        : `Pot of ${fmtUsd(market.usd(coin, pot))} split ${winners.length} ways: ${coinAmount(share, coin)} ${coin} each`;
    }
    return channel.send({
      embeds: [makeEmbed({
        title: winners.length === 1 ? `🏆 ${nameOf(winners[0].user)} wins Black Tea!` : '🏆 Black Tea · shared win', color: COLORS.gold,
        description: [
          `### ${winners.map((w) => `${w.user}`).join(' & ')}`,
          `${round} turns · ${usedWords.size} words played`,
          payoutText || null,
        ].filter(Boolean).join('\n'),
      })],
      allowedMentions: { users: winners.map((w) => w.user.id) },
    });
  },
};
