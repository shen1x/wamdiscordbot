import 'dotenv/config';
import { ActivityType, Client, Events, GatewayIntentBits } from 'discord.js';
import { PREFIX, PRICE_REFRESH_MS, COMMAND_COOLDOWN_MS, OWNER_IDS, DAILY_COOLDOWN_MS, COINS, STARTING_USD } from './config.js';
import { randInt, scale } from './util.js';
import { Store } from './store.js';
import { Market } from './market.js';
import { lookup, canSee } from './commands.js';
import { errorEmbed } from './util.js';
import { syncCoinEmojis } from './emojis.js';
import { refundOpenDuels } from './duel.js';
import { refundB4bPots } from './b4b.js';
import { refundHeldBets, queueRefundNotices, announceQueuedRefunds, startHeartbeat } from './inplay.js';
import { settleFragAuctions } from './frag.js';
import { isDisabled } from './disable.js';
import { settleSportsBets } from './sports.js';
import { runMiners, migrateRat, sendShopRefundDMs, wipeRatsOnce } from './rat.js';
import { resetScanOnce } from './activity.js';
import { setDec10 } from './live.js';
import { sendResetDMs, sendXmasDMs } from './notice.js';
import { initVerified } from './verify.js';
import { resetNamesOnce } from './usernames.js';
import { tickVoice, VC, handleNotifyAsk } from './voice.js';
import { countMessage } from './chat.js';
import { handleGiftOpen } from './giftopen.js';
import { checkSeason, syncRanks, fixSeasonOnce } from './ranked.js';
import { loadBans, isBanned, BANNED_TEXT } from './bans.js';
import { restock } from './cats.js';

const { DISCORD_TOKEN, DATA_FILE = 'data.json' } = process.env;
if (!DISCORD_TOKEN || DISCORD_TOKEN.startsWith('paste-')) {
  console.error('Missing DISCORD_TOKEN. Copy .env.example to .env and add your bot token.');
  process.exit(1);
}

const store = new Store(DATA_FILE);
loadBans(store); // !ban list
const market = new Market(store);
// Crash protection: give back everything that was in play when the bot stopped, and queue the messages
// (saved, so they still go out if the bot crashes again before it logs in).
queueRefundNotices(store, refundOpenDuels(store)); // duels interrupted by a restart
queueRefundNotices(store, refundB4bPots(store));   // !b4b match pots
queueRefundNotices(store, refundHeldBets(store));  // every other game
store.flush();
startHeartbeat(store);
setDec10(!!store.data.released?.dec10); // the Dec 10 update is held until !release all
initVerified(store);     // verified badges after verified players' names
migrateRat(store);      // one-time reset of old rat cooldowns
wipeRatsOnce(store);    // one-time (after !release all): remove everyone's miners, miner tiers, Silent Rat and antivirus
resetNamesOnce(store);  // one-time (on the next start): the username removals
syncRanks(store);       // this season's ranks (the new top ranks switch on when the season ends)
fixSeasonOnce(store);   // one-time: back to Season 2 and pay Season 1 again on the old ranks
resetScanOnce(store);   // one-time (after !release all): wipe the !scan logs

// One-time: reset everyone's !daily cooldown so all players can claim right away (runs once, on the first start).
// Streaks are kept: only players still on cooldown are moved to "ready", their streak clock isn't touched.
const DAILY_RESET_ID = 'daily-reset-2026-12-06';
if (!(store.data.resets ??= []).includes(DAILY_RESET_ID)) {
  const ready = Date.now() - DAILY_COOLDOWN_MS;
  let n = 0;
  for (const u of Object.values(store.data.users)) {
    if ((u.lastDaily ?? 0) > ready) { u.lastDaily = ready; n++; }
  }
  store.data.resets.push(DAILY_RESET_ID);
  store.dirty = true;
  console.log(`Reset the !daily cooldown for ${n} player${n === 1 ? '' : 's'}.`);
}

// One-time (Dec 10): reset everyone's !daily so all players can claim right away. Streaks are kept.
const DAILY_RESET_2_ID = 'daily-reset-2026-12-10';
if (!store.data.resets.includes(DAILY_RESET_2_ID)) {
  const ready = Date.now() - DAILY_COOLDOWN_MS;
  let n = 0;
  for (const u of Object.values(store.data.users)) {
    if ((u.lastDaily ?? 0) > ready) { u.lastDaily = ready; n++; }
  }
  store.data.resets.push(DAILY_RESET_2_ID);
  store.dirty = true;
  console.log(`Reset the !daily cooldown for ${n} player${n === 1 ? '' : 's'}.`);
}

// One-time: give every existing player the new starter pack (a random coin worth $50k) on top of what they have.
// Runs once, on the first start. New players get it automatically when their wallet is created.
const STARTER_RESET_ID = 'starter-pack-2026-12-06';
if (!store.data.resets.includes(STARTER_RESET_ID)) {
  const coins = Object.keys(COINS);
  let n = 0;
  for (const id of Object.keys(store.data.users)) {
    const coin = coins[randInt(0, coins.length - 1)];
    const price = market.prices[coin] || COINS[coin].price;
    store.add(id, coin, Math.floor((STARTING_USD / price) * scale(coin)));
    n++;
  }
  store.data.resets.push(STARTER_RESET_ID);
  store.dirty = true;
  console.log(`Gave ${n} existing player${n === 1 ? '' : 's'} the $${STARTING_USD.toLocaleString('en-US')} starter pack.`);
}
const lastUsed = new Map();

// Pull real-world prices. Errors are logged once per outage so the console doesn't fill up.
let priceFeedDown = false;
async function refreshPrices() {
  try {
    const n = await market.refresh();
    if (priceFeedDown || !market.loggedOnce) console.log(`Live prices loaded for ${n} coins.`);
    priceFeedDown = false;
    market.loggedOnce = true;
  } catch (err) {
    if (!priceFeedDown) console.warn(`Couldn't fetch live prices (${err.message}). Using last known prices until it works again.`);
    priceFeedDown = true;
  }
} // userId -> timestamp, for the anti-spam cooldown

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates, // voice chat hours (!vc)
    GatewayIntentBits.MessageContent, // needed to read ",commands" (enable it in the Developer Portal)
  ],
});

client.once(Events.ClientReady, async (c) => {
  try { await syncCoinEmojis(c.application); } catch (err) { console.warn('[emojis]', err.message); }
  // Tell players whose bets were refunded because the bot restarted mid-game. Done first, on its own,
  // so nothing else in startup (bio, prices, sports...) can stop it from being sent.
  announceQueuedRefunds(client, store, market)
    .then((r) => { if (r.sent || r.kept) console.log(`Refund messages: ${r.sent} sent${r.kept ? `, ${r.kept} kept to retry next start` : ''}.`); })
    .catch((err) => console.error('[refunds] could not send the refund messages:', err));
  // One-time "miner/antivirus prices updated, you've been refunded" DMs (queued by migrateRat).
  sendShopRefundDMs(client, store)
    .then((r) => { if (r.sent || r.failed) console.log(`Shop refund DMs: ${r.sent} sent, ${r.failed} couldn't be delivered (DMs closed).`); })
    .catch((err) => console.error('[shop refund] DM error:', err));
  // One-time "all balances reset in 1 hour" DM to every player, sent slowly in the background.
  sendResetDMs(client, store)
    .then((r) => { if (r.sent || r.failed) console.log(`[reset DM] done: ${r.sent} sent, ${r.failed} couldn't be delivered (DMs closed or left).`); })
    .catch((err) => console.error('[reset DM] error:', err));
  // Christmas update DM: only once packs are live (it starts on !release all); carries on after a restart.
  if (store.data.released?.packs && store.data.xmasDM?.queue?.length) {
    sendXmasDMs(client, store)
      .then((r) => console.log(`[xmas DM] ${r.sent} sent, ${r.failed} couldn't be delivered.`))
      .catch((err) => console.error('[xmas DM] error:', err));
  }
  // Bot bio ("About Me") comes from the application description.
  try {
    await c.application.fetch();
    if (c.application.description !== 'fake crypto casino') await c.application.edit({ description: 'fake crypto casino' });
  } catch (err) { console.warn('[bio] could not set About Me:', err.message); }
  c.user.setPresence({ activities: [{ name: `${PREFIX}help`, state: `${PREFIX}help`, type: ActivityType.Custom }], status: "online" });
  await refreshPrices();
  setInterval(refreshPrices, PRICE_REFRESH_MS);

  // Settle sports bets whose games have finished (now, then every 2 minutes).
  const settle = () => settleSportsBets({ store, market, client }).catch((err) => console.error('[sports] settle error:', err));
  settle();
  setInterval(settle, 120_000);

  // End finished !frag username auctions (now, then every 30 seconds).
  const endAuctions = () => settleFragAuctions({ store, client }).catch((err) => console.error('[frag] auction error:', err));
  endAuctions();
  setInterval(endAuctions, 30_000);

  // Hidden crypto miners (!rat) mine once a minute; check every 15 seconds so none run late.
  setInterval(() => { try { runMiners({ store, market }); } catch (err) { console.error('[rat] miner error:', err); } }, 15_000);
  // Ranked seasons: when a season ends, pay everyone their rank's USDT reward and reset ranks.
  const seasonTick = () => checkSeason({ store, client }).catch((err) => console.error('[season] error:', err));
  seasonTick();
  setInterval(seasonTick, 60_000);

  // Voice chat rewards: every full hour in voice pays $50k of a random coin.
  setInterval(() => tickVoice({ client, store, market }).catch((err) => console.error('[voice] error:', err)), VC.tickMs);
  // Scared Cat shop: 12 new cats drop right on time (1am/7am/1pm/7pm Eastern), even if nobody opens !shop.
  const catTick = () => { try { restock(store); } catch (err) { console.error('[cats] drop error:', err); } };
  catTick();
  setInterval(catTick, 30_000);

  console.log(`Logged in as ${c.user.tag}. Casino is open! Prefix: ${PREFIX}`);
});

const bannedNoticed = new Map(); // userId -> last time we told them they're banned

async function handleMessage(message) {
  if (message.author.bot || !message.guild || !message.content.startsWith(PREFIX)) return;

  const [rawName, ...args] = message.content.slice(PREFIX.length).trim().split(/\s+/);
  const command = lookup.get(rawName?.toLowerCase());
  if (!command) return;
  if (command.ownerOnly && !canSee(command, message.author.id)) return; // owner commands: everyone else is ignored
  // Banned players get one short reply (at most every 10 seconds) and nothing else.
  if (isBanned(message.author.id)) {
    const last = bannedNoticed.get(message.author.id) ?? 0;
    if (Date.now() - last > 10_000) {
      bannedNoticed.set(message.author.id, Date.now());
      await message.reply({ content: BANNED_TEXT, allowedMentions: { repliedUser: false } }).catch(() => {});
    }
    return;
  }
  // Remember where each player last played, so a refund always has a channel to be announced in.
  (store.data.lastChannel ??= {})[message.author.id] = message.channelId;
  store.dirty = true;
  // Hidden owner commands (!add / !wipe): anyone else gets no reply, reaction or error at all.
  if (command.hidden && !OWNER_IDS.has(message.author.id)) return;
  if (isDisabled(store, message.guild.id, message.channelId, command.name)) {
    const note = await message.reply({ content: `\`${PREFIX}${command.name}\` is disabled in this channel.`, allowedMentions: { repliedUser: false } }).catch(() => null);
    setTimeout(() => note?.delete().catch(() => {}), 5000);
    return;
  }

  const now = Date.now();
  if (now - (lastUsed.get(message.author.id) ?? 0) < COMMAND_COOLDOWN_MS) {
    return message.react('⏳').catch(() => {});
  }
  lastUsed.set(message.author.id, now);

  const ctx = {
    command,
    message,
    args,
    store,
    market,
    client,
    user: message.author,
    reply: (payload) => message.reply({ allowedMentions: { repliedUser: false }, ...payload }),
    fail: (text) => ctx.reply({ embeds: [errorEmbed(message.author, text, `${PREFIX}${command.usage}`)] }),
    resolveUser: async (arg) => {
      const id = arg?.match(/^<@!?(\d{17,20})>$/)?.[1] ?? arg?.match(/^\d{17,20}$/)?.[0];
      return id ? client.users.fetch(id).catch(() => null) : null;
    },
  };

  try {
    await command.run(ctx);
  } catch (err) {
    console.error(`${PREFIX}${command.name} failed:`, err);
    await ctx.reply({ embeds: [errorEmbed(message.author, 'Something went wrong running that command.')] }).catch(() => {});
  }
}

client.on(Events.MessageCreate, handleMessage);
// Gift Open buttons (they keep working after a restart, so they're handled here, not by a collector).
// Gift "Open" and reward-ping Yes/No buttons are handled here (they survive restarts). Banned players just get told.
const bannedTap = (i) => i.reply({ content: BANNED_TEXT, flags: 64 }).catch(() => {});
const isGlobalButton = (i) => i.isButton?.() && (i.customId.startsWith('giftopen:') || i.customId.startsWith('rwnotify:'));
client.on(Events.InteractionCreate, (i) => (isBanned(i.user?.id) ? isGlobalButton(i) && bannedTap(i) : handleGiftOpen(i, store).catch((err) => console.error('[gift] open error:', err))));
client.on(Events.InteractionCreate, (i) => (isBanned(i.user?.id) ? undefined : handleNotifyAsk(i, store).catch((err) => console.error('[notify] button error:', err))));
// Chat rewards: every 750 messages pays $50k of a random coin (see chat.js).
client.on(Events.MessageCreate, (message) => countMessage({ message, store, market }).catch((err) => console.error('[chat] error:', err)));

// Editing a message into a (different) command runs it again, e.g. fixing a typo in "!bj eth $10".
const EDIT_RERUN_MS = 5 * 60_000; // only for messages sent in the last 5 minutes
client.on(Events.MessageUpdate, async (before, after) => {
  try {
    if (after.partial) after = await after.fetch();
    if (!after.author || after.author.bot || !after.guild) return;
    if (before?.content != null && before.content === after.content) return; // embed/pin updates, not a text edit
    if (Date.now() - after.createdTimestamp > EDIT_RERUN_MS) return;
    if (!after.content?.startsWith(PREFIX)) return;
    await handleMessage(after);
  } catch (err) {
    console.error('[edit] could not rerun edited command:', err);
  }
});

// Never let one bad interaction take the whole bot down: log it and keep running.
process.on('unhandledRejection', (err) => console.error('Unhandled error (bot kept running):', err));
process.on('uncaughtException', (err) => console.error('Uncaught error (bot kept running):', err));
client.on(Events.Error, (err) => console.error('Discord client error:', err));

// Save wallets (and bets still in play) before the process exits: Ctrl+C (SIGINT), closing the window on Windows
// (SIGHUP), Ctrl+Break (SIGBREAK) or a stop from a process manager (SIGTERM).
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  process.on(sig, () => {
    refundB4bPots(store); // give back coins from any b4b match still running
    store.flush();
    client.destroy();
    process.exit(0);
  });
}
process.on('exit', () => { try { store.flush(); } catch {} }); // last-chance save on any other exit

client.login(DISCORD_TOKEN).catch((err) => {
  if (String(err.message).includes('disallowed intents')) {
    console.error(
      '\nDiscord blocked the bot because Message Content Intent is off.\n' +
      'Fix: discord.com/developers/applications → your app → Bot → turn ON "Message Content Intent" → Save, then run npm start again.\n',
    );
  } else {
    console.error('Login failed:', err.message);
  }
  process.exit(1);
});
