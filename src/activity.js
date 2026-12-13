import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COLORS, makeEmbed, fmtUsd, fmtAmount, coinAmount, discordTime, safeHandler, fmtUsdShort, fmtShort, scale, iconEmoji } from './util.js';
import { renderScan, txHash, age } from './scanchart.js';
import { catNo } from './catchart.js';
import { kindName } from './ribits.js';
import { dec10 } from './live.js';
import { isVerified } from './verify.js';
import { namesOf, equippedName } from './usernames.js';

const DAY = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY;
const KEEP_MAX = 20_000;
const PAGE_SIZE = 10;

const PERIODS = {
  '1d': { label: '24h', title: 'Last 24 hours', ms: DAY },
  '7d': { label: '7d', title: 'Last 7 days', ms: 7 * DAY },
  '14d': { label: '14d', title: 'Last 14 days', ms: 14 * DAY },
};
const FILTERS = { all: 'All', swap: 'Swaps', send: 'Sends', rat: 'Rats', name: 'Usernames', cat: 'Scared Cats' };

/**
 * Server-wide log of swaps and sends.
 *   swap: { t, type: 'swap', user, from, fromAmt, to, toAmt, usd }
 *   send: { t, type: 'send', user, target, coin, amt, usd }
 *   cat:  { t, type: 'cat', how?: 'give', user, target? (who got it), number, model, usd }
 *   name: { t, type: 'name', how: 'claim'|'buy'|'auction'|'gift', user (buyer), target (seller, or who it was bought for), name, usd }
 */
export function logActivity(store, entry) {
  const log = (store.data.activity ??= []);
  log.push({ t: Date.now(), ...entry });
  const cutoff = Date.now() - KEEP_MS;
  while (log.length && (log[0].t < cutoff || log.length > KEEP_MAX)) log.shift();
  store.dirty = true;
}

/** One-time: wipes every !scan log (swaps, sends, rats, usernames, cats) so it starts fresh. Runs once on startup. */
const SCAN_RESET_ID = 'scan-reset-2026-12-10';
export function resetScanOnce(store) {
  if (!dec10() || store.data.scanResetId === SCAN_RESET_ID) return; // waits for !release all (Dec 10 update)
  store.data.scanResetId = SCAN_RESET_ID;
  store.data.activity = [];
  store.data.activityNamesBackfilled = 2; // don't re-add old usernames/cats after the wipe
  store.dirty = true;
}

const HOW = { claim: 'claimed', ticket: 'claimed (ticket)', buy: 'bought', auction: 'won the auction for', gift: 'bought', trade: 'traded' };

/** One-time: adds username claims and !frag sales from the last 30 days that happened before !scan logged them. */
function backfillNames(store) {
  if (store.data.activityNamesBackfilled === 2) return;
  store.data.activityNamesBackfilled = 2; // v2: Scared Cats too
  const cutoff = Date.now() - KEEP_MS;
  const add = [];
  for (const [name, v] of Object.entries(store.data.usernames ?? {})) {
    if (v.boughtUsd == null && !v.giftedAt && v.t >= cutoff) add.push({ t: v.t, type: 'name', how: 'claim', user: v.owner, name, usd: v.paidUsd ?? 0 });
  }
  for (const s of store.data.frag?.sales ?? []) {
    if (s.t >= cutoff) add.push({ t: s.t, type: 'name', how: s.how === 'auction' ? 'auction' : 'buy', user: s.buyer, target: s.seller, name: s.name, usd: s.usd });
  }
  for (const c of store.data.cats?.owned ?? []) { // Scared Cats bought before they were logged
    // the buyer is whoever paid: the gifter if it was bought for someone or later given away, else the owner
    if (c.t >= cutoff) add.push({ t: c.t, type: 'cat', user: c.giftedBy ?? c.owner, ...(c.giftedBy && !c.giftedAt ? { target: c.owner } : {}), number: c.number, model: c.model, usd: c.paidUsd ?? c.price });
  }
  // Skip anything already logged live (same name within a minute).
  const have = (store.data.activity ?? []).filter((e) => e.type === 'name' || e.type === 'cat');
  const fresh = add.filter((x) => !have.some((e) => e.type === x.type && (x.type === 'cat' ? e.number === x.number : e.name === x.name) && Math.abs(e.t - x.t) < 60_000));
  if (fresh.length) {
    store.data.activity = [...(store.data.activity ?? []), ...fresh].sort((a, b) => a.t - b.t);
  }
  store.dirty = true;
}

const line = (e) =>
  e.type === 'cat'
    ? `${discordTime(e.t, 'R')} <@${e.user}> ${e.how === 'give' ? 'gave' : e.how === 'trade' ? 'traded' : e.how === 'pack' ? 'pulled' : e.how === 'drop' ? 'dropped' : e.how === 'quicksell' ? 'quick sold' : 'bought'} ${kindName(e.model)} **#${catNo(e.number)}** (${e.model})${e.target ? `${e.how === 'give' || e.how === 'trade' ? ' to' : ' for'} <@${e.target}>` : ''} · ${fmtUsd(e.usd ?? 0)}`
    : e.type === 'name'
    ? `🏷️ ${discordTime(e.t, 'R')} <@${e.user}> ${HOW[e.how] ?? 'bought'} **@${e.name}**${e.target ? (e.how === 'gift' ? ` for <@${e.target}>` : e.how === 'trade' ? ` to <@${e.target}>` : ` from <@${e.target}>`) : ''} · ${fmtUsd(e.usd ?? 0)}`
    : e.type === 'rat'
    ? e.blocked
      ? `${iconEmoji('shield', '🛡️')} ${discordTime(e.t, 'R')} <@${e.target}>'s ${e.blocked} blocked a rat from <@${e.user}>`
      : e.removedBy
      ? `${iconEmoji('rat', '🐀')} ${discordTime(e.t, 'R')} <@${e.user}>'s miner on <@${e.target}> was ${e.removedBy === e.target ? 'found and removed' : 'pulled'} · mined ${e.mined ?? ''} · ${fmtUsd(e.usd)}`
      : `${iconEmoji('rat', '🐀')} ${discordTime(e.t, 'R')} <@${e.user}> ${e.ok ? `mined ${coinAmount(e.amt, e.coin)} ${e.coin} from` : `got caught by`} <@${e.target}> · ${fmtUsd(e.usd)}`
    : e.type === 'swap'
    ? `🔄 ${discordTime(e.t, 'R')} <@${e.user}> ${coinAmount(e.fromAmt, e.from)} ${e.from} → ${coinAmount(e.toAmt, e.to)} ${e.to} · ${fmtUsd(e.usd)}`
    : `💸 ${discordTime(e.t, 'R')} <@${e.user}> → <@${e.target}> ${coinAmount(e.amt, e.coin)} ${e.coin} · ${fmtUsd(e.usd)}`;

/** A player's name for the picture: their first claimed username, else their Discord name. */
async function playerName(ctx, id) {
  if (!id) return '';
  // same as the wallet: the equipped username first, then their oldest one, then their Discord name
  const claimed = equippedName(ctx.store, id) ?? namesOf(ctx.store, id)[0]?.[0];
  if (claimed) return `@${claimed}`;
  const u = ctx.client?.users.cache.get(id) ?? (await ctx.client?.users.fetch(id).catch(() => null));
  return u?.globalName ?? u?.username ?? `${id.slice(0, 6)}…`;
}

// coin amounts in the table: 0.0123 BTC · 342.49k XMR · 1.2M DOGE
const short = (units, coin) => { const n = units / scale(coin); return n >= 1000 ? `${fmtShort(n)} ${coin}` : fmtAmount(units, coin).replace(/(\.\d{4})\d+/, '$1'); };

/** One table row for the picture. */
async function txRow(ctx, e) {
  const from = await playerName(ctx, e.user);
  const base = { hash: txHash(e), age: age(e.t), from, value: fmtUsdShort(e.usd ?? 0) };
  if (e.type === 'swap') return { ...base, method: 'Swap', to: `Swap: ${e.from} → ${e.to}`, toIcon: true, amount: short(e.fromAmt, e.from) };
  if (e.type === 'send') return { ...base, method: e.via === 'trade' ? 'Trade' : 'Transfer', to: await playerName(ctx, e.target), amount: short(e.amt, e.coin) };
  if (e.type === 'cat') {
    const u = e.usd ?? 0;
    return { ...base, value: fmtUsdShort(u), method: e.how === 'give' ? 'Cat give' : e.how === 'trade' ? 'Cat trade' : e.how === 'pack' ? 'Pack pull' : e.how === 'drop' ? 'Cat drop' : e.target ? 'Cat gift' : 'Cat buy', to: e.target ? await playerName(ctx, e.target) : e.how === 'pack' ? 'Pack' : e.how === 'drop' ? 'Dropped' : 'Item shop', toIcon: !e.target, amount: `#${catNo(e.number)}` };
  }
  if (e.type === 'name') {
    const method = { claim: 'Name claim', buy: 'Name buy', auction: 'Name auction', gift: 'Name gift', trade: 'Name trade' }[e.how] ?? 'Name';
    const u = e.usd ?? 0;
    const value = fmtUsdShort(u);
    return { ...base, value, method, to: e.target ? await playerName(ctx, e.target) : 'Username registry', toIcon: !e.target, amount: `@${e.name}` };
  }
  const target = await playerName(ctx, e.target);
  if (e.blocked) return { ...base, method: 'Blocked', to: `${e.blocked} · ${target}`, toIcon: true, amount: '—' };
  if (e.removedBy) return { ...base, method: 'Miner removed', to: target, amount: '—' };
  return { ...base, method: e.ok ? 'Miner' : 'Caught', to: target, amount: e.ok && e.coin ? short(e.amt, e.coin) : '—' };
}

export const scanCommand = {
  name: 'scan', aliases: ['activity', 'tx', 'transactions'], category: 'wallet',
  usage: 'scan [1d|7d|14d] [swaps|sends|rats|usernames|cats] [@user]', description: 'Every swap, send, rat, username and Scared Cat trade by all players',
  details: 'Lists every swap and send on the server, newest first, with totals. Use the buttons to change the period, filter swaps/sends and flip pages. Add a mention to see one player only.',
  async run(ctx) {
    backfillNames(ctx.store);
    let period = '1d';
    let filter = 'all';
    let who = null;
    for (const arg of ctx.args) {
      const a = arg.toLowerCase();
      const p = { '1d': '1d', '24h': '1d', day: '1d', '7d': '7d', week: '7d', '14d': '14d' }[a];
      if (p) { period = p; continue; }
      const f = { swap: 'swap', swaps: 'swap', send: 'send', sends: 'send', rat: 'rat', rats: 'rat', name: 'name', names: 'name', username: 'name', usernames: 'name', cat: 'cat', cats: 'cat', scaredcats: 'cat', all: 'all' }[a];
      if (f) { filter = f; continue; }
      const u = await ctx.resolveUser(arg);
      if (!u) return ctx.fail(`\`${arg}\` isn't a period (\`1d\` \`7d\` \`14d\`), a filter (\`swaps\` \`sends\`) or a user.`);
      who = u;
    }
    let page = 0;

    const entries = (offset = 0) => {
      const until = Date.now() - offset * PERIODS[period].ms;
      const since = until - PERIODS[period].ms;
      return (ctx.store.data.activity ?? [])
        .filter((e) => e.t >= since && e.t < until + 1 && (filter === 'all' || e.type === filter) && (!who || e.user === who.id || e.target === who.id))
        .reverse(); // newest first
    };

    /** The "Transactions" picture for the current page, as message fields (empty if pictures are off). */
    const picture = async (list, pages) => {
      const prev = entries(1);
      const pct = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
      const vol = (arr, type) => arr.filter((e) => e.type === type).reduce((s, e) => s + (e.usd ?? 0), 0);
      const players = (arr) => new Set(arr.flatMap((e) => [e.user, e.target].filter(Boolean))).size;
      const label = PERIODS[period].label.toUpperCase();
      const stats = [
        { label: `Transactions (${label})`, value: list.length.toLocaleString('en-US'), change: pct(list.length, prev.length), note: prev.length ? null : 'new' },
        { label: `Swap volume (${label})`, value: fmtUsdShort(vol(list, 'swap')), change: pct(vol(list, 'swap'), vol(prev, 'swap')) },
        { label: `Send volume (${label})`, value: fmtUsdShort(vol(list, 'send')), change: pct(vol(list, 'send'), vol(prev, 'send')) },
        { label: `Active players (${label})`, value: String(players(list)), change: pct(players(list), players(prev)) },
      ];
      const rows = [];
      for (const e of list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) {
        const row = await txRow(ctx, e);
        row.fromV = isVerified(ctx.store, e.user); // verified badge after the name
        row.toV = Boolean(e.target) && isVerified(ctx.store, e.target);
        rows.push(row);
      }
      const png = renderScan({
        stats, rows, page, pages,
        found: `${list.length.toLocaleString('en-US')} transaction${list.length === 1 ? '' : 's'} found${filter !== 'all' ? ` · ${FILTERS[filter]}` : ''}${who ? ` · ${who.globalName ?? who.username}` : ''}`,
        sub: `(Showing the ${PERIODS[period].title.toLowerCase()})`,
      });
      return png ? { files: [new AttachmentBuilder(png, { name: 'scan.png' })], attachments: [] } : null;
    };

    const render = async () => {
      const list = entries();
      const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
      page = Math.min(page, pages - 1);
      const swaps = list.filter((e) => e.type === 'swap');
      const sends = list.filter((e) => e.type === 'send');
      const sum = (arr) => fmtUsd(arr.reduce((s, e) => s + e.usd, 0));
      const rats = list.filter((e) => e.type === 'rat');
      const nameBuys = list.filter((e) => e.type === 'name');
      const catBuys = list.filter((e) => e.type === 'cat');
      const users = new Set(list.flatMap((e) => [e.user, e.target].filter(Boolean)));
      const head = [
        `🔄 **${swaps.length}** swaps · ${sum(swaps)}   💸 **${sends.length}** sends · ${sum(sends)}${rats.length ? `   ${iconEmoji('rat', '🐀')} **${rats.length}** rats` : ''}${nameBuys.length ? `   🏷️ **${nameBuys.length}** usernames · ${sum(nameBuys)}` : ''}${catBuys.length ? `   **${catBuys.length}** Scared Cats · ${sum(catBuys)}` : ''}   👥 ${users.size} players`,
        who ? `Showing ${who}` : null,
      ].filter(Boolean).join('\n');
      const pic = await picture(list, pages);
      let body = pic ? '' : list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(line).join('\n') || '*Nothing in this period.*';
      // Every miner running right now, from all players (shown on the Rats filter)
      if (filter === 'rat' && page === 0) {
        const live = (ctx.store.data.minerList ?? [])
          .filter((m) => !who || m.victim === who.id || m.attacker === who.id)
          .sort((a, b) => (b.totalUsd ?? 0) - (a.totalUsd ?? 0));
        const liveLines = live.slice(0, 10).map((m) =>
          `⛏️ <@${m.attacker}> → <@${m.victim}> · since ${discordTime(m.since, 'R')} · mined ${fmtUsd(m.totalUsd ?? 0)} (${m.ticks ?? 0} runs)`);
        body = `**Live miners** · ${live.length}\n${liveLines.join('\n') || '*None running.*'}${live.length > 10 ? `\n…and ${live.length - 10} more` : ''}${pic ? '' : `\n\n**Removed miners**\n${body}`}`;
      }
      const embed = makeEmbed({
        title: `🔎 Scan · ${PERIODS[period].title}${filter !== 'all' ? ` · ${FILTERS[filter]}` : ''}`,
        color: COLORS.info,
        description: pic ? [who ? `Showing ${who}` : null, body || null].filter(Boolean).join('\n') || null : `${head}\n\n${body}`,
        footer: `Page ${page + 1} of ${pages} · ${list.length} total`,
      });
      if (pic) embed.setImage('attachment://scan.png');
      return { embed, pages, files: pic ?? {} };
    };

    // Two rows: periods + filters, then paging.
    const buildRows = (pages) => [
      new ActionRowBuilder().addComponents(
        ...Object.entries(PERIODS).map(([id, p]) => new ButtonBuilder().setCustomId(`scan_p_${id}`).setLabel(p.label)
          .setStyle(period === id ? ButtonStyle.Primary : ButtonStyle.Secondary).setDisabled(period === id)),
      ),
      // filters: Discord allows 5 buttons per row, so they're split over two rows
      ...[Object.entries(FILTERS).slice(0, 4), Object.entries(FILTERS).slice(4)].map((group) => new ActionRowBuilder().addComponents(
        ...group.map(([id, label]) => new ButtonBuilder().setCustomId(`scan_f_${id}`).setLabel(label)
          .setStyle(filter === id ? ButtonStyle.Primary : ButtonStyle.Secondary).setDisabled(filter === id)),
      )),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('scan_prev').setLabel('◀ Prev').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
        new ButtonBuilder().setCustomId('scan_next').setLabel('Next ▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages - 1),
      ),
    ];

    const first = await render();
    const reply = await ctx.reply({ embeds: [first.embed], components: buildRows(first.pages), allowedMentions: { parse: [] }, ...first.files });
    const collector = reply.createMessageComponentCollector({ time: 180_000 });
    collector.on('collect', safeHandler('scan', async (i) => {
      if (i.user.id !== ctx.user.id) return i.reply({ content: 'Run `!scan` to browse it yourself.', flags: MessageFlags.Ephemeral });
      collector.resetTimer();
      if (i.customId.startsWith('scan_p_')) { period = i.customId.slice(7); page = 0; }
      else if (i.customId.startsWith('scan_f_')) { filter = i.customId.slice(7); page = 0; }
      else if (i.customId === 'scan_prev') page = Math.max(0, page - 1);
      else if (i.customId === 'scan_next') page += 1;
      await i.deferUpdate(); // drawing + name lookups can take a moment
      const r = await render();
      await i.editReply({ embeds: [r.embed], components: buildRows(r.pages), allowedMentions: { parse: [] }, ...r.files });
    }));
    collector.on('end', () => reply.edit({ components: [] }).catch(() => {}));
  },
};
