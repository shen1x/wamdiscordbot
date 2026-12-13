// Auto-deleting DMs. Every DM the bot sends to a player is tracked and deleted 5 hours later, so players'
// DMs with the bot don't pile up. Deletion survives restarts: the queue is kept in store.data.dmReap
// ([{ cid, mid, at }]) and a sweeper runs every minute. There is also a one-time purge that clears every DM the
// bot has already sent (clearAllBotDMs), run once on startup and available to owners as !cleardms.
//
// How the tracking hooks in: instead of editing every `user.send(...)` call across the codebase, we patch
// User.prototype.send once (installDmReap) so every DM — no matter which file sent it — is tracked.

import { User } from 'discord.js';

export const DM_TTL_MS = 5 * 60 * 60_000; // 5 hours

// DMs whose content contains this are NEVER auto-deleted or purged (vault ID + password the player must keep).
const KEEP_MARK = 'This is your vault info';
const isKeeper = (content) => typeof content === 'string' && content.includes(KEEP_MARK);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Remember to delete this DM in 5 hours. */
export function trackReap(store, msg) {
  if (!msg?.id || !msg.channel?.id) return;
  (store.data.dmReap ??= []).push({ cid: msg.channel.id, mid: msg.id, at: Date.now() });
  if (store.data.dmReap.length > 10000) store.data.dmReap.splice(0, store.data.dmReap.length - 10000);
  store.dirty = true;
}

async function deleteOne(client, cid, mid) {
  try {
    const ch = await client.channels.fetch(cid);
    const m = await ch?.messages?.fetch(mid);
    if (m && !isKeeper(m.content)) await m.delete(); // never delete the vault-info DM
  } catch { /* already gone / DM closed / can't fetch — drop it */ }
}

/** Delete every tracked DM that's now older than the TTL. Runs on startup and every minute after. */
export async function reapDue(client, store, now = Date.now()) {
  const q = store.data.dmReap;
  if (!Array.isArray(q) || !q.length) return;
  const due = q.filter((e) => now - e.at >= DM_TTL_MS);
  if (!due.length) return;
  store.data.dmReap = q.filter((e) => now - e.at < DM_TTL_MS);
  store.dirty = true;
  for (const e of due) { await deleteOne(client, e.cid, e.mid); await sleep(120); }
}

/** Patch User.send so every DM the bot sends from anywhere is tracked for deletion. Idempotent. */
export function installDmReap(store) {
  if (User.prototype.__reapPatched) return;
  const orig = User.prototype.send;
  User.prototype.__origSend = orig; // kept so sendKeep() can bypass the auto-delete
  User.prototype.send = function patchedSend(...args) {
    const p = orig.apply(this, args);
    Promise.resolve(p).then((msg) => { if (msg) trackReap(store, msg); }).catch(() => {});
    return p;
  };
  User.prototype.__reapPatched = true;
}

/** Send a DM that is NOT auto-deleted (e.g. vault ID + password, which the player must keep). */
export function sendKeep(user, payload) {
  const send = user?.__origSend ?? user?.send;
  return send ? send.call(user, payload) : Promise.resolve(null);
}

/** Start the background sweeper (and do an immediate pass for anything already overdue). */
export function startReaper(client, store) {
  reapDue(client, store).catch(() => {});
  setInterval(() => reapDue(client, store).catch(() => {}), 60_000);
}

/** One-time purge: delete every message the bot has sent in DMs with known players. Runs in the background. */
export async function clearAllBotDMs(client, store) {
  const ids = Object.keys(store.data.users ?? {});
  let deleted = 0, scanned = 0;
  for (const uid of ids) {
    try {
      const user = await client.users.fetch(uid);
      if (!user || user.bot) continue;
      const dm = await user.createDM();
      let before;
      for (let page = 0; page < 10; page++) { // up to ~1000 messages back per user
        const batch = await dm.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
        if (!batch.size) break;
        before = batch.last().id;
        scanned += batch.size;
        const mine = [...batch.values()].filter((m) => m.author?.id === client.user.id && !isKeeper(m.content)); // keep vault-info DMs
        for (const m of mine) { await m.delete().catch(() => {}); deleted++; await sleep(250); }
        if (batch.size < 100) break;
      }
      await sleep(150);
    } catch { /* DMs closed, left the server, etc. */ }
  }
  store.data.dmReap = [];
  store.dirty = true;
  return { deleted, scanned, users: ids.length };
}
