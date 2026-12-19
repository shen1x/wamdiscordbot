// !gift: buy something for another player, paid from your wallet.
//   !gift @user username <name>                  give away a username you own (free)
//   !gift @user rat <5|4|3|2|1|silent>            a rat miner tier, or Silent Rat
//   !gift @user antivirus <avast|...|aid>         an antivirus
// You confirm first, then the bot posts a Telegram-style gift card pinging them and DMs them the same card.

import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { PREFIX as P, OWNER_IDS } from './config.js';
import { COLORS, makeEmbed, fmtUsd, safeHandler, badgeFor } from './util.js';
import { TIERS, SILENT_COST, SILENT_TIER, ANTIVIRUS, giftTier, giftSilent, giftAv, avProblem, ratsReleased } from './rat.js';
import { USERNAMES, claimPrice, clean as cleanName, giftNameProblem, giftName, walletUsd, ownsName, giveOwnedNameProblem, giveOwnedName, nameValue , spendableUsd } from './usernames.js';
import { renderGift } from './giftchart.js';
import { findCat, isListed, giveCat, buyCat, catLine, tierOfModel, short as catShort } from './cats.js';
import { catNo, parseCatNo } from './catchart.js';
import { kindName } from './ribits.js';
import { createGift, closedGift } from './giftopen.js';

const CONFIRM_MS = 30_000;
const short = (usd) => (usd >= 1e6 ? `$${+(usd / 1e6).toFixed(1)}M` : usd >= 1e3 ? `$${+(usd / 1e3).toFixed(1)}K` : `$${usd}`);
const every = (ms) => (ms === 60_000 ? 'every minute' : `every ${ms / 60_000} minutes`);
const hours = (ms) => `${Math.round(ms / 3_600_000)}h`;

/** Works out what's being gifted. Returns { item } or { error }. */
function parseItem(kindArg, valueArg) {
  const kind = kindArg?.toLowerCase();
  const value = valueArg?.toLowerCase();
  if (['username', 'name', 'user', 'un'].includes(kind)) {
    const name = cleanName(valueArg);
    if (!name) return { error: `Which username? \`${P}gift @user username <name>\`` };
    return { item: {
      kind: 'username', name, cost: claimPrice(name),
      title: `@${name}`, subtitle: 'A unique username, now yours.',
      use: `It's yours now. See your names with \`${P}username\`.`,
    } };
  }
  if (['rat', 'miner', 'tier'].includes(kind)) {
    if (value === 'silent' || value === 's') {
      return { item: {
        kind: 'silent', cost: SILENT_COST,
        title: 'Silent Rat', subtitle: `Plant miners without DMing the victim. ${short(SILENT_TIER.min)}-${short(SILENT_TIER.max)} ${every(SILENT_TIER.everyMs)}.`,
        use: `${ratsReleased() ? 'Lasts 14 days (adds 14 days if they already have it). ' : ''}Use it with \`${P}silent rat @user\`. Up to 15 silent miners at once.`,
      } };
    }
    const t = Number(String(value ?? '').replace(/^t(ier)?/, ''));
    const tier = TIERS[t];
    if (!tier) return { error: `Pick a rat tier: \`5\`, \`4\`, \`3\`, \`2\`, \`1\` or \`silent\`. Example: \`${P}gift @user rat 3\`` };
    const rent = tier.rentMs ? ` (${Math.round(tier.rentMs / 86_400_000)}-day rental)` : '';
    return { item: {
      kind: 'tier', t, cost: tier.cost,
      title: `Tier ${t} Miner`, subtitle: `Rat miner: ${short(tier.min)}-${short(tier.max)} ${every(tier.everyMs)}${rent}.`,
      use: `Plant it with \`${P}rat @user\`. See your miners with \`${P}rat\`.`,
    } };
  }
  if (['cat', 'cats', 'scaredcat', 'scared', 'kitty'].includes(kind)) {
    const number = parseCatNo(valueArg);
    if (!number) return { error: `Which cat? \`${P}gift @user cat <number>\` (the # on the card, e.g. \`${P}gift @user cat 1264\`).` };
    return { item: { kind: 'cat', number, title: `Scared Cat #${catNo(number)}` } };
  }
  if (['antivirus', 'av', 'malware'].includes(kind)) {
    const idx = ANTIVIRUS.findIndex((a) => a.id === value || a.name.toLowerCase() === value);
    if (idx < 0) return { error: `Pick an antivirus: ${ANTIVIRUS.map((a) => `\`${a.id}\``).join(', ')}. Example: \`${P}gift @user antivirus norton\`` };
    const av = ANTIVIRUS[idx];
    return { item: {
      kind: 'av', idx, cost: av.cost,
      title: `${av.name} Antivirus`,
      subtitle: av.id === 'aid' ? `Counters Silent Rat. ${hours(av.protectMs)} of protection after removing miners.` : `${hours(av.protectMs)} of protection after removing miners.`,
      use: `${av.rentMs ? `Lasts ${av.rentMs / 86_400_000} days (adds ${av.rentMs / 86_400_000} days if they already have it). ` : ''}Remove miners and get protected with \`${P}malware\`.`,
    } };
  }
  return { error: null };
}

/** Why this gift can't happen (checked before charging), or null. */
function preflight(store, market, payer, uid, it) {
  if (giftsOff(store, uid)) return 'This person is not accepting gifts.';
  if (it.kind === 'cat') {
    const c = findCat(store, it.number);
    if (!c) return `There's no Scared Cat, Ribit or Doll #${catNo(it.number)}.`;
    it.title = `${kindName(c)} #${catNo(c.number)}`;
    if (it.owned) return c.owner === payer ? null : `You don't own ${it.title} anymore.`;
    if (!isListed(store, it.number)) return c.owner === uid ? `They already own ${it.title}.` : `${it.title} belongs to <@${c.owner}>, so it can't be bought.`;
    if (spendableUsd(store, market, payer) < c.price - 0.005) return `**${it.title}** costs **${fmtUsd(c.price)}** and you have ${fmtUsd(spendableUsd(store, market, payer))} (wallet + vault).`;
    return null;
  }
  if (it.kind === 'username' && it.owned) return giveOwnedNameProblem(store, payer, uid, it.name);
  if (it.kind === 'username') return giftNameProblem(store, market, payer, uid, it.name);
  if (spendableUsd(store, market, payer) < it.cost - 0.005) return `**${it.title}** costs **${fmtUsd(it.cost)}** and you have ${fmtUsd(spendableUsd(store, market, payer))} (wallet + vault).`;
  if (it.kind === 'tier') {
    const perm = store.data.ratTiers?.[uid]?.perm;
    if (!TIERS[it.t].rentMs && perm && perm <= it.t) return `They already own Tier ${it.t}${perm < it.t ? ' or better' : ''}.`;
  }
  if (it.kind === 'av') {
    const no = avProblem(store, uid, it.idx, 'They');
    if (no) return no;
  }
  return null;
}

function give(store, market, payer, uid, it) {
  if (it.kind === 'cat') return (it.owned ? giveCat(store, payer, uid, it.number) : buyCat(store, market, payer, it.number, uid)).error ?? null;
  if (it.kind === 'username' && it.owned) return giveOwnedName(store, payer, uid, it.name);
  if (it.kind === 'username') return giftName(store, market, payer, uid, it.name);
  if (it.kind === 'silent') return giftSilent(store, market, payer, uid);
  if (it.kind === 'tier') return giftTier(store, market, payer, uid, it.t);
  if (it.kind === 'av') return giftAv(store, market, payer, uid, it.idx);
  return 'Unknown gift.';
}

function menuEmbed(user) {
  return makeEmbed({
    user, title: '🎁 Gifts', color: COLORS.info,
    description: [
      'Buy something for another player, paid from your wallet.',
      '',
      `\`${P}gift @user cat <number>\` · a Scared Cat: free if it's yours, or buy one listed in \`${P}shop\` for them`,
      `\`${P}gift @user rat <5|4|3|2|1>\` · a rat miner tier · ${Object.entries(TIERS).sort((a, b) => b[0] - a[0]).map(([t, x]) => `T${t} ${short(x.cost)}`).join(' · ')}`,
      `\`${P}gift @user rat silent\` · Silent Rat${ratsReleased() ? ' (14 days)' : ''} · **${short(SILENT_COST)}**`,
      `\`${P}gift @user antivirus <name>\` · ${ANTIVIRUS.map((a) => `${a.name} ${short(a.cost)}${a.rentMs ? `/${a.rentMs / 86_400_000}d` : ''}`).join(' · ')}`,
      '',
      'You confirm before paying. They get pinged with a gift card and a DM.',
    ].join('\n'),
  });
}

/** True if `uid` turned gifts off with !gifts off. */
export const giftsOff = (store, uid) => !!(store.peek?.(uid)?.giftsOff ?? store.data.users?.[uid]?.giftsOff);

export const giftsToggleCommand = {
  name: 'gifts', aliases: [], category: 'wallet',
  usage: 'gifts <off|on>', description: 'Turn gifts to you on or off',
  details: `\`${P}gifts off\` stops other players sending you gifts (cats, usernames, rat miners, antivirus). \`${P}gifts on\` allows them again. \`${P}gifts\` on its own shows your setting.`,
  async run(ctx) {
    const { store, user } = ctx;
    const arg = (ctx.args[0] ?? '').toLowerCase();
    const on = ['on', 'enable', 'yes', 'allow'].includes(arg);
    const off = ['off', 'disable', 'no', 'block'].includes(arg);
    if (!on && !off) {
      const isOff = giftsOff(store, user.id);
      return ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.info, title: '🎁 Gifts', description: `Gifts to you are **${isOff ? 'off' : 'on'}**.\n\`${P}gifts ${isOff ? 'on' : 'off'}\` to turn them ${isOff ? 'on' : 'off'}.` })] });
    }
    const u = store.user(user.id);
    if (off) u.giftsOff = true; else delete u.giftsOff;
    store.dirty = true;
    return ctx.reply({ embeds: [makeEmbed({ user, color: off ? COLORS.lose : COLORS.win, title: off ? '🎁 Gifts off' : '🎁 Gifts on', description: off ? `Nobody can send you gifts now.\n\`${P}gifts on\` to allow them again.` : 'You are now accepting gifts again.' })] });
  },
};

export const giftCommand = {
  name: 'gift', aliases: ['present'], category: 'wallet',
  usage: 'gift <@user> <username|rat|antivirus|cat> <item>',
  description: 'Gift a player a Scared Cat, username, rat miner or antivirus',
  async run(ctx) {
    const { store, market, user } = ctx;
    const userArg = ctx.args.find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a));
    const rest = ctx.args.filter((a) => a !== userArg);
    if (!userArg || !rest.length) return ctx.reply({ embeds: [menuEmbed(user)] });
    const target = await ctx.resolveUser(userArg);
    if (!target) return ctx.fail("I couldn't find that user.");
    if (target.bot || target.id === user.id) return ctx.fail('Pick another (human) player to gift.');
    // Owner-only: !gift @user <link> [label] — DM them a wrapped gift that reveals the link when opened.
    const link = rest.find((a) => /^https?:\/\/\S+$/i.test(a));
    if (link && OWNER_IDS.has(user.id)) {
      const title = rest.filter((a) => a !== link).join(' ').trim();
      const from = user.globalName ?? user.username;
      const toName = target.globalName ?? target.username;
      const gid = createGift(store, {
        from: { id: user.id, name: from }, to: { id: target.id, name: toName },
        kind: 'link', title: title || null, link,
      });
      const fromB = badgeFor(user.id);
      const closed = closedGift(gid, 'd', "**You've been gifted a subscription!**", { link: true });
      let sent = false;
      for (let k = 0; k < 3 && !sent; k++) {
        try { await target.send(closed); sent = true; } catch (e) { if (e?.code === 50007) break; await new Promise((r) => setTimeout(r, 1500)); }
      }
      return ctx.reply({
        embeds: [makeEmbed({ user, color: sent ? COLORS.win : COLORS.lose, title: sent ? '🎁 Gift sent' : "Couldn't DM them",
          description: sent ? `DM'd ${target} a gift${title ? ` (**${title}**)` : ''}. They'll get the link when they open it. 🔗` : `${target} has their DMs closed, so I couldn't send it.` })],
        allowedMentions: { parse: [] },
      });
    }
    if (giftsOff(store, target.id)) return ctx.fail('This person is not accepting gifts.');
    // "!gift @user <name>" with a username you own works too.
    const owned0 = rest.length === 1 && ownsName(store, user.id, cleanName(rest[0]));
    const { item, error } = owned0 ? parseItem('username', rest[0]) : parseItem(rest[0], rest.slice(1).join(' '));
    if (!item) return error ? ctx.fail(error) : ctx.reply({ embeds: [menuEmbed(user)] });
    // A username you already own is handed over for free (no new claim, nothing charged).
    // An unowned name can be bought for someone only through !username gift (ctx.buyNameForThem).
    if (item.kind === 'username' && !ownsName(store, user.id, item.name) && !ctx.buyNameForThem) {
      return ctx.fail(`You don't own **${item.name}**. To buy an unclaimed name for someone, use \`${P}username gift @user ${item.name}\`.`);
    }
    if (item.kind === 'username' && !ownsName(store, user.id, item.name)) {
      item.subtitle = `A unique ${item.name.length}-letter username, bought for you.`;
      item.use = `It's yours now. See your names with \`${P}username\`.`;
    } else if (item.kind === 'username') {
      item.owned = true;
      item.cost = nameValue(store, item.name);
      item.free = true;
      item.subtitle = 'A unique username, passed on to you.';
    }
    // A cat you own is given for free; a cat listed in !shop is bought for them.
    if (item.kind === 'cat') {
      const c = findCat(store, item.number);
      if (!c) return ctx.fail(`There's no Scared Cat, Ribit or Doll #${catNo(item.number)}. Check the number on the card (\`${P}inv\` or \`${P}shop\`).`);
      item.title = `${kindName(c)} #${catNo(c.number)}`;
      item.owned = !isListed(store, item.number) && c.owner === user.id;
      item.free = item.owned;
      item.cost = item.owned ? (c.paidUsd ?? c.price) : c.price;
      item.subtitle = catLine(c);
      item.use = `See it in your inventory with \`${P}inv\`.`;
    }
    const problem = preflight(store, market, user.id, target.id, item);
    if (problem) return ctx.fail(problem);

    // Confirm first.
    const msg = await ctx.reply({
      embeds: [makeEmbed({ user, title: item.free ? `⚠️ Confirm ${item.kind === 'cat' ? 'cat' : 'username'} gift` : '🎁 Send a gift?', color: item.free ? COLORS.push : COLORS.info, description: item.free ? `Are you sure you want to give your ${item.kind === 'cat' ? 'cat' : 'username'} **${item.title}** to ${target}?\n\n**This can't be undone.** It will stop being yours and you won't get anything back.\nPress **Confirm** within 30 seconds, or **Cancel**.` : `Gift **${item.title}** to ${target} for **${fmtUsd(item.cost)}**?\n${item.subtitle}` })],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('gift_yes').setLabel(item.free ? `Confirm · give ${item.title}` : `Send gift · ${short(item.cost)}`).setStyle(item.free ? ButtonStyle.Danger : ButtonStyle.Success),
        new ButtonBuilder().setCustomId('gift_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      )],
      allowedMentions: { parse: [] },
    });
    const collector = msg.createMessageComponentCollector({ time: CONFIRM_MS });
    let done = false;
    collector.on('collect', safeHandler('gift', async (i) => {
      if (i.user.id !== user.id) return i.reply({ content: 'Only the person sending the gift can use these buttons.', flags: MessageFlags.Ephemeral });
      if (done) return i.deferUpdate();
      done = true;
      collector.stop('done');
      if (i.customId === 'gift_no') return i.update({ embeds: [makeEmbed({ user, title: 'Gift cancelled', color: COLORS.push, description: 'Nothing was charged.' })], components: [] });
      const err = preflight(store, market, user.id, target.id, item) ?? give(store, market, user.id, target.id, item);
      if (err) return i.update({ embeds: [makeEmbed({ user, title: "Couldn't send the gift", color: COLORS.lose, description: err })], components: [] });

      const from = user.globalName ?? user.username;
      const toName = target.globalName ?? target.username;
      const cat = item.kind === 'cat' ? findCat(store, item.number) : null;
      // Save what's inside; the post and the DM show a closed gift with an Open button.
      const gid = createGift(store, {
        from: { id: user.id, name: from }, to: { id: target.id, name: toName },
        kind: item.kind, title: item.title, cost: item.cost, subtitle: item.subtitle, use: item.use,
        cat: cat ? { number: cat.number, model: cat.model, backdrop: cat.backdrop, symbol: cat.symbol, price: cat.price } : null,
        tier: cat ? tierOfModel(cat.model) : null, guildId: msg.guildId, channelId: msg.channelId, messageId: msg.id,
      });
      const fromB = badgeFor(user.id); // verified badge
      const closed = closedGift(gid, 'c', `🎁 **${from}**${fromB} sent ${target} a gift!\n${target}, press **Open** to see what it is.`);
      await i.update({ content: `${target}`, ...closed, attachments: [], allowedMentions: { users: [target.id] } });

      // DM the person who got the gift (tries 3 times). If their DMs are closed, say so under the post.
      const dm = () => target.send(closedGift(gid, 'd', `🎁 **${from}**${fromB} sent you a gift!\nPress **Open** to see what it is.`));
      let sent = false;
      for (let k = 0; k < 3 && !sent; k++) {
        try { await dm(); sent = true; } catch (e) {
          if (e?.code === 50007) break; // DMs closed: retrying won't help
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      if (!sent) {
        console.warn(`[gift] couldn't DM ${target.username ?? target.id} about their gift`);
        await msg.edit({ embeds: [closed.embeds[0].setFooter({ text: "Couldn't DM them about it (their DMs are closed)." })] }).catch(() => {});
      }
    }));
    collector.on('end', (_, reason) => {
      if (reason !== 'done' && !done) msg.edit({ embeds: [makeEmbed({ user, title: 'Gift expired', color: COLORS.push, description: 'Nothing was charged.' })], components: [] }).catch(() => {});
    });
  },
};
