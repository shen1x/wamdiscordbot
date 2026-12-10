// Connect 4: play the house bot (3 difficulties) or duel another player for a pot.
//   !c4 <coin> <amount> [easy|normal|hard]   vs the bot
//   !c4 @user <coin> <amount>                duel (winner takes both stakes)
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COINS, PREFIX as P } from './config.js';
import { makeEmbed, fmtUsd, coinAmount, coinImage, randInt, sleep, safeHandler } from './util.js';
import { needCoin, betArgs, takeBet, resultEmbed, cap } from './gamekit.js';
import { looksLikeDuel, parseChallenge, challenge, finish, draw, duelEmbed, nameOf } from './duel.js';

const ROWS = 6;
const COLS = 7;
const EMPTY = 0;
const RED = 1;
const YELLOW = 2;
const DISC = { [EMPTY]: '⚫', [RED]: '🔴', [YELLOW]: '🟡' };
const WIN_DISC = { [RED]: '🟥', [YELLOW]: '🟨' }; // the winning four are shown as squares
const HEADER = '1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣';
const ORDER = [3, 2, 4, 1, 5, 0, 6]; // try the centre first (best moves first = faster search)
const TURN_MS = 60_000;

const LEVELS = {
  easy: { mult: 1.5, depth: 2, random: 0.45, label: 'Easy' },
  normal: { mult: 2, depth: 4, random: 0.1, label: 'Normal' },
  hard: { mult: 3, depth: 7, random: 0, label: 'Hard' },
};
const LEVEL_ALIASES = { e: 'easy', easy: 'easy', n: 'normal', normal: 'normal', medium: 'normal', m: 'normal', h: 'hard', hard: 'hard' };

// ───────────── Board ─────────────

const newBoard = () => Array.from({ length: ROWS }, () => Array(COLS).fill(EMPTY));
const canDrop = (b, c) => b[0][c] === EMPTY;
const legal = (b) => ORDER.filter((c) => canDrop(b, c));
const isFull = (b) => b[0].every((x) => x !== EMPTY);

/** Drops a disc; returns the row it landed in, or -1 if the column is full. */
function drop(b, c, p) {
  for (let r = ROWS - 1; r >= 0; r--) if (b[r][c] === EMPTY) { b[r][c] = p; return r; }
  return -1;
}

const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];
/** The four (or more) cells in a line through (r, c), if that disc completed one. */
function lineAt(b, r, c) {
  const p = b[r][c];
  if (!p) return null;
  for (const [dr, dc] of DIRS) {
    const cells = [[r, c]];
    for (const s of [1, -1]) {
      let rr = r + dr * s;
      let cc = c + dc * s;
      while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && b[rr][cc] === p) { cells.push([rr, cc]); rr += dr * s; cc += dc * s; }
    }
    if (cells.length >= 4) return cells;
  }
  return null;
}

function render(b, win, last) {
  const winSet = new Set((win ?? []).map(([r, c]) => `${r},${c}`));
  const rows = b.map((row, r) => row.map((x, c) => (winSet.has(`${r},${c}`) ? WIN_DISC[x] : DISC[x])).join(''));
  const marker = last != null ? '\n' + Array.from({ length: COLS }, (_, c) => (c === last ? '🔺' : '➖')).join('') : '';
  return `${HEADER}\n${rows.join('\n')}${marker}`;
}

function columnButtons(b, prefix, disabled = false) {
  const mk = (c) => new ButtonBuilder()
    .setCustomId(`${prefix}_${c}`)
    .setLabel(String(c + 1))
    .setStyle(ButtonStyle.Primary)
    .setDisabled(disabled || !canDrop(b, c));
  return [
    new ActionRowBuilder().addComponents(mk(0), mk(1), mk(2), mk(3)),
    new ActionRowBuilder().addComponents(mk(4), mk(5), mk(6)),
  ];
}

// ───────────── Bot (minimax with alpha-beta) ─────────────

function scoreWindow(w, p) {
  const o = p === RED ? YELLOW : RED;
  const mine = w.filter((x) => x === p).length;
  const theirs = w.filter((x) => x === o).length;
  const empty = w.filter((x) => x === EMPTY).length;
  if (mine === 4) return 1000;
  if (mine === 3 && empty === 1) return 6;
  if (mine === 2 && empty === 2) return 2;
  if (theirs === 3 && empty === 1) return -5;
  return 0;
}

function evaluate(b, p) {
  let s = 0;
  for (let r = 0; r < ROWS; r++) if (b[r][3] === p) s += 3;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      for (const [dr, dc] of DIRS) {
        const er = r + dr * 3;
        const ec = c + dc * 3;
        if (er < 0 || er >= ROWS || ec < 0 || ec >= COLS) continue;
        s += scoreWindow([0, 1, 2, 3].map((k) => b[r + dr * k][c + dc * k]), p);
      }
    }
  }
  return s;
}

function minimax(b, depth, alpha, beta, maximizing, me) {
  const moves = legal(b);
  if (!moves.length) return 0;
  if (depth === 0) return evaluate(b, me);
  const them = me === RED ? YELLOW : RED;
  if (maximizing) {
    let best = -Infinity;
    for (const c of moves) {
      const r = drop(b, c, me);
      const v = lineAt(b, r, c) ? 100000 + depth : minimax(b, depth - 1, alpha, beta, false, me);
      b[r][c] = EMPTY;
      best = Math.max(best, v);
      alpha = Math.max(alpha, v);
      if (alpha >= beta) break;
    }
    return best;
  }
  let best = Infinity;
  for (const c of moves) {
    const r = drop(b, c, them);
    const v = lineAt(b, r, c) ? -100000 - depth : minimax(b, depth - 1, alpha, beta, true, me);
    b[r][c] = EMPTY;
    best = Math.min(best, v);
    beta = Math.min(beta, v);
    if (alpha >= beta) break;
  }
  return best;
}

function botMove(b, me, level) {
  const moves = legal(b);
  const them = me === RED ? YELLOW : RED;
  // Always take a win; always block an immediate loss (except sometimes on easy).
  for (const c of moves) { const r = drop(b, c, me); const w = lineAt(b, r, c); b[r][c] = EMPTY; if (w) return c; }
  if (level.random < 0.4 || Math.random() > 0.5) {
    for (const c of moves) { const r = drop(b, c, them); const w = lineAt(b, r, c); b[r][c] = EMPTY; if (w) return c; }
  }
  if (Math.random() < level.random) return moves[randInt(0, moves.length - 1)];
  let bestCol = moves[0];
  let bestVal = -Infinity;
  for (const c of moves) {
    const r = drop(b, c, me);
    const v = minimax(b, level.depth - 1, -Infinity, Infinity, false, me);
    b[r][c] = EMPTY;
    // ties are broken at random so the bot can't be beaten with the same memorised line every time
    if (v > bestVal || (v === bestVal && Math.random() < 0.5)) { bestVal = v; bestCol = c; }
  }
  return bestCol;
}

// ───────────── Vs the bot ─────────────

async function playBot(ctx) {
  const [coinArg, amountArg, ...rest] = betArgs(ctx.args);
  const coin = await needCoin(ctx, coinArg);
  if (!coin) return;
  const levelKey = LEVEL_ALIASES[(rest[0] ?? 'normal').toLowerCase()];
  if (!levelKey) return ctx.fail('Difficulty must be `easy`, `normal` or `hard`.');
  const level = LEVELS[levelKey];
  const bet = await takeBet(ctx, coin, amountArg);
  if (!bet) return;

  const b = newBoard();
  let moves = 0;
  let last = null;
  let over = false;
  const head = `${DISC[RED]} You vs ${DISC[YELLOW]} Bot (${level.label}) · bet ${coinAmount(bet, coin)} ${coin} (${fmtUsd(ctx.market.usd(coin, bet))}) · win pays **${level.mult}x**`;
  const playing = (note) => makeEmbed({
    user: ctx.user, title: '🔴 Connect 4', color: COINS[coin].color, thumbnail: coinImage(coin),
    description: `${head}\n\n${render(b, null, last)}\n\n${note}`,
  });

  const msg = await ctx.reply({ embeds: [playing('Your move: pick a column.')], components: columnButtons(b, 'c4') });

  const end = async (target, outcome, win) => {
    over = true;
    collector.stop('done');
    const payout = outcome === 'win' ? Math.floor(bet * level.mult) : outcome === 'draw' || outcome === 'refund' ? bet : 0;
    if (payout) ctx.store.add(ctx.user.id, coin, payout);
    const title = { win: '🔴 Connect 4 · You win!', lose: '🟡 Connect 4 · The bot wins', draw: '🤝 Connect 4 · Draw', refund: '⏰ Connect 4 · Timed out', forfeit: '⏰ Connect 4 · Forfeit' }[outcome];
    const note = { draw: 'Board full. Bet returned.', refund: 'No move made. Bet refunded.', forfeit: "You didn't move in time, so the bot wins." }[outcome];
    const embed = resultEmbed(ctx, {
      game: 'connect4', coin, bet, payout, title,
      description: `${head}\n\n${render(b, win, last)}${note ? `\n\n${note}` : ''}`,
    });
    const payload = { embeds: [embed], components: [] };
    return target?.update ? target.update(payload) : msg.edit(payload);
  };

  const collector = msg.createMessageComponentCollector({ idle: TURN_MS });
  let busy = false;
  collector.on('collect', safeHandler('connect4', async (i) => {
    if (i.user.id !== ctx.user.id) return i.reply({ content: "This isn't your game. Start your own with `" + P + "c4`!", flags: MessageFlags.Ephemeral });
    if (over || busy) return i.deferUpdate();
    const c = Number(i.customId.split('_')[1]);
    if (!canDrop(b, c)) return i.reply({ content: 'That column is full.', flags: MessageFlags.Ephemeral });
    busy = true;
    try {
      let r = drop(b, c, RED);
      moves++;
      last = c;
      let win = lineAt(b, r, c);
      if (win) return end(i, 'win', win);
      if (isFull(b)) return end(i, 'draw');

      await i.update({ embeds: [playing('🟡 Bot is thinking…')], components: columnButtons(b, 'c4', true) });
      await sleep(700);
      const bc = botMove(b, YELLOW, level);
      r = drop(b, bc, YELLOW);
      last = bc;
      win = lineAt(b, r, bc);
      if (win) return end(null, 'lose', win);
      if (isFull(b)) return end(null, 'draw');
      await msg.edit({ embeds: [playing(`Bot dropped in column **${bc + 1}**. Your move.`)], components: columnButtons(b, 'c4') });
    } finally {
      busy = false;
    }
  }));
  collector.on('end', (_, reason) => {
    if (reason === 'done' || over) return;
    end(null, moves ? 'forfeit' : 'refund').catch((e) => console.error('[connect4] timeout', e));
  });
}

// ───────────── Duel ─────────────

async function playDuel(ctx) {
  const p = await parseChallenge(ctx);
  if (!p) return;
  const r = await challenge(ctx, p, { game: 'c4_duel', title: 'Connect 4 duel', rules: 'first to connect four in a row wins · random player starts' });
  if (!r) return;
  const { d, i } = r;

  const b = newBoard();
  const players = randInt(0, 1) ? [d.a, d.b] : [d.b, d.a]; // players[0] is red and goes first
  const colorOf = (u) => (u.id === players[0].id ? RED : YELLOW);
  let turn = 0;
  let last = null;

  const lines = (note, win) => [
    `${DISC[RED]} ${players[0]} vs ${DISC[YELLOW]} ${players[1]}`,
    `Pot: ${coinAmount(d.stake * 2, d.coin)} ${d.coin} (${fmtUsd(d.market.usd(d.coin, d.stake * 2))})`,
    '',
    render(b, win, last),
    note ? `\n${note}` : null,
  ];
  const show = (target, note) => target({
    content: `${players[turn]}, your move!`,
    allowedMentions: { users: [players[turn].id] },
    embeds: [duelEmbed(d, '🔴 Connect 4 duel', lines(note ?? `${DISC[colorOf(players[turn])]} **${nameOf(players[turn])}** to move · ${TURN_MS / 1000}s per turn`))],
    components: columnButtons(b, 'c4d'),
  });

  const armTimer = () => {
    clearTimeout(d.timer);
    d.timer = setTimeout(() => {
      if (d.over) return;
      const idle = players[turn];
      const other = players[1 - turn];
      finish(d, other, lines(`⏰ ${nameOf(idle)} didn't move in time and forfeits.`)).catch((e) => console.error('[c4 duel] timeout', e));
    }, TURN_MS);
  };

  d.collector = d.msg.createMessageComponentCollector({ time: 30 * 60_000 });
  d.collector.on('collect', safeHandler('c4-duel', async (btn) => {
    if (d.over) return btn.deferUpdate();
    const inDuel = btn.user.id === d.a.id || btn.user.id === d.b.id;
    if (btn.user.id !== players[turn].id) {
      return btn.reply({ content: inDuel ? `It's ${nameOf(players[turn])}'s turn.` : "You're not in this duel.", flags: MessageFlags.Ephemeral });
    }
    const c = Number(btn.customId.split('_')[1]);
    if (!canDrop(b, c)) return btn.reply({ content: 'That column is full.', flags: MessageFlags.Ephemeral });
    const row = drop(b, c, colorOf(players[turn]));
    last = c;
    const win = lineAt(b, row, c);
    const upd = (x) => btn.update(x);
    if (win) return finish(d, players[turn], lines(`${DISC[colorOf(players[turn])]} Four in a row!`, win), upd);
    if (isFull(b)) return draw(d, lines('Board full.'), upd);
    turn = 1 - turn;
    armTimer();
    return show(upd);
  }));
  d.collector.on('end', (_, reason) => {
    if (reason !== 'done' && !d.over) draw(d, lines('The game ran out of time.')).catch(() => {});
  });

  armTimer();
  return show((x) => i.update(x));
}

// ───────────── Command ─────────────

export const connect4Command = {
  name: 'connect4', aliases: ['c4', 'connect'], category: 'originals',
  usage: 'connect4 <coin> <amount> [easy|normal|hard]  ·  connect4 @user <coin> <amount>',
  description: 'Beat the bot (1.5x / 2x / 3x) or duel a player',
  details: [
    `**Vs bot:** \`${P}c4 eth $10 hard\`. You're ${DISC[RED]} and go first; press a column button to drop a disc. Get four in a row (across, down or diagonal) to win.`,
    `Payouts: **Easy** ${LEVELS.easy.mult}x · **Normal** ${LEVELS.normal.mult}x (default) · **Hard** ${LEVELS.hard.mult}x. A full board is a draw and your bet comes back.`,
    `**Duel:** \`${P}c4 @user eth $10\`. Once they accept, a random player starts; winner takes both stakes.`,
    `You have ${TURN_MS / 1000}s per move. Not moving forfeits the game (if you haven't moved at all vs the bot, your bet is refunded).`,
  ].join('\n'),
  async run(ctx) {
    if (looksLikeDuel(ctx.args)) return playDuel(ctx);
    return playBot(ctx);
  },
};

// exported for tests
export const _c4 = { newBoard, drop, lineAt, botMove, LEVELS, RED, YELLOW, render, cap };
