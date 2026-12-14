import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags } from 'discord.js';
import { COINS } from './config.js';
import { recordBet } from './history.js';
import { makeEmbed, fmtAmount, fmtUsd, shuffle, coinEmoji, coinAmount, coinAmountSigned, coinImage, safeHandler, outcomeBlock } from './util.js';
import { renderBlackjack } from './bjchart.js';
import { holdBet } from './inplay.js';
import { topUpFromVault } from './usernames.js';

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];

const points = (card) => {
  const r = card.slice(0, -1);
  if (r === 'A') return 11;
  if (r === 'J' || r === 'Q' || r === 'K') return 10;
  return Number(r);
};

/** Returns { total, soft } where soft means an ace is still counted as 11. */
export function handInfo(hand) {
  let total = hand.reduce((s, c) => s + points(c), 0);
  let aces = hand.filter((c) => c.startsWith('A')).length;
  while (total > 21 && aces) {
    total -= 10;
    aces--;
  }
  return { total, soft: aces > 0 && total <= 21 };
}
export const handValue = (hand) => handInfo(hand).total;

const label = (hand) => {
  const { total, soft } = handInfo(hand);
  if (hand.length === 2 && total === 21) return 'Blackjack';
  if (total > 21) return `${total} · Bust`;
  return soft ? `Soft ${total}` : String(total);
};
const cards = (hand) => hand.map((c) => `\`${c}\``).join(' ');

export async function playBlackjack(ctx, coin, startingBet) {
  const { store, market, user } = ctx;
  const uid = user.id;
  const fmt = (u) => fmtAmount(u, coin);
  const channelId = ctx.message?.channelId ?? ctx.message?.channel?.id;

  const deck = shuffle(Array.from({ length: 6 }, () => RANKS.flatMap((r) => SUITS.map((s) => r + s))).flat());
  const draw = () => deck.pop();
  const dealer = [draw(), draw()];
  // One hand, or two after a split. Each: { cards, bet, done, fromSplit, splitAces, result, payout }
  const hands = [{ cards: [draw(), draw()], bet: startingBet, done: false, fromSplit: false, splitAces: false, result: null, payout: 0 }];
  let active = 0;
  const state = { payout: 0, done: false, outcome: null, text: '' };
  const cur = () => hands[active];
  const totalBet = () => hands.reduce((s, h) => s + h.bet, 0);
  const rankOf = (card) => card.slice(0, -1);

  const canSplit = () => !state.done && hands.length === 1 && cur().cards.length === 2 && rankOf(cur().cards[0]) === rankOf(cur().cards[1]);
  const canDouble = () => !state.done && cur().cards.length === 2 && !cur().splitAces;

  /** Pays everything at once and records the whole round (both hands) as one bet. */
  const finish = (outcome, text) => {
    const payout = hands.reduce((s, h) => s + h.payout, 0);
    if (payout > 0) store.add(uid, coin, payout);
    recordBet(ctx, 'blackjack', coin, totalBet(), payout);
    Object.assign(state, { payout, done: true, outcome, text });
  };

  /** All hands played: dealer draws (unless every hand bust), then each hand is compared. */
  const dealerPlay = () => {
    if (hands.some((h) => handValue(h.cards) <= 21)) while (handValue(dealer) < 17) dealer.push(draw());
    const d = handValue(dealer);
    for (const h of hands) {
      const p = handValue(h.cards);
      if (p > 21) Object.assign(h, { result: 'lose', payout: 0, why: 'Bust' });
      else if (d > 21) Object.assign(h, { result: 'win', payout: h.bet * 2, why: 'Dealer busts' });
      else if (p > d) Object.assign(h, { result: 'win', payout: h.bet * 2, why: `${p} beats ${d}` });
      else if (p === d) Object.assign(h, { result: 'push', payout: h.bet, why: 'Push' });
      else Object.assign(h, { result: 'lose', payout: 0, why: `Dealer wins ${d} to ${p}` });
    }
    const paid = hands.reduce((s, h) => s + h.payout, 0);
    const outcome = paid > totalBet() ? 'win' : paid < totalBet() ? 'lose' : 'push';
    const icon = { win: '🎉', lose: hands.length === 1 && hands[0].why === 'Bust' ? '💥' : '😔', push: '🤝' }[outcome];
    finish(outcome, hands.length === 1 ? `${icon} ${hands[0].why}` : `${icon} ${hands.map((h, k) => `Hand ${k + 1}: ${h.why}`).join(' · ')}`);
  };

  /** Move to the next hand that still needs playing, or finish the round. */
  const advance = () => {
    while (active < hands.length && (hands[active].done || handValue(hands[active].cards) >= 21)) {
      hands[active].done = true;
      active++;
    }
    if (active >= hands.length) { active = hands.length - 1; dealerPlay(); }
  };

  // Naturals (21 on the first two cards, before any split)
  const pBJ = handValue(hands[0].cards) === 21;
  const dBJ = handValue(dealer) === 21;
  if (pBJ && dBJ) { hands[0].payout = startingBet; finish('push', '🤝 Push'); }
  else if (pBJ) { hands[0].payout = Math.floor(startingBet * 2.5); finish('win', '🃏 Blackjack!'); }
  else if (dBJ) { hands[0].payout = 0; finish('lose', '😔 Dealer blackjack'); }

  // The table picture (cards, values, status). Text-only if pictures are off.
  const bubble = (cards, onlyFirst = false) => {
    const { total, soft } = handInfo(onlyFirst ? cards.slice(0, 1) : cards);
    return soft && total !== 21 && !state.done ? `${total - 10}, ${total}` : String(total);
  };
  const statusLine = () => {
    if (!state.done) {
      if (hands.length > 1) return `Hand ${active + 1} — Hit, Stand${canDouble() ? ' or Double' : ''}?`;
      return canSplit() ? 'Your turn — Hit, Stand, Double or Split?' : 'Your turn — Hit, Stand or Double?';
    }
    const profit = state.payout - totalBet();
    const amount = fmtUsd(market.usd(coin, Math.abs(profit)));
    const why = state.text.replace(/[^\p{L}\p{N}\s·.,!:'-]/gu, '').replace(/\s+/g, ' ').trim(); // pictures can't show emoji
    return state.outcome === 'win' ? `${why} — you win ${amount}` : state.outcome === 'lose' ? `${why} — you lose ${amount}` : `${why} — bet returned`;
  };
  const picture = () => {
    const png = renderBlackjack({
      dealer, hideHole: !state.done,
      dealerValue: bubble(dealer, !state.done),
      hands: hands.map((h, k) => ({
        cards: h.cards, value: bubble(h.cards),
        active: !state.done && hands.length > 1 && k === active,
        outcome: state.done ? (hands.length > 1 ? h.result : state.outcome) : null,
      })),
      status: statusLine(), outcome: state.done ? state.outcome : null,
    });
    return png ? { files: [new AttachmentBuilder(png, { name: 'blackjack.png' })], attachments: [] } : {};
  };
  const view = (components) => {
    const pic = picture();
    const e = render(!!pic.files);
    if (pic.files) e.setImage('attachment://blackjack.png');
    return { embeds: [e], components, ...pic };
  };

  // Compact table: hands and dealer as text, then the result and balance once the round is over.
  const render = (hasPicture = false) => {
    const dealerLine = state.done
      ? `Dealer: ${cards(dealer)} **${label(dealer)}**`
      : `Dealer: \`${dealer[0]}\` \`?\``;
    const youLines = hands.length === 1
      ? `You: ${cards(hands[0].cards)} **${label(hands[0].cards)}**`
      : hands.map((h, k) => `${!state.done && k === active ? '▶ ' : ''}Hand ${k + 1}: ${cards(h.cards)} **${label(h.cards)}**`).join('\n');
    const betText = `${coinAmount(totalBet(), coin)} ${coin} (${fmtUsd(market.usd(coin, totalBet()))})${hands.length > 1 ? ' · split' : ''}`;
    let description = hasPicture ? betText : `${youLines}\n${dealerLine}`;
    if (state.done) {
      const { head, line } = outcomeBlock({ coin, bet: totalBet(), payout: state.payout, balance: store.get(uid, coin), market, all: ctx.allIn?.settled });
      description = hasPicture ? `${head}\n${line}` : `${head}\n${state.text}\n${description}\n${line}`;
    }
    return makeEmbed({ user, title: '🃏 Blackjack', description, color: COINS[coin].color, thumbnail: coinImage(coin) });
  };

  const buttons = () => {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('bj_hit').setLabel('Hit').setEmoji('➕').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('bj_stand').setLabel('Stand').setEmoji('✋').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('bj_double').setLabel('Double').setEmoji('💰').setStyle(ButtonStyle.Success).setDisabled(!canDouble()),
    );
    if (canSplit()) row.addComponents(new ButtonBuilder().setCustomId('bj_split').setLabel('Split').setEmoji('✂️').setStyle(ButtonStyle.Success));
    return [row];
  };

  const reply = await ctx.reply(view(state.done ? [] : buttons()));
  if (state.done) return;

  const collector = reply.createMessageComponentCollector({ componentType: ComponentType.Button, time: 120_000 });

  collector.on('collect', safeHandler('blackjack', async (btn) => {
    if (btn.user.id !== uid) {
      return btn.reply({ content: "This isn't your table. Start your own with `!bj <coin> <amount>`.", flags: MessageFlags.Ephemeral });
    }
    if (state.done) return btn.deferUpdate();
    collector.resetTimer();
    const h = cur();

    if (btn.customId === 'bj_hit') {
      h.cards.push(draw());
      if (handValue(h.cards) >= 21) h.done = true; // bust, or auto-stand on 21
      advance();
    } else if (btn.customId === 'bj_stand') {
      h.done = true;
      advance();
    } else if (btn.customId === 'bj_double') {
      if (!canDouble()) return btn.deferUpdate();
      { const short = h.bet - store.get(uid, coin); if (short > 0) ctx.fromVault = (ctx.fromVault ?? 0) + topUpFromVault(store, market, uid, coin, short); } // rest from the vault
      if (!store.take(uid, coin, h.bet)) {
        return btn.reply({ content: `You need another ${fmt(h.bet)} to double.`, flags: MessageFlags.Ephemeral });
      }
      holdBet(store, uid, coin, h.bet, 'blackjack', channelId); // the double is in play too
      h.bet *= 2;
      h.cards.push(draw());
      h.done = true;
      advance();
    } else if (btn.customId === 'bj_split') {
      if (!canSplit()) return btn.deferUpdate();
      { const short = h.bet - store.get(uid, coin); if (short > 0) ctx.fromVault = (ctx.fromVault ?? 0) + topUpFromVault(store, market, uid, coin, short); } // rest from the vault
      if (!store.take(uid, coin, h.bet)) {
        return btn.reply({ content: `You need another ${fmt(h.bet)} to split.`, flags: MessageFlags.Ephemeral });
      }
      holdBet(store, uid, coin, h.bet, 'blackjack', channelId); // the second hand's bet is in play too
      const aces = rankOf(h.cards[0]) === 'A';
      const second = { cards: [h.cards.pop(), draw()], bet: h.bet, done: aces, fromSplit: true, splitAces: aces, result: null, payout: 0 };
      h.cards.push(draw());
      Object.assign(h, { fromSplit: true, splitAces: aces, done: aces }); // split aces get one card each
      hands.push(second);
      active = 0;
      advance();
    }

    await btn.update(view(state.done ? [] : buttons()));
    if (state.done) collector.stop('done');
  }));

  collector.on('end', async () => {
    if (state.done) return;
    for (const h of hands) h.done = true; // auto-stand every hand when the player walks away
    active = hands.length;
    advance();
    state.text = `⏰ Auto-stood · ${state.text}`;
    await reply.edit(view([])).catch(() => {});
  });
}
