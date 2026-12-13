// Chat rewards: every 750 messages someone sends pays them $625k of a random coin, and the bot pings them
// in the channel where they hit it. The more they chat, the more they earn.
//
//   Anti-spam: a message only counts if it's at least 20 seconds after their last counted one and has
//   at least 4 characters. Bot commands (messages starting with the prefix) and bots don't count.
//   !chat [@user]   messages counted, progress to the next reward and total earned

import { COINS, PREFIX as P } from './config.js';
import { STREAK, streakMult, nextStreak, STREAK_TEXT, notifyAll, ASK_LINE, notifyAskRow } from './voice.js';
import { isBanned } from './bans.js';
import { vcBoost, vcBoostTag } from './boosts.js';
import { COLORS, makeEmbed, fmtUsd, coinAmountSigned, coinImage, randInt, scale, bar, badgeFor } from './util.js';
import { rewardsPaused } from './rewardpause.js';

export const CHAT = {
  rewardUsd: 625_000,  // paid every `every` counted messages (x the streak); a full 9-reward streak pays $375M
  every: 750,
  gapMs: 20_000,       // messages closer together than this don't count (stops spam)
  minLength: 4,
};

const chatOf = (store, uid) => (store.user(uid).chat ??= { count: 0, rewards: 0, earnedUsd: 0, last: 0 });

/** Call for every message. Counts it and pays + announces every CHAT.every messages. */
export async function countMessage({ message, store, market }) {
  if (message.author?.bot || !message.guild || isBanned(message.author.id)) return; // banned players earn nothing
  if (rewardsPaused(store)) return; // paused (a server was deleted, or an owner paused them)
  const text = message.content?.trim() ?? '';
  if (text.startsWith(P)) return;
  if (text.length < CHAT.minLength && !message.attachments?.size) return;
  const c = chatOf(store, message.author.id);
  const now = Date.now();
  if (now - c.last < CHAT.gapMs) return;
  // No counted message for 30+ minutes: the streak multiplier starts over.
  if (now - c.last > STREAK.idleMs) c.streak = 0;
  c.last = now;
  c.count += 1;
  store.dirty = true;
  if (c.count % CHAT.every) return;

  const coins = Object.keys(COINS);
  const coin = coins[randInt(0, coins.length - 1)];
  const price = market.prices[coin] || COINS[coin].price;
  const mult = streakMult(c.streak ?? 0);
  const boost = vcBoost(store, message.author.id); // pack booster (VC & chat)
  const units = Math.floor(((CHAT.rewardUsd * mult * boost) / price) * scale(coin));
  c.streak = nextStreak(c.streak); // back to 0 after the $125M reward
  store.add(message.author.id, coin, units);
  const usd = market.usd(coin, units);
  c.rewards += 1;
  c.earnedUsd += usd;
  if (c.notify === false || store.data.notifyAllOff?.chat) return; // !chat notify off / !notify off / owner !chat notify all off
  await message.channel.send({
    content: `<@${message.author.id}>${badgeFor(message.author.id)}`,
    embeds: [makeEmbed({
      title: '💬 Chat reward', color: COINS[coin].color, thumbnail: coinImage(coin) ?? undefined,
      description: `### +${fmtUsd(usd)}${mult > 1 ? ` · ${mult}x streak` : ''}${boost > 1 ? ` · 🚀 ${boost}x booster` : ''}\n${coinAmountSigned(units, coin)} ${coin} for hitting **${c.count.toLocaleString('en-US')} messages**!\nTotal earned from chatting: **${fmtUsd(c.earnedUsd)}**. Next reward at ${(c.count + CHAT.every).toLocaleString('en-US')} messages ${c.streak === 0 && mult > 1 ? 'starts your streak over (that was the top reward).' : `pays **${streakMult(c.streak)}x** if you keep chatting (30+ min quiet resets it).`}\n${ASK_LINE}\n-# Note: this is fake crypto.`,
    })],
    components: [notifyAskRow('chat', message.author.id)],
    allowedMentions: { users: [message.author.id] },
  }).catch((err) => console.warn(`[chat] couldn't post in #${message.channel?.name}: ${err.message}`));
}

export const chatCommand = {
  name: 'chat', aliases: ['messages', 'msgs'], category: 'wallet',
  usage: 'chat [@user|userID]  ·  chat notify on|off', description: `Chat rewards (every ${CHAT.every} messages pays ${fmtUsd(CHAT.rewardUsd).replace('.00', '')} of a random coin)`,
  details: `Every **${CHAT.every} messages** you send pays **${fmtUsd(CHAT.rewardUsd)}** of a random coin, and the bot pings you in that channel. **Streak:** rewards in a row pay ${STREAK_TEXT}; 30+ minutes without a counted message resets it. To stop spam, a message only counts if it's ${CHAT.gapMs / 1000}+ seconds after your last counted one. Messages under ${CHAT.minLength} characters and bot commands don't count.`,
  async run(ctx) {
    // !chat notify on|off: turn the reward ping on or off (rewards are still paid either way).
    if (ctx.args[0]?.toLowerCase() === 'notify') {
      if (ctx.args[1]?.toLowerCase() === 'all') return notifyAll(ctx, 'chat');
      const want = ctx.args[1]?.toLowerCase();
      const s = (ctx.store.user(ctx.user.id).chat ??= { count: 0, rewards: 0, earnedUsd: 0, last: 0 });
      if (want !== 'on' && want !== 'off') {
        return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: 'Chat reward notifications', color: COLORS.info, description: `Currently **${s.notify === false ? 'off' : 'on'}**.\nUse \`!chat notify off\` or \`!chat notify on\`.` })] });
      }
      s.notify = want === 'on';
      ctx.store.dirty = true;
      return ctx.reply({
        embeds: [makeEmbed({
          user: ctx.user, title: `Chat reward notifications ${want}`, color: want === 'on' ? COLORS.win : COLORS.push,
          description: want === 'on' ? 'The bot will ping you when you earn a chat reward.' : "You won't be pinged anymore. You still get paid; check your progress with \`!chat\`.",
        })],
      });
    }
    const target = ctx.args[0] ? await ctx.resolveUser(ctx.args[0]) : ctx.user;
    if (!target) return ctx.fail("I couldn't find that user.");
    const c = ctx.store.peek(target.id)?.chat ?? { count: 0, rewards: 0, earnedUsd: 0 };
    const nextMult = streakMult(!c.last || Date.now() - c.last > STREAK.idleMs ? 0 : (c.streak ?? 0));
    const into = c.count % CHAT.every;
    return ctx.reply({
      embeds: [makeEmbed({
        user: target, title: '💬 Chat rewards', color: COLORS.info,
        description: [
          `**Messages counted:** ${c.count.toLocaleString('en-US')}`,
          `**Rewards:** ${c.rewards} · **Earned:** ${fmtUsd(c.earnedUsd)}`,
          '',
          `**Streak:** next reward **${nextMult}x** (${fmtUsd(CHAT.rewardUsd * nextMult).replace('.00', '')})${nextMult > 1 ? ' · 30+ min quiet resets it' : ''}`,
          ...(vcBoostTag(ctx.store, target.id) ? [vcBoostTag(ctx.store, target.id)] : []),
          `Next reward: \`${bar(into / CHAT.every, 14)}\` ${CHAT.every - into} messages left`,
          `-# Messages under ${CHAT.minLength} characters, sent less than ${CHAT.gapMs / 1000} seconds apart, or bot commands don't count.`,
        ].join('\n'),
      })],
      allowedMentions: { parse: [] },
    });
  },
};
