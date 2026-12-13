// One-time cleanup (Dec 10, owner's request): every 2-letter username is taken back from its owner and becomes
// unclaimed again. If one is listed on !frag the listing is cancelled first, and the top bidder (if any) gets their
// exact coins back. Owners get nothing back for the name. Runs once (guarded by DROP.id in data.json); change DROP.id
// to run it again, or change DROP.length to drop a different length.
import { table as names } from './usernames.js';
import { _frag } from './frag.js';

const DROP = { id: 'drop-2-letter-2026-12-10', length: 2 };
const DROP_TICKETS = { id: 'drop-2-letter-tickets-2026-12-10', key: 2 }; // unused 2-letter tickets are taken away too
const RESET_TICKETS = { id: 'clear-unused-tickets-2026-12-11' /* was 'reset-all-tickets-2026-12-10' (Dec 10); changed so it runs once more */ }; // then every ticket of every length is removed
const DROP_TICKET_NAMES = { id: 'drop-ticket-names-2026-12-10' }; // and every name that was claimed with a ticket

/** Call once at startup, after the store is loaded. Returns what was dropped. */
export function dropShortNames(store) {
  dropTickets(store);
  resetAllTickets(store);
  grantTickets(store);
  moveNames(store);
  resetCooldowns(store);
  dropTicketNames(store);
  if (store.data.droppedNames?.id === DROP.id) return { names: [], refunds: 0 };
  const dropped = [];
  let refunds = 0;
  for (const [name, entry] of Object.entries(names(store))) {
    if (name.length !== DROP.length) continue;
    const l = _frag.listings(store)[name];
    if (l) {
      const r = _frag.cancel(store, l.seller, name); // refunds the top bid (if any) to the bidder
      if (r.refunded) refunds++;
    }
    dropped.push({ name, owner: entry.owner });
    delete names(store)[name];
  }
  // Nobody keeps one equipped (equippedName already ignores names you don't own, this just tidies the saved field).
  for (const u of Object.values(store.data.users ?? {})) {
    if (u?.equippedName && String(u.equippedName).length === DROP.length) delete u.equippedName;
  }
  store.data.droppedNames = { id: DROP.id, at: Date.now(), names: dropped };
  store.dirty = true;
  console.log(`[usernames] Dropped ${dropped.length} ${DROP.length}-letter username${dropped.length === 1 ? '' : 's'}${dropped.length ? `: ${dropped.map((d) => `@${d.name}`).join(', ')}` : ''}${refunds ? ` (${refunds} frag bid${refunds === 1 ? '' : 's'} refunded)` : ''}.`);
  return { names: dropped, refunds };
}

/** One-time: every player's unused 2-letter username tickets are removed (saved in data.json as droppedTickets). */
function dropTickets(store) {
  if (store.data.droppedTickets?.id === DROP_TICKETS.id) return;
  const taken = [];
  for (const [uid, u] of Object.entries(store.data.users ?? {})) {
    const n = u?.nameTickets?.[DROP_TICKETS.key];
    if (!n) continue;
    taken.push({ uid, count: n });
    delete u.nameTickets[DROP_TICKETS.key];
  }
  store.data.droppedTickets = { id: DROP_TICKETS.id, at: Date.now(), taken };
  store.dirty = true;
  const total = taken.reduce((t, x) => t + x.count, 0);
  console.log(`[usernames] Removed ${total} ${DROP_TICKETS.key}-letter ticket${total === 1 ? '' : 's'} from ${taken.length} player${taken.length === 1 ? '' : 's'}.`);
}

// One-time owner grants (Dec 11): username tickets added to a player on the next start. Each id runs once
// (remembered in data.json as ticketGrantsDone).
const TICKET_GRANTS = [
  { id: 'grant-2l-x2-1539451674576551946-2026-12-11', uid: '1539451674576551946', len: 2, count: 2 },
];
function grantTickets(store) {
  const done = (store.data.ticketGrantsDone ??= []);
  for (const g of TICKET_GRANTS) {
    if (done.includes(g.id)) continue;
    const u = (store.data.users[g.uid] ??= { balances: {}, lastDaily: 0 });
    const t = (u.nameTickets ??= {});
    t[g.len] = (t[g.len] ?? 0) + g.count;
    done.push(g.id);
    store.dirty = true;
    console.log(`[usernames] Gave ${g.count} ${g.len}-letter ticket(s) to ${g.uid}.`);
  }
}

// One-time owner moves (Dec 11): usernames taken from one player and given to another on the next start.
// Only moves a name if `from` still owns it and it isn't listed on !frag. Remembered in data.json as nameMovesDone.
const NAME_MOVES = [
  { id: 'move-ew-sad-1089302412789039176-to-1539451674576551946-2026-12-11', from: '1089302412789039176', to: '1539451674576551946', names: ['ew', 'sad'] },
];
function moveNames(store) {
  const done = (store.data.nameMovesDone ??= []);
  for (const m of NAME_MOVES) {
    if (done.includes(m.id)) continue;
    for (const name of m.names) {
      const n = store.data.usernames?.[name];
      if (!n || n.owner !== m.from) { console.log(`[usernames] Move skipped: @${name} isn't owned by ${m.from}.`); continue; }
      if (store.data.frag?.listings?.[name]) { console.log(`[usernames] Move skipped: @${name} is listed on !frag.`); continue; }
      n.owner = m.to;
      delete n.giftedBy; delete n.giftedAt;
      const fu = store.data.users?.[m.from];
      if (fu?.equippedName === name) delete fu.equippedName;
      console.log(`[usernames] Moved @${name} from ${m.from} to ${m.to}.`);
    }
    done.push(m.id);
    store.dirty = true;
  }
}

// One-time owner requests (Dec 11): every cooldown of these players is cleared on the next start: rat, miner
// removal, vault breach, daily, and failed job checks. Remembered in data.json as cooldownResetsDone.
const COOLDOWN_RESETS = [
  { id: 'reset-cooldowns-1539451674576551946-2026-12-11', uid: '1539451674576551946' },
];
function resetCooldowns(store) {
  const done = (store.data.cooldownResetsDone ??= []);
  for (const r of COOLDOWN_RESETS) {
    if (done.includes(r.id)) continue;
    for (const k of ['ratCooldowns', 'removeCooldowns', 'breachCooldowns']) if (store.data[k]?.[r.uid]) delete store.data[k][r.uid];
    if (store.data.users?.[r.uid]) store.data.users[r.uid].lastDaily = 0;
    for (const k of Object.keys(store.data.jobCheckFails ?? {})) if (k.split(':')[1] === r.uid) delete store.data.jobCheckFails[k];
    done.push(r.id);
    store.dirty = true;
    console.log(`[cooldowns] Cleared every cooldown for ${r.uid}.`);
  }
}

/** One-time: every player's username tickets (all lengths) are removed. Saved in data.json as ticketReset. */
function resetAllTickets(store) {
  if (store.data.ticketReset?.id === RESET_TICKETS.id) return;
  const taken = [];
  for (const [uid, u] of Object.entries(store.data.users ?? {})) {
    const t = u?.nameTickets;
    if (!t || !Object.values(t).some((n) => n > 0)) { if (t) delete u.nameTickets; continue; }
    taken.push({ uid, tickets: { ...t } });
    delete u.nameTickets;
  }
  if (store.data.ticketReset) (store.data.ticketResetHistory ??= []).push(store.data.ticketReset); // keep the record of earlier resets
  store.data.ticketReset = { id: RESET_TICKETS.id, at: Date.now(), taken };
  store.dirty = true;
  const total = taken.reduce((s, x) => s + Object.values(x.tickets).reduce((a, b) => a + b, 0), 0);
  console.log(`[usernames] Reset all username tickets: removed ${total} from ${taken.length} player${taken.length === 1 ? '' : 's'}.`);
}

/** One-time: every username that was claimed with a pack ticket (saved with how: 'ticket') goes back to unclaimed.
 *  Frag listings are cancelled first (top bid refunded). Saved in data.json as droppedTicketNames. */
function dropTicketNames(store) {
  if (store.data.droppedTicketNames?.id === DROP_TICKET_NAMES.id) return;
  const dropped = [];
  for (const [name, entry] of Object.entries(names(store))) {
    if (entry?.how !== 'ticket') continue;
    const l = _frag.listings(store)[name];
    if (l) _frag.cancel(store, l.seller, name);
    dropped.push({ name, owner: entry.owner });
    delete names(store)[name];
  }
  const gone = new Set(dropped.map((d) => d.name));
  for (const u of Object.values(store.data.users ?? {})) if (u?.equippedName && gone.has(u.equippedName)) delete u.equippedName;
  store.data.droppedTicketNames = { id: DROP_TICKET_NAMES.id, at: Date.now(), names: dropped };
  store.dirty = true;
  console.log(`[usernames] Dropped ${dropped.length} username${dropped.length === 1 ? '' : 's'} claimed with tickets${dropped.length ? `: ${dropped.map((d) => `@${d.name}`).join(', ')}` : ''}.`);
}
