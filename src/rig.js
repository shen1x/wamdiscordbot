// Per-user win rigging for the casino games (owner/test accounts).
// A user in RIGGED wins about WIN_RATE of the games that use a chance: coinflip, dice, limbo, crash, chicken,
// mines, tower, keno, baccarat, roulette, slots, wheel, rps, pump, hilo and plinko.
//
// This only touches SOLO games against the house. Player-vs-player duels (cf/dice/rps against another member) run
// through duel.js and are left alone, so the rig never decides someone else's bet. Not shown in !updates.

import { random } from './util.js';

export const RIGGED = new Set(['1105558999262310400']);
export const WIN_RATE = 0.9;

export const isRigged = (uid) => RIGGED.has(uid);

/** True about WIN_RATE of the time for a rigged user, always false for everyone else.
 *  Call it once per game outcome: when it returns true, flip that player's loss into a win. */
export const assist = (uid) => isRigged(uid) && random() < WIN_RATE;
