import crypto from 'node:crypto';
import { EmbedBuilder } from 'discord.js';
import { COINS, STABLECOINS } from './config.js';
import { isBanned, BANNED_TEXT } from './bans.js';

// ───────────── Amounts ─────────────
// Balances are whole integers of each coin's smallest unit (1 BTC = 100,000,000 units),
// so there are never floating-point rounding bugs.
export const scale = (coin) => 10 ** COINS[coin].decimals;
export const toUnits = (coin, whole) => Math.round(whole * scale(coin));

/**
 * Parse an amount into units of `coin`. Returns null if invalid.
 *   Coin amounts:  "12.5", "1,000", "half", "all"
 *   Dollar amounts: "$10", "$2.50", "$5k", "10$", "10usd", "1k", "2.5m"  (converted at `price`, the coin's live USD price)
 */
const AMOUNT_SUFFIX = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 };
export function parseAmount(text, coin, balance, price) {
  if (text == null) return null;
  let t = String(text).trim().toLowerCase().replace(/,/g, '');
  if (t === 'all' || t === 'max') return balance > 0 ? balance : null;
  if (t === 'half') return balance >= 2 ? Math.floor(balance / 2) : null;

  // Dollar amounts: "$10", "10$", "10usd", and anything with k/m/b/t ("1k", "2.5m", "1b", "100b", "1t") for every coin.
  const dollars = /^\$|\$$|usd$/.test(t) || /^(\d+\.?\d*|\.\d+)(k|m|b|t)$/.test(t);
  if (dollars) {
    t = t.replace(/^\$|\$$|usd$/g, '');
    const m = t.match(/^(\d+\.?\d*|\.\d+)(k|m|b|t)?$/);
    if (!m || !(price > 0)) return null;
    const usd = Number(m[1]) * (AMOUNT_SUFFIX[m[2]] ?? 1);
    const units = Math.floor((usd / price) * scale(coin) + 1e-6); // tiny epsilon so $10 of USDC at $1 is exactly 10
    return Number.isSafeInteger(units) && units > 0 ? units : null;
  }

  const m = t.match(/^(\d+\.?\d*|\.\d+)(k|m)?$/);
  if (!m) return null;

  const d = COINS[coin].decimals;
  const [whole, frac = ''] = m[1].split('.');
  let units = Number(whole || '0') * 10 ** d + Number((frac + '0'.repeat(d)).slice(0, d) || '0');
  if (m[2] === 'k') units *= 1_000;
  if (m[2] === 'm') units *= 1_000_000;
  return Number.isSafeInteger(units) && units > 0 ? units : null;
}

/** Accepts "btc", "BTC", "bitcoin", "usd coin", etc. */
export function resolveCoin(text) {
  if (!text) return null;
  const t = text.toLowerCase().replace(/\s+/g, '');
  for (const [sym, c] of Object.entries(COINS)) {
    if (sym.toLowerCase() === t || c.name.toLowerCase().replace(/\s+/g, '') === t) return sym;
  }
  return null;
}

export function fmtAmount(units, coin) {
  const s = scale(coin);
  const sign = units < 0 ? '-' : '';
  const abs = Math.abs(units);
  const whole = Math.floor(abs / s).toLocaleString('en-US');
  let frac = String(abs % s).padStart(COINS[coin].decimals, '0');
  if (!STABLECOINS.has(coin)) frac = frac.replace(/0+$/, '');
  return `${sign}${whole}${frac ? '.' + frac : ''} ${coin}`;
}

export const fmtUsd = (x) => x.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export function fmtPrice(x) {
  const digits = x >= 100 ? 2 : x >= 0.01 ? 4 : 6;
  return '$' + x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export const fmtPct = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}%`;

// ───────────── Coin logos ─────────────
// Filled in at startup by emojis.js with the bot's custom emojis (made from assets/coins/*.png).
// Until then (or if uploading fails) the plain text icons from config.js are used.
const coinEmojis = {};
export const setCoinEmoji = (sym, id, name) => {
  coinEmojis[sym] = { id, name, str: `<:${name}:${id}>`, url: `https://cdn.discordapp.com/emojis/${id}.png?size=128` };
};
/** { id, name } for dropdown/button emojis, or undefined if the logo isn't loaded. */
export const coinEmojiData = (sym) => (coinEmojis[sym] ? { id: coinEmojis[sym].id, name: coinEmojis[sym].name } : undefined);
// Other custom icons (assets/icons/*.png), e.g. 'wallet'.
const iconEmojis = {};
export const setIconEmoji = (key, id, name) => {
  iconEmojis[key] = { id, name, str: `<:${name}:${id}>`, url: `https://cdn.discordapp.com/emojis/${id}.png?size=128` };
};
export const iconEmojiData = (key) => (iconEmojis[key] ? { id: iconEmojis[key].id, name: iconEmojis[key].name } : undefined);
/** A custom icon as inline emoji text, or the fallback if it isn't loaded. */
export const iconEmoji = (key, fallback = '') => iconEmojis[key]?.str ?? fallback;

// ── Verified badge after mentions ──
// verify.js tells util who is verified. Every embed description then gets the verified badge after a verified
// player's mention (<@id>), unless that line already has the badge (e.g. the leaderboard puts it after @username).
let isVerifiedId = () => false;
let isStarId = () => false;
let isSupporterId = () => false;
let isBugHunterId = () => false;
let streakOfId = () => 0;
export function setVerifiedLookup(fn) { isVerifiedId = fn; }
/** star.js tells util who has the star badge (assets/icons/star.png). */
export function setStarLookup(fn) { isStarId = fn; }
/** supporter.js tells util who has the Early Supporter badge (assets/icons/supporter.png). */
export function setSupporterLookup(fn) { isSupporterId = fn; }
/** bughunter.js tells util who has the Bug Hunter badge (assets/icons/bughunter.png). */
export function setBugHunterLookup(fn) { isBugHunterId = fn; }
/** history.js tells util each player's win streak (🔥 assets/icons/streak.png + "x3"). */
export function setStreakLookup(fn) { streakOfId = fn; }
// Dec 14 (owner): the flame's color goes up with the streak: grey 1–9, yellow 10–24, blue 25–49, red 50–99, purple 100+.
const STREAK_TIERS = [[100, 'streak_purple'], [50, 'streak_red'], [25, 'streak_blue'], [10, 'streak_yellow'], [1, 'streak_grey']];
// Dec 14 (owner): the streak number is Discord bold, **x27**. (Badges always go in message text, where bold works.)
const boldNum = (n) => `**x${n}**`;
const streakBadge = (id) => {
  const n = streakOfId(id);
  const key = n > 0 && STREAK_TIERS.find(([min]) => n >= min)[1];
  return key && iconEmoji(key) ? `${iconEmoji(key)}${boldNum(n)}` : '';
};
/** Every badge a player has, in order (verified tick, star, Early Supporter, Bug Hunter, win streak), as emoji text. '' if none. */
export const badgesOf = (id) => (id ? [isVerifiedId(id) && iconEmoji('verified'), isStarId(id) && iconEmoji('star'), isSupporterId(id) && iconEmoji('supporter'), isBugHunterId(id) && iconEmoji('bughunter'), streakBadge(id)].filter(Boolean).join(' ') : '');
/** ' <badges>' after a badged player's name, '' for everyone else. */
export const badgeFor = (id) => { const b = badgesOf(id); return b ? ` ${b}` : ''; };
export function badgeMentions(text) {
  if (typeof text !== 'string' || !text.includes('<@')) return text;
  const marks = [iconEmoji('verified'), iconEmoji('star'), iconEmoji('supporter'), iconEmoji('bughunter'), ...STREAK_TIERS.map(([, k]) => iconEmoji(k))].filter(Boolean);
  if (!marks.length) return text;
  return text.split('\n').map((line) => (marks.some((b) => line.includes(b)) ? line
    : line.replace(/<@!?(\d{17,20})>/g, (m, id) => { const b = badgesOf(id); return b ? `${m} ${b}` : m; }))).join('\n');
}
{
  const setDescription = EmbedBuilder.prototype.setDescription;
  EmbedBuilder.prototype.setDescription = function (d) { return setDescription.call(this, badgeMentions(d)); };
}
// Green / red indicator pills (assets/icons/up.png, red.png). Used for price moves and statuses.
export const upDot = () => iconEmoji('up', '🟢');
export const downDot = () => iconEmoji('red', '🔴');
export const iconImage = (key) => iconEmojis[key]?.url ?? null;
export const coinEmoji = (sym) => coinEmojis[sym]?.str ?? COINS[sym].icon;
export const coinImage = (sym) => coinEmojis[sym]?.url ?? null;
export const coinLabel = (sym) => `${coinEmoji(sym)} ${COINS[sym].name}`;
/** Logo + amount, e.g. "<:coin_btc:123> `0.5 BTC`" (emojis don't render inside backticks, so it goes outside). */
// When the logo emoji is loaded it already says which coin it is, so the symbol is dropped to keep fields on one line.
/**
 * The modern result block used by every game: a big headline with the dollar result,
 * then one line with the coin amount and the new balance.
 *   ### +$9.60
 *   Won (logo) `+0.0027` ETH · Balance (logo) `0.0297`
 */
export function outcomeBlock({ coin, bet, payout, balance, market, all }) {
  // Whole-wallet bet: one headline for the total, then every coin's result
  if (all?.length > 1) {
    const total = all.reduce((t, x) => t + market.usd(x.c, x.payout - x.bet), 0);
    const head = total > 0.004 ? `### +${fmtUsd(total)}` : total < -0.004 ? `### -${fmtUsd(-total)}` : '### Bet returned';
    const moves = all.map((x) => (x.payout > x.bet ? `${coinAmountSigned(x.payout - x.bet, x.c)} ${x.c}` : x.payout < x.bet ? `${coinAmount(x.bet - x.payout, x.c)} ${x.c}` : `${coinAmount(x.bet, x.c)} ${x.c}`));
    const verb = total > 0.004 ? 'Won' : total < -0.004 ? 'Lost' : 'Back';
    return { head, line: `🧾 ${verb} ${moves.join(' · ')}` };
  }
  const profit = payout - bet;
  const usd = fmtUsd(market.usd(coin, Math.abs(profit)));
  const head = profit > 0 ? `### +${usd}` : profit < 0 ? `### -${usd}` : '### Bet returned';
  const moved = profit > 0 ? `Won ${coinAmountSigned(profit, coin)} ${coin}` : profit < 0 ? `Lost ${coinAmount(-profit, coin)} ${coin}` : `${coinAmount(bet, coin)} ${coin} back`;
  return { head, line: `${moved} · Balance ${coinAmount(balance, coin)}` };
}

/** Same as coinAmount but with a leading + on gains. */
export const coinAmountSigned = (units, sym) => coinAmount(units, sym).replace('`', units > 0 ? '`+' : '`');
export const coinAmount = (units, sym) =>
  `${coinEmoji(sym)} \`${fmtAmount(units, sym).replace(` ${sym}`, '')}\``;
export const discordTime = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ───────────── Little text graphics ─────────────
export function sparkline(values, width = 14) {
  const bars = '▁▂▃▄▅▆▇█';
  const pts = values.length <= width
    ? values
    : Array.from({ length: width }, (_, i) => values[Math.round((i * (values.length - 1)) / (width - 1))]);
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  if (max - min <= max * 0.002) return '▄'.repeat(pts.length); // flat for tiny moves like stablecoins
  return pts.map((v) => bars[Math.round(((v - min) / (max - min)) * 7)]).join('');
}

export const bar = (fraction, len = 12) => {
  const filled = Math.round(Math.max(0, Math.min(1, fraction)) * len);
  return '█'.repeat(filled) + '░'.repeat(len - filled);
};

// ───────────── Randomness (crypto-secure) ─────────────
export const randInt = (min, maxInclusive) => crypto.randomInt(min, maxInclusive + 1);
export const random = () => crypto.randomInt(0, 2 ** 47) / 2 ** 47;
export function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ───────────── Embeds ─────────────
export const COLORS = {
  win: 0x2ecc71,
  lose: 0xe74c3c,
  push: 0x95a5a6,
  info: 0x5865f2,
  gold: 0xf1c40f,
  pending: 0xf39c12,
};

const twemoji = (cp) => `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/${cp}.png`;
const ICONS = {
  slots: '1f3b0', coinflip: '1fa99', dice: '1f3b2', roulette: '1f3a1', blackjack: '1f0cf',
  wallet: '1f45b', market: '1f4c8', trophy: '1f3c6', gift: '1f381', convert: '1f504',
  send: '1f4b8', help: '1f4d6', error: '26a0', clock: '23f3',
};

/** A consistent, styled embed: author avatar, color, game thumbnail, footer and timestamp. */
export function makeEmbed({ user, title, description, color = COLORS.info, icon, thumbnail, footer }) {
  const e = new EmbedBuilder().setColor(color);
  if (footer) e.setFooter({ text: footer });
  if (user) e.setAuthor({ name: user.displayName ?? user.username, iconURL: user.displayAvatarURL({ size: 64 }) });
  if (title) e.setTitle(title);
  if (description) e.setDescription(description);
  if (thumbnail) e.setThumbnail(thumbnail);
  else if (icon && ICONS[icon]) e.setThumbnail(twemoji(ICONS[icon]));
  return e;
}

export const errorEmbed = (user, text, usage) =>
  makeEmbed({
    user,
    description: `**⚠️ ${text.split('\n')[0]}**${text.includes('\n') ? `\n${text.split('\n').slice(1).join('\n')}` : ''}` + (usage ? `\n> \`${usage}\`` : ''),
    color: COLORS.lose,
  });

/**
 * Wraps a button/dropdown handler so an error can never crash the bot.
 * The error is logged to the console and the clicker gets a private note.
 */
/** Short number: 100 · 1k · 10k · 100k · 1.2M · 25.7M · 1B · 10B · 1T · 1Qa … (up to 2 decimals, trailing zeros dropped). */
const SHORT_UNITS = [[1e21, 'Sx'], [1e18, 'Qi'], [1e15, 'Qa'], [1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'k']];
export function fmtShort(n) {
  const neg = n < 0;
  let v = Math.abs(Number(n) || 0);
  const dec = (x) => (x < 10 ? 2 : x < 100 ? 1 : 0);
  const trim = (x, d) => String(+x.toFixed(d));
  let out;
  if (v < 1000 && +v.toFixed(v < 100 ? 2 : 0) < 1000) out = trim(v, v < 100 ? 2 : 0);
  else {
    v = Math.max(v, 1000);
    let i = SHORT_UNITS.findIndex(([u]) => v >= u);
    let x = v / SHORT_UNITS[i][0];
    // 999.96k rounds to "1000k": move up to the next unit instead
    if (+x.toFixed(dec(x)) >= 1000 && i > 0) { i -= 1; x = v / SHORT_UNITS[i][0]; }
    out = trim(x, dec(x)) + SHORT_UNITS[i][1];
  }
  return (neg ? '-' : '') + out;
}
/** Short dollars: $100 · $1k · $1.2M · $25.7M · $1B · $1T … */
export const fmtUsdShort = (usd) => (usd < 0 ? '-$' : '$') + fmtShort(Math.abs(usd));

export function safeHandler(label, handler) {
  return async (i, ...rest) => {
    if (i?.user?.id && isBanned(i.user.id)) { // banned players can't press bot buttons either
      try { await i.reply({ content: BANNED_TEXT, flags: 64 }); } catch { /* already answered */ }
      return;
    }
    try {
      await handler(i, ...rest);
    } catch (err) {
      console.error(`[${label}] error:`, err);
      const content = `⚠️ Something went wrong (${String(err?.message ?? err).slice(0, 150)}). Please try again.`;
      try {
        if (i?.deferred || i?.replied) await i.followUp({ content, flags: 64 });
        else if (i?.reply) await i.reply({ content, flags: 64 });
      } catch { /* interaction expired; nothing else to do */ }
    }
  };
}
