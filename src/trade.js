// !trade <@user|userID>: swap coins, usernames and Scared Cats with another player.
//
// 1. The request: "@A wants to trade with @B" with Accept / Decline and a 30-second countdown. No answer = declined.
// 2. The trade window: two boxes (each player's offer). Each side adds coins, usernames or cats from the buttons.
// 3. Both press Confirm. Any change to either offer clears both confirms, so nobody gets switched on.
// 4. Everything is checked again and swapped in one go. Nothing moves until then, so a restart or a cancel is safe.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { COINS, OWNER_IDS, NO_NAME_CAP_IDS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, safeHandler, parseAmount, resolveCoin, coinAmount, fmtAmount, fmtUsdShort } from './util.js';
import { logActivity } from './activity.js';
import { catNo } from './catchart.js';
import { table as names, namesOf, listingOf, USERNAMES } from './usernames.js';
import { isBanned } from './bans.js';
import { isReleased } from './release.js';
import { vaultHoldings, takeFromVault } from './vault.js';

const REQUEST_MS = 30_000;          // time to accept the request
const WINDOW_MS = 5 * 60 * 1000;    // the trade window closes after 5 minutes with nothing happening
const MAX_ITEMS = 10;               // usernames + cats per side
const busy = new Set();             // players in a trade request or window right now

const PICK_PAGE = 25; // items per page in the username/cat picker (Discord's dropdown limit)
const catsOf = (store, uid) => (store.data.cats?.owned ?? []).filter((c) => c.owner === uid).sort((a, b) => a.number - b.number);
const catByNum = (store, n) => (store.data.cats?.owned ?? []).find((c) => c.number === n);
const emptyOffer = () => ({ coins: {}, vaultCoins: {}, names: [], cats: [], ok: false });
// Wallet + vault coins, merged per coin. Vault-sourced coins look exactly like wallet coins, so the vault is never
// shown to either player — only the amounts are. Keep display and value going through this.
const allCoins = (o) => { const m = { ...o.coins }; for (const [c, u] of Object.entries(o.vaultCoins ?? {})) m[c] = (m[c] ?? 0) + u; return m; };
const nameOf = (u) => u.globalName ?? u.username;

function offerUsd(store, market, o) {
  let usd = 0;
  for (const [c, u] of Object.entries(allCoins(o))) usd += market.usd(c, u);
  for (const n of o.cats) usd += catByNum(store, n)?.price ?? 0;
  return usd;
}

/** One player's box: their offer, its value, and whether they've confirmed. */
function box(store, market, o) {
  const lines = [
    ...Object.entries(allCoins(o)).map(([c, u]) => fmtAmount(u, c)), // plain text: this sits inside a code box (wallet + vault merged)
    ...o.names.map((n) => `@${n}`),
    ...o.cats.map((n) => { const c = catByNum(store, n); return `Cat #${catNo(n)}${c ? ` ${c.model}` : ''}`; }),
  ];
  const usd = offerUsd(store, market, o);
  return [
    '```',
    ...(lines.length ? lines : ['(nothing yet)']),
    '```',
    `Worth about **${fmtUsdShort(usd)}**${o.names.length ? ' + names' : ''}`,
    o.ok ? '✅ **Confirmed**' : '⏳ Not confirmed',
  ].join('\n');
}

function windowEmbed(store, market, t, note) {
  const e = makeEmbed({
    title: `Trade · ${nameOf(t.a)} ⇄ ${nameOf(t.b)}`,
    color: t.offers[t.a.id].ok && t.offers[t.b.id].ok ? COLORS.win : COLORS.info,
    description: [
      'Add coins, usernames or cats to **your** box, then both press **Confirm**.',
      'Changing either offer clears both confirms.',
      note ? `\n${note}` : null,
    ].filter(Boolean).join('\n'),
    footer: 'Closes after 5 minutes of no activity · Note: this is fake crypto.',
  });
  return e.addFields(
    { name: `${nameOf(t.a)} gives`, value: box(store, market, t.offers[t.a.id]), inline: true },
    { name: `${nameOf(t.b)} gives`, value: box(store, market, t.offers[t.b.id]), inline: true },
  );
}

const windowRows = (off = false) => [
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tr_coins').setLabel('Add coins').setStyle(ButtonStyle.Secondary).setDisabled(off),
    new ButtonBuilder().setCustomId('tr_name').setLabel('Add username').setStyle(ButtonStyle.Secondary).setDisabled(off),
    new ButtonBuilder().setCustomId('tr_cat').setLabel('Add cat').setStyle(ButtonStyle.Secondary).setDisabled(off),
    new ButtonBuilder().setCustomId('tr_vault').setLabel('Add vault coins').setStyle(ButtonStyle.Secondary).setDisabled(off),
    new ButtonBuilder().setCustomId('tr_clear').setLabel('Clear my box').setStyle(ButtonStyle.Secondary).setDisabled(off),
  ),
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tr_confirm').setLabel('Confirm').setStyle(ButtonStyle.Success).setDisabled(off),
    new ButtonBuilder().setCustomId('tr_cancel').setLabel('Cancel trade').setStyle(ButtonStyle.Danger).setDisabled(off),
  ),
];

/** Everything still valid? Returns a problem (string) or null. Checked again right before the swap. */
export function tradeProblem(store, t) {
  for (const [uid, o] of Object.entries(t.offers)) {
    const other = uid === t.a.id ? t.b.id : t.a.id;
    for (const [c, u] of Object.entries(o.coins)) if (store.get(uid, c) < u) return `<@${uid}> doesn't have ${coinAmount(u, c)} ${c} anymore.`;
    for (const [c, u] of Object.entries(o.vaultCoins ?? {})) if (vaultHoldings(store, uid, c) < u) return `<@${uid}> doesn't have ${coinAmount(u, c)} ${c} anymore.`;
    for (const n of o.names) {
      if (names(store)[n]?.owner !== uid) return `<@${uid}> doesn't own **@${n}** anymore.`;
      if (listingOf(store, n)) return `**@${n}** is listed on \`${P}frag\`. Take it off first.`;
    }
    for (const n of o.cats) if (catByNum(store, n)?.owner !== uid) return `<@${uid}> doesn't own #${catNo(n)} anymore.`;
    // the 50-username cap (owners have none): you can't end up with more names than the cap by trading
    const incoming = t.offers[other].names.length;
    if (incoming > o.names.length && !NO_NAME_CAP_IDS.has(uid)) {
      const after = namesOf(store, uid).length - o.names.length + incoming;
      if (after > USERNAMES.maxPerUser) return `<@${uid}> would have **${after}** usernames. The cap is **${USERNAMES.maxPerUser}**.`;
    }
  }
  return null;
}

/** Swaps everything. Call only after tradeProblem() returned null. */
export function doTrade(store, market, t) {
  const now = Date.now();
  for (const [uid, o] of Object.entries(t.offers)) {
    const to = uid === t.a.id ? t.b.id : t.a.id;
    for (const [c, u] of Object.entries(o.coins)) {
      store.take(uid, c, u);
      store.add(to, c, u);
      logActivity(store, { type: 'send', via: 'trade', user: uid, target: to, coin: c, amt: u, usd: market.usd(c, u) });
    }
    for (const [c, u] of Object.entries(o.vaultCoins ?? {})) { // coins offered from the vault: pulled from the giver's vault, delivered to the taker's wallet
      takeFromVault(store, uid, c, u);
      store.add(to, c, u);
      logActivity(store, { type: 'send', via: 'trade', user: uid, target: to, coin: c, amt: u, usd: market.usd(c, u) });
    }
    for (const n of o.names) {
      const e = names(store)[n];
      e.owner = to;
      e.tradedFrom = uid;
      e.tradedAt = now;
      logActivity(store, { type: 'name', how: 'trade', user: uid, target: to, name: n, usd: 0 });
    }
    for (const n of o.cats) {
      const c = catByNum(store, n);
      c.owner = to;
      c.tradedFrom = uid;
      c.tradedAt = now;
      logActivity(store, { type: 'cat', how: 'trade', user: uid, target: to, number: n, model: c.model, usd: c.price });
    }
  }
  store.dirty = true;
}

async function openWindow(ctx, msg, t) {
  const { store, market } = ctx;
  const render = (note) => ({ content: `<@${t.a.id}> ⇄ <@${t.b.id}>`, embeds: [windowEmbed(store, market, t, note)], components: windowRows(), allowedMentions: { parse: [] } });
  await msg.edit(render());
  const changed = () => { t.offers[t.a.id].ok = false; t.offers[t.b.id].ok = false; };
  const col = msg.createMessageComponentCollector({ idle: WINDOW_MS });
  let finished = false;

  col.on('collect', safeHandler('trade', async (i) => {
    const me = i.user.id;
    if (!t.offers[me]) return i.reply({ content: "This isn't your trade. Start your own with `!trade @user`.", flags: MessageFlags.Ephemeral });
    const o = t.offers[me];
    const refresh = (note) => msg.edit(render(note)).catch(() => {});

    if (i.customId === 'tr_cancel') {
      finished = true;
      col.stop('cancelled');
      return i.update({ content: null, embeds: [makeEmbed({ title: 'Trade cancelled', color: COLORS.push, description: `${i.user} cancelled the trade. Nothing was swapped.` })], components: [], allowedMentions: { parse: [] } });
    }
    if (i.customId === 'tr_clear') {
      t.offers[me] = emptyOffer();
      changed();
      return i.update(render(`${nameOf(i.user)} cleared their box.`));
    }
    if (i.customId === 'tr_confirm') {
      o.ok = !o.ok;
      if (!(t.offers[t.a.id].ok && t.offers[t.b.id].ok)) return i.update(render(o.ok ? `${nameOf(i.user)} confirmed.` : `${nameOf(i.user)} un-confirmed.`));
      const bothEmpty = Object.values(t.offers).every((x) => !Object.keys(x.coins).length && !Object.keys(x.vaultCoins ?? {}).length && !x.names.length && !x.cats.length);
      if (bothEmpty) { changed(); return i.update(render('Both boxes are empty. Add something first.')); }
      const problem = tradeProblem(store, t);
      if (problem) { changed(); return i.update(render(`⚠️ ${problem}`)); }
      doTrade(store, market, t);
      finished = true;
      col.stop('done');
      const summary = (uid, label) => {
        const x = t.offers[uid];
        const parts = [...Object.entries(allCoins(x)).map(([c, u]) => `${coinAmount(u, c)} ${c}`), ...x.names.map((n) => `@${n}`), ...x.cats.map((n) => `Cat #${catNo(n)}`)];
        return `**${label}** gave ${parts.length ? parts.join(', ') : 'nothing'}`;
      };
      return i.update({
        content: `<@${t.a.id}> ⇄ <@${t.b.id}>`,
        embeds: [makeEmbed({ title: 'Trade complete', color: COLORS.win, description: `${summary(t.a.id, nameOf(t.a))}\n${summary(t.b.id, nameOf(t.b))}\n-# Note: this is fake crypto.` })],
        components: [],
        allowedMentions: { users: [t.a.id, t.b.id] },
      });
    }

    if (i.customId === 'tr_coins') {
      const modal = new ModalBuilder().setCustomId(`tr_coinmodal_${i.id}`).setTitle('Add coins').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('coin').setLabel('Coin (btc, eth, sol, usdt…)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('Amount (0.5 · $100 · 2.5m · all)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20)),
      );
      await i.showModal(modal);
      const sub = await i.awaitModalSubmit({ time: 120_000, filter: (m) => m.customId === `tr_coinmodal_${i.id}` }).catch(() => null);
      if (!sub || finished) return;
      const coin = resolveCoin(sub.fields.getTextInputValue('coin'));
      if (!coin) return sub.reply({ content: `Unknown coin. Pick one of: ${Object.keys(COINS).join(', ')}.`, flags: MessageFlags.Ephemeral });
      const have = store.get(me, coin) - (o.coins[coin] ?? 0);
      const units = parseAmount(sub.fields.getTextInputValue('amount'), coin, have, market.prices[coin]);
      if (!units || units > have) return sub.reply({ content: `You can add up to ${coinAmount(Math.max(0, have), coin)} ${coin} more.`, flags: MessageFlags.Ephemeral });
      o.coins[coin] = (o.coins[coin] ?? 0) + units;
      changed();
      await sub.deferUpdate().catch(() => {});
      return refresh(`${nameOf(i.user)} added ${coinAmount(units, coin)} ${coin}.`);
    }

    if (i.customId === 'tr_vault') {
      // Add coins from your own vault. The vault is never shown: the amount merges with your wallet coins in the box,
      // and the shared note just says the coin and amount — no vault balance, no vault ID, nothing marking it as vault.
      const modal = new ModalBuilder().setCustomId(`tr_vaultmodal_${i.id}`).setTitle('Add vault coins').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('coin').setLabel('Coin (btc, eth, sol, usdt…)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('Amount (0.5 · $100 · 2.5m · all)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20)),
      );
      await i.showModal(modal);
      const sub = await i.awaitModalSubmit({ time: 120_000, filter: (m) => m.customId === `tr_vaultmodal_${i.id}` }).catch(() => null);
      if (!sub || finished) return;
      const coin = resolveCoin(sub.fields.getTextInputValue('coin'));
      if (!coin) return sub.reply({ content: `Unknown coin. Pick one of: ${Object.keys(COINS).join(', ')}.`, flags: MessageFlags.Ephemeral });
      const have = vaultHoldings(store, me, coin) - (o.vaultCoins[coin] ?? 0);
      const units = parseAmount(sub.fields.getTextInputValue('amount'), coin, have, market.prices[coin]);
      if (!units || units > have) return sub.reply({ content: `You don't have that much ${coin} in your vault to add.`, flags: MessageFlags.Ephemeral });
      o.vaultCoins[coin] = (o.vaultCoins[coin] ?? 0) + units;
      changed();
      await sub.deferUpdate().catch(() => {});
      return refresh(`${nameOf(i.user)} added ${coinAmount(units, coin)} ${coin}.`); // no "vault" wording — stays hidden from both
    }

    if (i.customId === 'tr_name' || i.customId === 'tr_cat') {
      const isName = i.customId === 'tr_name';
      if (o.names.length + o.cats.length >= MAX_ITEMS) return i.reply({ content: `You can put up to ${MAX_ITEMS} usernames and cats in one trade.`, flags: MessageFlags.Ephemeral });
      // What you can still add (re-read each time: things can change while the picker is open).
      const available = () => (isName
        ? namesOf(store, me).map(([n]) => n).filter((n) => !o.names.includes(n) && !listingOf(store, n)).sort((a, b) => a.length - b.length || a.localeCompare(b))
        : catsOf(store, me).filter((c) => !o.cats.includes(c.number)));
      let list = available();
      if (!list.length) return i.reply({ content: isName ? `You have no usernames to add (names listed on \`${P}frag\` can't be traded).` : `You have no Scared Cats to add. Get one in \`${P}shop\`.`, flags: MessageFlags.Ephemeral });
      // Your inventory as a dropdown, 25 per page (Discord's limit), with Back/Next to flip pages. Pick several at once.
      let pg = 0;
      const view = (note) => {
        list = available();
        const pages = Math.max(1, Math.ceil(list.length / PICK_PAGE));
        pg = Math.max(0, Math.min(pg, pages - 1));
        const slice = list.slice(pg * PICK_PAGE, pg * PICK_PAGE + PICK_PAGE);
        const room = MAX_ITEMS - o.names.length - o.cats.length;
        const what = isName ? 'usernames' : 'cats';
        const head = `${note ? `${note}\n` : ''}**Your ${what}** (${list.length})${pages > 1 ? ` · page ${pg + 1} of ${pages}` : ''}. ${room > 1 ? `Pick up to ${Math.min(room, slice.length)} at once.` : room === 1 ? 'You have room for 1 more item.' : ''}`;
        if (!slice.length || room <= 0) return { content: `${note ? `${note}\n` : ''}${room <= 0 ? `Your box is full (${MAX_ITEMS} usernames and cats).` : `No more ${what} to add.`}`, components: [] };
        const menu = new StringSelectMenuBuilder().setCustomId('tr_pick').setPlaceholder(isName ? 'Pick usernames from your inventory' : 'Pick cats from your inventory')
          .setMinValues(1).setMaxValues(Math.max(1, Math.min(room, slice.length)))
          .addOptions(slice.map((x) => (isName
            ? { label: `@${x}`, value: x, description: `${x.length} letters` }
            : { label: `Cat #${catNo(x.number)} ${x.model}`.slice(0, 100), value: String(x.number), description: `${x.backdrop} · ${fmtUsdShort(x.price)}`.slice(0, 100) })));
        const rows = [new ActionRowBuilder().addComponents(menu)];
        if (pages > 1) {
          rows.push(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('tr_pgprev').setLabel('◀ Back').setStyle(ButtonStyle.Secondary).setDisabled(pg === 0),
            new ButtonBuilder().setCustomId('tr_pgnum').setLabel(`Page ${pg + 1}/${pages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
            new ButtonBuilder().setCustomId('tr_pgnext').setLabel('Next ▶').setStyle(ButtonStyle.Secondary).setDisabled(pg >= pages - 1),
          ));
        }
        rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('tr_pgdone').setLabel('Done').setStyle(ButtonStyle.Primary)));
        return { content: head, components: rows };
      };
      await i.reply({ ...view(), flags: MessageFlags.Ephemeral });
      const picker = await i.fetchReply();
      for (;;) {
        const pick = await picker.awaitMessageComponent({ time: 120_000 }).catch(() => null);
        if (!pick) return i.editReply({ content: 'Picker closed.', components: [] }).catch(() => {});
        if (finished) return pick.update({ content: 'This trade is over.', components: [] }).catch(() => {});
        if (pick.customId === 'tr_pgdone') return pick.update({ content: 'Done picking.', components: [] }).catch(() => {});
        if (pick.customId === 'tr_pgprev' || pick.customId === 'tr_pgnext') {
          pg += pick.customId === 'tr_pgnext' ? 1 : -1;
          await pick.update(view());
          continue;
        }
        // Picked from the dropdown: add whatever is still yours and still fits.
        const ok = new Set(isName ? available() : available().map((c) => String(c.number)));
        const added = [];
        for (const v of pick.values) {
          if (o.names.length + o.cats.length >= MAX_ITEMS || !ok.has(v)) continue;
          if (isName) o.names.push(v); else o.cats.push(Number(v));
          added.push(isName ? `@${v}` : `Cat #${catNo(Number(v))}`);
        }
        if (!added.length) { await pick.update(view('Nothing added (already in your box, or not yours anymore).')); continue; }
        changed();
        await pick.update(view(`Added ${added.join(', ')} to your box.`));
        refresh(`${nameOf(i.user)} added ${added.join(', ')}.`);
        if (o.names.length + o.cats.length >= MAX_ITEMS || !available().length) return; // full or nothing left: picker is closed
      }
    }
  }));

  col.on('end', (_, reason) => {
    busy.delete(t.a.id);
    busy.delete(t.b.id);
    if (finished || reason === 'done' || reason === 'cancelled') return;
    msg.edit({ content: null, embeds: [makeEmbed({ title: 'Trade closed', color: COLORS.push, description: 'Nobody did anything for 5 minutes, so the trade closed. Nothing was swapped.' })], components: [], allowedMentions: { parse: [] } }).catch(() => {});
  });
}

export const tradeCommand = {
  name: 'trade', aliases: ['tr', 'exchange'], category: 'wallet', held: 'trade', // hidden until !release trade
  usage: 'trade <@user|userID>', description: 'Trade coins, usernames and Scared Cats with another player',
  details: `\`${P}trade @user\` sends a trade request. They have **30 seconds** to accept. Then each of you adds coins, usernames or cats to your box, and both press **Confirm**. Changing either box clears both confirms. Nothing changes hands until both confirm.`,
  async run(ctx) {
    const { store, user } = ctx;
    if (!isReleased(store, 'trade') && !OWNER_IDS.has(user.id)) return ctx.fail('Trading is coming soon!');
    const target = await ctx.resolveUser(ctx.args.find((a) => /\d{17,20}/.test(a)) ?? '');
    if (!target) return ctx.fail(`Who do you want to trade with? \`${P}trade @user\``);
    if (target.bot || target.id === user.id) return ctx.fail('Pick another (human) player.');
    if (isBanned(target.id)) return ctx.fail(`${target} can't trade right now.`);
    if (busy.has(user.id)) return ctx.fail("You're already in a trade. Finish or cancel it first.");
    if (busy.has(target.id)) return ctx.fail(`${target} is already in a trade.`);
    busy.add(user.id);
    busy.add(target.id);

    const ends = Date.now() + REQUEST_MS;
    const reqRows = (off = false) => [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('tr_accept').setLabel('Accept').setStyle(ButtonStyle.Success).setDisabled(off),
      new ButtonBuilder().setCustomId('tr_decline').setLabel('Decline').setStyle(ButtonStyle.Danger).setDisabled(off),
    )];
    const msg = await ctx.reply({
      content: `${target}`,
      embeds: [makeEmbed({
        user, title: 'Trade request', color: COLORS.pending,
        description: `**${nameOf(user)}** wants to trade with **${nameOf(target)}**.\n${target}, press **Accept** to open the trade. Auto-declines <t:${Math.ceil(ends / 1000)}:R>.`,
      })],
      components: reqRows(),
      allowedMentions: { users: [target.id] },
    });
    const free = () => { busy.delete(user.id); busy.delete(target.id); };
    if (!msg?.createMessageComponentCollector) { free(); return msg; }

    const answer = await new Promise((resolve) => {
      const col = msg.createMessageComponentCollector({ time: REQUEST_MS });
      col.on('collect', safeHandler('trade-request', async (i) => {
        if (i.customId === 'tr_decline' && i.user.id === user.id) { col.stop('cancel'); return i.deferUpdate(); }
        if (i.user.id !== target.id) return i.reply({ content: `Only ${target} can answer this trade request.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        await i.deferUpdate();
        col.stop(i.customId === 'tr_accept' ? 'accept' : 'decline');
      }));
      col.on('end', (_, reason) => resolve(reason));
    });

    if (answer !== 'accept') {
      free();
      const text = answer === 'decline' ? `**${nameOf(target)}** declined the trade.` : answer === 'cancel' ? `**${nameOf(user)}** cancelled the request.` : `**${nameOf(target)}** didn't answer in 30 seconds. Trade declined.`;
      return msg.edit({ content: null, embeds: [makeEmbed({ user, title: 'Trade declined', color: COLORS.push, description: text })], components: reqRows(true), allowedMentions: { parse: [] } }).catch(() => {});
    }
    const t = { a: user, b: target, offers: { [user.id]: emptyOffer(), [target.id]: emptyOffer() } };
    return openWindow(ctx, msg, t);
  },
};
