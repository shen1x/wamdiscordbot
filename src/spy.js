// Spy perk: a one-time $5m purchase that lets a player see hidden (!hide) wallets with !stalk / !spy @user.
//
//   !spy                 your perk status and price
//   !spy buy [coin]      buy it: paid from your biggest coins, or all in one coin (e.g. !spy buy sol). Asks first.
//   !spy @user [coin]    look at someone's wallet, hidden or not (same as !stalk once you own the perk)
//
// The perk is permanent. The payment isn't sent to anyone.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COINS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, coinAmount, resolveCoin, scale, safeHandler, iconImage } from './util.js';
import { charge, walletUsd } from './usernames.js';

export const SPY = { costUsd: 5_000_000 };

export const hasSpy = (store, uid) => !!store.peek(uid)?.spy;

/** Takes the price from one coin. Returns what was taken, or null if that coin isn't worth enough. */
function chargeCoin(store, market, uid, coin, usd) {
  const price = market.prices[coin];
  if (!(price > 0)) return null;
  const units = Math.ceil((usd / price) * scale(coin));
  if (!store.take(uid, coin, units)) return null;
  return [{ c: coin, units }];
}

function statusEmbed(ctx) {
  const owned = hasSpy(ctx.store, ctx.user.id);
  return makeEmbed({
    user: ctx.user,
    title: '🕵️ Spy',
    color: owned ? COLORS.win : COLORS.info,
    thumbnail: iconImage('hidden'),
    description: owned
      ? `You own the Spy perk. \`${P}stalk @user\` (or \`${P}spy @user\`) shows wallets even when they're hidden.`
      : [
        `See wallets that players hid with \`${P}hide\`.`,
        `One-time price: **${fmtUsd(SPY.costUsd)}**, paid in any coin.`,
        '',
        `\`${P}spy buy\` pays from your biggest coins · \`${P}spy buy sol\` pays it all in SOL`,
      ].join('\n'),
  });
}

/** `!spy buy [coin]`: confirm, then charge and grant the perk. */
export async function buySpy(ctx, coinArg) {
  const { store, market, user } = ctx;
  if (hasSpy(store, user.id)) return ctx.fail('You already own the Spy perk.');
  const coin = coinArg ? resolveCoin(coinArg) : null;
  if (coinArg && !coin) return ctx.fail(`\`${coinArg}\` isn't a coin. Coins: ${Object.keys(COINS).map((c) => `\`${c.toLowerCase()}\``).join(' ')}`);
  const can = () => (coin ? market.usd(coin, store.get(user.id, coin)) : walletUsd(store, market, user.id)) >= SPY.costUsd - 0.005;
  if (!can()) {
    const have = coin ? market.usd(coin, store.get(user.id, coin)) : walletUsd(store, market, user.id);
    return ctx.fail(`Spy costs **${fmtUsd(SPY.costUsd)}**. Your ${coin ? `${coin} is` : 'wallet is'} worth ${fmtUsd(have)}.`);
  }

  const msg = await ctx.reply({
    embeds: [makeEmbed({
      user, color: COLORS.pending, title: '🕵️ Buy Spy?', thumbnail: iconImage('hidden'),
      description: `Buy the Spy perk for **${fmtUsd(SPY.costUsd)}**${coin ? ` in ${coin}` : ', paid from your biggest coins first'}?\nIt's permanent: you'll be able to see hidden wallets.`,
    })],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('spy_yes').setLabel(`Buy for ${fmtUsd(SPY.costUsd)}`).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('spy_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    )],
  });
  const i = await msg.awaitMessageComponent({
    time: 30_000,
    filter: async (b) => {
      if (b.user.id === user.id) return true;
      await b.reply({ content: "This isn't your purchase.", flags: MessageFlags.Ephemeral }).catch(() => {});
      return false;
    },
  }).catch(() => null);
  const done = (color, description) => ({ embeds: [makeEmbed({ user, color, description })], components: [] });
  if (!i) return msg.edit(done(COLORS.push, 'Timed out. Nothing was charged.')).catch(() => {});
  if (i.customId === 'spy_no') return i.update(done(COLORS.push, 'Cancelled. Nothing was charged.'));

  // Check again and charge in one go (balances may have changed while the button was up).
  if (hasSpy(store, user.id)) return i.update(done(COLORS.push, 'You already own the Spy perk.'));
  const paid = can() ? (coin ? chargeCoin(store, market, user.id, coin, SPY.costUsd) : charge(store, market, user.id, SPY.costUsd)) : null;
  if (!paid) return i.update(done(COLORS.lose, `**⚠️ You can't afford ${fmtUsd(SPY.costUsd)} anymore.**\nNothing was charged.`));
  store.user(user.id).spy = { since: Date.now(), paidUsd: SPY.costUsd };
  store.dirty = true;
  return i.update({
    embeds: [makeEmbed({
      user, color: COLORS.win, title: '🕵️ Spy unlocked', thumbnail: iconImage('hidden'),
      description: `Paid ${paid.map((x) => `${coinAmount(x.units, x.c)} ${x.c}`).join(' · ')} (${fmtUsd(SPY.costUsd)})\n\`${P}stalk @user\` now shows hidden wallets too.`,
    })],
    components: [],
  });
}

export { statusEmbed as spyStatusEmbed };
