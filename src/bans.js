// Who is banned from the bot. Kept tiny (no imports) so any file can check it, including util.js's button wrapper.
// The list lives in store.data.banned = { [userId]: { by, t } } and is loaded with loadBans() at start-up.
// A ban never touches the player's wallet, cats, usernames or stats; !unban gives everything back as it was.

const banned = new Set();
export const BANNED_TEXT = 'you are banned.';

export function loadBans(store) {
  banned.clear();
  for (const id of Object.keys(store.data.banned ?? {})) banned.add(id);
}
export const isBanned = (uid) => banned.has(uid);

export function ban(store, uid, by) {
  (store.data.banned ??= {})[uid] = { by, t: Date.now() };
  banned.add(uid);
  store.dirty = true;
}
export function unban(store, uid) {
  if (!store.data.banned?.[uid]) return false;
  delete store.data.banned[uid];
  banned.delete(uid);
  store.dirty = true;
  return true;
}
export const banList = (store) => Object.entries(store.data.banned ?? {});
