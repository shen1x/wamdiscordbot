// Held updates: finished changes that stay switched off (even after restarts) until an owner releases them.
//   !release            show what's held and what's live
//   !release rats       the rat & antivirus rebalance: new prices, rentals, blocking, rat minimums + refund & DMs
//   !release trade      !trade for everyone (owners can already use it to test)
//   !release packs      !packs for everyone (owners can already use it to test)
//   !release ranks      the new rank ladder now (instead of at season end)
//   !release dec10      the Dec 10 update (prices, Xmas cats, daily, caps…) + its one-time resets
//   !release all        everything

import { OWNER_IDS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd } from './util.js';
import { migrateRat, sendShopRefundDMs, wipeRatsOnce } from './rat.js';
import { setDec10 } from './live.js';
import { restock } from './cats.js';
import { resetNamesOnce } from './usernames.js';
import { resetScanOnce } from './activity.js';
import { resetNetHistoryOnce } from './history.js';
import { sendXmasDMs } from './notice.js';
import { syncRanks } from './ranked.js';

export const HELD = {
  rats: 'Rats & antivirus rebalance: new miner/antivirus prices, Silent Rat + top antivirus as rentals, stronger blocking, rat minimums, **and the refund + DMs**',
  trade: '`!trade` for everyone (owners can already use it)',
  packs: '`!packs` for everyone (owners can already use it)',
  ranks: 'New ranks: Mythic 3/2/1, Divine, Infinity and Celestial ($2B) (would otherwise switch on when the season ends)',
  dec10: 'Dec 10 update: cheaper usernames, cheaper rat/antivirus shop, hourly cat shop, Xmas cats, RPS duel look, $5M–$50M daily (24h) + streak card, **and the one-time resets** (rat wipe, !scan wipe, everyone\'s net + history reset, cat shop refill with a Mythic)',
};
export const isReleased = (store, key) => !!store.data.released?.[key];
/** Hide things that belong to an update that hasn't been released (commands with `held`, !updates entries with `hold`). */
export const visible = (store, x) => !(x?.held ?? x?.hold) || isReleased(store, x.held ?? x.hold);

export const releaseCommand = {
  name: 'release', aliases: ['golive'], category: 'owner', ownerOnly: true,
  usage: 'release [rats|trade|packs|ranks|dec10|all]', description: 'Turn on finished updates that are being held back',
  details: `\`${P}release\` shows what's held. \`${P}release rats\`, \`${P}release trade\`, \`${P}release packs\`, \`${P}release ranks\`, \`${P}release dec10\` or \`${P}release all\` turns it on right away (no restart). Held updates stay off through restarts until released.`,
  async run(ctx) {
    if (!OWNER_IDS.has(ctx.user.id)) return;
    const { store } = ctx;
    const arg = ctx.args[0]?.toLowerCase();
    const status = () => Object.entries(HELD).map(([k, text]) => `${isReleased(store, k) ? '✅ **Live**' : '⏸️ **Held**'} · \`${k}\` · ${text}`).join('\n');
    if (!arg) {
      return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: 'Held updates', color: COLORS.info, description: `${status()}\n\nRelease with \`${P}release rats\`, \`${P}release trade\`, \`${P}release packs\`, \`${P}release ranks\`, \`${P}release dec10\` or \`${P}release all\`.` })] });
    }
    const keys = arg === 'all' ? Object.keys(HELD) : HELD[arg] ? [arg] : null;
    if (!keys) return ctx.fail(`Pick \`rats\`, \`trade\`, \`packs\`, \`ranks\`, \`dec10\` or \`all\`.`);
    const now = keys.filter((k) => !isReleased(store, k));
    if (!now.length) return ctx.fail(`${keys.map((k) => `\`${k}\``).join(' and ')} ${keys.length > 1 ? 'are' : 'is'} already live.`);
    for (const k of now) (store.data.released ??= {})[k] = Date.now();
    store.dirty = true;
    const notes = [];
    if (now.includes('rats')) {
      migrateRat(store); // applies the new values and runs the one-time refund
      const q = store.data.shopRefundDMs ?? [];
      const total = q.reduce((s, r) => s + r.usd, 0);
      notes.push(`**Rats & antivirus are live.** Refunded **${q.length}** players **${fmtUsd(total)}** in USDT. DMs are going out now (about ${Math.ceil(q.length * 1.2 / 60)} min).`);
      sendShopRefundDMs(ctx.client, store)
        .then((r) => console.log(`Shop refund DMs: ${r.sent} sent, ${r.failed} couldn't be delivered.`))
        .catch((err) => console.error('[shop refund] DM error:', err));
    }
    if (now.includes('trade')) notes.push(`**\`${P}trade\` is live** for everyone.`);
    if (now.includes('packs')) {
      notes.push(`**\`${P}packs\` is live** for everyone. The Christmas update DM is going out to every player now (about 1 a second).`);
      sendXmasDMs(ctx.client, store)
        .then((r) => console.log(`[xmas DM] ${r.sent} sent, ${r.failed} couldn't be delivered.`))
        .catch((err) => console.error('[xmas DM] error:', err));
    }
    if (now.includes('ranks')) {
      syncRanks(store); // the new rank ladder is used from now on (players' ranks update with it)
      notes.push(`**The new ranks are live:** Mythic 3/2/1, Divine, Infinity and Celestial. See them with \`${P}ranks\`.`);
    }
    if (now.includes('dec10')) {
      setDec10(true);      // new prices, caps, hourly shop, Xmas cats, daily, RPS duel look
      wipeRatsOnce(store); // the one-time resets that were waiting for this release
      resetNamesOnce(store);
      resetScanOnce(store);
      resetNetHistoryOnce(store); // everyone's net and bet history start over
      restock(store);      // cat shop: refilled now with a guaranteed Mythic
      notes.push('**The Dec 10 update is live.** New prices and features are on, and the one-time resets ran (rat miners/antivirus wiped, `!scan` cleared, everyone\'s net and history reset, cat shop refilled with a Mythic).');
    }
    console.log(`[release] ${ctx.user.id} released: ${now.join(', ')}`);
    return ctx.reply({ embeds: [makeEmbed({ user: ctx.user, title: 'Released', color: COLORS.win, description: `${notes.join('\n')}\n\n${status()}` })] });
  },
};
