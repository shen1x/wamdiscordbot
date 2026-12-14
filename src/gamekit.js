// Shared building blocks for every casino game: argument parsing, taking bets, and result cards.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COINS, GAME_COINS, COIN_EXEMPT_IDS } from './config.js';
import { holdBet } from './inplay.js';
import {
  COLORS, makeEmbed, fmtAmount, fmtUsd, coinImage, coinAmount, coinAmountSigned, parseAmount, resolveCoin, outcomeBlock,
} from './util.js';
import { recordBet } from './history.js';
import { freeGame, noteSkipped } from './freeplay.js';
import { topUpFromVault, vaultSpendUsd } from './usernames.js';

export const COIN_LIST = Object.keys(COINS).map((s) => `\`${s.toLowerCase()}\``).join(' ');
export const AMOUNT_HELP = 'Use coins like `0.01` or `250`, dollars like `$10`, `1k` or `2.5m`, or `half` / `all`.';
export const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** Reads a coin argument. Replies with an error and returns null if it's missing or unknown. */
export async function needCoin(ctx, arg) {
  // "!bj all eth sol": all of several named coins at once (the biggest leads, the rest ride along)
  if (arg && ['games', 'originals'].includes(ctx.command?.category) && ctx.args?.some(isAllIn)) {
    const named = [...new Set(ctx.args.map((a) => resolveCoin(a)).filter(Boolean))];
    if (named.length > 1) {
      for (const c of named) {
        const problem = coinProblem(ctx.command?.name, c, ctx.user?.id);
        if (problem) { await ctx.fail(problem); return null; }
      }
      const held = named.filter((c) => ctx.store.get(ctx.user.id, c) > 0);
      if (!held.length) { await ctx.fail(`You don't hold any ${named.join(' or ')}.`); return null; }
      ctx.walletAllIn = true;
      ctx.allInCoins = held;
      return held.reduce((a, b) => (ctx.market.usd(b, ctx.store.get(ctx.user.id, b)) > ctx.market.usd(a, ctx.store.get(ctx.user.id, a)) ? b : a));
    }
  }
  // "!bj all" with no coin: bet from whichever coin you hold the most of (in dollars).
  if (!arg && ['games', 'originals'].includes(ctx.command?.category) && ctx.args?.some(isAllWord)) {
    const best = biggestCoin(ctx, ctx.command?.name);
    if (best) {
      // all/max with no coin bets the WHOLE wallet (the biggest coin leads, the rest ride along); half stays one coin
      if (ctx.args.some(isAllIn)) ctx.walletAllIn = true;
      return best;
    }
  }
  const coin = resolveCoin(arg);
  const allowed = allowedCoins(ctx.command?.name, ctx.user?.id);
  const list = allowed ? allowed.map((c) => `\`${c.toLowerCase()}\``).join(' ') : COIN_LIST;
  if (!coin) {
    await ctx.fail(arg ? `\`${arg}\` isn't a coin. Pick one of: ${list}` : `Which coin? ${allowed ? 'This game takes' : 'Pick one of'}: ${list}`);
    return null;
  }
  const problem = coinProblem(ctx.command?.name, coin, ctx.user?.id);
  if (problem) { await ctx.fail(problem); return null; }
  return coin;
}

export const isAllWord = (t) => /^(all|max|half)$/i.test(t ?? '');

/** The coin (allowed for this game) you hold the most of in dollars, or null if your wallet is empty. */
export function biggestCoin(ctx, game) {
  const coins = allowedCoins(game, ctx.user.id) ?? Object.keys(COINS);
  let best = null;
  let bestUsd = 0;
  for (const c of coins) {
    const units = ctx.store.get(ctx.user.id, c);
    const usd = units > 0 ? ctx.market.usd(c, units) : 0;
    if (units > 0 && (best === null || usd > bestUsd)) { best = c; bestUsd = usd; }
  }
  return best;
}

/** The coins a game accepts, or null if it takes every coin. */
export function allowedCoins(game, uid) {
  if (uid && COIN_EXEMPT_IDS.has(uid)) return null; // exempt players can use every coin
  const list = GAME_COINS[game];
  return list?.length ? list : null;
}

/** Returns an error message if `coin` can't be used for `game`, otherwise null. */
export function coinProblem(game, coin, uid) {
  const allowed = allowedCoins(game, uid);
  if (!allowed || allowed.includes(coin)) return null;
  return `**${game[0].toUpperCase() + game.slice(1)}** only takes ${allowed.map((c) => `**${c}**`).join(' or ')}, not ${coin}.\nSwap first: \`!swap ${coin.toLowerCase()} ${allowed[0].toLowerCase()} all\` (or just \`!swap\`).`;
}

const looksLikeAmount = (t) => /^(all|max|half)$/i.test(t) || /^\$?(\d[\d,]*\.?\d*|\.\d+)(k|m)?(\$|usd)?$/i.test(t);

/**
 * Lets games take their arguments in any order:
 *   !roulette usdt 500 red  ·  !roulette 500 usdt red  ·  !roulette red 500 usdt   all work.
 * The coin is the first coin name, the amount is the first amount-looking word, and
 * everything else stays in order. Returns [coin, amount, ...rest].
 */
export function betArgs(args) {
  const coinIdx = args.findIndex((a) => resolveCoin(a));
  const amountIdx = args.findIndex((a, i) => i !== coinIdx && looksLikeAmount(a ?? ''));
  // With all/max, extra coin names ("!bj all eth sol") are part of the bet, not game options
  const multi = /^(all|max)$/i.test(args[amountIdx] ?? '');
  const rest = args.filter((a, i) => i !== coinIdx && i !== amountIdx && !(multi && resolveCoin(a)));
  return [args[coinIdx], args[amountIdx], ...rest];
}

const isAllIn = (t) => /^(all|max)$/i.test(t ?? '');

/**
 * Warns before an all-in bet and shows what's at stake. Resolves true if the player confirms.
 * The warning is removed on confirm, or turned into a "cancelled" note otherwise.
 */
export async function confirmAllIn(ctx, coin, units, what = 'bet', sides = []) {
  const stakes = [{ c: coin, units }, ...sides];
  const usd = stakes.reduce((t, x) => t + ctx.market.usd(x.c, x.units), 0);
  const game = ctx.command?.name ? `**${cap(ctx.command.name)}**` : 'this';
  const whole = sides.length > 0;
  const msg = await ctx.reply({
    embeds: [makeEmbed({
      user: ctx.user,
      color: COLORS.pending,
      title: '⚠️ All-in warning',
      thumbnail: coinImage(coin) ?? undefined,
      description: (whole
        ? [
          `You're about to ${what} **${ctx.allInCoins ? `all of your ${stakes.map((x) => x.c).join(', ')}` : 'your entire wallet'}** on ${game}:`,
          `### ${fmtUsd(usd)} total`,
          ...stakes.map((x) => `${coinAmount(x.units, x.c)} ${x.c} · ${fmtUsd(ctx.market.usd(x.c, x.units))}`),
          '',
          `Every coin wins or loses together. If you lose, ${ctx.allInCoins ? 'all of these are gone' : 'your wallet is emptied'}. Are you sure?`,
        ]
        : [
          `You're about to ${what} **all of your ${COINS[coin].name}** on ${game}:`,
          `### ${coinAmount(units, coin)} ${coin} · ${fmtUsd(usd)}`,
          'If you lose, all of it is gone. Are you sure?',
        ]).join('\n'),
      footer: 'Expires in 30 seconds',
    })],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('allin_yes').setLabel(`Go all in (${fmtUsd(usd)})`).setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('allin_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    )],
  });
  const i = await msg.awaitMessageComponent({
    time: 30_000,
    filter: async (x) => {
      if (x.user.id === ctx.user.id) return true;
      await x.reply({ content: "This isn't your bet.", flags: MessageFlags.Ephemeral }).catch(() => {});
      return false;
    },
  }).catch(() => null);
  if (i?.customId === 'allin_yes') {
    await i.deferUpdate().catch(() => {});
    await msg.delete().catch(() => msg.edit({ components: [] }).catch(() => {}));
    return true;
  }
  const cancelled = { embeds: [makeEmbed({ user: ctx.user, color: COLORS.push, description: i ? 'Cancelled. Nothing was bet.' : 'Timed out. Nothing was bet.' })], components: [] };
  if (i) await i.update(cancelled).catch(() => {});
  else await msg.edit(cancelled).catch(() => {});
  return false;
}

/**
 * "!bj all" with no coin: every coin in the wallet is bet. The game is played with the biggest coin
 * (`coin`); the other coins ride along and are paid at the same multiplier when the bet is recorded
 * (see settleWholeWallet in history.js). Returns the lead coin's bet, or null if cancelled.
 */
async function takeWholeWallet(ctx, coin) {
  const uid = ctx.user.id;
  const playable = ctx.allInCoins ?? allowedCoins(ctx.command?.name, uid) ?? Object.keys(COINS);
  const holdings = () => playable.filter((c) => c !== coin).map((c) => ({ c, units: ctx.store.get(uid, c) })).filter((x) => x.units > 0);
  if (!(await confirmAllIn(ctx, coin, ctx.store.get(uid, coin), 'bet', holdings()))) return null;
  // Take the wallet as it is right now (it may have changed during the warning)
  const bet = ctx.store.get(uid, coin);
  const sides = holdings();
  if (!(bet > 0) || !ctx.store.take(uid, coin, bet)) { await ctx.fail(`Your **${coin}** is gone. Nothing was bet.`); return null; }
  for (const x of sides) ctx.store.take(uid, x.c, x.units);
  // Crash protection: these coins are in play until the game records the result.
  for (const x of [{ c: coin, units: bet }, ...sides]) holdBet(ctx.store, uid, x.c, x.units, ctx.command?.name, ctx.message?.channelId ?? ctx.message?.channel?.id);
  ctx.allIn = { coin, sides, settled: null };
  return bet;
}

/** Validates and removes a bet from the player's wallet. Replies with an error and returns null if it fails. */
export async function takeBet(ctx, coin, text) {
  const balance = ctx.store.get(ctx.user.id, coin);
  const bet = parseAmount(text, coin, balance, ctx.market.prices[coin]);
  if (!bet) {
    if (isAllWord(text) && balance <= 0 && vaultSpendUsd(ctx.store, ctx.market, ctx.user.id) > 0) {
      await ctx.fail(`Your wallet has no **${coin}**, so \`${text}\` is nothing. Bet an amount instead (like \`$100m\`) and it comes out of your vault automatically.`);
      return null;
    }
    await ctx.fail(text ? `\`${text}\` isn't a valid amount (or it's too small). ${AMOUNT_HELP}` : `How much do you want to bet? ${AMOUNT_HELP}`);
    return null;
  }
  if (freeGame(ctx.user.id, ctx.command?.name)) { ctx.walletAllIn = false; noteSkipped(ctx, bet); return bet; } // free play: nothing is taken
  if (ctx.walletAllIn && isAllIn(text)) return takeWholeWallet(ctx, coin);
  if (isAllIn(text) && bet <= balance && !(await confirmAllIn(ctx, coin, bet))) return null;
  // Not enough in the wallet: the rest comes from the player's vault automatically (topUpFromVault in usernames.js).
  if (bet > balance && !isAllWord(text)) {
    const fromVault = topUpFromVault(ctx.store, ctx.market, ctx.user.id, coin, bet - balance);
    if (fromVault > 0) ctx.fromVault = (ctx.fromVault ?? 0) + fromVault;
  }
  if (!ctx.store.take(ctx.user.id, coin, bet)) {
    const inVault = vaultSpendUsd(ctx.store, ctx.market, ctx.user.id);
    await ctx.fail(`You don't have enough **${coin}**.\nYou have \`${fmtAmount(balance, coin)}\` (≈ ${fmtUsd(ctx.market.usd(coin, balance))}) but tried to bet \`${fmtAmount(bet, coin)}\` (≈ ${fmtUsd(ctx.market.usd(coin, bet))}).${inVault > 0 ? `\nYour vault only has ${fmtUsd(inVault)}, not enough to cover the rest.` : ''}`);
    return null;
  }
  holdBet(ctx.store, ctx.user.id, coin, bet, ctx.command?.name, ctx.message?.channelId ?? ctx.message?.channel?.id); // crash protection
  return bet;
}

// Game cards show the logo of the coin being bet in the corner (falls back to the game icon).
export const pendingEmbed = (ctx, game, title, text, coin) =>
  makeEmbed({
    user: ctx.user, title, color: COINS[coin].color, icon: game, thumbnail: coinImage(coin),
    // short status lines ("Flipping...") become a headline; boards and prompts are left as they are
    description: /^#|\n/.test(text) ? text : `### ${text}`,
  });

/** Compact result card: the outcome line and the new balance. Payout must already be paid. */
export function resultEmbed(ctx, { game, title, description, coin, bet, payout }) {
  const bonusBefore = ctx.vaultBonus ?? 0;
  recordBet(ctx, game, coin, bet, payout);
  const bonus = (ctx.vaultBonus ?? 0) - bonusBefore; // vault interest paid on this win (see vaultboost.js)
  const { head, line: outLine } = outcomeBlock({ coin, bet, payout, balance: ctx.store.get(ctx.user.id, coin), market: ctx.market, all: ctx.allIn?.settled });
  let line = bonus > 0 ? `${outLine}\n-# 🏦 +${fmtUsd(bonus)} vault interest` : outLine;
  if (ctx.fromVault > 0) line += `\n-# 🏦 ${fmtUsd(ctx.fromVault)} of this bet came from your vault`;
  return makeEmbed({
    user: ctx.user, title, color: COINS[coin].color, icon: game, thumbnail: coinImage(coin),
    description: `${head}\n${description}\n${line}`,
  });
}

/** Ends an interactive game: pays out, records it, and swaps the message to the result card. */
export async function finishGame(ctx, target, opts) {
  if (opts.payout > 0) ctx.store.add(ctx.user.id, opts.coin, opts.payout);
  const embed = resultEmbed(ctx, opts);
  if (opts.image) embed.setImage(opts.image);
  // opts.files replaces any earlier picture on the message (used by crash's chart)
  const payload = { embeds: [embed], components: opts.components ?? [], ...(opts.files ? { files: opts.files, attachments: [] } : {}) };
  return typeof target.update === 'function' && !target.replied && !target.deferred ? target.update(payload) : target.edit(payload);
}
