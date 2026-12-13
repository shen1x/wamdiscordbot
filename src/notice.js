import { OWNER_IDS } from './config.js';
// One-time DM sent to a player the first time they open !bal.
// Each player gets a given notice once (tracked in data.json, so restarts don't resend it).
// To send a new notice later: change NOTICE.id and NOTICE.text. Set NOTICE.text to '' to turn it off.

export const NOTICE = {
  id: 'xmas-update-bal-2026-12-10',
  header: false, // send the text as it is (no "📢 Notice from wam" line)
  off: false,    // on: DM each player the first time they use !bal
  text: [
    '**Want free vc god?** our Christmas update is here,',
    '- !pack command where you can pull rewards',
    '- vc god (1 month)',
    '- vc boss (1 month)',
    '- discord nitro',
    '- 2 letter usernames (on the bot)',
    'and so much more, use the wam bot now to win rewards.',
  ].join('\n'),
};

// One-time DM sent to a player the first time they gamble (any game) after the Dec 11 restart.
export const GAMBLE_NOTICE = {
  id: 'vaults-jobs-update-2026-12-11', // was 'buffed-updates-2026-12-11'; a new id so everyone gets this one once
  header: false,
  off: false,
  text: [
    '**New update**',
    '',
    '* vaults added ( !vault) **can not be ratted** - but can be breached',
    '* jobs added easy and fun way to make $ ( !jobs)',
  ].join('\n'),
};

const BAL_NOTICE = NOTICE;

/** DM the gamble notice to `user` the first time they finish a bet. Never throws, never blocks. */
export function sendGambleNotice(store, user) {
  try { sendNotice(store, user, GAMBLE_NOTICE); } catch {}
}

/** DM the current notice to `user` if they haven't had it yet. Never throws, never blocks. */
export function sendNotice(store, user, NOTICE = BAL_NOTICE) {
  if (NOTICE.off || !NOTICE.text || !user?.id || typeof user.send !== 'function' || user.bot) return;
  const sent = (store.data.noticeSent ??= {});
  const ids = (sent[NOTICE.id] ??= {});
  if (ids[user.id]) return;
  ids[user.id] = -1; // sending (stops a second !bal from sending it twice)
  Promise.resolve()
    .then(() => user.send({ content: NOTICE.header === false ? NOTICE.text : `📢 **Notice from wam**\n${NOTICE.text}` }))
    .then(() => { ids[user.id] = Date.now(); store.dirty = true; })
    .catch((err) => {
      // DMs closed: counted as done so we don't keep trying. Any other error (e.g. Discord limiting the bot's DMs):
      // forgotten, so it's tried again next time.
      console.warn(`[notice] DM to ${user.id} failed: ${err?.code ?? ''} ${err?.message ?? err}`);
      if (err?.code === 50007) { ids[user.id] = Date.now(); store.dirty = true; } else delete ids[user.id];
    });
}

// ── One-time "balances reset in 1 hour" DM to every player ──
// Sent in the background by a few senders at once, most active players first.
// The queue is saved in data.json, so a restart carries on where it stopped and nobody gets it twice.
// The reset time is fixed when the queue is made (1 hour after the bot starts sending) and shown as a Discord
// timestamp, so everyone sees the right time left even if their DM goes out late.
const RESET_DM = {
  off: true, // stopped by the owner (Dec 10, 2:31 PM): nothing more is sent and the rest of the queue is dropped
  id: 'balance-reset-1h-2026-12-10',
  skip: new Set(['1539764051242918069']), // don't DM these players
  inMs: 60 * 60 * 1000,
  gapMs: 1200,  // pause between DMs (sending 4 at once got DMs blocked by Discord)
  senders: 1,
  slowDownMs: 2 * 60 * 1000, // Discord said "opening DMs too fast": wait this long, then try that player again
};
const resetText = (at) => [
  '📢 **Notice from wam**',
  `**All balances will be reset <t:${Math.floor(at / 1000)}:R>** (at <t:${Math.floor(at / 1000)}:t>).`,
  '**Usernames** and **Scared Cats** stay. Buy usernames and Scared Cats before the reset!',
].join('\n');

/** Sends the reset DMs (call once the bot is logged in). Returns { sent, failed }. */
export async function sendResetDMs(client, store) {
  if (RESET_DM.off) {
    if (store.data.resetDM?.queue?.length) { store.data.resetDM.queue = []; store.dirty = true; }
    return { sent: 0, failed: 0 };
  }
  const job = (store.data.resetDM ??= {});
  if (job.id !== RESET_DM.id) {
    // first start with this notice: queue every player, most active first
    const users = store.data.users ?? {};
    const activity = (u) => Math.max(u.lastDaily ?? 0, u.history?.length ? 1 : 0) + (u.history?.length ?? 0);
    const queue = Object.keys(users).filter((id) => /^\d{17,20}$/.test(id) && !RESET_DM.skip.has(id))
      .sort((a, b) => activity(users[b]) - activity(users[a]));
    Object.assign(job, { id: RESET_DM.id, at: Date.now() + RESET_DM.inMs, queue, sent: 0, failed: 0 });
    store.dirty = true;
    console.log(`[reset DM] queued ${queue.length} players; reset time shown as ${new Date(job.at).toLocaleString()}.`);
  }
  let sent = 0, failed = 0;
  const sender = async () => {
    while (job.queue?.length) {
      const id = job.queue.shift(); // taken off first, so two senders never DM the same player
      store.dirty = true;
      const user = await client.users.fetch(id).catch(() => null);
      let err = null;
      const ok = user && !user.bot ? await user.send({ content: resetText(job.at) }).then(() => true).catch((e) => { err = e; return false; }) : false;
      if (err?.code === 40003) { // "You are opening direct messages too fast": back off and retry this player
        job.queue.unshift(id);
        console.warn(`[reset DM] Discord says slow down; waiting ${RESET_DM.slowDownMs / 60000} min.`);
        await new Promise((r) => setTimeout(r, RESET_DM.slowDownMs));
        continue;
      }
      if (err && err.code !== 50007) console.warn(`[reset DM] ${id}: ${err.code ?? ''} ${err.message}`);
      ok ? (sent++, job.sent++) : (failed++, job.failed++);
      await new Promise((r) => setTimeout(r, RESET_DM.gapMs));
    }
  };
  await Promise.all(Array.from({ length: RESET_DM.senders }, sender));
  return { sent, failed };
}

// ── Christmas update DM: goes out to every player when packs go live (!release all / !release packs) ──
// One at a time, a bit over a second apart, most active players first. Saved in data.json, so a restart carries
// on where it stopped and nobody gets it twice. If Discord keeps refusing (lots of failures in a row that aren't
// just closed DMs), it pauses itself so the bot doesn't get flagged; restarting the bot tries again.
const XMAS_DM = {
  off: true, // stopped by the owner (Dec 10, 3:02 PM): nothing more is sent and the rest of the queue is dropped
  id: 'xmas-update-2026-12-10',
  skip: new Set(['1539764051242918069']), // don't DM these players
  gapMs: 1200,
  slowDownMs: 2 * 60 * 1000,
  maxRefusedInARow: 25,
  text: [
    '**Want free vc god?** our Christmas update is here,',
    '- `!pack` command where you can pull rewards',
    '- vc god (1 month)',
    '- vc boss (1 month)',
    '- discord nitro',
    '- 2 letter usernames (on the bot)',
    'and so much more, use the wam bot now to win rewards.',
  ].join('\n'),
};
let xmasRunning = false;

/** Queues the Christmas DM (first call only) and sends it. Safe to call more than once. Returns { sent, failed }. */
export async function sendXmasDMs(client, store) {
  if (XMAS_DM.off) {
    if (store.data.xmasDM?.queue?.length) { store.data.xmasDM.queue = []; store.dirty = true; }
    return { sent: 0, failed: 0 };
  }
  if (xmasRunning) return { sent: 0, failed: 0 };
  const job = (store.data.xmasDM ??= {});
  if (job.id !== XMAS_DM.id) {
    const users = store.data.users ?? {};
    const activity = (u) => Math.max(u.lastDaily ?? 0, u.vc?.lastActive ?? 0, u.chat?.last ?? 0, u.history?.at?.(-1)?.t ?? 0);
    const queue = Object.keys(users).filter((id) => /^\d{17,20}$/.test(id) && !XMAS_DM.skip.has(id))
      .sort((a, b) => activity(users[b]) - activity(users[a]));
    Object.assign(job, { id: XMAS_DM.id, queue, sent: 0, failed: 0, started: Date.now() });
    store.dirty = true;
    console.log(`[xmas DM] queued ${queue.length} players.`);
  }
  xmasRunning = true;
  let sent = 0, failed = 0, refusedInARow = 0;
  try {
    while (job.queue?.length) {
      const id = job.queue.shift();
      store.dirty = true;
      const user = await client.users.fetch(id).catch(() => null);
      let err = null;
      const ok = user && !user.bot ? await user.send({ content: XMAS_DM.text }).then(() => true).catch((e) => { err = e; return false; }) : false;
      if (err?.code === 40003) { // "opening direct messages too fast": wait, then retry this player
        job.queue.unshift(id);
        console.warn(`[xmas DM] Discord says slow down; waiting ${XMAS_DM.slowDownMs / 60000} min.`);
        await new Promise((r) => setTimeout(r, XMAS_DM.slowDownMs));
        continue;
      }
      if (ok) { sent++; job.sent++; refusedInARow = 0; } else { failed++; job.failed++; }
      if (err && err.code !== 50007) {
        refusedInARow++;
        console.warn(`[xmas DM] ${id}: ${err.code ?? ''} ${err.message}`);
        if (refusedInARow >= XMAS_DM.maxRefusedInARow) {
          console.warn(`[xmas DM] paused: Discord refused ${refusedInARow} DMs in a row. ${job.queue.length} left; restart the bot to try again.`);
          break;
        }
      }
      await new Promise((r) => setTimeout(r, XMAS_DM.gapMs));
    }
  } finally { xmasRunning = false; }
  return { sent, failed };
}

/** !dmtest (owners): DMs you the current !bal notice right now and says in chat whether Discord accepted it. */
export const dmTestCommand = {
  name: 'dmtest', aliases: ['testdm'], category: 'owner', ownerOnly: true,
  usage: 'dmtest [@user]', description: 'Send the !bal notice DM now and show if Discord allows it',
  details: 'Sends the current first-`!bal` DM to you (or the player you mention) straight away, and replies with whether it went through. If Discord refuses it, the reply shows the error code and what it means.',
  async run(ctx) {
    if (!OWNER_IDS.has(ctx.user.id)) return;
    if (NOTICE.off) return ctx.fail('The !bal DM is turned off (NOTICE.off in src/notice.js).');
    const id = ctx.args[0]?.match(/\d{17,20}/)?.[0] ?? ctx.user.id;
    const user = await ctx.client.users.fetch(id).catch(() => null);
    if (!user) return ctx.fail("Couldn't find that user.");
    const text = NOTICE.header === false ? NOTICE.text : `📢 **Notice from wam**\n${NOTICE.text}`;
    try {
      await user.send({ content: text });
      ((ctx.store.data.noticeSent ??= {})[NOTICE.id] ??= {})[user.id] = Date.now();
      ctx.store.dirty = true;
      return ctx.reply(`✅ DM sent to <@${user.id}>. Discord is letting the bot DM again.`);
    } catch (err) {
      const why = {
        50007: "that player's DMs are closed (or they share no server with the bot). Normal, nothing to fix.",
        40003: 'the bot is opening DMs too fast. Discord is limiting it; this clears by itself, usually within a few hours.',
        20026: "the bot was flagged by Discord's anti-spam system. Check the Discord Developer Portal; it can take a day or more.",
        40002: 'the bot account needs verifying with Discord before it can DM.',
      }[err?.code] ?? 'see the message below.';
      return ctx.reply(`❌ Discord refused the DM: **${err?.code ?? '?'}** ${err?.message ?? err}\nWhat it means: ${why}`);
    }
  },
};
