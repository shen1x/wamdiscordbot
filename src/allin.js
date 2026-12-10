// !cf all — one coinflip for every coin in your wallet.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COINS, HOUSE_EDGE } from './config.js';
import { COLORS, makeEmbed, fmtUsd, coinAmount, coinAmountSigned, randInt, sleep, safeHandler } from './util.js';
import { recordBet } from './history.js';
import { allowedCoins } from './gamekit.js';
import { holdBet } from './inplay.js';

const MULT = 2 * (1 - HOUSE_EDGE);

export async function coinflipEverything(ctx, sideArg) {
  const { store, market, user } = ctx;
  const side = { h: 'heads', heads: 'heads', t: 'tails', tails: 'tails' }[(sideArg ?? 'heads').toLowerCase()];
  if (!side) return ctx.fail('Pick `heads` or `tails`, e.g. `!cf all tails`.');

  // Only the coins coinflip accepts are bet; everything else in the wallet is left alone.
  const playable = allowedCoins('coinflip', user.id) ?? Object.keys(COINS);
  const held = () => playable.filter((c) => store.get(user.id, c) > 0);
  const coins = held();
  if (!coins.length) return ctx.fail(`You don't hold any ${playable.join(' or ')}. Coinflip only takes those coins; use \`!swap\` to get some.`);
  const total = coins.reduce((s, c) => s + market.usd(c, store.get(user.id, c)), 0);
  const top = coins.reduce((a, b) => (market.usd(b, store.get(user.id, b)) > market.usd(a, store.get(user.id, a)) ? b : a));

  const stakeLines = coins.map((c) => `${coinAmount(store.get(user.id, c), c)} ${c}`).join(' · ');
  const msg = await ctx.reply({
    embeds: [makeEmbed({
      user, title: '🪙 Coinflip everything', color: COINS[top].color,
      description: `You're betting **all your ${playable.length < Object.keys(COINS).length ? playable.join(' and ') : 'coins'}** (${fmtUsd(total)}) on **${side}**:\n${stakeLines}\n\nWin: every coin × ${MULT.toFixed(2)} · Lose: everything`,
    })],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('cfall_go').setLabel(`Flip it (${side})`).setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('cfall_cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    )],
  });

  const collector = msg.createMessageComponentCollector({ time: 30_000 });
  let settled = false;
  collector.on('collect', safeHandler('cf-all', async (i) => {
    if (i.user.id !== user.id) return i.reply({ content: "This isn't your flip.", flags: MessageFlags.Ephemeral });
    if (settled) return i.deferUpdate();
    settled = true;
    collector.stop();
    if (i.customId === 'cfall_cancel') {
      return i.update({ embeds: [makeEmbed({ user, color: COLORS.push, description: 'Cancelled. Nothing was bet.' })], components: [] });
    }

    // Take the whole wallet as it is right now
    const bets = held().map((c) => ({ c, bet: store.get(user.id, c) }));
    for (const b of bets) store.take(user.id, b.c, b.bet);
    for (const b of bets) holdBet(store, user.id, b.c, b.bet, 'coinflip', msg.channelId); // crash protection
    const stakeUsd = bets.reduce((s, b) => s + market.usd(b.c, b.bet), 0);

    await i.update({ embeds: [makeEmbed({ user, title: '🪙 Coinflip everything', color: COINS[top].color, description: `Flipping ${fmtUsd(stakeUsd)} on **${side}**...` })], components: [] });
    await sleep(1500);

    const result = randInt(0, 1) ? 'heads' : 'tails';
    const won = result === side;
    const lines = [];
    let resultUsd = 0;
    for (const b of bets) {
      const payout = won ? Math.floor(b.bet * MULT) : 0;
      if (payout) store.add(user.id, b.c, payout);
      recordBet({ store, market, user }, 'coinflip', b.c, b.bet, payout);
      resultUsd += market.usd(b.c, payout);
      lines.push(won ? `${coinAmountSigned(payout - b.bet, b.c)} ${b.c}` : `${coinAmount(b.bet, b.c)} ${b.c}`);
    }

    return msg.edit({
      embeds: [makeEmbed({
        user,
        title: `🪙 ${result[0].toUpperCase() + result.slice(1)} · ${won ? 'You win!' : 'You lose'}`,
        color: COINS[top].color,
        description: [
          won ? `### +${fmtUsd(resultUsd - stakeUsd)}` : `### -${fmtUsd(stakeUsd)}`,
          `You called ${side} with everything coinflip accepts.${won ? ` Those coins are now worth ${fmtUsd(resultUsd)}.` : ''}`,
          lines.join('\n'),
        ].join('\n'),
      })],
    });
  }));
  collector.on('end', () => {
    if (!settled) msg.edit({ embeds: [makeEmbed({ user, color: COLORS.push, description: 'Timed out. Nothing was bet.' })], components: [] }).catch(() => {});
  });
}
