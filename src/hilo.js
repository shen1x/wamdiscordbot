// !hilo — roll 0.00–100.00 over or under your number (the slider game).
//
//   !hilo <coin> <amount>                    roll over 50 (50% chance, 1.98×)
//   !hilo <coin> <amount> over 75            win if the roll is above 75.00 (25%, 3.96×)
//   !hilo <coin> <amount> under 10           win if the roll is below 10.00 (10%, 9.90×)
//   !hilo <coin> <amount> 3x  /  25%         pick by multiplier or by win chance (rolls over)
//
// Multiplier = 99 ÷ win chance (1% house edge). Win chance can be 0.01%–98%.
// After a roll: Bet again, or Bet again with the side switched (same win chance).

import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COINS, PREFIX as P } from './config.js';
import { makeEmbed, coinAmount, coinImage, fmtUsd, randInt, sleep, safeHandler } from './util.js';
import { assist } from './rig.js';
import { needCoin, betArgs, takeBet, finishGame } from './gamekit.js';
import { renderHilo } from './hilochart.js';
import { chartsAvailable } from './canvas.js';
import { holdBet } from './inplay.js';

const EDGE = 99;            // multiplier = 99 / chance
const MIN_CHANCE = 0.01;
const MAX_CHANCE = 98;
const RECENT = 5;
const PLAY_AGAIN_MS = 60_000;

const floor = (x, d) => Math.floor(x * 10 ** d + 1e-9) / 10 ** d;
const chanceOf = (side, target) => (side === 'over' ? 100 - target : target);
const multOf = (chance) => floor(EDGE / chance, 4);
const fmtX = (x) => `${x >= 100 ? x.toFixed(2) : x.toFixed(4)}×`;

/** Reads "over 75", "under 10", "3x", "25%" (any order). Returns { side, target } or an error string. */
export function parsePick(words) {
  let side = 'over';
  let target = 50;
  for (const raw of words) {
    const w = String(raw).toLowerCase();
    if (['over', 'o', 'hi', 'high', 'h', '>'].includes(w)) { side = 'over'; continue; }
    if (['under', 'u', 'lo', 'low', 'l', '<'].includes(w)) { side = 'under'; continue; }
    const m = w.match(/^(\d+\.?\d*|\.\d+)(x|%)?$/);
    if (!m) return `I don't understand \`${raw}\`. Try \`over 50\`, \`under 25\`, \`2x\` or \`25%\`.`;
    const n = Number(m[1]);
    if (m[2] === 'x') { if (!(n > 1)) return 'The multiplier has to be above `1x`.'; target = 100 - EDGE / n; side = 'over'; }
    else if (m[2] === '%') { target = 100 - n; side = 'over'; }
    else target = n;
  }
  target = Math.round(target * 100) / 100;
  const chance = chanceOf(side, target);
  if (!(chance >= MIN_CHANCE && chance <= MAX_CHANCE)) {
    return `Win chance must be between ${MIN_CHANCE}% and ${MAX_CHANCE}%: roll **over** 2.00–99.99 or **under** 0.01–98.00.`;
  }
  return { side, target };
}

export const hiloCommand = {
  name: 'hilo', aliases: ['hl', 'hi-lo', 'hilow'], category: 'originals',
  usage: 'hilo <coin> <amount> [over|under] [number]',
  description: 'Roll 0–100 over or under your number. Riskier picks pay more',
  details: [
    'The game rolls **0.00–100.00**. Pick **over** or **under** a number; the smaller your win chance, the bigger the multiplier (99 ÷ win chance).',
    `\`${P}hilo usdt 10\` · over 50, 50% chance, **1.98×**`,
    `\`${P}hilo usdt 10 over 75\` · 25% chance, **3.96×**`,
    `\`${P}hilo usdt 10 under 10\` · 10% chance, **9.90×**`,
    `\`${P}hilo usdt 10 3x\` or \`${P}hilo usdt 10 25%\` · pick by multiplier or win chance`,
    'After each roll use **Bet again**, or bet again with the side switched.',
  ].join('\n'),
  async run(ctx) {
    const [coinArg, amountArg, ...rest] = betArgs(ctx.args);
    const coin = await needCoin(ctx, coinArg);
    if (!coin) return;
    const pick = parsePick(rest);
    if (typeof pick === 'string') return ctx.fail(pick);
    const bet = await takeBet(ctx, coin, amountArg);
    if (!bet) return;
    return play(ctx, { coin, bet, ...pick });
  },
};

async function play(ctx, { coin, bet, side, target }) {
  const { store, user } = ctx;
  const u = store.user(user.id);
  let gctx = ctx; // replays use a copy without the first bet's all-in details
  const charts = chartsAvailable();
  let msg = null;

  const frame = (o) => {
    const png = renderHilo({ ...o, recent: u.hiloRecent ?? [] });
    return png ? { files: [new AttachmentBuilder(png, { name: 'hilo.png' })], attachments: [] } : {};
  };
  const buttons = (s, t) => [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('hilo_again').setLabel(`Bet again · ${fmtUsd(ctx.market.usd(coin, bet))}`).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('hilo_switch')
      .setLabel(`Switch to Roll ${s === 'over' ? 'Under' : 'Over'} ${(100 - t).toFixed(2)}`).setStyle(ButtonStyle.Secondary),
  )];

  /** One roll. `via` is the message or button click to update. Returns the side/target used. */
  const roll = async (round, via) => {
    const chance = chanceOf(round.side, round.target);
    const mult = multOf(chance);
    const pickText = `Roll ${round.side === 'over' ? 'over' : 'under'} **${round.target.toFixed(2)}** · ${floor(chance, 4)}% · **${fmtX(mult)}**`;

    // 1) "Rolling…" with the slider set (no marker yet)
    const rolling = {
      embeds: [makeEmbed({
        user, title: '🎲 Hi-Lo', color: COINS[coin].color, thumbnail: coinImage(coin),
        description: `${pickText}\n${coinAmount(bet, coin)} ${coin} · rolling…`,
      }).setImage(charts ? 'attachment://hilo.png' : null)],
      components: [],
      ...frame({ side: round.side, target: round.target, mult, chance, roll: null }),
    };
    if (!via) msg = await ctx.reply(rolling);
    else if (typeof via.update === 'function') await via.update(rolling);
    else await via.edit(rolling);
    await sleep(800);

    // 2) result
    let n = randInt(0, 10_000) / 100;
    let won = round.side === 'over' ? n > round.target : n < round.target;
    if (!won && assist(user.id)) { n = round.side === 'over' ? round.target + Math.random() * (100 - round.target) : Math.random() * round.target; won = true; } // rigged ~90%
    u.hiloRecent = [...(u.hiloRecent ?? []), { roll: n, won }].slice(-RECENT);
    store.dirty = true;
    const f = frame({ side: round.side, target: round.target, mult, chance, roll: n, won });
    await finishGame(gctx, msg, {
      game: 'hilo', coin, bet, payout: won ? Math.floor(bet * mult) : 0,
      title: `🎲 ${n.toFixed(2)} · ${won ? 'Win' : 'Lose'}`,
      description: pickText,
      components: buttons(round.side, round.target),
      ...f, image: f.files ? 'attachment://hilo.png' : undefined,
    });
  };

  let round = { side, target };
  await roll(round, null);

  // Bet again / switch side, for a minute after each roll.
  const collector = msg.createMessageComponentCollector({ time: PLAY_AGAIN_MS });
  let busy = false;
  collector.on('collect', safeHandler('hilo', async (i) => {
    if (i.user.id !== user.id) return i.reply({ content: "This isn't your game. Start your own with `!hilo`.", flags: MessageFlags.Ephemeral });
    if (busy) return i.deferUpdate();
    if (!store.take(user.id, coin, bet)) {
      return i.reply({ content: `You need ${coinAmount(bet, coin)} ${coin} to bet again.`, flags: MessageFlags.Ephemeral });
    }
    holdBet(store, user.id, coin, bet, 'hilo', ctx.message?.channelId ?? ctx.message?.channel?.id); // crash protection
    busy = true;
    gctx = { ...ctx, allIn: undefined };
    collector.resetTimer();
    if (i.customId === 'hilo_switch') round = { side: round.side === 'over' ? 'under' : 'over', target: Math.round((100 - round.target) * 100) / 100 };
    try {
      await roll(round, i);
    } finally {
      busy = false;
    }
  }));
  collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));
}
