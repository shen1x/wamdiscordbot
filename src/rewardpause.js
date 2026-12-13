// Pausing VC & chat rewards. When a server the bot is in gets deleted (or the bot is removed from it), VC and chat
// rewards pause for everyone until an owner turns them back on with `!rewards resume`. Owners can also pause by hand.
// Saved in data.json as data.rewardsPaused = { at, why, by? } (missing = rewards are on).
//
//   !rewards            status
//   !rewards pause      pause VC & chat rewards
//   !rewards resume     turn them back on

import { OWNER_IDS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, discordTime } from './util.js';

export const rewardsPaused = (store) => !!store.data.rewardsPaused;

export function pauseRewards(store, why, by = null) {
  store.data.rewardsPaused = { at: Date.now(), why, ...(by ? { by } : {}) };
  store.dirty = true;
  console.log(`[rewards] VC & chat rewards paused: ${why}`);
}

/** Events.GuildDelete: a server was deleted or the bot was removed (not just a Discord outage). */
export function onGuildGone(store, guild) {
  if (guild?.available === false) return; // outage: the server comes back by itself, nothing to pause
  pauseRewards(store, `server "${guild?.name ?? guild?.id}" (${guild?.id}) was deleted or the bot was removed from it`);
}

export const rewardsCommand = {
  name: 'rewards', aliases: ['rewardpause', 'pauserewards'], category: 'owner', ownerOnly: true,
  usage: 'rewards [pause|resume]', description: 'Owner: pause or resume VC & chat rewards (they pause on their own when a server is deleted)',
  async run(ctx) {
    const { store, user } = ctx;
    if (!OWNER_IDS.has(user.id)) return;
    const sub = ctx.args[0]?.toLowerCase();
    const say = (text, color = COLORS.info) => ctx.reply({ embeds: [makeEmbed({ user, title: '🎙️ VC & chat rewards', color, description: text })], allowedMentions: { parse: [] } });
    if (sub === 'pause' || sub === 'off' || sub === 'stop') {
      pauseRewards(store, 'paused by an owner', user.id);
      return say(`⏸️ **Paused.** Nobody earns VC or chat rewards until \`${P}rewards resume\`.`, COLORS.lose);
    }
    if (sub === 'resume' || sub === 'on' || sub === 'start' || sub === 'unpause') {
      delete store.data.rewardsPaused;
      store.dirty = true;
      return say('▶️ **Resumed.** VC and chat rewards are on again.', COLORS.win);
    }
    const p = store.data.rewardsPaused;
    return say(p ? `⏸️ **Paused** since ${discordTime(p.at, 'R')}: ${p.why}.\nTurn them back on with \`${P}rewards resume\`.` : `▶️ **On.** Pause with \`${P}rewards pause\`. They also pause by themselves if a server the bot is in gets deleted.`);
  },
};
