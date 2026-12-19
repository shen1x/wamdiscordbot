// Exodus-style wallet: portfolio + one page per coin with balance, price, 7-day chart, activity,
// and Send / Receive / Swap buttons.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, StringSelectMenuBuilder,
  TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} from 'discord.js';
import { COINS } from './config.js';
import {
  COLORS, makeEmbed, fmtAmount, fmtUsd, fmtPrice, fmtPct, coinAmount, coinAmountSigned, coinEmoji, coinEmojiData,
  coinImage, iconImage, iconEmojiData, upDot, downDot, parseAmount, sparkline, discordTime, safeHandler,
} from './util.js';
import { logActivity } from './activity.js';
import { GAMES } from './history.js';
import { openSwap } from './swap.js';
import { showList as showUsernames, namesOf, equippedName } from './usernames.js';
import { RANKS, rankIndex, rankImage } from './ranked.js';
import { verifiedBadge } from './verify.js';

// Greeting shown at the top of the wallet; a new one is picked every time someone opens !bal.
const GREETINGS = ['Welcome back', 'Hi', 'Hello', 'Welcome', 'Hey'];
const lastGreeting = new Map(); // userId -> index, so the same greeting doesn't show twice in a row

/** "Hey, swag": a random greeting plus the player's first claimed username (their Discord name if they have none). */
function walletGreeting(store, user) {
  let n;
  do n = Math.floor(Math.random() * GREETINGS.length); while (n === lastGreeting.get(user.id));
  lastGreeting.set(user.id, n);
  const name = equippedName(store, user.id) ?? namesOf(store, user.id)[0]?.[0] ?? user.displayName ?? user.username;
  return `${GREETINGS[n]}, ${name}`;
}

const SYMS = Object.keys(COINS);
const WALLET_MS = 180_000;

/** Moves coins between players and logs it. Returns false if the sender can't afford it. */
export function transfer(store, market, fromId, toId, coin, units) {
  if (!store.take(fromId, coin, units)) return false;
  store.add(toId, coin, units);
  logActivity(store, { type: 'send', user: fromId, target: toId, coin, amt: units, usd: market.usd(coin, units) });
  return true;
}

/** DMs the person who received coins: who sent them, how much, and where. Never throws (DMs may be closed). */
export async function dmReceived({ target, sender, coin, units, market, store, channelId, guildId }) {
  try {
    await target.send({
      embeds: [makeEmbed({
        title: '💸 You received money', color: COINS[coin].color, thumbnail: iconImage('swaparrows'),
        description: [
          `### +${fmtUsd(market.usd(coin, units))}`,
          `${coinAmount(units, coin)} ${coin} from **${sender.globalName ?? sender.username}** (${sender})`,
          channelId ? `Sent in <#${channelId}>${guildId ? ` · [jump to channel](https://discord.com/channels/${guildId}/${channelId})` : ''}` : null,
          `Your ${coin} balance: **${coinAmount(store.get(target.id, coin), coin)}**`,
        ].filter(Boolean).join('\n'),
      })],
    });
  } catch (err) {
    console.warn(`[send] couldn't DM ${target.username ?? target.id} about money they received: ${err.message}`);
  }
}

/** Public "Sent" card, shared by ,send and the wallet's Send button. */
/** "Send this?" confirmation shown before any coins move. */
export const confirmSendEmbed = (user, target, coin, units, market) => makeEmbed({
  user, title: 'Confirm send', color: COLORS.pending, thumbnail: coinImage(coin) ?? undefined,
  description: `### ${fmtUsd(market.usd(coin, units))}\nSend ${coinAmount(units, coin)} ${coin} to ${target}?\nThis can't be undone.`,
});
export const confirmSendRow = (usd) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('send_yes').setLabel(`Send ${fmtUsd(usd)}`).setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId('send_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
);

export const sentEmbed = (user, target, coin, units, market) => makeEmbed({
  user, title: 'Sent', color: COINS[coin].color, thumbnail: iconImage('swaparrows'),
  description: `### ${fmtUsd(market.usd(coin, units))}\n${coinAmount(units, coin)} ${coin} → ${target}`,
});

/** Recent activity for one coin: swaps, sends, receives and bets. */
function coinActivity(store, uid, coin, limit = 5) {
  const items = [];
  for (const e of store.data.activity ?? []) {
    if (e.type === 'swap' && e.user === uid && (e.from === coin || e.to === coin)) {
      items.push({ t: e.t, text: `🔄 Swapped ${coinAmount(e.fromAmt, e.from)} ${e.from} → ${coinAmount(e.toAmt, e.to)} ${e.to}` });
    } else if (e.type === 'send' && e.coin === coin && e.user === uid) {
      items.push({ t: e.t, text: `📤 Sent ${coinAmount(e.amt, coin)} to <@${e.target}>` });
    } else if (e.type === 'send' && e.coin === coin && e.target === uid) {
      items.push({ t: e.t, text: `📥 Received ${coinAmount(e.amt, coin)} from <@${e.user}>` });
    }
  }
  for (const h of store.peek(uid)?.history ?? []) {
    if (h.c !== coin) continue;
    const g = GAMES[h.g] ?? { icon: '🎲', name: h.g };
    const net = h.p - h.b;
    items.push({ t: h.t, text: `${g.icon} ${g.name} ${net > 0 ? '✅' : net < 0 ? '❌' : '➖'} ${coinAmountSigned(net, coin)}` });
  }
  return items.sort((a, b) => b.t - a.t).slice(0, limit).map((x) => `${x.text} · ${discordTime(x.t, 'R')}`);
}

export async function openWallet(ctx, startCoin = null) {
  const { store, market, user } = ctx;
  const uid = user.id;
  let view = startCoin ?? 'portfolio';
  const bal = (c) => store.get(uid, c);
  const total = () => SYMS.reduce((s, c) => s + market.usd(c, bal(c)), 0);
  const topCoin = () => SYMS.reduce((a, b) => (market.usd(b, bal(b)) > market.usd(a, bal(a)) ? b : a));
  const actionCoin = () => (view === 'portfolio' ? topCoin() : view);
  const greeting = walletGreeting(store, user); // stays the same while this wallet is open
  // Verified players get their badge after their name. Discord can't show custom emojis in the small top line,
  // so for them the greeting moves to the first line of the wallet text, where it can.
  const greet = (e) => {
    const badge = verifiedBadge(store, uid);
    if (!badge) return e.setAuthor({ name: greeting, iconURL: user.displayAvatarURL({ size: 64 }) });
    e.setAuthor(null);
    return e.setDescription(`**${greeting}** ${badge}\n${e.data.description ?? ''}`);
  };

  // Small rank icon + rank name in the corner (footer) for ranked players.
  const withRank = (e) => {
    const r = store.peek(uid)?.ranked;
    if (!r?.matches) return e;
    const rank = RANKS[rankIndex(r)];
    return e.setFooter({ text: rank.name, ...(rankImage(rank) ? { iconURL: rankImage(rank) } : {}) });
  };
  const render = () => withRank(greet(renderView()));
  const renderView = () => {
    if (view === 'portfolio') {
      const held = SYMS.filter((c) => bal(c) > 0).sort((a, b) => market.usd(b, bal(b)) - market.usd(a, bal(a)));
      const lines = held.map((c) => {
        const ch = market.change(c, '24h');
        return `${coinEmoji(c)} **${c}** · ${fmtUsd(market.usd(c, bal(c)))} · \`${fmtAmount(bal(c), c).replace(` ${c}`, '')}\` · ${ch >= 0 ? upDot() : downDot()} ${fmtPct(ch)}`;
      });
      return makeEmbed({
        user, title: 'Wallet', color: 0x010101, // Dec 14 (owner): black, like the vault (was the top coin's color)
        thumbnail: iconImage('wallet'),
        description: `### ${fmtUsd(total())}\nTotal balance · ${held.length} coin${held.length === 1 ? '' : 's'}\n\n${lines.join('\n') || `Empty. Claim free coins with \`!daily\`.`}`,
      });
    }
    const c = view;
    const ch = market.change(c, '24h');
    const activity = coinActivity(store, uid, c);
    return makeEmbed({
      user, title: `${COINS[c].name} · Wallet ${fmtUsd(total())}`, color: 0x010101, thumbnail: coinImage(c),
      description: [
        `## ${coinEmoji(c)} ${fmtAmount(bal(c), c)}`,
        `### ${fmtUsd(market.usd(c, bal(c)))}`,
        `1 ${c} = ${fmtPrice(market.prices[c])} · ${ch >= 0 ? upDot() : downDot()} ${fmtPct(ch)} today`,
        `\`${sparkline(market.spark(c), 26)}\` 7d`,
        '',
        '**Activity**',
        activity.join('\n') || '*No activity yet.*',
      ].join('\n'),
    });
  };

  const rows = () => [
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('w_coin').addOptions(
        { label: 'Portfolio', value: 'portfolio', description: `Total ${fmtUsd(total())}`, emoji: iconEmojiData('wallet') ?? '👛', default: view === 'portfolio' },
        ...SYMS.map((c) => ({
          label: COINS[c].name,
          value: c,
          description: `${fmtAmount(bal(c), c)} · ${fmtUsd(market.usd(c, bal(c)))}`.slice(0, 100),
          emoji: coinEmojiData(c),
          default: view === c,
        })),
      ),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('w_send').setLabel('Send').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('w_receive').setLabel('Receive').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('w_swap').setLabel('Swap').setEmoji(iconEmojiData('swap') ?? '🔄').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('w_names').setLabel('Usernames').setEmoji(iconEmojiData('pencil') ?? '✏️').setStyle(ButtonStyle.Secondary),
    ),
  ];

  const msg = await ctx.reply({ embeds: [render()], components: rows(), allowedMentions: { parse: [] } });
  const refresh = () => msg.edit({ embeds: [render()], components: rows(), allowedMentions: { parse: [] } }).catch(() => {});
  const collector = msg.createMessageComponentCollector({ time: WALLET_MS });

  collector.on('collect', safeHandler('wallet', async (i) => {
    if (i.user.id !== uid) return i.reply({ content: 'This is not your wallet. Open yours with `!bal`.', flags: MessageFlags.Ephemeral });
    collector.resetTimer();

    // Usernames: private card ("Only you can see this") listing the wallet owner's claimed usernames.
    if (i.customId === 'w_names') {
      // same card + dropdown as !usernames, only the clicker sees it
      return showUsernames({ store, user: i.user, reply: async (p) => { const r = await i.reply({ ...p, flags: MessageFlags.Ephemeral }); return i.fetchReply ? i.fetchReply() : r; } }, user);
    }

    if (i.customId === 'w_coin') {
      view = i.values[0];
      return i.update({ embeds: [render()], components: rows(), allowedMentions: { parse: [] } });
    }
    const coin = actionCoin();

    if (i.customId === 'w_receive') {
      return i.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [makeEmbed({
          title: `Receive ${COINS[coin].name}`, color: COINS[coin].color, thumbnail: coinImage(coin),
          description: `Anyone can send you ${coin} with:\n\`!send @${user.username} ${coin.toLowerCase()} <amount>\`\n\nYour user ID: \`${uid}\`\nBalance: ${coinAmount(bal(coin), coin)} ${coin}`,
        })],
      });
    }

    if (i.customId === 'w_swap') {
      return openSwap(ctx, coin, null, { interaction: i, onDone: refresh });
    }

    if (i.customId === 'w_send') return sendFlow(i, coin);
  }));
  collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));

  /** Send: private user picker → amount box → public "Sent" message. */
  async function sendFlow(i, coin) {
    if (bal(coin) <= 0) return i.reply({ content: `You don't have any ${coin} to send.`, flags: MessageFlags.Ephemeral });
    await i.reply({
      flags: MessageFlags.Ephemeral,
      embeds: [makeEmbed({
        title: `Send ${COINS[coin].name}`, color: COINS[coin].color, thumbnail: coinImage(coin),
        description: `You have ${coinAmount(bal(coin), coin)} ${coin} (${fmtUsd(market.usd(coin, bal(coin)))})\nChoose who to send it to:`,
      })],
      components: [new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder().setCustomId('w_send_to').setPlaceholder('Select a player'),
      )],
    });
    const picker = await i.fetchReply();
    const pc = picker.createMessageComponentCollector({ time: 60_000 });
    pc.on('collect', safeHandler('wallet-send', async (s) => {
      const target = s.users.first();
      if (!target || target.bot || target.id === uid) {
        return s.update({ content: '⚠️ Pick another (human) player.', embeds: s.message.embeds, components: s.message.components });
      }
      const modalId = `w_amt_${s.id}`;
      await s.showModal(
        new ModalBuilder().setCustomId(modalId).setTitle(`Send ${coin} to ${(target.displayName ?? target.username).slice(0, 25)}`).addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('amount').setLabel(`Amount of ${coin} (coins or $ amount)`)
              .setPlaceholder('e.g. 0.5, $10, half, all').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20),
          ),
        ),
      );
      const sub = await s.awaitModalSubmit({ time: 60_000, filter: (m) => m.customId === modalId && m.user.id === uid }).catch(() => null);
      if (!sub) return;
      const text = sub.fields.getTextInputValue('amount');
      const units = parseAmount(text, coin, bal(coin), market.prices[coin]);
      if (!units) return sub.reply({ content: `⚠️ \`${text}\` isn't a valid amount.`, flags: MessageFlags.Ephemeral });
      if (units > bal(coin)) return sub.reply({ content: `⚠️ You only have ${fmtAmount(bal(coin), coin)}.`, flags: MessageFlags.Ephemeral });
      // Ask first: nothing is sent until they press Send.
      pc.stop('confirming');
      await sub.update({ content: '', embeds: [confirmSendEmbed(user, target, coin, units, market)], components: [confirmSendRow(market.usd(coin, units))] });
      const c = await picker.awaitMessageComponent({ time: 60_000, filter: (b) => b.user.id === uid && (b.customId === 'send_yes' || b.customId === 'send_no') }).catch(() => null);
      if (!c) return i.editReply({ content: 'Timed out. Nothing was sent.', embeds: [], components: [] }).catch(() => {});
      if (c.customId === 'send_no') return c.update({ content: 'Cancelled. Nothing was sent.', embeds: [], components: [] });
      if (!transfer(store, market, uid, target.id, coin, units)) {
        return c.update({ content: `⚠️ You only have ${fmtAmount(bal(coin), coin)} now. Nothing was sent.`, embeds: [], components: [] });
      }
      await c.update({ content: '✅ Sent. You can dismiss this message.', embeds: [], components: [] });
      await ctx.reply({ embeds: [sentEmbed(user, target, coin, units, market)], allowedMentions: { users: [target.id] } })
        .catch(() => ctx.message.channel.send({ embeds: [sentEmbed(user, target, coin, units, market)] }));
      dmReceived({ target, sender: user, coin, units, market, store, channelId: ctx.message?.channelId, guildId: ctx.message?.guildId });
      refresh();
    }));
  }
}

/**
 * For players who used !hide: prefix commands can't reply privately, so !bal posts a small "Open wallet" button
 * that only the owner can press. Pressing it opens the full wallet as an "Only you can see this" message.
 * Inside it, swap results stay private too; Sends stay public so the person receiving the coins sees them.
 */
export async function openPrivateWallet(ctx, startCoin = null) {
  const { user } = ctx;
  const launcher = await ctx.reply({
    embeds: [makeEmbed({ user, color: 0x010101, thumbnail: iconImage('hidden'), description: 'Your wallet is hidden. Tap **Open wallet** to see it. Only you will see it.' })],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('w_open').setLabel('Open wallet').setEmoji(iconEmojiData('hidden') ?? '🔒').setStyle(ButtonStyle.Primary),
    )],
    allowedMentions: { parse: [] },
  });

  const opener = await new Promise((resolve) => {
    const c = launcher.createMessageComponentCollector({ time: 60_000 });
    c.on('collect', safeHandler('wallet-open', async (i) => {
      if (i.user.id !== user.id) return i.reply({ content: 'This is not your wallet. Open yours with `!bal`.', flags: MessageFlags.Ephemeral });
      c.stop('opened');
      resolve(i);
    }));
    c.on('end', (_, reason) => { if (reason !== 'opened') resolve(null); });
  });
  if (!opener) return launcher.delete().catch(() => launcher.edit({ components: [] }).catch(() => {}));

  let first = true;
  const privateCtx = {
    ...ctx,
    reply: async (payload) => {
      if (first) {
        first = false;
        await opener.reply({ ...payload, flags: MessageFlags.Ephemeral });
        const m = await opener.fetchReply();
        return {
          channel: m.channel ?? ctx.message?.channel,
          createMessageComponentCollector: (o) => m.createMessageComponentCollector(o),
          edit: (p) => opener.editReply(p),
        };
      }
      // Later messages from inside the wallet: a Send pings the receiver, so it stays public; anything else stays private.
      if (payload.allowedMentions?.users?.length) return ctx.message.channel.send(payload);
      return opener.followUp({ ...payload, flags: MessageFlags.Ephemeral });
    },
  };
  await openWallet(privateCtx, startCoin);
  await launcher.delete().catch(() => launcher.edit({ components: [] }).catch(() => {})); // tidy up the button
}

