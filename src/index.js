import './memecoins.js'; // adds meme coins to COINS before anything snapshots the coin list
import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ActivityType, AttachmentBuilder, Client, EmbedBuilder, Events, GatewayIntentBits } from 'discord.js';
import { PREFIX, PRICE_REFRESH_MS, COMMAND_COOLDOWN_MS, OWNER_IDS, DAILY_COOLDOWN_MS, COINS, STARTING_USD } from './config.js';
import { randInt, scale } from './util.js';
import { Store } from './store.js';
import { Market } from './market.js';
import { lookup, canSee } from './commands.js';
import { startForex } from './forex.js';
import { startNetwork } from './network.js';
import { startStocks, noteChat } from './stocks.js';
import { startLottery } from './lottery.js';
import { errorEmbed } from './util.js';
import { syncCoinEmojis } from './emojis.js';
import { refundOpenDuels } from './duel.js';
import { refundB4bPots } from './b4b.js';
import { refundHeldBets, queueRefundNotices, announceQueuedRefunds, startHeartbeat } from './inplay.js';
import { settleFragAuctions, clearAllListings } from './frag.js';
import { isDisabled } from './disable.js';
import { settleSportsBets } from './sports.js';
import { runMiners, migrateRat, sendShopRefundDMs, wipeRatsOnce } from './rat.js';
import { resetScanOnce } from './activity.js';
import { setDec10 } from './live.js';
import { sendResetDMs, sendXmasDMs } from './notice.js';
import { initVerified } from './verify.js';
import { initStars } from './star.js';
import { initSupporters } from './supporter.js';
import { initBugHunters } from './bughunter.js';
import { initStreaks, lifetime } from './history.js';
import { dropShortNames } from './dropnames.js';
import { rollbackBalances } from './rollback.js';
import { resetNamesOnce, addTicket } from './usernames.js';
import { tickVoice, VC, handleNotifyAsk } from './voice.js';
import { countMessage } from './chat.js';
import { handleGiftOpen } from './giftopen.js';
import { checkSeason, syncRanks, fixSeasonOnce } from './ranked.js';
import { loadBans, isBanned, BANNED_TEXT } from './bans.js';
import { restock, grantMythic } from './cats.js';
import { handleJobButton, payJobs } from './jobs.js';
import { launderTick } from './launder.js';
import { refundHeists } from './heist.js';
import { resetVaultsOnce, freeResetAllOnce, remindFreeResetOnce, handleVaultButton, autoTransfers, returnTheftsOnce } from './vault.js';
import { reopenVcGodOnce } from './packs.js';
import { enforceWalletCap } from './walletcap.js';
import { handleRatClearButton } from './rat.js';
import { handleLoanButton, loanTick } from './loans.js';
import { handleCallButton } from './callers.js';
import { handleHackButton } from './hacker.js';
import { handlePoliceButton } from './police.js';
import { onGuildGone } from './rewardpause.js';
// DM auto-deletion is disabled; clearAllBotDMs is still used by the manual !cleardms command (in commands.js).

const { DISCORD_TOKEN, DATA_FILE = 'data.json' } = process.env;
if (!DISCORD_TOKEN || DISCORD_TOKEN.startsWith('paste-')) {
  console.error('Missing DISCORD_TOKEN. Copy .env.example to .env and add your bot token.');
  process.exit(1);
}

const store = new Store(DATA_FILE);
loadBans(store); // !ban list
// DM auto-deletion is OFF (installDmReap not called), so the bot no longer tracks or auto-deletes any DMs.
const market = new Market(store);
rollbackBalances(store, DATA_FILE); // one-time: wallets back to the 5:52 PM backup (src/rollback.js), before any refunds
// Crash protection: give back everything that was in play when the bot stopped, and queue the messages
// (saved, so they still go out if the bot crashes again before it logs in).
queueRefundNotices(store, refundOpenDuels(store)); // duels interrupted by a restart
queueRefundNotices(store, refundB4bPots(store));   // !b4b match pots
queueRefundNotices(store, refundHeists(store));     // bank-heist antes interrupted by a restart
queueRefundNotices(store, refundHeldBets(store));  // every other game
store.flush();
startHeartbeat(store);
setDec10(!!store.data.released?.dec10); // the Dec 10 update is held until !release all
initVerified(store);
initStars(store);       // star badges after starred players' names
initSupporters(store);  // Early Supporter badges after their names
initBugHunters(store);  // Bug Hunter badges after their names
initStreaks(store);     // 🔥 win streak (x1, x2, ...) after their names
dropShortNames(store);  // one-time: every 2-letter username goes back to unclaimed (src/dropnames.js)     // verified badges after verified players' names
resetVaultsOnce(store); // one-time: close a player's vaults (coins go back to their wallet) so they can make a new one
reopenVcGodOnce(store); // one-time: let VC God be pulled one more time
store.afterCredit = (id) => enforceWalletCap(store, id, client); // wallet cap: overflow auto-moves into the player's vault (or nudges them to make one)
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
    store.add(id, coin, Math.floor(((STARTING_USD / 1e6) / price) * scale(coin)));
    n++;
  }
  store.data.resets.push(STARTER_RESET_ID);
  store.dirty = true;
  console.log(`Gave ${n} existing player${n === 1 ? '' : 's'} the $${(STARTING_USD / 1e6).toLocaleString('en-US')} starter pack.`);
}

// One-time (Dec 2026): the whole economy was rescaled to realistic dollar amounts (jobs, packs, shop, rewards, crime — everything ÷1,000,000; coin prices untouched).
// Existing wallets/vaults held millions-era balances that make no sense next to $2 packs, so wipe once to the new scale and re-give the new starter.
const RESCALE_WIPE_ID = 'economy-rescale-2026-12-19';
if (!store.data.resets.includes(RESCALE_WIPE_ID)) {
  const coins = Object.keys(COINS);
  for (const u of Object.values(store.data.users)) { u.balances = {}; delete u.dirty; if (u.job) u.job.earned = 0; if (u.ranked) u.ranked = { matches: 0, wins: 0, losses: 0, wagered: 0, won: 0 }; }
  for (const v of Object.values(store.data.vaults ?? {})) { v.balances = {}; v.netIn = 0; v.log = []; }
  store.data.duelEscrow = {};
  let w = 0;
  for (const id of Object.keys(store.data.users)) {
    const coin = coins[randInt(0, coins.length - 1)];
    const price = market.prices[coin] || COINS[coin].price;
    store.add(id, coin, Math.floor(((STARTING_USD / 1e6) / price) * scale(coin)));
    w++;
  }
  store.data.resets.push(RESCALE_WIPE_ID);
  store.dirty = true;
  console.log(`Economy rescaled: wiped ${w} wallet${w === 1 ? '' : 's'} + all vaults, re-gave the $${(STARTING_USD / 1e6).toLocaleString('en-US')} starter.`);
}

// One-time (owner): give a specific player a Mythic cat.
const GIVE_MYTHIC_ID = 'give-mythic-1539451674576551946-2026-12-19';
if (!store.data.resets.includes(GIVE_MYTHIC_ID)) {
  const cat = grantMythic(store, '1539451674576551946');
  store.data.resets.push(GIVE_MYTHIC_ID);
  store.dirty = true;
  console.log(cat ? `Gave 1539451674576551946 Mythic ${cat.model} #${cat.number}.` : 'Could not give a Mythic (every Mythic is already taken).');
}

// One-time (owner): reset everyone's net P&L to $0, and take every username off the !frag market (auctions and sales; held bids refunded).
const RESET_NET_FRAG_ID = 'reset-net-clear-frag-2026-12-19';
if (!store.data.resets.includes(RESET_NET_FRAG_ID)) {
  let nn = 0;
  for (const u of Object.values(store.data.users)) {
    if (!u.lifetime && !u.history?.length) continue;
    const lt = lifetime(u);
    lt.net = 0; lt.best = 0; lt.worst = 0; lt.netResetAt = Date.now();
    nn++;
  }
  const fn = clearAllListings(store);
  store.data.resets.push(RESET_NET_FRAG_ID);
  store.dirty = true;
  console.log(`Reset net for ${nn} player${nn === 1 ? '' : 's'} and cleared ${fn} frag listing${fn === 1 ? '' : 's'}.`);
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
  // One-time (owner request): post once in the #・bots channel on the next restart — an embed with an image.
  // No pings: allowedMentions parse [] means it can never notify anyone.
  if (!store.data.zayGoatEmbed) {
    store.data.zayGoatEmbed = true;
    store.dirty = true;
    const isBots = (ch) => /^[ㆍ・·•∙⋅･]bots$/u.test((ch?.name ?? '').trim().toLowerCase());
    const assetDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');
    const file = new AttachmentBuilder(path.join(assetDir, 'zay.png'), { name: 'zay.png' });
    const embed = new EmbedBuilder().setColor(0x010101).setTitle('Zay is the goat').setImage('attachment://zay.png');
    for (const guild of c.guilds.cache.values()) {
      const ch = guild.channels.cache.find((x) => x.isTextBased?.() && isBots(x));
      if (ch) { ch.send({ embeds: [embed], files: [file], allowedMentions: { parse: [] } }).catch(() => {}); console.log('[startup] Posted the "Zay is the goat" embed in #・bots.'); break; }
    }
  }
  await refreshPrices();
  setInterval(refreshPrices, PRICE_REFRESH_MS);
  // Forex (!fx, owners only for now): simulated prices around the real exchange rates, plus liquidations.
  try { startForex({ store, market, client }); } catch (err) { console.error('[fx] start error:', err); }
  try { startNetwork({ store, market }); } catch (err) { console.error('[network] start error:', err); }
  try { startStocks({ store, client }); } catch (err) { console.error('[stocks] start error:', err); }
  // Lottery (!lottery): draws a winner every 12 hours, then starts a new round.
  try { startLottery({ store, market, client }); } catch (err) { console.error('[lottery] start error:', err); }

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

  // One-time: flag every vault owner for a free reset (new vault, old money carried over), then DM them slowly
  // in the background (that DM is not auto-deleted).
  try { freeResetAllOnce(store); } catch (err) { console.error('[vault] free-reset-all error:', err); }
  // One-time owner fix: give back coins taken from a vault (vault.js THEFT_RETURNS). Needs prices, so it runs here.
  try { returnTheftsOnce(store, market, client); } catch (err) { console.error('[vault] theft return error:', err); }
  // One-time owner gift (Dec 14): two 2-letter username tickets for 1539451674576551946.
  if (!store.data.giftTickets2L) {
    store.data.giftTickets2L = true;
    addTicket(store, '1539451674576551946', 2); addTicket(store, '1539451674576551946', 2);
    console.log('[usernames] Gave 1539451674576551946 two 2-letter tickets.');
  }
  remindFreeResetOnce(store, client).catch((err) => console.error('[vault] free-reset reminder error:', err));
  // DM auto-deletion is OFF. The sweeper and the one-time purge are disabled; !cleardms stays for manual use.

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
// Job application Accept / Deny buttons in the hiring manager's DMs (see jobs.js).
client.on(Events.InteractionCreate, (i) => handleJobButton(i, store).catch((err) => console.error('[jobs] button error:', err)));
// Bankers' "Freeze vault" buttons in DMs (see vault.js).
client.on(Events.InteractionCreate, (i) => handleVaultButton(i, store, market).catch((err) => console.error('[vault] freeze button error:', err)));
// A server was deleted (or the bot was removed): VC & chat rewards pause until `!rewards resume` (see rewardpause.js).
client.on(Events.GuildDelete, (guild) => { try { onGuildGone(store, guild); } catch (err) { console.error('[rewards] pause error:', err); } });
// Cybersecurity "Clear rats" buttons in DMs (see rat.js).
client.on(Events.InteractionCreate, (i) => handleRatClearButton(i, store, market).catch((err) => console.error('[rat] clear button error:', err)));
// Job wages (Banker $60M–$150M, Cybersecurity $70M–$145M, Event Host $59M–$119M, Designer $62M–$127M, Support $35M–$95M every hour), checked every minute.
// Loans (Bank Clerk job): every loan button in DMs and !loan, plus collecting overdue loans each minute (see loans.js).
client.on(Events.InteractionCreate, (i) => handleCallButton(i, store, market).catch((err) => console.error('[callers] button error:', err)));
client.on(Events.InteractionCreate, (i) => handleHackButton(i, store, market).catch((err) => console.error('[hacker] button error:', err))); // 👾 Hacker job (hacker.js) // 📞 Caller job (callers.js)
client.on(Events.InteractionCreate, (i) => handleLoanButton(i, store, market).catch((err) => console.error('[loans] button error:', err)));
client.on(Events.InteractionCreate, (i) => handlePoliceButton(i, store, market).catch((err) => console.error('[police] button error:', err))); // 👮 Police job (police.js)
setInterval(() => { try { loanTick(store, market, client); } catch (err) { console.error('[loans] tick error:', err); } }, 60_000).unref();
setInterval(() => { try { payJobs(store, market); } catch (err) { console.error('[jobs] pay error:', err); } }, 60_000).unref();
setInterval(() => { try { launderTick(store, market, client); } catch (err) { console.error('[launder] tick error:', err); } }, 60_000).unref();
// Frozen vaults waiting for a transfer: move them automatically if no Banker did within 10 minutes (vault.js).
setInterval(() => { try { autoTransfers(store, market, client); } catch (err) { console.error('[vault] auto transfer error:', err); } }, 60_000).unref();
// Chat rewards: every 750 messages pays $50k of a random coin (see chat.js).
// Every real person's message in a server counts toward the CHAT stock (see stocks.js).
client.on(Events.MessageCreate, (message) => { if (!message.author?.bot && message.guild) try { noteChat(store); } catch {} });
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
