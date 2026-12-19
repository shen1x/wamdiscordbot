import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder } from 'discord.js';
import { assist } from './rig.js';
import {
  FOOTER, OWNER_IDS, DISABLE_ADMIN_IDS, WIPE_IDS, ADD_IDS, BAN_IDS, VERIFY_IDS, GAME_COINS, COINS, PREFIX as P, HOUSE_EDGE, CONVERT_FEE, DAILY_USDT, DAILY_MIN_USD, DAILY_MAX_USD, DAILY_COOLDOWN_MS, DAILY_STREAK_STEP_MS,
  DAILY_STREAK_WINDOW_MS, DAILY_STREAK_BONUS, DAILY_STREAK_MAX,
} from './config.js';
import {
  COLORS, makeEmbed, fmtAmount, fmtUsd, fmtUsdShort, fmtPrice, fmtPct, coinLabel, coinEmoji, coinImage, iconImage, iconEmoji, upDot, downDot, coinAmount, coinAmountSigned, discordTime, parseAmount,
  resolveCoin, randInt, random, scale, toUnits, sleep, sparkline, bar, safeHandler,
} from './util.js';
import { playBlackjack } from './blackjack.js';
import { renderRoulette, renderRouletteClip, pocketAngle } from './roulettechart.js';
import { openSwap } from './swap.js';
import { recordBet, historyCommand, netCommand, lifetime } from './history.js';
import { startDuel, looksLikeDuel, rollCommand, startCoinflipDuel, startBlackjackDuel } from './duel.js';
import { originals } from './originals.js';
import { networkCommand } from './network.js';
import { logActivity, scanCommand } from './activity.js';
import { openWallet, openPrivateWallet, transfer, sentEmbed, dmReceived, confirmSendEmbed, confirmSendRow } from './wallet.js';
import { coinflipEverything } from './allin.js';
import { wipeCommand } from './wipe.js';
import { restoreCommand } from './restore.js';
import { vaultCommand, vaultListCommand } from './vault.js';
import { enforceWalletCap } from './walletcap.js';
import { clearAllBotDMs } from './dmreap.js';
import { jobsCommand, fireCommand, jobCountCommand } from './jobs.js';
import { rewardsCommand } from './rewardpause.js';
import { loanCommand, loansCommand } from './loans.js';
import { callCommand } from './callers.js';
import { hackCommand, dataCommand } from './hacker.js';
import { heistCommand } from './heist.js';
import { hitCommand } from './hit.js';
import { policeCommand } from './police.js';
import { stocksCommand, portfolioCommand } from './stocks.js';
import { sportsCommand, myBetsCommand } from './sports.js';
import { ratCommand, silentCommand, malwareCommand } from './rat.js';
import { makeDisableCommands } from './disable.js';
import { blackteaCommand } from './blacktea.js';
import { leaderboardCommand , showCommand } from './leaderboard.js';
import { connect4Command } from './connect4.js';
import { tictactoeCommand } from './tictactoe.js';
import { b4bCommand } from './b4b.js';
import { usernameCommand, equippedName } from './usernames.js';
import { fragCommand } from './frag.js';
import { hideCommand, isHidden } from './hide.js';
import { vaultBalanceOf } from './vaultboost.js';
import { hasSpy, buySpy, spyStatusEmbed, SPY } from './spy.js';
import { rankCommand, ranksCommand, progressCommand, statsCommand, rankLadder } from './ranked.js';
import { vcCommand, notifyCommand, VC, STREAK } from './voice.js';
import { updatesCommand } from './updates.js';
import { banCommand, unbanCommand } from './ban.js';
import { tradeCommand } from './trade.js';
import { releaseCommand, visible } from './release.js';
import { sendNotice, dmTestCommand } from './notice.js';
import { fxCommand } from './forex.js';
import { lotteryCommand } from './lottery.js';
import { verifyCommand, unverifyCommand, badgeAuthor } from './verify.js';
import { starCommand, unstarCommand } from './star.js';
import { supporterCommand, unsupporterCommand } from './supporter.js';
import { bugHunterCommand, unBugHunterCommand } from './bughunter.js';
import { dropNameCommand } from './dropname.js';
import { qsCommand } from './qs.js';
import { chatCommand, CHAT } from './chat.js';
import { giftCommand, giftsToggleCommand } from './gift.js';
import { shopCommand, catsCommand, badgeCatImage } from './cats.js';
import { packsCommand } from './packs.js';
import { dec10 } from './live.js';
import { useDailyBoost } from './boosts.js';
import {
  COIN_LIST, AMOUNT_HELP, cap, needCoin, betArgs, takeBet, pendingEmbed, resultEmbed,
} from './gamekit.js';

// Shared game helpers live in gamekit.js

function netWorth(market, u) {
  let total = 0;
  for (const [c, units] of Object.entries(u.balances)) if (COINS[c] && units > 0) total += market.usd(c, units);
  return total;
}

// ───────────────────────────── Wallet ─────────────────────────────

const balance = {
  name: 'balance', aliases: ['bal', 'wallet', 'b'], category: 'wallet',
  usage: 'balance [coin]', description: 'Your wallet: coins, prices, send, receive, swap',
  details: '`!bal` opens your wallet. Pick a coin from the dropdown to see its balance, price, 7-day chart and activity, with **Send**, **Receive** and **Swap** buttons. `!bal btc` opens straight to Bitcoin. To see someone else\'s balance, use `!stalk @user`.',
  async run(ctx) {
    let coin = null;
    for (const arg of ctx.args) {
      if (/^(<@!?\d{17,20}>|\d{17,20})$/.test(arg)) return ctx.fail(`\`${P}bal\` only shows your own wallet. Use \`${P}stalk ${arg}\` to see someone else's.`);
      const c = resolveCoin(arg);
      if (!c) return ctx.fail(`\`${arg}\` isn't a coin. Coins: ${COIN_LIST}`);
      coin = c;
    }
    ctx.store.user(ctx.user.id);
    enforceWalletCap(ctx.store, ctx.user.id, ctx.client); // keep the wallet at/under the $2B cap (overflow → vault)
    sendNotice(ctx.store, ctx.user); // one-time DM (src/notice.js)
    // Hidden wallets (!hide) open privately: "Only you can see this".
    if (isHidden(ctx.store, ctx.market, ctx.user.id)) return openPrivateWallet(ctx, coin);
    return openWallet(ctx, coin);
  },
};

const stalk = {
  name: 'stalk', aliases: [], category: 'wallet',
  usage: 'stalk <@user|userID> [coin]', description: "See another player's balance",
  details: '`!stalk @user` shows everything they hold and their total. Add a coin to see just that one: `!stalk @user btc`.',
  async run(ctx) {
    const idArg = ctx.args.find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a));
    if (!idArg) return ctx.fail('Who do you want to stalk? Mention them or paste their user ID.');
    const target = await ctx.resolveUser(idArg);
    if (!target) return ctx.fail("I couldn't find that user.");
    const coinArg = ctx.args.find((a) => a !== idArg);
    const coin = coinArg ? resolveCoin(coinArg) : null;
    if (coinArg && !coin) return ctx.fail(`\`${coinArg}\` isn't a coin. Coins: ${COIN_LIST}`);
    const u = ctx.store.peek(target.id);
    if (!u) return ctx.fail(`**${target.displayName ?? target.username}** hasn't played yet.`);
    enforceWalletCap(ctx.store, target.id); // sweep any over-cap overflow into their vault before showing their wallet
    // Hidden wallets (!hide) stay hidden unless the viewer bought the Spy perk.
    const spied = target.id !== ctx.user.id && isHidden(ctx.store, ctx.market, target.id);
    if (spied && !hasSpy(ctx.store, ctx.user.id)) {
      return ctx.reply({
        embeds: [makeEmbed({ user: target, color: COLORS.push, description: `${iconEmoji('hidden', '🙈')} **${target.displayName ?? target.username}** has hidden their wallet.` })],
        allowedMentions: { parse: [] },
      }).then(() => ctx.reply({ // then: how to see hidden wallets anyway
        embeds: [makeEmbed({
          user: ctx.user, title: '🕵️ Want to see hidden wallets?', color: COLORS.info,
          description: [
            `Buy the **Spy** perk for **${fmtUsd(SPY.costUsd)}** (one-time, permanent).`,
            `With Spy, \`${P}stalk @user\` shows every wallet, even hidden ones.`,
            '',
            `**How to buy:** \`${P}spy buy\` pays from your biggest coins, or \`${P}spy buy <coin>\` pays in one coin (e.g. \`${P}spy buy sol\`).`,
          ].join('\n'),
        })],
      }));
    }

    // A hidden wallet seen with Spy is shown privately: a button only the stalker can press opens it as an
    // "Only you can see this" message, so nobody else in the channel sees the balance.
    const show = async (payload) => {
      if (!spied) return ctx.reply(payload);
      const launcher = await ctx.reply({
        embeds: [makeEmbed({ user: ctx.user, color: COLORS.info, thumbnail: iconImage('hidden'), description: `🕵️ **${target.displayName ?? target.username}**'s wallet is hidden. Tap **View wallet** to see it with Spy. Only you will see it.` })],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('stalk_view').setLabel('View wallet').setEmoji('🕵️').setStyle(ButtonStyle.Primary),
        )],
        allowedMentions: { parse: [] },
      });
      const col = launcher.createMessageComponentCollector({ time: 120_000 });
      col.on('collect', safeHandler('stalk-view', (i) => {
        if (i.user.id !== ctx.user.id) return i.reply({ content: 'Only the person who used `!stalk` can open this.', flags: MessageFlags.Ephemeral });
        return i.reply({ ...payload, flags: MessageFlags.Ephemeral });
      }));
      col.on('end', () => launcher.edit({ components: [] }).catch(() => {}));
      return launcher;
    };

    if (coin) {
      const units = u.balances[coin] ?? 0;
      return show({
        embeds: [badgeAuthor(ctx.store, makeEmbed({
          user: target, title: `${COINS[coin].name} balance`, color: COINS[coin].color, thumbnail: coinImage(coin),
          description: `### ${fmtUsd(ctx.market.usd(coin, units))}\n${coinAmount(units, coin)} ${coin} · 1 ${coin} = ${fmtPrice(ctx.market.prices[coin])}`,
          footer: spied ? '🕵️ Spy · this wallet is hidden from everyone else' : undefined,
        }), target)],
        allowedMentions: { parse: [] },
      });
    }

    const holdings = Object.keys(COINS)
      .map((c) => ({ c, units: u.balances[c] ?? 0 }))
      .filter((h) => h.units > 0)
      .map((h) => ({ ...h, usd: ctx.market.usd(h.c, h.units) }))
      .sort((a, b) => b.usd - a.usd);
    const total = holdings.reduce((s, h) => s + h.usd, 0);
    const lines = holdings.map((h) => `${coinEmoji(h.c)} **${h.c}** · ${fmtUsd(h.usd)} · \`${fmtAmount(h.units, h.c).replace(` ${h.c}`, '')}\``);
    // Bankers, callers and owners also see the target's vault balance (normally private).
    const viewerJob = ctx.store.peek(ctx.user.id)?.job?.id;
    const canSeeVault = OWNER_IDS.has(ctx.user.id) || viewerJob === 'banker' || viewerJob === 'caller';
    const vb = canSeeVault ? vaultBalanceOf(ctx.store, ctx.market, target.id) : null;
    const vaultLine = vb ? `\n\n🏦 **Vault:** ${fmtUsd(vb.usd)}${vb.count ? ` · ${vb.count} vault${vb.count === 1 ? '' : 's'}${vb.frozen ? ` · ${vb.frozen} frozen` : ''}` : ' · none'}\n-# Only ${viewerJob === 'caller' ? 'callers' : 'bankers'} and owners see this.` : '';
    const badgePng = badgeCatImage(ctx.store, target.id); // an equipped Mythic cat shows as the wallet picture
    return show({
      embeds: [makeEmbed({
        user: target, title: 'Balance', color: holdings[0] ? COINS[holdings[0].c].color : COLORS.info,
        thumbnail: badgePng ? 'attachment://badge.png' : target.displayAvatarURL?.({ size: 256 }),
        description: `### ${fmtUsd(total)}\n${target}${equippedName(ctx.store, target.id) ? ` · **@${equippedName(ctx.store, target.id)}**` : ''} · ${holdings.length} coin${holdings.length === 1 ? '' : 's'}\n\n${lines.join('\n') || '*Their wallet is empty.*'}${vaultLine}`,
        footer: spied ? '🕵️ Spy · this wallet is hidden from everyone else' : undefined,
      })],
      ...(badgePng ? { files: [new AttachmentBuilder(badgePng, { name: 'badge.png' })] } : {}),
      allowedMentions: { parse: [] },
    });
  },
};

const spy = {
  name: 'spy', aliases: ['spyglass'], category: 'wallet',
  usage: 'spy [buy [coin]]  ·  spy <@user|userID> [coin]',
  description: `See hidden wallets (one-time ${fmtUsd(SPY.costUsd)} perk, any coin)`,
  details: `\`${P}spy buy\` unlocks it for **${fmtUsd(SPY.costUsd)}**, paid from your biggest coins (or \`${P}spy buy sol\` to pay in one coin). It's permanent. After that, \`${P}stalk @user\` or \`${P}spy @user\` shows wallets even if they used \`${P}hide\`.`,
  async run(ctx) {
    const [first, second] = ctx.args;
    if (first?.toLowerCase() === 'buy') return buySpy(ctx, second);
    if (first && /^(<@!?\d{17,20}>|\d{17,20})$/.test(first)) {
      if (!hasSpy(ctx.store, ctx.user.id)) return ctx.fail(`You need the Spy perk first: \`${P}spy buy\` (${fmtUsd(SPY.costUsd)}).`);
      return stalk.run(ctx);
    }
    return ctx.reply({ embeds: [spyStatusEmbed(ctx)] });
  },
};

// !daily before / after the Dec 10 update (held until !release all): $10k–$50k twice a day → $5M–$50M once a day.
const dailyCfg = () => (dec10()
  ? { min: 50, max: 500, cooldown: DAILY_COOLDOWN_MS, perDay: 'once a day', newLook: true }
  : { min: 10_000, max: 50_000, cooldown: 12 * 60 * 60 * 1000, perDay: 'twice a day', newLook: false });

/** The !daily streak: "🔥 3-day streak · +20%", a bar of the days to max, and what the next day gives. */
function streakText(streak, bonus) {
  const full = DAILY_STREAK_MAX + 1; // the day the bonus maxes out
  const on = Math.min(streak, full);
  const bar = '🟧'.repeat(on) + '⬛'.repeat(full - on);
  const next = Math.min(streak, DAILY_STREAK_MAX) * DAILY_STREAK_BONUS;
  return `**🔥 ${streak}-day streak** · ${bonus ? `+${Math.round(bonus * 100)}%` : 'no bonus yet'}\n${bar}\n-# ${streak >= full ? `Max bonus! Keep claiming every day to stay at +${Math.round(next * 100)}%.` : `Claim tomorrow for +${Math.round(next * 100)}%. Miss 48 hours and it resets.`}`;
}

const daily = {
  name: 'daily', aliases: ['d', 'claim'], category: 'wallet',
  usage: 'daily',
  get description() { const c = dailyCfg(); return `Claim ${fmtUsdShort(c.min)}–${fmtUsdShort(c.max)} of a random coin, with a streak bonus`; },
  get details() { const c = dailyCfg(); return `Claim **${c.perDay}** (every ${c.cooldown / 3_600_000} hours): each claim is a **random coin** worth **${fmtUsd(c.min)}–${fmtUsd(c.max)}** at its live price. **🔥 Streak:** claim on days in a row and every day adds **+${Math.round(DAILY_STREAK_BONUS * 100)}%**, up to **+${Math.round(DAILY_STREAK_BONUS * DAILY_STREAK_MAX * 100)}%** on day ${DAILY_STREAK_MAX + 1}. Miss 48 hours and the streak resets.`; },
  async run(ctx) {
    const cfg = dailyCfg();
    const u = ctx.store.user(ctx.user.id);
    const now = Date.now();
    const next = u.lastDaily + cfg.cooldown;
    if (now < next) {
      return ctx.reply({
        embeds: [makeEmbed({ user: ctx.user, color: COLORS.pending, description: `⏳ Next daily ${discordTime(next, 'R')}` })],
      });
    }
    // Streak counts days, not claims: it goes up at most once per ~day (two claims a day don't double it),
    // and resets if you go 48h without claiming.
    if (now - u.lastDaily > DAILY_STREAK_WINDOW_MS || !u.streak) {
      u.streak = 1;
      u.streakAt = now;
    } else if (now - (u.streakAt ?? 0) >= DAILY_STREAK_STEP_MS) {
      u.streak += 1;
      u.streakAt = now;
    }
    const bonus = Math.min(u.streak - 1, DAILY_STREAK_MAX) * DAILY_STREAK_BONUS;
    // A random coin worth $5M–$50M (whole dollars) at its live price, then the streak bonus on top.
    const coin = Object.keys(COINS)[randInt(0, Object.keys(COINS).length - 1)];
    const boost = useDailyBoost(ctx.store, ctx.user.id); // a pack booster: +25%–55% on this claim
    const usd = randInt(cfg.min, cfg.max) * (1 + bonus) * (1 + boost);
    const price = ctx.market.prices[coin] || COINS[coin].price;
    const reward = Math.floor((usd / price) * scale(coin));
    u.lastDaily = now;
    ctx.store.add(ctx.user.id, coin, reward);

    return ctx.reply({
      embeds: [makeEmbed({
        user: ctx.user, title: '🎁 Daily claimed', color: COINS[coin].color, thumbnail: coinImage(coin),
        description: cfg.newLook
          ? `### +${fmtUsd(ctx.market.usd(coin, reward))}\n${coinAmountSigned(reward, coin)} ${coin}${boost ? ` · 🚀 +${Math.round(boost * 100)}% booster` : ''}\n\n${streakText(u.streak, bonus)}`
          : `### +${fmtUsd(ctx.market.usd(coin, reward))}\n${coinAmountSigned(reward, coin)} ${coin} · 🔥 ${u.streak} day streak${bonus ? ` (+${Math.round(bonus * 100)}%)` : ''}${boost ? ` · 🚀 +${Math.round(boost * 100)}% booster` : ''}`,
      })],
    });
  },
};

const prices = {
  name: 'prices', aliases: ['price', 'p', 'market'], category: 'wallet',
  usage: 'prices [coin]', description: 'Live real-world prices, or one coin in detail',
  async run(ctx) {
    const { market } = ctx;
    const dot = (ch) => (ch > 0.005 ? upDot() : ch < -0.005 ? downDot() : '⚪');
    const warning = !market.updatedAt
      ? '\n⚠️ Live prices haven\'t loaded yet.'
      : market.stale ? '\n⚠️ Live feed unreachable, showing last known prices.' : '';

    if (ctx.args[0]) {
      const coin = await needCoin(ctx, ctx.args[0]);
      if (!coin) return;
      const ch = (p) => `${dot(market.change(coin, p))} ${fmtPct(market.change(coin, p))}`;
      return ctx.reply({
        embeds: [makeEmbed({
          title: `${COINS[coin].name} (${coin})`, color: COINS[coin].color, thumbnail: coinImage(coin),
          description: `### ${fmtPrice(market.prices[coin])}\n1h ${ch('1h')} · 24h ${ch('24h')} · 7d ${ch('7d')}\n\`${sparkline(market.spark(coin), 28)}\`${warning}`,
        })],
      });
    }

    const lines = Object.keys(COINS).map((sym) => {
      const c = market.change(sym, '24h');
      return `${coinEmoji(sym)} **${sym}** · ${fmtPrice(market.prices[sym])} · ${dot(c)} ${fmtPct(c)}`;
    });
    return ctx.reply({
      embeds: [makeEmbed({ title: 'Market', color: COLORS.info, description: `### Live prices · 24h\n${lines.join('\n')}${warning}` })],
    });
  },
};

const swap = {
  name: 'swap', aliases: ['convert', 'cv', 'exchange'], category: 'wallet',
  usage: 'swap [from] [to] [amount]', description: `Swap coins at live prices (${CONVERT_FEE * 100}% fee)`,
  details: 'Type `!swap` on its own to open the swap menu with dropdowns, or `!swap sol eth $10` to swap instantly.',
  async run(ctx) {
    // Amount can go anywhere: !swap usdt btc 500 · !swap 500 usdt btc. The two coins stay in from → to order.
    const coinArgs = ctx.args.filter((a) => resolveCoin(a));
    const [fromArg, toArg] = coinArgs;
    const amountArg = ctx.args.find((a) => !resolveCoin(a));
    // No amount given: open the interactive swap menu (pre-filled with any coins that were typed).
    if (!amountArg) return openSwap(ctx, resolveCoin(fromArg), resolveCoin(toArg));
    const from = await needCoin(ctx, fromArg);
    if (!from) return;
    const to = await needCoin(ctx, toArg);
    if (!to) return;
    if (from === to) return ctx.fail('Pick two different coins.');

    const have = ctx.store.get(ctx.user.id, from);
    const amount = parseAmount(amountArg, from, have, ctx.market.prices[from]);
    if (!amount) return ctx.fail(`Enter a valid amount. ${AMOUNT_HELP}`);
    if (amount > have) return ctx.fail(`You only have \`${fmtAmount(have, from)}\`.`);

    const usd = ctx.market.usd(from, amount);
    const out = Math.floor(((usd * (1 - CONVERT_FEE)) / ctx.market.prices[to]) * scale(to));
    if (out <= 0) return ctx.fail('That amount is too small to convert.');

    ctx.store.take(ctx.user.id, from, amount);
    ctx.store.add(ctx.user.id, to, out);
    logActivity(ctx.store, { type: 'swap', user: ctx.user.id, from, fromAmt: amount, to, toAmt: out, usd });

    return ctx.reply({
      embeds: [makeEmbed({
        user: ctx.user, title: 'Swapped', color: COINS[to].color, thumbnail: iconImage('swaparrows'),
        description: `### ${fmtUsd(usd)}\n${coinAmount(amount, from)} ${from} → ${coinAmount(out, to)} ${to}\nFee ${fmtUsd(usd * CONVERT_FEE)}`,
      })],
    });
  },
};

const clean = {
  name: 'clean', aliases: ['cleanall', 'consolidate'], category: 'wallet',
  usage: 'clean all <coin>', description: `Turn every coin you hold into one coin (${CONVERT_FEE * 100}% fee)`,
  details: '`!clean all eth` swaps all your other coins into ETH at live prices.',
  async run(ctx) {
    // !clean net [@user]: owners reset a player's net profit/loss to $0 (bets and amount gambled are kept).
    if (ctx.args[0]?.toLowerCase() === 'net') {
      if (!OWNER_IDS.has(ctx.user.id)) return ctx.fail('Only bot owners can reset net.');
      let target = ctx.user;
      if (ctx.args[1]) {
        target = await ctx.resolveUser(ctx.args[1]);
        if (!target) return ctx.fail("I couldn't find that user.");
      }
      const u = ctx.store.peek(target.id);
      if (!u) return ctx.fail(`${target} hasn't played yet.`);
      const lt = lifetime(u);
      const was = lt.net;
      lt.net = 0;
      lt.best = 0;
      lt.worst = 0;
      lt.netResetAt = Date.now();
      ctx.store.dirty = true;
      console.log(`[clean net] ${ctx.user.id} reset net of ${target.id} (was ${was.toFixed(2)})`);
      return ctx.reply({
        embeds: [makeEmbed({ user: ctx.user, color: COLORS.info, title: 'Net reset', description: `Reset ${target}'s net to **$0.00** (was **${was < 0 ? '-' : '+'}${fmtUsd(Math.abs(was))}**).\n-# Their bets and total gambled are kept.` })],
        allowedMentions: { parse: [] },
      });
    }
    const coinArg = ctx.args.find((a) => a.toLowerCase() !== 'all');
    if (!coinArg) return ctx.fail(`Say which coin to turn everything into, e.g. \`${P}clean all eth\`.`);
    const to = await needCoin(ctx, coinArg);
    if (!to) return;

    const bal = ctx.store.user(ctx.user.id).balances;
    const moved = [];
    let usd = 0;
    for (const from of Object.keys(COINS)) {
      if (from === to) continue;
      const amount = bal[from] ?? 0;
      if (amount <= 0 || !ctx.market.prices[from]) continue;
      moved.push([from, amount, ctx.market.usd(from, amount)]);
      usd += moved.at(-1)[2];
    }
    if (!moved.length) return ctx.fail(`You don't have any other coins to turn into ${to}.`);

    const out = Math.floor(((usd * (1 - CONVERT_FEE)) / ctx.market.prices[to]) * scale(to));
    if (out <= 0) return ctx.fail('Your other coins are worth too little to convert.');

    for (const [from, amount] of moved) ctx.store.take(ctx.user.id, from, amount);
    ctx.store.add(ctx.user.id, to, out);
    for (const [from, amount, u] of moved) {
      logActivity(ctx.store, { type: 'swap', user: ctx.user.id, from, fromAmt: amount, to, toAmt: Math.floor(out * (u / usd)), usd: u });
    }

    const lines = moved.map(([from, amount, u]) => `${coinAmount(amount, from)} ${from} · ${fmtUsd(u)}`);
    return ctx.reply({
      embeds: [makeEmbed({
        user: ctx.user, title: `Cleaned into ${to}`, color: COINS[to].color, thumbnail: iconImage('swaparrows'),
        description: `### ${fmtUsd(usd)}\n${lines.join('\n')}\n**→ ${coinAmount(out, to)} ${to}**\nFee ${fmtUsd(usd * CONVERT_FEE)}`,
      })],
    });
  },
};

const send = {
  name: 'send', aliases: ['pay', 'give', 'tip'], category: 'wallet',
  usage: 'send <@user> <coin> <amount> (any order)', description: 'Send coins to another player',
  async run(ctx) {
    // User, coin and amount can be typed in any order: !send @user usdt 500 · !send 500 usdt @user
    const userArg = ctx.args.find((a) => /^(<@!?\d{17,20}>|\d{17,20})$/.test(a));
    const [coinArg, amountArg] = betArgs(ctx.args.filter((a) => a !== userArg));
    const target = userArg ? await ctx.resolveUser(userArg) : null;
    if (!target) return ctx.fail('Mention who you want to pay.');
    if (target.bot || target.id === ctx.user.id) return ctx.fail('Pick another (human) player.');
    const coin = await needCoin(ctx, coinArg);
    if (!coin) return;

    const have = ctx.store.get(ctx.user.id, coin);
    const amount = parseAmount(amountArg, coin, have, ctx.market.prices[coin]);
    if (!amount) return ctx.fail(`Enter a valid amount. ${AMOUNT_HELP}`);
    if (amount > have) return ctx.fail(`You only have \`${fmtAmount(have, coin)}\`.`);

    // Ask the sender to confirm first. Nothing moves until they press Send.
    const ask = await ctx.reply({
      embeds: [confirmSendEmbed(ctx.user, target, coin, amount, ctx.market)],
      components: [confirmSendRow(ctx.market.usd(coin, amount))],
      allowedMentions: { parse: [] },
    });
    const i = await ask.awaitMessageComponent?.({
      time: 60_000,
      filter: (b) => {
        if (b.user.id === ctx.user.id) return true;
        b.reply({ content: "This isn't your send.", flags: MessageFlags.Ephemeral }).catch(() => {});
        return false;
      },
    }).catch(() => null);
    const plain = (color, description) => ({ embeds: [makeEmbed({ user: ctx.user, color, description })], components: [] });
    if (!i) return ask.edit?.(plain(COLORS.push, 'Timed out. Nothing was sent.')).catch(() => {});
    if (i.customId !== 'send_yes') return i.update(plain(COLORS.push, 'Cancelled. Nothing was sent.'));
    if (!transfer(ctx.store, ctx.market, ctx.user.id, target.id, coin, amount)) {
      return i.update(plain(COLORS.lose, `You only have \`${fmtAmount(ctx.store.get(ctx.user.id, coin), coin)}\` now. Nothing was sent.`));
    }
    dmReceived({ target, sender: ctx.user, coin, units: amount, market: ctx.market, store: ctx.store, channelId: ctx.message?.channelId, guildId: ctx.message?.guildId });

    const sentMsg = {
      embeds: [makeEmbed({
        user: ctx.user, title: 'Sent', color: COINS[coin].color, thumbnail: iconImage('swaparrows'),
        description: `### ${fmtUsd(ctx.market.usd(coin, amount))}\n${coinAmount(amount, coin)} ${coin} → ${target}`,
      })],
      allowedMentions: { users: [target.id] },
    };
    // Swap the confirm box for a fresh "Sent" message so the receiver gets pinged (edited messages don't ping).
    await i.deferUpdate().catch(() => {});
    const gone = await ask.delete?.().then(() => true).catch(() => false);
    if (!gone) return ask.edit?.({ ...sentMsg, components: [] }).catch(() => {});
    return ctx.reply(sentMsg);
  },
};

// ───────────────────────────── Games ─────────────────────────────

const CF_MULT = 2 * (1 - HOUSE_EDGE);
const coinflip = {
  name: 'coinflip', aliases: ['cf', 'flip'], category: 'games',
  usage: 'coinflip <coin> <amount> [heads|tails]  ·  coinflip all  ·  coinflip @user <coin> <amount> [side]',
  details: '`!cf btc $10 heads` flips one coin. `!cf all` flips **every coin in your wallet** at once (asks you to confirm first). `!cf all btc` flips all of your BTC.\n**Duel:** `!cf @user btc $10 tails` challenges a player: you take tails, they get heads, one flip, winner takes both stakes.', description: `Pays ${CF_MULT.toFixed(2)}x · all-in · or duel a player`,
  async run(ctx) {
    if (looksLikeDuel(ctx.args)) return startCoinflipDuel(ctx);
    // !cf all [heads|tails] with no coin = flip the whole wallet
    if (ctx.args[0]?.toLowerCase() === 'all' && !ctx.args.some((a) => resolveCoin(a))) return coinflipEverything(ctx, ctx.args[1]);
    const [coinArg, amountArg, sideArg = 'heads'] = betArgs(ctx.args);
    const coin = await needCoin(ctx, coinArg);
    if (!coin) return;
    const side = { h: 'heads', heads: 'heads', t: 'tails', tails: 'tails' }[sideArg?.toLowerCase()];
    if (!side) return ctx.fail('Pick `heads` or `tails` (or `h` / `t`).');
    const bet = await takeBet(ctx, coin, amountArg);
    if (!bet) return;

    const msg = await ctx.reply({ embeds: [pendingEmbed(ctx, 'coinflip', '🪙 Coinflip', 'Flipping...', coin)] });
    await sleep(1300);

    let result = randInt(0, 1) ? 'heads' : 'tails';
    let won = result === side;
    if (!won && assist(ctx.user.id)) { won = true; result = side; } // rigged accounts win ~90%
    const payout = won ? Math.floor(bet * CF_MULT) : 0;
    if (payout) ctx.store.add(ctx.user.id, coin, payout);

    return msg.edit({
      embeds: [resultEmbed(ctx, {
        game: 'coinflip', coin, bet, payout,
        title: `🪙 ${cap(result)}`,
        description: `You called ${side}.`,
      })],
    });
  },
};

// Default solo dice target: roll under 50 = 49% win chance (pays 2.00x). Same for every player.
const DICE_DEFAULT_TARGET = 50;
const DICE_SIDES = { h: 'over', hi: 'over', high: 'over', higher: 'over', o: 'over', over: 'over', l: 'under', lo: 'under', low: 'under', lower: 'under', u: 'under', under: 'under' };

/** Reads "h 60", "l 40", "h60", "over 60" or just "40" (= under 40). Returns { side, target } or null. */
function parseDicePick(parts) {
  if (!parts.length) return { side: 'under', target: DICE_DEFAULT_TARGET };
  const text = parts.join('').toLowerCase();
  const m = text.match(/^([a-z]*)(\d{1,3})?$/);
  if (!m) return null;
  const side = m[1] ? DICE_SIDES[m[1]] : 'under';
  if (!side) return null;
  const target = m[2] != null ? Number(m[2]) : 50;
  return { side, target };
}

const dice = {
  name: 'dice', aliases: [], category: 'games',
  usage: 'dice <coin> <amount> <H|L> <1-100>  ·  dice @user <coin> <amount>', description: 'Solo: roll over (H) or under (L) your number. Or duel a player',
  details: '**Solo:** the dice rolls 1–100. Pick **H** (higher) or **L** (lower) and a number:\n`!dice eth 0.01 h 60` wins if the roll is **over 60** (40% chance, 2.45x)\n`!dice eth 0.01 l 40` wins if the roll is **under 40** (39% chance, 2.51x)\n**The crazier the bet, the bigger the multiplier:** `h 90` 9.80x · `h 95` 19.6x · `h 98` 49x · `h 99` 98x (same for `l 10`, `l 5`, `l 3`, `l 2`). Safe bets pay little: `l 98` is a 97% chance at 1.01x.\nWith no pick it plays L 50.\n**Duel:** `!dice @user eth 0.01` challenges a player. Both put up the stake, take turns with `!roll` (1–100, higher wins the round), first to 3 takes the pot.',
  async run(ctx) {
    if (looksLikeDuel(ctx.args)) return startDuel(ctx);
    const [coinArg, amountArg, ...pickArgs] = betArgs(ctx.args);
    const coin = await needCoin(ctx, coinArg);
    if (!coin) return;
    const pick = parseDicePick(pickArgs);
    if (!pick || !Number.isInteger(pick.target) || pick.target < 1 || pick.target > 100) {
      return ctx.fail('Pick **H** (over) or **L** (under) and a number from 1 to 100, e.g. `h 60` or `l 40`.');
    }
    const { side, target } = pick;
    // Number of winning rolls out of 100
    const chance = side === 'over' ? 100 - target : target - 1;
    // 1% (pays 98x) up to 97% (pays 1.01x). Above 97% the payout would be 1.00x or less.
    if (chance < 1 || chance > 97) {
      return ctx.fail(side === 'over'
        ? 'For **H** pick a number from 3 to 99. `h 99` is the craziest: 1% chance, pays 98x.'
        : 'For **L** pick a number from 2 to 98. `l 2` is the craziest: 1% chance, pays 98x.');
    }
    const bet = await takeBet(ctx, coin, amountArg);
    if (!bet) return;

    const mult = (1 - HOUSE_EDGE) / (chance / 100);
    const msg = await ctx.reply({ embeds: [pendingEmbed(ctx, 'dice', '🎲 Dice', `Rolling... ${side} ${target}`, coin)] });
    await sleep(1200);

    let roll = randInt(1, 100);
    let won = side === 'over' ? roll > target : roll < target;
    if (!won && assist(ctx.user.id)) { roll = side === 'over' ? randInt(target + 1, 100) : randInt(1, target - 1); won = true; }
    const payout = won ? Math.floor(bet * mult) : 0;
    if (payout) ctx.store.add(ctx.user.id, coin, payout);

    return msg.edit({
      embeds: [resultEmbed(ctx, {
        game: 'dice', coin, bet, payout,
        title: `🎲 Rolled ${roll}`,
        description: `Needed ${side} ${target} · ${chance}% chance · pays ${mult >= 10 ? mult.toFixed(1) : mult.toFixed(2)}x`,
      })],
    });
  },
};

// Weighted reels. Three of a kind pays the multiplier, any pair returns the bet (about 97% RTP).
const SLOT_SYMBOLS = [
  { s: '🍒', w: 30, x: 5 },
  { s: '🍋', w: 25, x: 9 },
  { s: '🍊', w: 20, x: 14 },
  { s: '🍇', w: 12, x: 30 },
  { s: '🔔', w: 8, x: 60 },
  { s: '💎', w: 4, x: 200 },
  { s: '7️⃣', w: 1, x: 1000 },
];
const SLOT_TOTAL = SLOT_SYMBOLS.reduce((s, x) => s + x.w, 0);
function spinReel() {
  let r = random() * SLOT_TOTAL;
  for (const sym of SLOT_SYMBOLS) if ((r -= sym.w) < 0) return sym;
  return SLOT_SYMBOLS[0];
}
const machine = (reels) => `## ${reels.map((r) => r.s).join(' ')}`;

const slots = {
  name: 'slots', aliases: ['slot', 's', 'spin'], category: 'games',
  usage: 'slots <coin> <amount>', description: 'Spin the reels. Three 7️⃣ pays 1000x',
  details: '**Paytable** (three of a kind)\n' + SLOT_SYMBOLS.map((x) => `${x.s.repeat(3)} · **${x.x}x**`).join('\n') + '\nAny pair · bet returned',
  async run(ctx) {
    const [coinArg, amountArg] = betArgs(ctx.args);
    const coin = await needCoin(ctx, coinArg);
    if (!coin) return;
    const bet = await takeBet(ctx, coin, amountArg);
    if (!bet) return;

    const final = [spinReel(), spinReel(), spinReel()];
    if (assist(ctx.user.id) && !(final[0] === final[1] && final[1] === final[2])) { final[1] = final[0]; final[2] = final[0]; } // rigged: three of a kind
    const msg = await ctx.reply({ embeds: [pendingEmbed(ctx, 'slots', '🎰 Slots', machine([spinReel(), spinReel(), spinReel()]), coin)] });
    for (let locked = 1; locked <= 2; locked++) {
      await sleep(750);
      await msg.edit({ embeds: [pendingEmbed(ctx, 'slots', '🎰 Slots', machine(final.map((r, k) => (k < locked ? r : spinReel()))), coin)] });
    }
    await sleep(750);

    const [a, b, c] = final;
    let payout = 0;
    let title = '🎰 Slots';
    if (a === b && b === c) {
      payout = bet * a.x;
      title = `🎰 Jackpot! ${a.x}x`;
    } else if (a === b || b === c || a === c) {
      payout = bet;
    }
    if (payout) ctx.store.add(ctx.user.id, coin, payout);

    return msg.edit({ embeds: [resultEmbed(ctx, { game: 'slots', coin, bet, payout, title, description: machine(final) })] });
  },
};

const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const ROULETTE_BETS = {
  red: (n) => RED.has(n),
  black: (n) => n !== 0 && !RED.has(n),
  odd: (n) => n !== 0 && n % 2 === 1,
  even: (n) => n !== 0 && n % 2 === 0,
  low: (n) => n >= 1 && n <= 18,
  high: (n) => n >= 19,
};
const ROULETTE_ALIASES = { r: 'red', b: 'black', o: 'odd', e: 'even', green: '0', g: '0' };
const pocket = (n) => `${n === 0 ? '🟢' : RED.has(n) ? '🔴' : '⚫'} ${n}`;

const roulette = {
  name: 'roulette', aliases: ['rl'], category: 'games',
  usage: 'roulette <coin> <amount> [red|black|odd|even|low|high|0-36]', description: 'European wheel. Outside bets 2x, single number 36x',
  async run(ctx) {
    const [coinArg, amountArg, pickArg] = betArgs(ctx.args);
    const coin = await needCoin(ctx, coinArg);
    if (!coin) return;
    let pick = pickArg?.toLowerCase() ?? '';
    pick = ROULETTE_ALIASES[pick] ?? pick;
    let msg = null;

    // No bet typed (!roulette 500 usdt): pick one with buttons. Nothing is taken until you choose.
    if (!pick) {
      const b = (id, label, style) => new ButtonBuilder().setCustomId(`rl_${id}`).setLabel(label).setStyle(style);
      msg = await ctx.reply({
        embeds: [pendingEmbed(ctx, 'roulette', '🎡 Roulette', `What are you betting on? (${amountArg ?? '?'} ${coin})\nFor a single number (36x), type it: \`${P}roulette ${amountArg ?? '500'} ${coin.toLowerCase()} 17\``, coin)],
        components: [
          new ActionRowBuilder().addComponents(b('red', '🔴 Red 2x', ButtonStyle.Danger), b('black', '⚫ Black 2x', ButtonStyle.Secondary), b('0', '🟢 Zero 36x', ButtonStyle.Success)),
          new ActionRowBuilder().addComponents(b('odd', 'Odd 2x', ButtonStyle.Primary), b('even', 'Even 2x', ButtonStyle.Primary), b('low', '1–18 2x', ButtonStyle.Primary), b('high', '19–36 2x', ButtonStyle.Primary)),
        ],
      });
      const choice = await msg.awaitMessageComponent({
        time: 30_000,
        filter: async (i) => {
          if (i.user.id === ctx.user.id) return true;
          await i.reply({ content: "This isn't your spin.", flags: MessageFlags.Ephemeral }).catch(() => {});
          return false;
        },
      }).catch(() => null);
      if (!choice) return msg.edit({ embeds: [makeEmbed({ user: ctx.user, color: COLORS.push, description: 'Timed out. Nothing was bet.' })], components: [] }).catch(() => {});
      pick = choice.customId.slice(3);
      await choice.deferUpdate().catch(() => {});
    }

    const isNumber = /^\d{1,2}$/.test(pick) && Number(pick) <= 36;
    if (!isNumber && !ROULETTE_BETS[pick]) return ctx.fail('Bet on `red`, `black`, `odd`, `even`, `low`, `high`, or a number `0`–`36`.');
    const bet = await takeBet(ctx, coin, amountArg);
    if (!bet) return msg?.edit({ components: [] }).catch(() => {});

    // Table picture: the ball goes round twice, then lands. Text-only if pictures are off.
    let n = randInt(0, 36);
    const winsBet = isNumber ? (x) => x === Number(pick) : ROULETTE_BETS[pick];
    if (!winsBet(n) && assist(ctx.user.id)) {
      if (isNumber) n = Number(pick);
      else { const good = Array.from({ length: 37 }, (_, i) => i).filter(winsBet); n = good[randInt(0, good.length - 1)]; }
    }
    const won = winsBet(n);
    const payout = won ? bet * (isNumber ? 36 : 2) : 0;
    const frame = (o) => {
      const png = renderRoulette({ pick, ...o });
      return png ? { files: [new AttachmentBuilder(png, { name: 'roulette.png' })], attachments: [] } : null;
    };
    const withPic = (embed, pic) => ({ embeds: [pic ? embed.setImage('attachment://roulette.png') : embed], components: [], ...(pic ?? {}) });
    // Live "video": one GIF of the wheel and ball spinning and the ball dropping into the pocket, then the result
    // picture (same wheel position) once it has played. Text-only spin if pictures are off.
    const clip = renderRouletteClip({ pick, n });
    const wheelEnd = clip?.wheelEnd ?? 0;
    const land = pocketAngle(n) + wheelEnd;
    const spinning = pendingEmbed(ctx, 'roulette', '🎡 Roulette', `Spinning... you bet ${pick}.`, coin);
    const spinMsg = clip
      ? { embeds: [spinning.setImage('attachment://roulette.gif')], components: [], files: [new AttachmentBuilder(clip.gif, { name: 'roulette.gif' })], attachments: [] }
      : withPic(spinning, frame({ result: null, ballAngle: land + 2.6, outcome: null }));
    const sentAt = Date.now();
    msg = msg ? await msg.edit(spinMsg) : await ctx.reply(spinMsg);
    await sleep(clip ? Math.max(0, clip.ms - (Date.now() - sentAt) * 0.5) + 150 : 1600);

    if (payout) ctx.store.add(ctx.user.id, coin, payout);
    const name = n === 0 ? 'Zero' : RED.has(n) ? `Red ${n}` : `Black ${n}`;
    const outcome = { won, text: won ? `${name} · You win ${fmtUsd(ctx.market.usd(coin, payout - bet))}` : `${name} · No win` };
    return msg.edit(withPic(resultEmbed(ctx, {
      game: 'roulette', coin, bet, payout,
      title: `🎡 ${pocket(n)}`,
      description: `You bet ${pick}.`,
    }), frame({ result: n, ballAngle: land, wheelAngle: wheelEnd, outcome })));
  },
};

const blackjack = {
  name: 'blackjack', aliases: ['bj', '21'], category: 'games',
  usage: 'blackjack <coin> <amount>  ·  blackjack @user <coin> <amount>', description: 'Beat the dealer (3:2), or duel a player',
  details: 'Use the buttons to **Hit**, **Stand**, **Double** or **Split**. Split a pair (same rank) into two hands for a second bet of the same size; play hand 1, then hand 2 (you can double each). Split aces get one card each, and 21 after a split pays 1:1. The dealer stands on 17. Six-deck shoe.\n**Duel:** `!bj @user btc $10` challenges a player. Each of you plays a hand (Hit/Stand); closest to 21 wins both stakes, a bust loses, a tie refunds.',
  async run(ctx) {
    if (looksLikeDuel(ctx.args)) return startBlackjackDuel(ctx);
    const [coinArg, amountArg] = betArgs(ctx.args);
    const coin = await needCoin(ctx, coinArg);
    if (!coin) return;
    const bet = await takeBet(ctx, coin, amountArg);
    if (!bet) return;
    return playBlackjack(ctx, coin, bet);
  },
};


// ───────────────────────────── Owner ─────────────────────────────

// !servers (owners only): every server the bot is in, biggest first.
const serversCommand = {
  name: 'servers', aliases: ['guilds'], category: 'owner', ownerOnly: true,
  usage: 'servers', description: 'Owner only: list every server the bot is in',
  async run(ctx) {
    if (!OWNER_IDS.has(ctx.user.id)) return; // unauthorized: ignore silently
    const guilds = [...(ctx.client?.guilds?.cache?.values() ?? [])].sort((a, b) => (b.memberCount ?? 0) - (a.memberCount ?? 0));
    const members = guilds.reduce((t, g) => t + (g.memberCount ?? 0), 0);
    const lines = guilds.map((g, k) => `**${k + 1}.** ${g.name} · ${(g.memberCount ?? 0).toLocaleString('en-US')} members · joined ${g.joinedTimestamp ? discordTime(g.joinedTimestamp, 'R') : '?'}\n-# ID ${g.id}`);
    const e = makeEmbed({
      user: ctx.user, title: `Servers · ${guilds.length}`, color: COLORS.info,
      description: `In **${guilds.length}** server${guilds.length === 1 ? '' : 's'} with **${members.toLocaleString('en-US')}** members in total.`,
    });
    if (lines.length) addSection(e, 'Servers', lines.slice(0, 60));
    if (lines.length > 60) e.setFooter({ text: `…and ${lines.length - 60} more` });
    return ctx.reply({ embeds: [e], allowedMentions: { parse: [] } });
  },
};

// !cleardms (owners only): delete every DM the bot has sent to players so far.
const clearDmsCommand = {
  name: 'cleardms', aliases: ['purgedms', 'wipedms'], category: 'owner', ownerOnly: true,
  usage: 'cleardms', description: 'Owner only: delete every DM the bot has sent players',
  async run(ctx) {
    if (!OWNER_IDS.has(ctx.user.id)) return; // unauthorized: ignore silently
    await ctx.reply({ embeds: [makeEmbed({ user: ctx.user, color: COLORS.info, description: '🧹 Clearing every DM the bot has sent players… this runs in the background and can take a while.' })] });
    clearAllBotDMs(ctx.client, ctx.store)
      .then((r) => ctx.client?.users?.fetch(ctx.user.id).then((u) => u.send({ content: `🧹 Done — deleted **${r.deleted}** old bot DMs across **${r.users}** players.` })).catch(() => {}))
      .catch((err) => console.error('[cleardms] error:', err));
  },
};

const addCoins = {
  name: 'add', aliases: ['give-admin', 'mint'], category: 'owner', ownerOnly: true,
  usage: 'add <@user|userID> <coin> <amount>', description: 'Owner only: add coins to a player',
  details: 'Amount can be coins (`0.5`, `250`) or dollars (`$100`, `5k`, `2.5m`, `1b`, `100b`, `1t`). Examples: `!add @user sol $50` · `!add @user btc 1b` · `!add 1539451674576551946 btc 0.01`',
  async run(ctx) {
    if (!ADD_IDS.has(ctx.user.id)) return; // owners + ADD_IDS only; anyone else is ignored silently
    // The user and coin can be given in any order; the amount is whatever is left.
    let target = null;
    let coin = null;
    const rest = [];
    for (const arg of ctx.args) {
      if (!coin && resolveCoin(arg)) { coin = resolveCoin(arg); continue; }
      if (!target && /^(<@!?\d{17,20}>|\d{17,20})$/.test(arg)) { target = await ctx.resolveUser(arg); if (target) continue; }
      rest.push(arg);
    }
    if (!target) return ctx.fail('Mention a user or paste their user ID.');
    if (target.bot) return ctx.fail("Bots can't hold coins.");
    if (!coin) return ctx.fail(`Which coin? Pick one of: ${COIN_LIST}`);
    const amount = parseAmount(rest[0], coin, 0, ctx.market.prices[coin]);
    if (!amount) {
      // e.g. $1T of a very cheap coin is more coins than a wallet can hold exactly
      if (/^\$?(\d+\.?\d*|\.\d+)(k|m|b|t)?\$?$/i.test(String(rest[0] ?? '').replace(/,/g, ''))) return ctx.fail(`That's too much ${coin} to add in one go. Try a smaller amount or a pricier coin (like BTC or USDT).`);
      return ctx.fail('Enter an amount like `0.5`, `$100`, `5k`, `1b` or `1t`.');
    }

    ctx.store.add(target.id, coin, amount);
    ctx.store.flush(); // save right away
    console.log(`[add] ${ctx.user.tag ?? ctx.user.id} added ${fmtAmount(amount, coin)} to ${target.tag ?? target.id}`);

    return ctx.reply({
      embeds: [makeEmbed({
        user: ctx.user, title: 'Coins added', color: COINS[coin].color, thumbnail: coinImage(coin),
        description: `${coinAmountSigned(amount, coin)} ${coin} (${fmtUsd(ctx.market.usd(coin, amount))}) → ${target}\nTheir balance: ${coinAmount(ctx.store.get(target.id, coin), coin)} ${coin}`,
      })],
      allowedMentions: { parse: [] },
    });
  },
};

// ───────────────────────────── Help ─────────────────────────────

// Owner-only commands are visible to bot owners; the disable commands only to their own admin list.
const DISABLE_CMDS = new Set(['disable', 'enable', 'disabled']);
export const canSee = (c, uid) => (DISABLE_CMDS.has(c.name) ? DISABLE_ADMIN_IDS.has(uid) : c.name === 'verify' || c.name === 'unverify' ? VERIFY_IDS.has(uid) : c.name === 'wipe' ? WIPE_IDS.has(uid) : c.name === 'add' ? ADD_IDS.has(uid) : c.name === 'ban' || c.name === 'unban' ? BAN_IDS.has(uid) : OWNER_IDS.has(uid));

const CATEGORIES = { wallet: '👛 Wallet & Market', perks: '🏷️ Usernames, perks & rats', games: '🎮 Classic games', originals: '🎰 Originals', sports: '🏟️ Sports betting' };
// !help menu: emoji, name and short description for each category (overview lines + dropdown).
const HELP_MENU = {
  basics: { emoji: '💡', name: 'Basics', blurb: 'amounts, coins and examples' },
  wallet: { emoji: '👛', name: 'Wallet', blurb: 'balance, sending, swaps and stats' },
  perks: { emoji: '🏷️', name: 'Perks', blurb: 'usernames, hide, spy and rats' },
  earn: { emoji: '🎁', name: 'Free rewards', blurb: 'daily, voice chat and chat rewards' },
  notifications: { emoji: '🔔', name: 'Notifications', blurb: 'turn voice and chat reward pings on or off' },
  shop: { emoji: '🛍️', name: 'Item shop', blurb: 'Scared Cat, Ribit & Doll collectibles' },
  ranked: { emoji: '🎖️', name: 'Ranked', blurb: 'duel ranks, progress, seasons and rewards' },
  games: { emoji: '🎮', name: 'Classic games', blurb: 'coinflip, dice, slots, lottery, roulette, blackjack' },
  originals: { emoji: '🎰', name: 'Originals', blurb: 'crash, hi-lo, mines, plinko and more' },
  sports: { emoji: '🏟️', name: 'Sports', blurb: 'bet on real games' },
  owner: { emoji: '🔧', name: 'Owner', blurb: 'owner-only tools' },
};
// Shown under "Usernames, perks & rats" in !help (their files still list them as wallet commands).
const PERK_COMMANDS = new Set(['username', 'frag', 'hide', 'spy', 'rat', 'malware', 'silent']);
// Shown under "Ranked" in !help.
const RANKED_COMMANDS = new Set(['rank', 'ranks', 'progress', 'stats']);
// Shown under "Free rewards" in !help.
const EARN_COMMANDS = new Set(['daily', 'vc', 'chat']);
const helpCategory = (c) => (c.name === 'notify' ? 'notifications' : PERK_COMMANDS.has(c.name) ? 'perks' : RANKED_COMMANDS.has(c.name) ? 'ranked' : EARN_COMMANDS.has(c.name) ? 'earn' : c.category);
// Extra sub-commands listed under a command in !help ([text, ownersOnly]).
const HELP_EXTRA = {
  leaderboard: [[`\`${P}lb ranked\` · top ranked players`]],
  rat: [[`\`${P}rat shop\` · buy miner tiers and Silent Rat`], [`\`${P}rat stop @user|all\` · remove your miners`], [`\`${P}rat immune [@user|list]\` · make a player immune to rats`, true]],
  malware: [[`\`${P}malware shop\` · antivirus (Aid counters Silent Rat)`]],
  rank: [[`\`${P}ranked games\` · which games count toward your rank`], [`\`${P}rank season\` · season end date and the USDT reward for each rank`], [`\`${P}rank season end confirm\` · end the season early and pay everyone`, true]],
  username: [[`\`${P}username claim|release|who <name>\` · manage your names`], [`\`${P}username gift @user <name>\` · buy an unclaimed name for someone, or give one you own`], [`\`${P}username drop <name>\` · give up one of your own names`]],
  spy: [[`\`${P}spy buy\` · buy Spy to see hidden wallets`]],
  chat: [[`\`${P}chat notify off|on\` · stop or start the chat reward ping`], [`\`${P}chat notify all off|on\` · turn chat reward pings off or on for everyone`, true]],
  gift: [[`\`${P}gift @user cat <number>\` · rat <5-1|silent> · antivirus <name> · username <name>`]],
  inv: [[`\`${P}inv @user\` · see someone else's inventory and what it's worth`], [`\`${P}inv gift @user <number>\` · give a cat, Ribit or Doll away (or buy a listed one for someone)`]],
  shop: [[`In the shop: pick a cat → **Buy** for yourself, or **Buy as a gift 🎁** and pick who gets it`], [`\`${P}gift @user cat <number>\` · gift a cat by its number`]],
  vc: [[`\`${P}vc notify off|on\` · stop or start the voice reward ping`], [`\`${P}vc notify all off|on\` · turn voice reward pings off or on for everyone`, true]],
};

/** Discord allows 1,024 characters per section: split long lists into "(cont.)" sections instead of failing. */
function addSection(embed, name, lines) {
  let chunk = [];
  let part = 0;
  const flush = () => {
    if (!chunk.length) return;
    embed.addFields({ name: part++ ? `${name} (cont.)` : name, value: chunk.join('\n') });
    chunk = [];
  };
  for (const line of lines) {
    if ([...chunk, line].join('\n').length > 1024) flush();
    chunk.push(line.length > 1024 ? `${line.slice(0, 1021)}…` : line);
  }
  flush();
}

const help = {
  name: 'help', aliases: [], category: 'info',
  usage: 'help [command]', description: 'Command list, or details for one command',
  async run(ctx) {
    const q = ctx.args[0]?.toLowerCase().replace(P, '');
    // !help notifications (or any category name, e.g. !help ranked) opens that page of the menu.
    const catKey = q ? Object.keys(HELP_MENU).find((k) => k === q || HELP_MENU[k].name.toLowerCase() === q || (k === 'notifications' && q === 'notification')) : null;
    if (q && !catKey) {
      const c = lookup.get(q);
      if (!c || c.hidden || (c.ownerOnly && !canSee(c, ctx.user.id)) || (!visible(ctx.store, c) && !OWNER_IDS.has(ctx.user.id))) return ctx.fail(`There's no command called \`${q}\`.`);
      const e = makeEmbed({
        user: ctx.user, title: `📖 ${P}${c.name}`, icon: 'help',
        description: c.description + (c.details ? `\n\n${c.details}` : ''),
      }).addFields(
        { name: 'Usage', value: `\`${P}${c.usage}\``, inline: false },
        ...(GAME_COINS[c.name]?.length ? [{ name: 'Accepted coins', value: GAME_COINS[c.name].map((s) => `${coinEmoji(s)} ${s}`).join('  '), inline: false }] : []),
        { name: 'Aliases', value: c.aliases.length ? c.aliases.map((a) => `\`${P}${a}\``).join(' ') : 'None', inline: false },
      );
      return ctx.reply({ embeds: [e] });
    }

    // Overview + "Choose a category..." dropdown. Picking a category shows its commands in the same message.
    const botName = ctx.client?.user?.username ?? 'Crypto Casino';
    const showOwner = commands.some((c) => c.category === 'owner' && !c.hidden && canSee(c, ctx.user.id));
    const keys = Object.keys(HELP_MENU).filter((k) => (k === 'owner' ? showOwner : k === 'basics' || commands.some((c) => helpCategory(c) === k && !c.hidden)));
    const commandLines = (cat, uid) => commands
      .filter((c) => helpCategory(c) === cat && !c.hidden && (!c.ownerOnly || canSee(c, uid)) && (visible(ctx.store, c) || OWNER_IDS.has(uid)))
      .flatMap((c) => [
        `\`${P}${c.name}\`${GAME_COINS[c.name]?.length ? ` [${GAME_COINS[c.name].join('/')}]` : ''} · ${c.description}`,
        ...(HELP_EXTRA[c.name] ?? []).filter(([, own]) => !own || OWNER_IDS.has(uid)).map(([t, own]) => `╰ ${t}${own ? ' *(owners)*' : ''}`),
      ]);

    const overview = () => makeEmbed({
      title: `${botName} — Help`,
      color: COLORS.info,
      footer: FOOTER,
      description: [
        'Select a category below to view its commands.',
        '',
        `**Prefix:** \`${P}\``,
        `**What's new:** \`${P}updates\``,
        '',
        ...keys.map((k) => `${HELP_MENU[k].emoji} **${HELP_MENU[k].name}** — ${HELP_MENU[k].blurb}`),
      ].join('\n'),
    });
    const page = (key, uid) => {
      const m = HELP_MENU[key];
      if (key === 'basics') {
        return makeEmbed({
          title: `${m.emoji} ${m.name}`, color: COLORS.info, footer: `${botName} · ${P}help <command> for details`,
          description: [
            `Prefix: **\`${P}\`** · Bet any coin, win the same coin.`,
            'Amounts in coins: `0.01` `250` `half` `all`',
            'Amounts in dollars: `$10` `$2.50` `1k` `2.5m` (converted at the live price)',
            `Type things in any order: \`${P}roulette 500 usdt\` = \`${P}roulette usdt 500\``,
            ...(Object.keys(GAME_COINS).length ? ['Each game only takes the coins shown in [brackets]. Use `!swap` to get them.'] : []),
            '',
            `**Coins:** ${Object.keys(COINS).map((sym) => `${coinEmoji(sym)} \`${sym}\``).join('  ')}`,
            `**Examples:** \`${P}cf btc $10 heads\` · \`${P}slots doge 500\` · \`${P}bj eth half\``,
            '',
            `**What's new:** \`${P}updates\` shows everything that was added and fixed.`,
          ].join('\n'),
        });
      }
      const e = makeEmbed({ title: `${m.emoji} ${m.name}`, color: COLORS.info, footer: `${botName} · ${P}help <command> for details` });
      const lines = commandLines(key, uid);
      if (key === 'shop') {
        lines.push('', [
          '**Scared Cats** are collectible cats bought with your coins, priced by looks:',
          '• **200 regular designs** in the shop: **$60M** for the plainest (Tabby, Panda) up to **$500M** for the best looking (Black Hole, Northern Lights). Better-looking cats are also rarer in the shop.',
          '• Rarity: common → uncommon → rare → epic → legendary (Saturn, Void, Black Hole, Orbiter, Royal, Cherub).',
          '• **Ribits** (frogs) are mixed into the same shop: **104 designs** from **$95M** (Camo Hop, Pink Camo) up to **$750M** (Void Ribit, Emperor Ribit), same rarity tiers. They work just like cats: `!inv`, gifts, trades, packs and `!qs`.',
          '• **Mythic Ribits:** 15 one-of-one frogs (#R1–#R15), **$1B** (Moonpearl) to **$5B** (Phoenix Ribit), with the grey backdrop and glowing frame. Each hourly shop has a **30% chance** of one, and they can be pulled from **Mythic** and **Celestial** packs.',
          '• **Mythic Dolls:** 9 one-of-one dolls (#-1 to #-9), **$1B** (Rosehex) to **$5B** (Invisible Hex), grey backdrop and glowing frame. Each hourly shop has a **25% chance** of one, and they can be pulled from **Celestial** packs.',
          '• **Dolls:** **33 designs** from **$95M** (Burlap) up to **$750M** (Galaxy Doll), same rarity tiers. They work just like cats too.',
          '• **Calm Dogs:** **46 designs** from **$95M** (Void Pup) up to **$750M** (Hellfire Pup), same rarity tiers. They work just like cats too.',
          `• **Mythic:** each ${dec10() ? 'hourly' : '2-hour'} drop has a **35% chance** to include one of 50 Mythic cats, **$1B** (Lynx) up to **$5B** (Event Horizon), shown with a glowing frame. The cooler the mythic, the rarer and pricier it is.`,
          ...(dec10() ? ['• **Xmas:** each drop also has a **10% chance** to include one of 10 holiday cats, **$1B** (Cookie) up to **$2.5B** (Saint Nick), with their own glowing ice ring. Like Mythics, each one exists only once.'] : []),
          '• Every cat has its own **number** (the # on its card), a backdrop and a symbol.',
          `• **Everyone sees the same item shop:** 50 items, a random mix of Scared Cats, Ribits, Dolls and Calm Dogs (6 per page). Every **hour** the whole shop is replaced with **50 new items**. A bought cat is not replaced until the next drop.`,
          '• **Every cat exists only once.** When it\'s bought it\'s gone from the shop for everyone, for good.',
          `• \`${P}shop\` buttons: ◀ ▶ change page, **Sort** switches cheapest / most expensive / lowest number.`,
          `• Gifting: a cat you own is given away **free** (you confirm first); a cat in the shop is **bought for them**. They're pinged with the card and DMed.`,
          `• Purchases and gifts show in \`${P}scan\`.`,
        ].join('\n'));
      }
      if (key === 'earn') {
        lines.push('', `**How it works:** claim \`${P}daily\` ${dailyCfg().perDay} (every ${dailyCfg().cooldown / 3_600_000} hours) for **${fmtUsdShort(dailyCfg().min)}–${fmtUsdShort(dailyCfg().max)}** each (🔥 +${Math.round(DAILY_STREAK_BONUS * 100)}% per day in a row, up to +${Math.round(DAILY_STREAK_BONUS * DAILY_STREAK_MAX * 100)}%). Every **full hour in a voice channel** pays ${fmtUsdShort(VC.rewardUsd)} of a random coin (the AFK channel doesn't count), and every **${CHAT.every} messages** pays ${fmtUsdShort(CHAT.rewardUsd)} too (messages under ${CHAT.minLength} characters, under ${CHAT.gapMs / 1000} seconds apart, or bot commands don't count). **Streak:** rewards in a row pay ${STREAK.mults.map((m) => `${m}x (${fmtUsdShort(VC.rewardUsd * m)})`).join(' → ')}, then it starts over. A full ${STREAK.mults.length}-hour voice streak pays **${fmtUsdShort(VC.rewardUsd * STREAK.mults.reduce((a, b) => a + b, 0))}** in total. Going inactive for 30+ minutes (out of voice, or no counted messages) resets it to normal. The bot pings you when you earn one.`);
      }
      if (key === 'notifications') {
        lines.push('',
          `\`${P}vc notify off|on\` · only your voice reward pings`,
          `\`${P}chat notify off|on\` · only your chat reward pings`,
          ...(OWNER_IDS.has(uid) ? [`\`${P}vc notify all off|on\` · voice reward pings for everyone *(owners)*`, `\`${P}chat notify all off|on\` · chat reward pings for everyone *(owners)*`] : []),
          '',
          `**How it works:** the bot pings you when you earn a voice or chat reward. Every ping asks **Would you like to disable this for yourself?** Tap **Yes** to stop that kind of ping, or **No** to keep it. With pings off you **still get paid** and your streak still counts; check progress with \`${P}vc\` and \`${P}chat\`. Type \`${P}notify\` to see what's on or off.`);
      }
      if (key === 'ranked') {
        lines.push(`\`${P}lb ranked\` · Top ranked players`, '',
          '**How it works:** only player-vs-player games count (dice, coinflip, RPS, blackjack, Connect 4, `!b4b` and Black Tea with a buy-in; see `!ranked games`). Your first duel makes you Bronze III, and you climb by winning money from opponents: ' + rankLadder() + '. Every rank-up gets announced in the channel. At the end of each 2-week season, everyone gets a USDT reward for the rank they finished on, then ranks reset.');
      }
      if (lines.join('\n').length <= 4000) e.setDescription(lines.join('\n') || '*Nothing here yet.*');
      else addSection(e, m.name, lines);
      return e;
    };
    const menu = (selected) => [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('help_cat').setPlaceholder('Choose a category...').addOptions(
        { label: 'Overview', value: 'overview', emoji: '📖', description: 'All categories', default: selected === 'overview' },
        ...keys.map((k) => ({ label: HELP_MENU[k].name, value: k, emoji: HELP_MENU[k].emoji, description: HELP_MENU[k].blurb.slice(0, 100), default: selected === k })),
      ),
    )];

    const msg = await ctx.reply(catKey && keys.includes(catKey)
      ? { embeds: [page(catKey, ctx.user.id)], components: menu(catKey) }
      : { embeds: [overview()], components: menu(null) });
    const collector = msg.createMessageComponentCollector?.({ time: 180_000 });
    if (!collector) return;
    collector.on('collect', safeHandler('help', async (i) => {
      const key = i.values[0];
      const embed = key === 'overview' ? overview() : page(key, i.user.id);
      // Someone else using the menu gets their own private copy, so the original message stays put.
      if (i.user.id !== ctx.user.id) return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
      collector.resetTimer();
      return i.update({ embeds: [embed], components: menu(key) });
    }));
    collector.on('end', () => msg.edit({ components: [] }).catch(() => {}));
  },
};

export const commands = [help, updatesCommand, banCommand, unbanCommand, releaseCommand, dmTestCommand, fxCommand, stocksCommand, portfolioCommand, verifyCommand, unverifyCommand, starCommand, unstarCommand, supporterCommand, unsupporterCommand, bugHunterCommand, unBugHunterCommand, tradeCommand, balance, stalk, daily, vcCommand, chatCommand, notifyCommand, giftCommand, giftsToggleCommand, shopCommand, catsCommand, packsCommand, qsCommand, prices, swap, clean, send, vaultCommand, vaultListCommand, loanCommand, loansCommand, callCommand, policeCommand, hackCommand, dataCommand, heistCommand, hitCommand, jobsCommand, jobCountCommand, fireCommand, usernameCommand, dropNameCommand, fragCommand, hideCommand, spy, historyCommand, netCommand, leaderboardCommand, showCommand, scanCommand, ratCommand, malwareCommand, coinflip, dice, rollCommand, slots, lotteryCommand, roulette, blackjack, blackteaCommand, ...originals, networkCommand, connect4Command, tictactoeCommand, b4bCommand, rankCommand, ranksCommand, progressCommand, statsCommand, sportsCommand, myBetsCommand, addCoins, serversCommand, clearDmsCommand, wipeCommand, restoreCommand, rewardsCommand, silentCommand];

export const lookup = new Map();
for (const c of commands) for (const n of [c.name, ...c.aliases]) lookup.set(n, c);
// !disable / !enable / !disabled need the finished lookup to resolve command names.
for (const c of makeDisableCommands(lookup)) { commands.push(c); for (const n of [c.name, ...c.aliases]) lookup.set(n, c); }
