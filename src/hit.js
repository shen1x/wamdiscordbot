// 🔪 Hit contracts. Anyone can put a price on another player's head with !hit @player <bounty> — the bounty is
// escrowed and the target is NEVER told (contracts are anonymous). Only players with the Assassin job can see and
// collect the board. An assassin fulfils a contract the dirty way: call the marked target (!call) and get them to
// deposit — any deposit from a marked target to an assassin pays out the whole stacked bounty, as DIRTY money
// (launder it by swapping). Placers can pull their own bounty back any time with !hit cancel @player.
//
//   !hit @player <bounty>    put (or add to) a price on a player's head
//   !hit                     Assassins: the open contract board · everyone else: how it works
//   !hit cancel @player      pull your own bounty back off a target

import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, scale, discordTime } from './util.js';
import { charge, spendableUsd } from './usernames.js';
import { addDirty } from './launder.js';

const M = 1, B = 1000;
export const HIT = { minBounty: 25 * M, maxBounty: 10 * B };

const board = (store) => (store.data.hits ??= {});
const isAssassin = (store, uid) => store.peek?.(uid)?.job?.id === 'assassin';
const money = (text) => { const m = String(text ?? '').trim().toLowerCase().replace(/[,$\s]/g, '').match(/^(\d+\.?\d*|\.\d+)(k|m|b|t)?$/); return m ? Math.round(Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2]] ?? 1) * 100) / 100 : null; };
function payUsd(store, market, uid, usd) { const units = Math.round((usd / (market.prices.USDT || 1)) * scale('USDT')); if (units > 0) store.add(uid, 'USDT', units); }
const dm = (client, uid, payload) => client?.users?.fetch(uid).then((u) => u.send({ allowedMentions: { parse: [] }, ...payload })).catch(() => null);

/** An assassin got marked target `targetId` to deposit: pay out the whole stacked bounty (dirty). Returns the total, or 0. */
export function fulfillHit(store, market, client, assassinId, targetId) {
  const h = board(store)[targetId];
  if (!h || !(h.bounty > 0)) return 0;
  const total = h.bounty;
  delete board(store)[targetId];
  payUsd(store, market, assassinId, total);
  addDirty(store, assassinId, total); // bounty is dirty money
  store.dirty = true;
  dm(client, assassinId, { embeds: [makeEmbed({ color: COLORS.win, title: '🔪 Contract fulfilled', description: `You collected the **${fmtUsd(total)}** bounty on <@${targetId}>. It's dirty — launder it by swapping (\`${P}swap\`).` })] });
  for (const pl of h.placers ?? []) dm(client, pl.uid, { embeds: [makeEmbed({ color: COLORS.info, title: '🔪 Contract fulfilled', description: `The hit you funded on <@${targetId}> was carried out. Your ${fmtUsd(pl.usd)} bounty was paid to the assassin.` })] });
  console.log(`[hit] ${assassinId} fulfilled hit on ${targetId} for ${total}`);
  return total;
}

function boardEmbed(store, viewer) {
  const open = Object.entries(board(store)).filter(([tid]) => tid !== viewer.id).sort((a, b) => b[1].bounty - a[1].bounty);
  return makeEmbed({
    user: viewer, title: '🔪 Hit contracts', color: COLORS.lose,
    description: open.length
      ? ['Open contracts — call the target (`!call`) and get them to deposit to collect:', '', ...open.map(([tid, h]) => `<@${tid}> · **${fmtUsd(h.bounty)}**`), '', '-# Payout is dirty money. Targets aren\'t told there\'s a hit on them.'].join('\n')
      : 'No open contracts right now.',
    allowedMentions: { parse: [] },
  });
}

export const hitCommand = {
  name: 'hit', aliases: ['contract', 'contracts', 'hits'], category: 'wallet',
  usage: 'hit <@player> <bounty>  ·  hit  ·  hit cancel <@player>',
  description: 'Put a price on a player, or (as an Assassin) collect the bounty',
  details: `\`${P}hit @player <bounty>\` puts an anonymous price on a player's head (the target is never told). Only **Assassins** can see the board (\`${P}hit\`) and collect — they do it by calling the target (\`${P}call\`) and getting them to deposit. The bounty pays out **dirty**. Pull your own bounty back with \`${P}hit cancel @player\`.`,
  async run(ctx) {
    const { store, market, user } = ctx;
    const first = (ctx.args[0] ?? '').toLowerCase();

    // No args: assassins see the board, everyone else sees how it works.
    if (!ctx.args.length || first === 'board' || first === 'list') {
      if (!isAssassin(store, user.id)) return ctx.reply({ embeds: [makeEmbed({ user, title: '🔪 Hit contracts', color: COLORS.info, description: `Put an anonymous price on a player with \`${P}hit @player <bounty>\` (min ${fmtUsd(HIT.minBounty)}). Only **Assassins** can see the board and collect — they call the target and get them to deposit. Pull your bounty back with \`${P}hit cancel @player\`.` })] });
      return ctx.reply({ embeds: [boardEmbed(store, user)] });
    }

    // Cancel your own bounty on a target.
    if (first === 'cancel' || first === 'pull' || first === 'remove') {
      const idArg = ctx.args.slice(1).find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a));
      if (!idArg) return ctx.fail(`Who? \`${P}hit cancel @player\`.`);
      const target = await ctx.resolveUser(idArg);
      if (!target) return ctx.fail("Couldn't find that player.");
      const h = board(store)[target.id];
      const mine = h?.placers?.find((pl) => pl.uid === user.id);
      if (!mine) return ctx.fail("You don't have a bounty on that player.");
      for (const { c, units } of mine.taken ?? []) store.add(user.id, c, units); // refund
      h.placers = h.placers.filter((pl) => pl.uid !== user.id);
      h.bounty = Math.round((h.bounty - mine.usd) * 100) / 100;
      if (!h.placers.length || h.bounty <= 0) delete board(store)[target.id];
      store.dirty = true;
      return ctx.reply({ embeds: [makeEmbed({ user, title: '🔪 Bounty pulled', color: COLORS.push, description: `Got your ${fmtUsd(mine.usd)} back off the contract on ${target}.` })], allowedMentions: { parse: [] } });
    }

    // Place (or add to) a hit: !hit @player <bounty>
    const idArg = ctx.args.find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a));
    const amtArg = ctx.args.find((a) => a !== idArg && money(a) != null);
    if (!idArg) return ctx.fail(`Who's the target? \`${P}hit @player <bounty>\`.`);
    const target = await ctx.resolveUser(idArg);
    if (!target) return ctx.fail("Couldn't find that player.");
    if (target.bot || target.id === user.id) return ctx.fail('Pick another (human) player.');
    const bounty = money(amtArg);
    if (bounty == null) return ctx.fail(`How much is the bounty? \`${P}hit @player <amount>\` (min ${fmtUsd(HIT.minBounty)}).`);
    if (bounty < HIT.minBounty) return ctx.fail(`The minimum bounty is ${fmtUsd(HIT.minBounty)}.`);
    if (bounty > HIT.maxBounty) return ctx.fail(`The maximum bounty is ${fmtUsd(HIT.maxBounty)}.`);
    if (spendableUsd(store, market, user.id) < bounty - 0.005) return ctx.fail(`You can't cover a ${fmtUsd(bounty)} bounty (wallet + vault).`);

    const taken = charge(store, market, user.id, bounty);
    if (!taken) return ctx.fail("Couldn't take the bounty.");
    const h = board(store)[target.id] ??= { bounty: 0, placers: [], createdAt: Date.now() };
    h.placers.push({ uid: user.id, usd: bounty, taken });
    h.bounty = Math.round((h.bounty + bounty) * 100) / 100;
    store.dirty = true;

    return ctx.reply({ embeds: [makeEmbed({ user, title: '🔪 Contract placed', color: COLORS.lose, description: [
      `A **${fmtUsd(bounty)}** price is on ${target}'s head.${h.placers.length > 1 ? ` Total bounty now **${fmtUsd(h.bounty)}**.` : ''}`,
      `They won't be told. An Assassin collects it by calling them and getting a deposit.`,
      `-# \`${P}hit cancel @player\` to pull your bounty back.`,
    ].join('\n') })], allowedMentions: { parse: [] } });
  },
};
