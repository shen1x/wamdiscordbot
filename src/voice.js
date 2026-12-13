// Voice chat rewards: every full hour someone spends in a voice channel earns them $625k of a random coin (plus the streak).
// The bot pings them in that voice channel's text chat when they get it.
//
//   Checked once a minute. Only real people count (no bots), and the server's AFK channel doesn't count.
//   Progress toward the next hour is saved, so leaving and coming back (or a bot restart) keeps it.
//   !vc [@user]   voice hours, progress to the next reward and total earned

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } from 'discord.js';
import { COINS, OWNER_IDS } from './config.js';
import { isBanned } from './bans.js';
import { rewardsPaused } from './rewardpause.js';
import { vcBoost, vcBoostTag } from './boosts.js';
import { COLORS, makeEmbed, fmtUsd, coinAmountSigned, coinImage, discordTime, randInt, scale, bar, badgeFor } from './util.js';

export const VC = {
  rewardUsd: 625_000,       // paid every full hour in voice (x the streak); a full 9-hour streak pays $375M
  hourMs: 60 * 60 * 1000,
  tickMs: 60 * 1000,        // how often voice channels are checked
};

// Streak multiplier for rewards in a row (base $625k; raised back up Dec 11 so the top reward is $125M again):
//   1st 1x ($625k) · 2nd 4x ($2.5M) · 3rd 10x ($6.25M) · 4th 25x ($15.6M) · 5th 50x ($31.25M) · 6th 75x ($46.9M)
//   7th 100x ($62.5M) · 8th 135x ($84.4M) · 9th 200x ($125M), then it starts over at 1x. Full 9 hours = $375M.
// Being inactive for more than 30 minutes also resets it to 1x.
export const STREAK = { mults: [1, 4, 10, 25, 50, 75, 100, 135, 200], idleMs: 30 * 60 * 1000 };
export const streakMult = (streak) => STREAK.mults[streak % STREAK.mults.length] ?? 1;
/** Streak after a reward is paid: the $125M one (9th) starts the cycle over. */
export const nextStreak = (streak) => ((streak ?? 0) + 1) % STREAK.mults.length;
export const STREAK_TEXT = '1x → 4x → 10x → 25x → 50x → 75x → 100x ($62.5M) → 135x → 200x ($125M), then back to 1x';

const lastSeen = new Map(); // userId -> time they were last counted in voice (this run of the bot)

const vcOf = (store, uid) => (store.user(uid).vc ??= { ms: 0, hours: 0, earnedUsd: 0 });

function pay(store, market, uid, mult = 1) {
  const coins = Object.keys(COINS);
  const coin = coins[randInt(0, coins.length - 1)];
  const price = market.prices[coin] || COINS[coin].price;
  const units = Math.floor(((VC.rewardUsd * mult * vcBoost(store, uid)) / price) * scale(coin)); // × any pack booster
  store.add(uid, coin, units);
  return { coin, units, usd: market.usd(coin, units) };
}

/** Counts time for everyone in voice and pays/announces every full hour. */
export async function tickVoice({ client, store, market }) {
  if (rewardsPaused(store)) { lastSeen.clear(); return; } // paused (a server was deleted, or an owner paused them): no progress
  const now = Date.now();
  const here = new Set();
  for (const guild of client.guilds.cache.values()) {
    for (const vs of guild.voiceStates.cache.values()) {
      if (!vs.channelId || vs.channelId === guild.afkChannelId) continue;
      const user = vs.member?.user ?? client.users.cache.get(vs.id);
      if (!user || user.bot || isBanned(user.id)) continue; // banned players earn nothing
      if (here.has(vs.id)) continue; // in voice in two servers at once: count once
      here.add(vs.id);
      const prev = lastSeen.get(vs.id);
      lastSeen.set(vs.id, now);
      if (!prev) continue; // just joined (or the bot just started): start counting from now
      // Only count time between two checks in a row (a long gap means they left in between).
      const add = Math.min(now - prev, VC.tickMs * 2);
      const v = vcOf(store, vs.id);
      // Out of voice for 30+ minutes since the last check: the streak multiplier starts over.
      if (v.lastActive && now - v.lastActive > STREAK.idleMs) v.streak = 0;
      v.lastActive = now;
      v.ms += add;
      v.totalMs = (v.totalMs ?? 0) + add;
      store.dirty = true;
      while (v.ms >= VC.hourMs) {
        v.ms -= VC.hourMs;
        v.hours += 1;
        const mult = streakMult(v.streak ?? 0);
        const r = pay(store, market, vs.id, mult);
        v.streak = nextStreak(v.streak); // back to 0 after the $125M reward
        v.earnedUsd += r.usd;
        const channel = vs.channel;
        if (channel?.isTextBased?.() && v.notify !== false && !store.data.notifyAllOff?.vc) { // !vc notify off / !notify off / owner !vc notify all off skip the ping
          await channel.send({
            content: `<@${vs.id}>${badgeFor(vs.id)}`,
            embeds: [makeEmbed({
              title: '🎙️ Voice chat reward', color: COINS[r.coin].color, thumbnail: coinImage(r.coin) ?? undefined,
              description: `### +${fmtUsd(r.usd)}${mult > 1 ? ` · ${mult}x streak` : ''}${vcBoost(store, vs.id) > 1 ? ` · 🚀 ${vcBoost(store, vs.id)}x booster` : ''}\n${coinAmountSigned(r.units, r.coin)} ${r.coin} for **${v.hours === 1 ? 'your first hour' : 'another hour'}** in voice chat!\n${v.streak === 0 && mult > 1 ? 'That was the top reward, so your streak starts over.' : `Next hour pays **${streakMult(v.streak)}x** if you stay active (30+ min away resets it).`}\nTotal: **${v.hours}h** in voice · **${fmtUsd(v.earnedUsd)}** earned. Next reward ${discordTime(now + VC.hourMs - v.ms, 'R')}.\n${ASK_LINE}\n-# Note: this is fake crypto.`,
            })],
            components: [notifyAskRow('vc', vs.id)],
            allowedMentions: { users: [vs.id] },
          }).catch((err) => console.warn(`[voice] couldn't post in #${channel.name}: ${err.message}`));
        }
      }
    }
  }
  for (const id of lastSeen.keys()) if (!here.has(id)) lastSeen.delete(id);
}

// Every reward ping asks "Would you like to disable this for yourself?" with Yes / No buttons.
// The buttons are handled in index.js (handleNotifyAsk), so they keep working after a restart.
export const ASK_LINE = '**Turn off these pings?** You get paid either way.';
// Older pings asked it like this; answers on them still work.
const OLD_ASK_LINE = '**Would you like to disable this for yourself?**';
export const notifyAskRow = (kind, uid) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`rwnotify:yes:${kind}:${uid}`).setLabel('Turn off pings').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(`rwnotify:no:${kind}:${uid}`).setLabel('Keep pings').setStyle(ButtonStyle.Secondary),
);

export async function handleNotifyAsk(interaction, store) {
  if (!interaction.isButton?.() || !interaction.customId.startsWith('rwnotify:')) return false;
  const [, answer, kind, uid] = interaction.customId.split(':');
  if (interaction.user.id !== uid) {
    await interaction.reply({ content: `Only <@${uid}> can answer this. Use \`!notify off\` to turn off your own pings.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }
  const [label, cmd] = KIND[kind] ?? KIND.vc;
  // Yes turns this kind of ping off, No keeps it on (or turns it back on). The buttons stay so they can change their mind.
  const u = store.user(uid);
  const s = kind === 'chat' ? (u.chat ??= { count: 0, rewards: 0, earnedUsd: 0, last: 0 }) : (u.vc ??= { ms: 0, hours: 0, earnedUsd: 0 });
  s.notify = answer !== 'yes';
  store.dirty = true;
  const note = answer === 'yes'
    ? `-# ${label} reward pings turned off. **You still get paid every time**, just without the ping. Tap **Keep pings** or use \`${cmd} notify on\` to turn them back on.`
    : `-# ${label} reward pings are on. You keep getting paid as normal.`;
  const old = interaction.message.embeds[0];
  const desc = (old?.description ?? '').replace(OLD_ASK_LINE, ASK_LINE).split('\n')
    .filter((l) => !l.startsWith(`-# ${label} reward pings`)) // drop the previous answer
    .join('\n');
  const withAsk = desc.includes(ASK_LINE) ? desc.replace(ASK_LINE, `${ASK_LINE}\n${note}`) : desc.replace('-# Note:', `${ASK_LINE}\n${note}\n-# Note:`);
  const embeds = old ? [EmbedBuilder.from(old).setDescription(withAsk)] : [];
  await interaction.update({ embeds, components: [notifyAskRow(kind, uid)] }).catch((err) => console.warn('[notify] answer failed:', err.message));
  return true;
}

const KIND = { vc: ['Voice', '!vc'], chat: ['Chat', '!chat'] };

/** Owners: !vc notify all off|on · !chat notify all off|on turns that reward ping off or on for everyone. */
export async function notifyAll(ctx, kind) {
  const [label, cmd] = KIND[kind];
  if (!OWNER_IDS.has(ctx.user.id)) return ctx.fail(`\`${cmd} notify all\` is for bot owners only. Use \`!notify off\` to turn off your own pings.`);
  const want = ctx.args[2]?.toLowerCase();
  const off = !!ctx.store.data.notifyAllOff?.[kind];
  if (want !== 'on' && want !== 'off') {
    return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: `${label} reward notifications (everyone)`, color: COLORS.info, description: `Currently **${off ? 'off' : 'on'}** for everyone.\nUse \`${cmd} notify all off\` or \`${cmd} notify all on\`.` })] });
  }
  (ctx.store.data.notifyAllOff ??= {})[kind] = want === 'off';
  ctx.store.dirty = true;
  return ctx.reply({
    embeds: [makeEmbed({
      user: ctx.user, title: `${label} reward notifications ${want} for everyone`, color: want === 'on' ? COLORS.win : COLORS.push,
      description: want === 'on'
        ? `The bot will ping players for ${label.toLowerCase()} rewards again (except anyone who turned their own pings off).`
        : `Nobody will be pinged for ${label.toLowerCase()} rewards. Everyone still gets paid.`,
    })],
  });
}

/** !notify off|on: turn your own voice AND chat reward pings off or on. */
export const notifyCommand = {
  name: 'notify', aliases: ['notifications', 'pings'], category: 'wallet',
  usage: 'notify off|on', description: 'Turn your voice and chat reward pings off or on',
  details: 'Rewards are still paid with pings off. Check your progress with `!vc` and `!chat`.',
  async run(ctx) {
    const want = ctx.args[0]?.toLowerCase();
    const u = ctx.store.user(ctx.user.id);
    const vc = (u.vc ??= { ms: 0, hours: 0, earnedUsd: 0 });
    const chat = (u.chat ??= { count: 0, rewards: 0, earnedUsd: 0, last: 0 });
    if (want !== 'on' && want !== 'off') {
      const st = (x) => (x.notify === false ? 'off' : 'on');
      return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: 'Reward notifications', color: COLORS.info, description: `Voice: **${st(vc)}** · Chat: **${st(chat)}**\nUse \`!notify off\` or \`!notify on\` to change both.` })] });
    }
    vc.notify = chat.notify = want === 'on';
    ctx.store.dirty = true;
    return ctx.reply({
      embeds: [makeEmbed({
        user: ctx.user, title: `Reward notifications ${want}`, color: want === 'on' ? COLORS.win : COLORS.push,
        description: want === 'on'
          ? 'The bot will ping you again when you earn a voice or chat reward.'
          : "You won't be pinged for voice or chat rewards anymore. You still get paid; check your progress with `!vc` and `!chat`.",
      })],
    });
  },
};

export const vcCommand = {
  name: 'vc', aliases: ['voice', 'vchours'], category: 'wallet',
  usage: 'vc [@user|userID]  ·  vc notify on|off', description: `Voice chat hours (every hour in voice pays ${fmtUsd(VC.rewardUsd).replace('.00', '')} of a random coin)`,
  details: `Every full hour you spend in a voice channel pays **${fmtUsd(VC.rewardUsd)}** of a random coin, and the bot pings you in that channel's chat. **Streak:** rewards in a row pay ${STREAK_TEXT}; being out of voice for 30+ minutes resets it. The AFK channel doesn't count. Leaving keeps your progress toward the next hour.`,
  async run(ctx) {
    // !vc notify on|off: turn the reward ping on or off (rewards are still paid either way).
    if (ctx.args[0]?.toLowerCase() === 'notify') {
      if (ctx.args[1]?.toLowerCase() === 'all') return notifyAll(ctx, 'vc');
      const want = ctx.args[1]?.toLowerCase();
      const s = (ctx.store.user(ctx.user.id).vc ??= { ms: 0, hours: 0, earnedUsd: 0 });
      if (want !== 'on' && want !== 'off') {
        return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: 'Voice reward notifications', color: COLORS.info, description: `Currently **${s.notify === false ? 'off' : 'on'}**.\nUse \`!vc notify off\` or \`!vc notify on\`.` })] });
      }
      s.notify = want === 'on';
      ctx.store.dirty = true;
      return ctx.reply({
        embeds: [makeEmbed({
          user: ctx.user, title: `Voice reward notifications ${want}`, color: want === 'on' ? COLORS.win : COLORS.push,
          description: want === 'on' ? 'The bot will ping you when you earn a voice reward.' : "You won't be pinged anymore. You still get paid; check your progress with \`!vc\`.",
        })],
      });
    }
    const target = ctx.args[0] ? await ctx.resolveUser(ctx.args[0]) : ctx.user;
    if (!target) return ctx.fail("I couldn't find that user.");
    const v = ctx.store.peek(target.id)?.vc ?? { ms: 0, hours: 0, earnedUsd: 0 };
    const idle = !v.lastActive || Date.now() - v.lastActive > STREAK.idleMs;
    const nextMult = streakMult(idle ? 0 : (v.streak ?? 0));
    const total = v.totalMs ?? v.hours * VC.hourMs + v.ms;
    const h = Math.floor(total / VC.hourMs), m = Math.floor((total % VC.hourMs) / 60000);
    const left = Math.ceil((VC.hourMs - v.ms) / 60000);
    return ctx.reply({
      embeds: [makeEmbed({
        user: target, title: '🎙️ Voice chat', color: COLORS.info,
        description: [
          `**Time in voice:** ${h}h ${m}m`,
          `**Rewards:** ${v.hours} · **Earned:** ${fmtUsd(v.earnedUsd)}`,
          '',
          `**Streak:** next reward **${nextMult}x** (${fmtUsd(VC.rewardUsd * nextMult).replace('.00', '')})${nextMult > 1 ? ' · 30+ min out of voice resets it' : ''}`,
          ...(vcBoostTag(ctx.store, target.id) ? [vcBoostTag(ctx.store, target.id)] : []),
          `Next reward: \`${bar(v.ms / VC.hourMs, 14)}\` ${left} min of voice left`,
          '-# The AFK channel doesn\'t count.',
        ].join('\n'),
      })],
      allowedMentions: { parse: [] },
    });
  },
};
