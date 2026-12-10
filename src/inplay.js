// Crash / restart protection for gambles.
//
// When a game takes a bet, holdBet() writes down "these coins are in play" (saved to data.json with the wallets).
// When the game finishes, recordBet() calls releaseBet() and the note is removed. If the bot stops in between
// (restart, crash, power cut), the note is still there on the next start: refundHeldBets() gives the coins back,
// so the player's balance is exactly what it was before that bet, and announceRefunds() tells them.
//
// Duels, !b4b, !frag and sports bets keep their own records and refunds, so they don't use this.

import { COINS } from './config.js';
import { COLORS, makeEmbed, fmtUsd, coinAmount } from './util.js';

const MAX_AGE_MS = 30 * 60 * 1000; // a game can't still be running after 30 min; older notes are dropped, not refunded

const holds = (store) => (store.data.inPlay ??= []);

/** Note that `units` of `coin` from player `uid` are in play in `game`. */
export function holdBet(store, uid, coin, units, game, channelId) {
  if (!(units > 0) || !COINS[coin]) return;
  const list = holds(store);
  const cutoff = Date.now() - MAX_AGE_MS;
  while (list.length && list[0].t < cutoff) list.shift();
  list.push({ uid, coin, units, game: game ?? 'a game', channelId: channelId ?? null, t: Date.now() });
  store.dirty = true;
}

/** The game finished (won, lost or refunded): those coins are no longer in play. Clears the same game's notes first. */
export function releaseBet(store, uid, coin, units, game) {
  const list = store.data.inPlay;
  if (!list?.length || !(units > 0)) return;
  let left = units;
  for (const sameGameOnly of [true, false]) {
    for (let i = 0; i < list.length && left > 0;) {
      const h = list[i];
      if (h.uid === uid && h.coin === coin && (!sameGameOnly || h.game === game)) {
        const take = Math.min(left, h.units);
        h.units -= take;
        left -= take;
        if (h.units <= 0) { list.splice(i, 1); continue; }
      }
      i++;
    }
  }
  store.dirty = true;
}

/** Duels, b4b and sports have their own protection, so their results don't touch these notes. */
export const usesOwnProtection = (game) => String(game).endsWith('duel') || game === 'sports';

/** At startup: give back every bet that was still in play. Returns the refunds (for announceRefunds). */
export function refundHeldBets(store) {
  const list = store.data.inPlay ?? [];
  // Measured from when the bot was last running, not from now: a bot that was off for hours still refunds
  // the bets that were in play when it stopped.
  const cutoff = (store.data.lastAlive ?? Date.now()) - MAX_AGE_MS;
  const refunds = [];
  for (const h of list) {
    if (h.t < cutoff || !(h.units > 0)) continue;
    store.add(h.uid, h.coin, h.units);
    refunds.push(h);
  }
  store.data.inPlay = [];
  store.dirty = true;
  if (refunds.length) console.log(`Refunded ${refunds.length} bet(s) that were in play when the bot stopped.`);
  return refunds;
}

/** DMs each player a list of their refunded bets: which game, how much, in which coin. */
async function dmRefunds(client, market, refunds, failed) {
  const byUser = new Map();
  for (const r of refunds) {
    if (!byUser.has(r.uid)) byUser.set(r.uid, new Map());
    const games = byUser.get(r.uid);
    const k = `${r.game}:${r.coin}`;
    const e = games.get(k) ?? { game: r.game, coin: r.coin, units: 0, channelId: r.channelId };
    e.units += r.units;
    games.set(k, e);
  }
  for (const [uid, games] of byUser) {
    const mine = refunds.filter((r) => r.uid === uid);
    const user = await retry(() => client.users.fetch(uid)).catch(() => null);
    if (!user) { failed.push(...mine); continue; }
    const items = [...games.values()];
    const total = items.reduce((s, e) => s + market.usd(e.coin, e.units), 0);
    const lines = items.map((e) => `**${e.game}** · ${coinAmount(e.units, e.coin)} ${e.coin} (${fmtUsd(market.usd(e.coin, e.units))})${e.channelId ? ` · in <#${e.channelId}>` : ''}`);
    await retry(() => user.send({
      embeds: [makeEmbed({
        title: '♻️ Your bet was refunded',
        color: COLORS.info,
        description: [
          `The casino bot restarted while you were playing, so ${items.length === 1 ? 'your bet was' : 'these bets were'} refunded:`,
          '',
          ...lines,
          '',
          `**Total refunded: ${fmtUsd(total)}**`,
          'Your balance is back to what it was before the bet.',
        ].join('\n'),
      })],
    })).catch((err) => { // DMs closed: the channel message still has it
      failed.push(...mine);
      console.warn(`[refunds] couldn't DM ${user.tag ?? uid}: ${err.message}`);
    });
  }
}

/** Every refund that still needs its messages. Saved, so a crash before they're sent doesn't lose them. */
export function queueRefundNotices(store, refunds) {
  if (!refunds?.length) return;
  // A refund with no saved channel (e.g. a game started before channels were saved) is announced
  // in the channel where that player last used a command.
  for (const r of refunds) r.channelId ??= store.data.lastChannel?.[r.uid] ?? null;
  (store.data.refundNotices ??= []).push(...refunds);
  store.dirty = true;
}

/** Saves "the bot is running right now" every 30 seconds (used for the refund cutoff above). */
export function startHeartbeat(store) {
  const beat = () => { store.data.lastAlive = Date.now(); store.dirty = true; };
  beat();
  setInterval(beat, 30_000).unref();
}

/**
 * Sends every queued refund message: a post in the channel the game was played in (pinging each player)
 * and a DM to each player. Each one is retried a few times; anything still unsent stays queued for the next start.
 */
export async function announceQueuedRefunds(client, store, market) {
  const queue = store.data.refundNotices ?? [];
  if (!queue.length) return { sent: 0 };
  const list = queue.splice(0);
  store.dirty = true;
  const failed = [];
  await announceInChannels(client, market, list, failed);
  await dmRefunds(client, market, list, failed);
  // Keep notices that reached neither the channel nor the player's DMs (up to a day old) for the next start.
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const keep = list.filter((r) => failed.includes(r) && (r.t ?? 0) > dayAgo && failed.filter((x) => x === r).length >= 2);
  if (keep.length) { (store.data.refundNotices ??= []).push(...keep); store.dirty = true; }
  return { sent: list.length - keep.length, kept: keep.length };
}

const retry = async (fn, tries = 3) => {
  for (let k = 0; k < tries; k++) {
    try { return await fn(); } catch (err) { if (k === tries - 1) throw err; await new Promise((r) => setTimeout(r, 2000 * (k + 1))); }
  }
};

/** Older entry point: send these refunds now. */
export async function announceRefunds(client, market, refunds) {
  await announceInChannels(client, market, refunds, []);
  await dmRefunds(client, market, refunds, []);
}

async function announceInChannels(client, market, refunds, failed) {
  const byChannel = new Map();
  for (const r of refunds) {
    const key = r.channelId ?? 'none';
    if (!byChannel.has(key)) byChannel.set(key, []);
    byChannel.get(key).push(r);
  }
  for (const [channelId, list] of byChannel) {
    if (channelId === 'none') { failed.push(...list); continue; }
    const channel = await retry(() => client.channels.fetch(channelId)).catch(() => null);
    if (!channel?.send) { failed.push(...list); console.warn(`[refunds] couldn't open channel ${channelId} for a refund message`); continue; }
    // One line per player per game, adding up multiple coins/bets
    const lines = new Map();
    for (const r of list) {
      const k = `${r.uid}:${r.game}`;
      const e = lines.get(k) ?? { uid: r.uid, game: r.game, coins: new Map() };
      e.coins.set(r.coin, (e.coins.get(r.coin) ?? 0) + r.units);
      lines.set(k, e);
    }
    const text = [...lines.values()].map((e) => {
      const coins = [...e.coins].map(([c, u]) => `${coinAmount(u, c)} ${c}`).join(' + ');
      const usd = [...e.coins].reduce((s, [c, u]) => s + market.usd(c, u), 0);
      return `<@${e.uid}> · **${e.game}** · ${coins} (${fmtUsd(usd)})`;
    });
    await retry(() => channel.send({
      embeds: [makeEmbed({
        title: '♻️ Bets refunded',
        color: COLORS.info,
        description: [
          'The bot restarted while these games were running, so every bet was refunded.',
          'Your balance is back to what it was before the bet.',
          '',
          ...text,
        ].join('\n'),
      })],
      allowedMentions: { users: [...new Set(list.map((r) => r.uid))] },
    })).catch((err) => {
      failed.push(...list);
      console.warn(`[refunds] couldn't post in #${channel.name ?? channelId}: ${err.message}`);
    });
  }
}
