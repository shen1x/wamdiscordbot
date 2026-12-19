import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { COINS, CONVERT_FEE } from './config.js';
import { logActivity } from './activity.js';
import { cleanDirty } from './launder.js';
import {
  COLORS, makeEmbed, fmtAmount, fmtUsd, coinAmount, coinEmoji, coinEmojiData, coinImage, iconImage, iconEmojiData, parseAmount, scale, safeHandler,
} from './util.js';

const TIMEOUT_MS = 120_000;

/**
 * Interactive swap panel: "From" and "To" dropdowns, flip button, 25% / 50% / Max,
 * a typed amount (coins or $), and a live quote before confirming.
 */
/**
 * opts.interaction: open the private menu straight from this button click (used by the wallet),
 *                   skipping the public "Open swap" button.
 * opts.onDone:      called after a successful swap (the wallet uses it to refresh balances).
 */
export async function openSwap(ctx, fromInit, toInit, opts = {}) {
  const { store, market, user } = ctx;
  const uid = user.id;
  const bal = (c) => store.get(uid, c);
  const syms = Object.keys(COINS);

  // Default "from" = the coin you hold the most of (by value); default "to" = USDT (or BTC if paying in USDT).
  let from = fromInit ?? syms.reduce((a, b) => (market.usd(b, bal(b)) > market.usd(a, bal(a)) ? b : a));
  let to = toInit ?? (from === 'USDT' ? 'BTC' : 'USDT');
  if (to === from) to = from === 'USDT' ? 'BTC' : 'USDT';

  let spec = null;      // { pct } or { text } — kept as a rule so it re-applies when you change coins
  let note = null;      // one-line warning shown under the quote
  let result = null;    // set once the swap is done / cancelled / expired

  const amount = () => {
    if (!spec) return 0;
    const have = bal(from);
    if (spec.pct) return Math.floor(have * spec.pct);
    return parseAmount(spec.text, from, have, market.prices[from]) ?? 0;
  };
  const quote = (a) => Math.floor(((market.usd(from, a) * (1 - CONVERT_FEE)) / market.prices[to]) * scale(to));
  const rate = () => (market.prices[from] / market.prices[to]).toLocaleString('en-US', { maximumSignificantDigits: 6 });

  const render = () => {
    if (result) return result;
    const a = amount();
    const have = bal(from);
    const out = a ? quote(a) : 0;
    const lines = [
      `**I have** ${coinAmount(have, from)} ${from} (${fmtUsd(market.usd(from, have))})`,
      '',
      `**Pay** ${a ? `${coinAmount(a, from)} ${from} · **${fmtUsd(market.usd(from, a))}**` : `${coinEmoji(from)} ${from} · *pick an amount*`}`,
      '⇅',
      `**Get** ${a ? `${coinAmount(out, to)} ${to} · **${fmtUsd(market.usd(to, out))}**` : `${coinEmoji(to)} ${to}`}`,
      '',
      `1 ${from} = ${rate()} ${to} · ${CONVERT_FEE * 100}% fee`,
    ];
    if (a > have) lines.push(`⚠️ You only have ${fmtAmount(have, from)}.`);
    if (note) lines.push(note);
    return makeEmbed({ user, title: 'Swap', description: lines.join('\n'), color: COINS[to].color, thumbnail: iconImage('swaparrows') ?? coinImage(from) });
  };

  // Wallet-style dropdown: logo, symbol, and how much you hold of it in USD.
  const menu = (id, placeholder) =>
    new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).addOptions(
      syms.map((c) => ({
        label: c,
        value: c,
        description: `${fmtUsd(market.usd(c, bal(c)))} USD`,
        emoji: coinEmojiData(c),
      })),
    );

  const rows = () => {
    if (result) return [];
    const a = amount();
    const btn = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
    return [
      new ActionRowBuilder().addComponents(menu('swap_from', 'Select a currency to pay with')),
      new ActionRowBuilder().addComponents(menu('swap_to', 'Select a currency to receive')),
      new ActionRowBuilder().addComponents(
        btn('swap_flip', '⇅ Flip'),
        btn('swap_25', '25%'),
        btn('swap_50', '50%'),
        btn('swap_max', 'Max'),
        btn('swap_amount', '✏️ Amount', ButtonStyle.Primary),
      ),
      new ActionRowBuilder().addComponents(
        btn('swap_go', 'Swap', ButtonStyle.Success).setDisabled(!a || a > bal(from)),
        btn('swap_cancel', 'Cancel', ButtonStyle.Danger),
      ),
    ];
  };

  let launcher = null;
  let opener = opts.interaction ?? null;
  if (!opener) {
    // Step 1: a small public message with an "Open swap" button that only the owner can press.
    // (Prefix commands can't reply privately; button clicks can, so the menu opens from here.)
    launcher = await ctx.reply({
      embeds: [makeEmbed({ user, color: COINS[to].color, description: 'Tap **Open swap** to start. Only you will see the swap menu.' })],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('swap_open').setLabel('Open swap').setEmoji(iconEmojiData('swaparrows') ?? '🔄').setStyle(ButtonStyle.Primary),
      )],
    });

    // Wait for the owner to press the button. Anyone else gets a private "not yours" note.
    opener = await new Promise((resolve) => {
      const c = launcher.createMessageComponentCollector({ time: 60_000 });
      c.on('collect', safeHandler('swap-open', async (i) => {
        if (i.user.id !== uid) {
          return i.reply({ content: "This isn't your swap. Open your own with `!swap`.", flags: MessageFlags.Ephemeral });
        }
        c.stop('opened');
        resolve(i);
      }));
      c.on('end', (_, reason) => { if (reason !== 'opened') resolve(null); });
    });
    if (!opener) return launcher.delete().catch(() => {});
  }

  // Step 2: the private swap menu ("Only you can see this"), then the button message is removed.
  await opener.reply({ embeds: [render()], components: rows(), flags: MessageFlags.Ephemeral });
  const panel = await opener.fetchReply();
  launcher?.delete().catch(() => {});
  const collector = panel.createMessageComponentCollector({ time: TIMEOUT_MS });

  collector.on('collect', safeHandler('swap', async (i) => {
    if (result) return i.deferUpdate().catch(() => {}); // already finished (double click)
    collector.resetTimer();
    note = null;

    switch (i.customId) {
      case 'swap_from': {
        const pick = i.values[0];
        if (pick === to) to = from; // picking the other side's coin flips them
        from = pick;
        break;
      }
      case 'swap_to': {
        const pick = i.values[0];
        if (pick === from) from = to;
        to = pick;
        break;
      }
      case 'swap_flip':
        [from, to] = [to, from];
        break;
      case 'swap_25': spec = { pct: 0.25 }; break;
      case 'swap_50': spec = { pct: 0.5 }; break;
      case 'swap_max': spec = { pct: 1 }; break;

      case 'swap_amount': {
        const modalId = `swap_modal_${i.id}`;
        await i.showModal(
          new ModalBuilder().setCustomId(modalId).setTitle(`Swap ${COINS[from].name}`).addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('amount')
                .setLabel(`How much ${from}? (coins or $ amount)`)
                .setPlaceholder('e.g. 0.5, $10, half, all')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(20),
            ),
          ),
        );
        const sub = await i.awaitModalSubmit({ time: 60_000, filter: (s) => s.customId === modalId && s.user.id === uid }).catch(() => null);
        if (!sub || result) return;
        const text = sub.fields.getTextInputValue('amount');
        if (parseAmount(text, from, bal(from) || Number.MAX_SAFE_INTEGER, market.prices[from])) spec = { text };
        else note = `⚠️ \`${text}\` isn't a valid amount. Try \`0.5\`, \`$10\` or \`all\`.`;
        return sub.update({ embeds: [render()], components: rows() });
      }

      case 'swap_go': {
        const a = amount();
        if (!a || !store.take(uid, from, a)) {
          note = '⚠️ Not enough balance for that swap.';
          break;
        }
        const out = quote(a);
        store.add(uid, to, out);
        logActivity(store, { type: 'swap', user: uid, from, fromAmt: a, to, toAmt: out, usd: market.usd(from, a) });
        const cleaned = cleanDirty(store, uid, market.usd(from, a)); // swapping launders dirty money
        const swapped = makeEmbed({
          user, title: 'Swapped', color: COINS[to].color, thumbnail: iconImage('swaparrows') ?? coinImage(to),
          description: `### ${fmtUsd(market.usd(from, a))}\n${coinAmount(a, from)} ${from} → ${coinAmount(out, to)} ${to}\nFee ${fmtUsd(market.usd(from, a) * CONVERT_FEE)}${cleaned > 0 ? `\n🧼 Laundered ${fmtUsd(cleaned)} of dirty money` : ''}`,
        });
        result = makeEmbed({ user, color: COINS[to].color, description: '✅ Swap complete. You can dismiss this message.' });
        collector.stop('done');
        await i.update({ embeds: [result], components: [] });
        // Step 3: everyone sees the finished swap.
        opts.onDone?.();
        return ctx.reply({ embeds: [swapped] }).catch(() => ctx.message.channel.send({ embeds: [swapped] }));
      }
      case 'swap_cancel':
        result = makeEmbed({ user, color: COLORS.push, description: '✖️ Swap cancelled. You can dismiss this message.' });
        collector.stop('cancel');
        break;
    }
    await i.update({ embeds: [render()], components: rows() });
  }));

  collector.on('end', async (_, reason) => {
    if (result) return;
    result = makeEmbed({ user, color: COLORS.push, description: `⌛ Swap expired. Type \`!swap\` to start again.` });
    await opener.editReply({ embeds: [result], components: [] }).catch(() => {});
  });
}
