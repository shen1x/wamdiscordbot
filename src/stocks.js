// !stocks: a play-money stock market (open to everyone).
//
// The companies are made up and their prices are simulated: every 30 seconds each price takes a small random step
// that drifts back toward a slowly moving "fair value", and about once a day each company gets a news event that
// moves it 5-25% in one go. Trades don't move prices, so nobody can pump a stock.
//
// Buying takes the dollar amount from your wallet (biggest coins first) and gives you shares (fractions allowed).
// Selling pays the shares' value back as USDT. There is a 0.5% fee on every buy and every sell.
//
//   !stocks                          every stock, today's change, latest news
//   !stocks wam                      live chart for one stock, with Buy / Sell buttons
//   !stocks buy wam $10m             buy $10M of WAM (or "all")
//   !stocks sell wam all             sell all of it (or half, 25%, $5m)
//   !portfolio [@user]               what you own and your profit/loss
//
// CHAT and VOICE are special: they follow the servers' activity. CHAT tracks how many messages were sent in the last
// hour, VOICE how many people were in voice chat on average in the last hour, each compared with the usual amount
// (a slow average over about a day). Busier than usual → the price climbs toward start × (now / usual), quieter →
// it falls. Capped between 0.25x and 4x of the start price.

import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, MessageFlags } from 'discord.js';
import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, scale, iconEmoji, iconEmojiData } from './util.js';
import { charge, walletUsd , spendableUsd } from './usernames.js';
import { canvas } from './canvas.js';
import { renderMarket } from './stockchart.js';

export const STOCK = {
  tickMs: 30_000,           // prices move every 30 seconds
  pullBack: 0.0005,         // how strongly a price drifts back toward its fair value each tick
  feeRate: 0.005,           // 0.5% on every buy and sell
  minTrade: 1_000,
  newsPerDay: 1,            // news events per company per day (on average)
  memLen: 240,              // 2 hours of 30-second points (in memory)
  daySampleMs: 5 * 60_000,  // a saved point every 5 minutes for the 1-day chart
  dayLen: 288,
  liveMs: 60_000,
  liveEveryMs: 15_000,
};

// dailyVol = typical move in a day. drift = how fast the fair value itself wanders (per day).
export const STOCKS = {
  WAM:  { name: 'Wammy Corp',        color: '#7c3aed', emoji: '🎰', start: 420,  dailyVol: 0.035, drift: 0.02 },
  VLT:  { name: 'VaultTech',         color: '#2563eb', emoji: '🏦', start: 185,  dailyVol: 0.025, drift: 0.015 },
  RATS: { name: 'RatSoft Security',  color: '#64748b', emoji: '🐀', start: 64,   dailyVol: 0.06,  drift: 0.03 },
  RBT:  { name: 'Ribit Industries',  color: '#16a34a', emoji: '🐸', start: 12.5, dailyVol: 0.09,  drift: 0.045 },
  PUP:  { name: 'Calm Dog Co',       color: '#d97706', emoji: '🐶', start: 88,   dailyVol: 0.045, drift: 0.025 },
  MOON: { name: 'Moonshot Rockets',  color: '#db2777', emoji: '🚀', start: 7.2,  dailyVol: 0.12,  drift: 0.06 },
  CHIP: { name: 'ChipForge',         color: '#0891b2', emoji: '💾', start: 950,  dailyVol: 0.03,  drift: 0.02 },
  BURG: { name: 'Burger Planet',     color: '#dc2626', emoji: '🍔', start: 41,   dailyVol: 0.02,  drift: 0.01 },
  CHAT: { name: 'Chat Activity',     color: '#5865f2', emoji: '💬', start: 100,  dailyVol: 0.03,  activity: 'chat' },
  VOICE:{ name: 'Voice Activity',    color: '#0d9488', logo: 'VC', emoji: '🎙️', start: 100,  dailyVol: 0.03,  activity: 'voice' },
};
const ACT = { pull: 0.05, min: 0.25, max: 4, usualTicks: 2880 }; // pull per tick toward the activity price; usual = ~1 day average
const SYMS = Object.keys(STOCKS);
// The stock's logo as a Discord emoji (assets/icons/stock_<sym>.png, uploaded at start-up), or its plain emoji.
const logoStr = (sym) => iconEmoji(`stock_${sym.toLowerCase()}`, STOCKS[sym].emoji);
// Embed titles can't show custom emojis, so titles use the logo's picture instead (author icon / thumbnail).
const logoUrl = (sym) => { const e = iconEmojiData(`stock_${sym.toLowerCase()}`); return e ? `https://cdn.discordapp.com/emojis/${e.id}.png?size=64` : null; };
const logoData = (sym) => iconEmojiData(`stock_${sym.toLowerCase()}`) ?? STOCKS[sym].emoji;
const TICKS_PER_DAY = 86_400_000 / STOCK.tickMs;

const GOOD_NEWS = ['smashes earnings', 'signs a huge partnership', 'gets a big upgrade from analysts', 'launches a hit product', 'announces a buyback', 'wins a major contract'];
const BAD_NEWS = ['misses earnings', 'is hit by a lawsuit', 'recalls a product', 'loses its CEO', 'gets downgraded by analysts', 'reports a data breach'];

// ───────────── Server activity (CHAT / VOICE) ─────────────
// Per-minute buckets for the last 60 minutes, saved so a restart keeps them.
const MIN = 60_000;
function bucketsOf(store, kind) {
  const a = ((st(store).act ??= {})[kind] ??= { at: Math.floor(Date.now() / MIN), b: Array(60).fill(0), n: Array(60).fill(0), since: Date.now() });
  const now = Math.floor(Date.now() / MIN);
  for (let m = a.at + 1; m <= Math.min(now, a.at + 60); m++) { a.b[m % 60] = 0; a.n[m % 60] = 0; }
  a.at = now;
  return a;
}
/** A real person sent a message in a server. */
export function noteChat(store) { bucketsOf(store, 'chat').b[Math.floor(Date.now() / MIN) % 60] += 1; }
/** People in voice right now (sampled every 30 seconds). */
function noteVoice(store, people) { const a = bucketsOf(store, 'voice'); const i = Math.floor(Date.now() / MIN) % 60; a.b[i] += people; a.n[i] += 1; }
/** Messages in the last hour, or average people in voice over the last hour (scaled up if the bot has been on less than an hour). */
export function activityNow(store, kind) {
  const a = bucketsOf(store, kind);
  const mins = Math.max(1, Math.min(60, (Date.now() - a.since) / MIN));
  if (kind === 'chat') return a.b.reduce((x, y) => x + y, 0) * (60 / mins);
  const samples = a.n.reduce((x, y) => x + y, 0);
  return samples ? a.b.reduce((x, y) => x + y, 0) / samples : 0;
}
const usualOf = (store, kind) => st(store).usual?.[kind];
function countVoice(client) {
  let n = 0;
  for (const g of client?.guilds?.cache?.values?.() ?? []) for (const vs of g.voiceStates.cache.values()) {
    if (!vs.channelId || vs.channelId === g.afkChannelId || vs.member?.user?.bot) continue;
    n++;
  }
  return n;
}

const mem = {}; // sym -> [{ t, p }] (last 2 hours, rebuilt after a restart)
let started = false;

const st = (store) => {
  const d = (store.data.stocks ??= {});
  d.price ??= {}; d.fair ??= {}; d.open ??= {}; d.day ??= {}; d.hold ??= {}; d.news ??= [];
  for (const s of SYMS) {
    d.fair[s] ??= STOCKS[s].start;
    d.price[s] ??= d.fair[s];
    d.open[s] ??= d.price[s];
    d.day[s] ??= [];
  }
  return d;
};

const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const fmtP = (p) => `$${p >= 1000 ? p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : p.toFixed(2)}`;
const pct = (x) => `${x >= 0 ? '▲' : '▼'} ${Math.abs(x * 100).toFixed(2)}%`;
const signedUsd = (x) => `${x >= 0 ? '+' : '-'}${fmtUsd(Math.abs(x))}`;
const fmtSh = (n) => (n >= 1000 ? Math.round(n).toLocaleString('en-US') : +n.toFixed(4)).toString();
const findSym = (t) => { const k = String(t ?? '').toUpperCase().replace(/[^A-Z]/g, ''); return STOCKS[k] ? k : SYMS.find((s) => STOCKS[s].name.toUpperCase().replace(/[^A-Z]/g, '').startsWith(k) && k.length >= 3) ?? null; };
function parseMoney(text) {
  const m = String(text ?? '').trim().toLowerCase().replace(/[,$]/g, '').match(/^(\d+\.?\d*|\.\d+)(k|m|b|t)?$/);
  return m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2]] ?? 1) * 100) / 100 : null;
}

function payUsd(store, market, uid, usd) {
  if (usd <= 0) return;
  const units = Math.round((usd / (market.prices.USDT || 1)) * scale('USDT'));
  if (units > 0) store.add(uid, 'USDT', units);
}

// ───────────── Prices ─────────────

function seedMemory(store) {
  const d = st(store);
  const now = Date.now();
  for (const s of SYMS) {
    const sig = STOCKS[s].dailyVol / Math.sqrt(TICKS_PER_DAY);
    const pts = [];
    let p = d.price[s];
    for (let i = 0; i < 120; i++) { pts.unshift({ t: now - i * STOCK.tickMs, p }); p = p / Math.exp(sig * gauss()); }
    mem[s] = pts;
  }
}

function tick(store, client = null) {
  const d = st(store);
  const now = Date.now();
  if (client) noteVoice(store, countVoice(client));
  d.usual ??= {};
  for (const kind of ['chat', 'voice']) {
    const v = activityNow(store, kind);
    const warm = now - bucketsOf(store, kind).since < 60 * MIN; // first hour of tracking: "usual" is just what we see
    d.usual[kind] = d.usual[kind] == null || warm ? Math.max(v, 1) : d.usual[kind] + (v - d.usual[kind]) / ACT.usualTicks;
  }
  const today = new Date(now).toISOString().slice(0, 10);
  if (d.today !== today) { d.today = today; for (const s of SYMS) d.open[s] = d.price[s]; }
  for (const s of SYMS) {
    const c = STOCKS[s];
    const sig = c.dailyVol / Math.sqrt(TICKS_PER_DAY);
    if (c.activity) { // follows the servers' activity instead of news
      const k = 3; // smooths very quiet servers
      const ratio = Math.min(ACT.max, Math.max(ACT.min, (activityNow(store, c.activity) + k) / (d.usual[c.activity] + k)));
      d.fair[s] = c.start * ratio;
      let p = d.price[s] * Math.exp(sig * gauss());
      d.price[s] = Math.max(p + ACT.pull * (d.fair[s] - p), 0.01);
      record(d, s, now);
      continue;
    }
    d.fair[s] *= Math.exp((c.drift / Math.sqrt(TICKS_PER_DAY)) * gauss());
    d.fair[s] = Math.min(Math.max(d.fair[s], c.start * 0.15), c.start * 8); // keeps it from dying or exploding forever
    let p = d.price[s] * Math.exp(sig * gauss());
    p += STOCK.pullBack * (d.fair[s] - p);
    if (Math.random() < STOCK.newsPerDay / TICKS_PER_DAY) {
      const up = Math.random() < 0.5;
      const move = 0.05 + Math.random() * 0.2;
      p *= up ? 1 + move : 1 - move;
      d.fair[s] *= up ? 1 + move / 2 : 1 - move / 2; // half of the news sticks
      const list = up ? GOOD_NEWS : BAD_NEWS;
      d.news.unshift({ t: now, s, up, move, text: `${c.name} ${list[Math.floor(Math.random() * list.length)]}` });
      d.news.length = Math.min(d.news.length, 10);
    }
    d.price[s] = Math.max(p, 0.01);
    record(d, s, now);
  }
  store.dirty = true;
}

function record(d, s, now) {
  (mem[s] ??= []).push({ t: now, p: d.price[s] });
  if (mem[s].length > STOCK.memLen) mem[s].shift();
  const last = d.day[s].at(-1);
  if (!last || now - last.t >= STOCK.daySampleMs) {
    d.day[s].push({ t: now, p: +d.price[s].toFixed(4) });
    if (d.day[s].length > STOCK.dayLen) d.day[s].shift();
  }
}

const actLine = (store, kind) => {
  const now = activityNow(store, kind), usual = usualOf(store, kind) ?? now;
  return kind === 'chat' ? `${Math.round(now).toLocaleString('en-US')} msgs in the last hour (usual ${Math.round(usual).toLocaleString('en-US')})`
    : `${now.toFixed(1)} people in VC on average this hour (usual ${usual.toFixed(1)})`;
};

export function startStocks({ store, client = null }) {
  if (started) return;
  started = true;
  st(store);
  seedMemory(store);
  setInterval(() => { try { tick(store, client); } catch (err) { console.error('[stocks] tick error:', err); } }, STOCK.tickMs).unref?.();
}

// ───────────── Holdings ─────────────

const holdOf = (store, uid) => st(store).hold[uid] ?? {};

/** USD value of everything a player owns in stocks. */
export function stocksUsd(store, uid) {
  const d = st(store);
  return Object.entries(holdOf(store, uid)).reduce((a, [s, h]) => a + h.sh * (d.price[s] ?? 0), 0);
}

function buy(store, market, uid, sym, usd) {
  const d = st(store);
  const fee = Math.round(usd * STOCK.feeRate * 100) / 100;
  if (usd < STOCK.minTrade) return { err: `The smallest trade is ${fmtUsd(STOCK.minTrade)}.` };
  const bal = spendableUsd(store, market, uid);
  if (bal < usd + fee - 0.005) return { err: `That needs **${fmtUsd(usd + fee)}** (${fmtUsd(usd)} + ${fmtUsd(fee)} fee) and you have ${fmtUsd(bal)} (wallet + vault).` };
  if (!charge(store, market, uid, usd + fee)) return { err: `You don't have ${fmtUsd(usd + fee)}.` };
  const price = d.price[sym];
  const sh = usd / price;
  const h = ((d.hold[uid] ??= {})[sym] ??= { sh: 0, cost: 0 });
  h.sh += sh; h.cost += usd;
  store.dirty = true;
  return { sh, price, fee, usd };
}

function sell(store, market, uid, sym, how) {
  const d = st(store);
  const h = d.hold[uid]?.[sym];
  if (!h || h.sh <= 0) return { err: `You don't own any **${sym}**.` };
  const price = d.price[sym];
  const worth = h.sh * price;
  const t = String(how ?? '').toLowerCase();
  let sh;
  if (['all', 'max', 'everything'].includes(t)) sh = h.sh;
  else if (t === 'half') sh = h.sh / 2;
  else if (/^\d+(\.\d+)?%$/.test(t)) sh = h.sh * Math.min(100, parseFloat(t)) / 100;
  else if (/^\d+(\.\d+)?\s*(sh|shares?)$/.test(t)) sh = parseFloat(t);
  else { const usd = parseMoney(t); if (!usd) return { err: `How much? \`all\`, \`half\`, \`25%\` or a dollar amount like \`$5m\`.` }; sh = usd / price; }
  if (!(sh > 0)) return { err: 'That is nothing to sell.' };
  if (sh > h.sh * 1.0001) return { err: `You only have **${fmtSh(h.sh)} ${sym}** (worth ${fmtUsd(worth)}).` };
  sh = Math.min(sh, h.sh);
  if (sh * price < STOCK.minTrade && sh < h.sh) return { err: `The smallest trade is ${fmtUsd(STOCK.minTrade)}.` };
  const gross = sh * price;
  const fee = Math.round(gross * STOCK.feeRate * 100) / 100;
  const costPart = h.cost * (sh / h.sh);
  h.sh -= sh; h.cost -= costPart;
  if (h.sh < 1e-9) delete d.hold[uid][sym];
  if (!Object.keys(d.hold[uid]).length) delete d.hold[uid];
  payUsd(store, market, uid, gross - fee);
  store.dirty = true;
  return { sh, price, fee, back: gross - fee, pnl: gross - fee - costPart };
}

// ───────────── Pictures ─────────────

const RANGES = [{ id: '1H', ms: 3600_000 }, { id: '1D', ms: 86_400_000 }];

function renderChart(store, sym, range, avg) {
  if (!canvas) return null;
  const d = st(store);
  const src = range.id === '1H' ? mem[sym] ?? [] : [...d.day[sym], { t: Date.now(), p: d.price[sym] }];
  const pts = src.filter((x) => x.t >= Date.now() - range.ms);
  if (pts.length < 2) return null;
  const W = 900, H = 300, L = 14, R = 30, T = 30, B = 30;
  const c = canvas.createCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#2b2d31'; g.fillRect(0, 0, W, H);
  const ys = pts.map((x) => x.p);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (avg && avg > lo - (hi - lo) && avg < hi + (hi - lo)) { lo = Math.min(lo, avg); hi = Math.max(hi, avg); }
  const span = hi - lo || hi * 0.01;
  lo -= span * 0.15; hi += span * 0.15;
  const t0 = pts[0].t, t1 = pts.at(-1).t;
  const x = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (p) => T + (1 - (p - lo) / (hi - lo)) * (H - T - B);
  const up = pts.at(-1).p >= pts[0].p;
  const col = up ? '#23a55a' : '#f23f43';
  // filled area under the line
  const grad = g.createLinearGradient(0, T, 0, H - B);
  grad.addColorStop(0, up ? 'rgba(35,165,90,0.35)' : 'rgba(242,63,67,0.35)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.beginPath();
  pts.forEach((pt, i) => (i ? g.lineTo(x(pt.t), y(pt.p)) : g.moveTo(x(pt.t), y(pt.p))));
  g.lineTo(x(t1), H - B); g.lineTo(x(t0), H - B); g.closePath(); g.fillStyle = grad; g.fill();
  g.beginPath();
  pts.forEach((pt, i) => (i ? g.lineTo(x(pt.t), y(pt.p)) : g.moveTo(x(pt.t), y(pt.p))));
  g.strokeStyle = col; g.lineWidth = 3; g.lineJoin = 'round'; g.stroke();
  if (avg && avg >= lo && avg <= hi) {
    g.setLineDash([8, 6]); g.lineWidth = 2; g.strokeStyle = '#80848e';
    g.beginPath(); g.moveTo(L, y(avg)); g.lineTo(W - R, y(avg)); g.stroke(); g.setLineDash([]);
    g.font = '500 17px CrashSemi'; g.textBaseline = 'bottom'; g.fillStyle = '#dbdee1';
    g.fillText(`your average ${fmtP(avg)}`, L + 4, y(avg) - 6);
  }
  g.beginPath(); g.arc(x(t1), y(pts.at(-1).p), 7, 0, Math.PI * 2); g.fillStyle = col; g.fill();
  return c.toBuffer('image/png');
}

// ───────────── Cards ─────────────

function overview(store, user) {
  const d = st(store);
  const mine = holdOf(store, user.id);
  const actShort = (kind) => {
    const now = activityNow(store, kind), usual = usualOf(store, kind) ?? now;
    return kind === 'chat' ? `${Math.round(now).toLocaleString('en-US')} msgs this hour · usual ${Math.round(usual).toLocaleString('en-US')}`
      : `${now.toFixed(1)} in VC this hour · usual ${usual.toFixed(1)}`;
  };
  const stocks = SYMS.map((s) => {
    const day = d.day[s].filter((x) => x.t >= Date.now() - 86_400_000);
    const pts = day.length >= 6 ? [...day, { t: Date.now(), p: d.price[s] }] : mem[s];
    return { sym: s, name: STOCKS[s].name, color: STOCKS[s].color, logo: STOCKS[s].logo, price: d.price[s], change: d.price[s] / d.open[s] - 1, pts,
      owned: mine[s] ? mine[s].sh * d.price[s] : 0, activity: STOCKS[s].activity ? actShort(STOCKS[s].activity) : null };
  });
  const news = d.news.slice(0, 3).map((n) => ({ ...n, sym: n.s }));
  const png = renderMarket({ stocks, news, portfolio: stocksUsd(store, user.id) });
  const e = makeEmbed({ user, color: 0x010101 });
  if (png) e.setImage('attachment://market.png');
  else e.setDescription(stocks.map((x) => `**${x.sym}** ${money(x.price)} ${pct(x.change)}`).join('\n'));
  e.setDescription(`${e.data.description ? `${e.data.description}\n\n` : ''}-# \`${P}stocks wam\` chart · \`${P}stocks buy wam $10m\` · \`${P}stocks sell wam all\` · \`${P}portfolio\``);
  e.setFooter({ text: `Made-up companies · ${STOCK.feeRate * 100}% fee per buy and sell` });
  return { embeds: [e], files: png ? [new AttachmentBuilder(png, { name: 'market.png' })] : [] };
}

const money = (p) => fmtP(p);

const pickRow = () => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('stk_pick').setPlaceholder('Open a chart…')
  .addOptions(SYMS.map((s) => ({ label: `${s} · ${STOCKS[s].name}`, value: s, emoji: logoData(s) }))));

function chartCard(store, user, sym, range) {
  const d = st(store);
  const price = d.price[sym];
  const ch = price / d.open[sym] - 1;
  const h = holdOf(store, user.id)[sym];
  const avg = h ? h.cost / h.sh : null;
  const png = renderChart(store, sym, range, avg);
  const e = makeEmbed({ color: ch >= 0 ? 0x23a55a : 0xf23f43 });
  e.setAuthor({ name: `${sym} · ${STOCKS[sym].name}`, ...(logoUrl(sym) ? { iconURL: logoUrl(sym) } : {}) });
  if (!logoUrl(sym)) e.setAuthor({ name: `${STOCKS[sym].emoji} ${sym} · ${STOCKS[sym].name}` });
  e.setDescription(`# ${fmtP(price)}\n${pct(ch)} today`);
  if (h) {
    const worth = h.sh * price;
    e.addFields(
      { name: 'You own', value: `${fmtSh(h.sh)} shares`, inline: true },
      { name: 'Worth', value: fmtUsd(worth), inline: true },
      { name: 'Profit', value: `${worth >= h.cost ? '🟢' : '🔴'} ${signedUsd(worth - h.cost)} (${((worth / h.cost - 1) * 100).toFixed(1)}%)`, inline: true },
    );
  }
  if (STOCKS[sym].activity) e.addFields({ name: STOCKS[sym].activity === 'chat' ? '💬 Server chat' : '🎙️ Voice chat', value: `${actLine(store, STOCKS[sym].activity)}\nBusier than usual → price goes up · quieter → it goes down` });
  const news = d.news.find((n) => n.s === sym);
  if (news) e.addFields({ name: '📰 Latest news', value: `${news.up ? '📈' : '📉'} <t:${Math.floor(news.t / 1000)}:R> ${news.text} (${news.up ? '+' : '-'}${(news.move * 100).toFixed(0)}%)` });
  e.setFooter({ text: `${range.id} chart · updates every 30 seconds · ${STOCK.feeRate * 100}% fee per buy and sell` });
  if (png) e.setImage('attachment://stock.png');
  return { embeds: [e], files: png ? [new AttachmentBuilder(png, { name: 'stock.png' })] : [] };
}

const chartButtons = (store, uid, sym, range) => [new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('stk_buy').setLabel('Buy').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId('stk_sell').setLabel('Sell').setStyle(ButtonStyle.Danger).setDisabled(!holdOf(store, uid)[sym]),
  new ButtonBuilder().setCustomId('stk_refresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId('stk_range').setLabel(RANGES.map((r) => (r.id === range.id ? `[${r.id}]` : r.id)).join(' · ')).setStyle(ButtonStyle.Secondary),
)];

const boughtText = (sym, r) => `✅ Bought **${fmtSh(r.sh)} ${sym}** at **${fmtP(r.price)}** for ${fmtUsd(r.usd)} (+${fmtUsd(r.fee)} fee).`;
const soldText = (sym, r) => `✅ Sold **${fmtSh(r.sh)} ${sym}** at **${fmtP(r.price)}** · ${fmtUsd(r.back)} paid as USDT (after ${fmtUsd(r.fee)} fee) · profit ${r.pnl >= 0 ? '🟢' : '🔴'} **${signedUsd(r.pnl)}**`;

async function askAmount(i, side, sym, store, market, uid) {
  const id = `stk_modal_${side}_${i.id}`;
  const h = holdOf(store, uid)[sym];
  const input = new TextInputBuilder().setCustomId('amt').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20)
    .setLabel(side === 'buy' ? `How much ${sym} to buy? ($ amount or all)` : `How much ${sym} to sell?`)
    .setPlaceholder(side === 'buy' ? `e.g. 10m · wallet ${fmtUsd(walletUsd(store, market, uid))}` : `all, half, 25% or $ · you own ${fmtUsd((h?.sh ?? 0) * st(store).price[sym])}`);
  await i.showModal(new ModalBuilder().setCustomId(id).setTitle(`${side === 'buy' ? 'Buy' : 'Sell'} ${sym}`).addComponents(new ActionRowBuilder().addComponents(input)));
  const sub = await i.awaitModalSubmit({ time: 120_000, filter: (m) => m.customId === id }).catch(() => null);
  if (!sub) return false;
  const text = sub.fields.getTextInputValue('amt').trim();
  let r;
  if (side === 'buy') {
    const all = ['all', 'max'].includes(text.toLowerCase());
    const usd = all ? Math.floor(walletUsd(store, market, uid) / (1 + STOCK.feeRate) * 100) / 100 : parseMoney(text);
    r = usd ? buy(store, market, uid, sym, usd) : { err: 'Type a dollar amount like `10m` or `all`.' };
  } else r = sell(store, market, uid, sym, text);
  await sub.reply({ content: r.err ? `⚠️ ${r.err}` : side === 'buy' ? boughtText(sym, r) : soldText(sym, r), flags: MessageFlags.Ephemeral }).catch(() => {});
  return !r.err;
}

async function liveCard(ctx, sym, existing = null) {
  const { store, market, user } = ctx;
  let range = RANGES[0];
  const view = () => ({ ...chartCard(store, user, sym, range), attachments: [], components: chartButtons(store, user.id, sym, range) });
  const msg = existing ?? await ctx.reply({ ...chartCard(store, user, sym, range), components: chartButtons(store, user.id, sym, range) });
  if (existing) await existing.edit(view()).catch(() => {});
  const timer = setInterval(() => msg.edit(view()).catch(() => {}), STOCK.liveEveryMs);
  setTimeout(() => clearInterval(timer), STOCK.liveMs);
  const collector = msg.createMessageComponentCollector({ time: 5 * 60_000 });
  collector.on('collect', async (i) => {
    if (i.user.id !== user.id) return i.reply({ content: `Open your own with \`${P}stocks ${sym.toLowerCase()}\`.`, flags: MessageFlags.Ephemeral }).catch(() => {});
    if (i.customId === 'stk_buy' || i.customId === 'stk_sell') {
      if (await askAmount(i, i.customId === 'stk_buy' ? 'buy' : 'sell', sym, store, market, user.id)) await msg.edit(view()).catch(() => {});
      return;
    }
    if (i.customId === 'stk_range') range = RANGES[(RANGES.indexOf(range) + 1) % RANGES.length];
    return i.update(view()).catch(() => {});
  });
  collector.on('end', () => { clearInterval(timer); msg.edit({ components: [] }).catch(() => {}); });
}

function portfolioEmbed(store, market, viewer, target) {
  const d = st(store);
  const mine = Object.entries(holdOf(store, target.id)).sort((a, b) => b[1].sh * d.price[b[0]] - a[1].sh * d.price[a[0]]);
  const self = viewer.id === target.id;
  const e = makeEmbed({ user: target, title: `💼 ${self ? 'Your' : `${target.username}'s`} portfolio`, color: COLORS.info });
  if (!mine.length) return e.setDescription(`${self ? "You don't" : "They don't"} own any stocks yet. See the market with \`${P}stocks\`.`);
  let worth = 0, cost = 0;
  const rows = mine.map(([s, h]) => {
    const w = h.sh * d.price[s];
    worth += w; cost += h.cost;
    return `${logoStr(s)} **${s}** · ${fmtSh(h.sh)} sh · **${fmtUsd(w)}** · ${w >= h.cost ? '🟢' : '🔴'} ${signedUsd(w - h.cost)} (${((w / h.cost - 1) * 100).toFixed(1)}%)`;
  });
  e.setDescription(rows.join('\n'));
  e.addFields(
    { name: 'Total worth', value: fmtUsd(worth), inline: true },
    { name: 'Paid', value: fmtUsd(cost), inline: true },
    { name: 'Profit', value: `${worth >= cost ? '🟢' : '🔴'} ${signedUsd(worth - cost)}`, inline: true },
  );
  return e;
}

// ───────────── Commands ─────────────

export const stocksCommand = {
  name: 'stocks', aliases: ['stock', 'stonks', 'stk'], category: 'games',
  usage: 'stocks [symbol] | stocks buy <symbol> <amount|all> | stocks sell <symbol> <all|half|%|amount>',
  description: 'Buy and sell shares in made-up companies',
  details: `A play-money stock market with ${SYMS.length} made-up companies (${SYMS.join(', ')}). Prices are simulated and move every 30 seconds, with surprise news now and then. **CHAT** follows how busy the servers' chat is this hour and **VOICE** follows how many people are in voice chat, compared with usual. Buy with any amount from your wallet (fractional shares), sell any time for USDT. ${STOCK.feeRate * 100}% fee on every buy and sell.`,
  async run(ctx) {
    const { store, market, user, args } = ctx;
    if (!started) startStocks({ store, client: ctx.client });
    const sub = args[0]?.toLowerCase();
    if (!sub) {
      const msg = await ctx.reply({ ...overview(store, user), components: [pickRow()] });
      const collector = msg.createMessageComponentCollector({ time: 3 * 60_000 });
      collector.on('collect', async (i) => {
        if (i.user.id !== user.id) return i.reply({ content: `Open your own with \`${P}stocks\`.`, flags: MessageFlags.Ephemeral }).catch(() => {});
        collector.stop('picked');
        await i.deferUpdate().catch(() => {});
        return liveCard(ctx, i.values[0], msg);
      });
      collector.on('end', (_, why) => { if (why !== 'picked') msg.edit({ components: [] }).catch(() => {}); });
      return;
    }
    if (['portfolio', 'pf', 'mine', 'me'].includes(sub)) return portfolioCommand.run(ctx);
    if (sub === 'buy') {
      const sym = findSym(args[1]);
      if (!sym) return ctx.fail(`Which stock? ${SYMS.map((s) => `\`${s.toLowerCase()}\``).join(', ')}`);
      const all = ['all', 'max'].includes(args[2]?.toLowerCase());
      const usd = all ? Math.floor(walletUsd(store, market, user.id) / (1 + STOCK.feeRate) * 100) / 100 : parseMoney(args[2]);
      if (!usd) return ctx.fail(`How much? e.g. \`${P}stocks buy ${sym.toLowerCase()} $10m\``);
      const r = buy(store, market, user.id, sym, usd);
      if (r.err) return ctx.fail(r.err);
      return ctx.reply({ embeds: [makeEmbed({ user, title: `Bought ${sym}`, color: COLORS.win, description: boughtText(sym, r) }).setThumbnail(logoUrl(sym))] });
    }
    if (sub === 'sell') {
      const sym = findSym(args[1]);
      if (!sym) return ctx.fail(`Which stock? ${SYMS.map((s) => `\`${s.toLowerCase()}\``).join(', ')}`);
      const r = sell(store, market, user.id, sym, args.slice(2).join(' ') || 'all');
      if (r.err) return ctx.fail(r.err);
      return ctx.reply({ embeds: [makeEmbed({ user, title: `Sold ${sym}`, color: r.pnl >= 0 ? COLORS.win : COLORS.lose, description: soldText(sym, r) }).setThumbnail(logoUrl(sym))] });
    }
    const sym = findSym(sub);
    if (sym) return liveCard(ctx, sym);
    return ctx.fail(`Unknown stock. Try ${SYMS.map((s) => `\`${s.toLowerCase()}\``).join(', ')}, or \`${P}stocks\` for the market.`);
  },
};

export const portfolioCommand = {
  name: 'portfolio', aliases: ['pf', 'shares'], category: 'games',
  usage: 'portfolio [@user]', description: 'The stocks you (or someone) own and the profit on them',
  async run(ctx) {
    const { store, market, user } = ctx;
    if (!started) startStocks({ store });
    const target = ctx.message?.mentions?.users?.first() ?? user;
    return ctx.reply({ embeds: [portfolioEmbed(store, market, user, target)], allowedMentions: { parse: [] } });
  },
};
export { tick as stocksTick }; // used by tests
