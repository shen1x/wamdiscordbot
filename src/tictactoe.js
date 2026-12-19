// Tic-Tac-Toe: a player-vs-player wager. Winner takes both stakes; a full board returns them.
//   !ttt @user <coin> <amount>
// (Vs the bot would always be a draw, so there's no bot mode — wagering is player-vs-player only.)
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { PREFIX as P } from './config.js';
import { coinAmount, fmtUsd, randInt, safeHandler } from './util.js';
import { looksLikeDuel, parseChallenge, challenge, finish, draw, duelEmbed, nameOf } from './duel.js';

const EMPTY = 0;
const X = 1;
const O = 2;
const CELL = { [EMPTY]: '⬜', [X]: '❌', [O]: '⭕' };
const WIN_CELL = { [X]: '🟥', [O]: '🟦' }; // the winning three are shown as coloured squares
const TURN_MS = 60_000;

// The eight winning lines (board is a flat array of 9, indices 0..8, row by row).
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

const newBoard = () => Array(9).fill(EMPTY);
const isFull = (b) => b.every((x) => x !== EMPTY);

/** If the mark just placed at `i` completed a line, returns that line's three indices; else null. */
function winLineAt(b, i) {
  const p = b[i];
  if (!p) return null;
  for (const line of LINES) if (line.includes(i) && line.every((k) => b[k] === p)) return line;
  return null;
}

/** The board as a 3×3 text grid; the winning three (if any) are shown as coloured squares. */
function renderText(b, win) {
  const w = new Set(win ?? []);
  const rows = [];
  for (let r = 0; r < 3; r++) {
    let row = '';
    for (let c = 0; c < 3; c++) { const i = r * 3 + c; row += w.has(i) ? WIN_CELL[b[i]] : CELL[b[i]]; }
    rows.push(row);
  }
  return rows.join('\n');
}

/** The 3×3 grid of buttons. Empty cells are clickable (numbered 1–9); filled cells show the mark, disabled. */
function boardButtons(b, prefix, { disabled = false, win = null } = {}) {
  const w = new Set(win ?? []);
  const rows = [];
  for (let r = 0; r < 3; r++) {
    const row = new ActionRowBuilder();
    for (let c = 0; c < 3; c++) {
      const i = r * 3 + c;
      const v = b[i];
      const btn = new ButtonBuilder().setCustomId(`${prefix}_${i}`);
      if (v === EMPTY) {
        btn.setLabel(String(i + 1)).setStyle(ButtonStyle.Secondary).setDisabled(disabled);
      } else {
        btn.setEmoji(v === X ? '❌' : '⭕').setDisabled(true)
          .setStyle(w.has(i) ? ButtonStyle.Success : v === X ? ButtonStyle.Danger : ButtonStyle.Primary);
      }
      row.addComponents(btn);
    }
    rows.push(row);
  }
  return rows;
}

async function playDuel(ctx) {
  const p = await parseChallenge(ctx);
  if (!p) return;
  const r = await challenge(ctx, p, { game: 'ttt_duel', title: 'Tic-Tac-Toe duel', rules: 'first to get three in a row wins · random player starts' });
  if (!r) return;
  const { d, i } = r;

  const b = newBoard();
  const players = randInt(0, 1) ? [d.a, d.b] : [d.b, d.a]; // players[0] is ❌ and goes first
  const markOf = (u) => (u.id === players[0].id ? X : O);
  const emoji = (u) => (markOf(u) === X ? '❌' : '⭕');
  let turn = 0;

  const lines = (note, win) => [
    `❌ ${players[0]} vs ⭕ ${players[1]}`,
    `Pot: ${coinAmount(d.stake * 2, d.coin)} ${d.coin} (${fmtUsd(d.market.usd(d.coin, d.stake * 2))})`,
    '',
    renderText(b, win),
    note ? `\n${note}` : null,
  ];
  const show = (target, note) => target({
    content: `${players[turn]}, your move!`,
    allowedMentions: { users: [players[turn].id] },
    embeds: [duelEmbed(d, '🎯 Tic-Tac-Toe duel', lines(note ?? `${emoji(players[turn])} **${nameOf(players[turn])}** to move · ${TURN_MS / 1000}s per turn`))],
    components: boardButtons(b, 'tttd'),
  });

  const armTimer = () => {
    clearTimeout(d.timer);
    d.timer = setTimeout(() => {
      if (d.over) return;
      const idle = players[turn];
      const other = players[1 - turn];
      finish(d, other, lines(`⏰ ${nameOf(idle)} didn't move in time and forfeits.`)).catch((e) => console.error('[ttt duel] timeout', e));
    }, TURN_MS);
  };

  d.collector = d.msg.createMessageComponentCollector({ time: 30 * 60_000 });
  d.collector.on('collect', safeHandler('ttt-duel', async (btn) => {
    if (d.over) return btn.deferUpdate();
    const inDuel = btn.user.id === d.a.id || btn.user.id === d.b.id;
    if (btn.user.id !== players[turn].id) {
      return btn.reply({ content: inDuel ? `It's ${nameOf(players[turn])}'s turn.` : "You're not in this duel.", flags: MessageFlags.Ephemeral });
    }
    const cell = Number(btn.customId.split('_')[1]);
    if (b[cell] !== EMPTY) return btn.reply({ content: 'That square is taken.', flags: MessageFlags.Ephemeral });
    b[cell] = markOf(players[turn]);
    const win = winLineAt(b, cell);
    const upd = (x) => btn.update(x);
    if (win) return finish(d, players[turn], lines(`${emoji(players[turn])} Three in a row!`, win), (x) => btn.update({ ...x, components: boardButtons(b, 'tttd', { disabled: true, win }) }));
    if (isFull(b)) return draw(d, lines('The board is full.'), (x) => btn.update({ ...x, components: boardButtons(b, 'tttd', { disabled: true }) }));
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

export const tictactoeCommand = {
  name: 'tictactoe', aliases: ['ttt', 'tiktaktoe', 'tic', 'xo'], category: 'originals',
  usage: 'tictactoe @user <coin> <amount>',
  description: 'Challenge a player to tic-tac-toe for a pot',
  details: [
    `**Duel:** \`${P}ttt @user eth $10\`. Once they accept, a random player starts as ❌ and the other is ⭕.`,
    'Take turns pressing an empty square. Get three in a row — across, down or diagonal — to win both stakes. A full board is a draw and both stakes come back.',
    `You have ${TURN_MS / 1000}s per move; not moving in time forfeits the game.`,
    'Tic-Tac-Toe is player-vs-player only (a game against the bot would always end in a draw).',
  ].join('\n'),
  async run(ctx) {
    if (looksLikeDuel(ctx.args)) return playDuel(ctx);
    return ctx.fail(`Tic-Tac-Toe is player-vs-player. Challenge someone: \`${P}ttt @user eth $10\`.`);
  },
};

// exported for tests
export const _ttt = { newBoard, winLineAt, isFull, renderText, LINES, X, O };
