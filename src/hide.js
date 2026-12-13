// !hide — players worth $2m or more can hide their wallet from !stalk and from the money leaderboards (not the Ranked board).
//
//   !hide          turn hiding on or off
//   !hide on|off   set it directly
//
// Hiding only works while the wallet is worth at least HIDE.minUsd. If it drops below that, the player
// shows up again; once they're back over it, they're hidden again (the setting is remembered).

import { COINS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, errorEmbed, fmtUsd, iconImage } from './util.js';

export const HIDE = { minUsd: 2_000_000 }; // $2m and over can hide

const worth = (market, u) => Object.entries(u?.balances ?? {}).reduce((s, [c, units]) => s + (COINS[c] && units > 0 ? market.usd(c, units) : 0), 0);

/** True if this player has hiding turned on AND is currently worth $2m or more. */
export function isHidden(store, market, uid) {
  const u = store.peek(uid);
  return !!u?.hidden && worth(market, u) >= HIDE.minUsd;
}

export const hideCommand = {
  name: 'hide', aliases: ['unhide', 'private'], category: 'wallet',
  usage: 'hide [on|off]',
  description: `Hide your wallet from !stalk and the money leaderboards (wallets worth ${fmtUsd(HIDE.minUsd)}+)`,
  details: [
    `\`${P}hide\` turns hiding on or off. While it's on, \`${P}stalk\` can't see your wallet and you don't appear on the Richest, Wagered or Profit \`${P}leaderboard\`. You still show on the Ranked board.`,
    `Only works while your wallet is worth **${fmtUsd(HIDE.minUsd)} or more**. If you drop below that you show up again, and you're hidden again once you're back up.`,
  ].join('\n'),
  async run(ctx) {
    const { store, market, user } = ctx;
    const u = store.user(user.id);
    const arg = ctx.args[0]?.toLowerCase();
    // "!hide lb" / "!hide leaderboard": keep just your balance off the money leaderboards (no $2m floor, separate from wallet hiding).
    if (['lb', 'leaderboard', 'board', 'top'].includes(arg)) {
      u.lb = 'hide'; store.dirty = true;
      return ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.info, title: '📊 Hidden from the leaderboard', thumbnail: iconImage('hidden'),
        description: `Your balance won't show on \`${P}lb\` to anyone. Put it back with \`${P}show lb\`.` })] });
    }
    const typedUnhide = /^\S*unhide$/i.test((ctx.message?.content ?? '').trim().split(/\s+/)[0] ?? ''); // "!unhide"
    const want = typedUnhide ? false : arg === 'on' ? true : arg === 'off' ? false : !u.hidden;
    const value = worth(market, u);

    if (want) {
      if (value < HIDE.minUsd) {
        // Under the $2m line: just a short "couldn't hide" note (no usage line).
        return ctx.reply({ embeds: [errorEmbed(user, "Couldn't hide your wallet..")] });
      }
      u.hidden = true;
      store.dirty = true;
      return ctx.reply({
        embeds: [makeEmbed({
          user, color: COLORS.info, title: 'Wallet hidden', thumbnail: iconImage('hidden'),
          description: [
            `\`${P}stalk\` can't see your wallet and you're off the money leaderboards (you still show on the Ranked board).`,
            `If your wallet drops below ${fmtUsd(HIDE.minUsd)} you'll show up again until you're back up.`,
            `Turn it off with \`${P}hide off\`.`,
          ].join('\n'),
        })],
      });
    }

    if (!u.hidden) return ctx.fail(`Your wallet isn't hidden. Turn it on with \`${P}hide\`.`);
    u.hidden = false;
    store.dirty = true;
    return ctx.reply({
      embeds: [makeEmbed({ user, color: COLORS.push, title: '👀 Wallet visible', description: `Anyone can \`${P}stalk\` you again and you're back on the leaderboard.` })],
    });
  },
};
