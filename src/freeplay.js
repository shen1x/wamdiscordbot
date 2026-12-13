// Free play (owner request, Dec 11): these players can gamble in the house games without paying, but never win
// anything. Their bet isn't taken (they don't even need the coins), and whatever a game pays out is taken back when
// the round is recorded, so their balance never changes from gambling. Rounds aren't saved to their history either
// (so !net, !stats and leaderboards aren't affected). Duels and other player-vs-player games aren't free.
export const FREE_PLAY = new Set([]); // nobody right now (1578522725285105740 removed Dec 11)
export const isFreePlay = (uid) => FREE_PLAY.has(uid);
const PVP = (game) => String(game).endsWith('duel') || game === 'blacktea' || game === 'b4b';
export const freeGame = (uid, game) => FREE_PLAY.has(uid) && !PVP(game);

// Coins a free player "bet" without paying, per command, so recordBet only refunds what was really taken.
const skipped = new WeakMap();
export const noteSkipped = (ctx, units) => skipped.set(ctx, (skipped.get(ctx) ?? 0) + units);
/** Called when a free player's round is recorded: takes back the payout and refunds any bet that was really paid. */
export function settleFree(ctx, coin, bet, payout) {
  const free = Math.min(bet, skipped.get(ctx) ?? 0);
  if (free) skipped.set(ctx, (skipped.get(ctx) ?? 0) - free);
  const change = (bet - free) - payout; // refund what was paid, remove what was won
  if (change) ctx.store.add(ctx.user.id, coin, change);
}
