import * as djs from 'discord.js';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COINS, OWNER_IDS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed, fmtUsd, safeHandler, iconImage } from './util.js';
import { lifetime } from './history.js';
import { isHidden } from './hide.js';
import { equippedName } from './usernames.js';
import { verifiedBadge } from './verify.js';
import { isBanned } from './bans.js';
import { RANKS, rankIndex, rankLabel } from './ranked.js';
import { enforceWalletCap, WALLET_CAP_USD } from './walletcap.js';

// Each player's real Discord @handle, written out as text (a mention like <@123> only shows a name for people the
// viewer's Discord already knows, so everyone else would appear as a raw ID). Cached for 10 minutes.
const nameCache = new Map(); // id -> { name, t }
async function displayName(ctx, id) {
  const hit = nameCache.get(id);
  if (hit && Date.now() - hit.t < 600_000) return hit.name;
  const u = ctx.client?.users.cache.get(id) ?? (await ctx.client?.users.fetch(id).catch(() => null));
  const name = u ? `@${u.username}` : 'Unknown player';
  nameCache.set(id, { name, t: Date.now() });
  return name;
}
/** Is this player a member of the server the command was used in? Cached for 10 minutes. */
const memberCache = new Map(); // `${guildId}:${id}` -> { yes, t }
async function isMember(ctx, id) {
  const guild = ctx.message?.guild;
  if (!guild) return false;
  const k = `${guild.id}:${id}`;
  const hit = memberCache.get(k);
  if (hit && Date.now() - hit.t < 600_000) return hit.yes;
  const yes = Boolean(guild.members.cache.get(id) ?? (await guild.members.fetch(id).catch(() => null)));
  memberCache.set(k, { yes, t: Date.now() });
  return yes;
}
const clean = (name) => name.replace(/[*_`~|>\\]/g, (m) => `\\${m}`); // so names can't break the formatting

const TOP = 10;
const MEDALS = ['🥇', '🥈', '🥉'];

const signed = (x) => (x > 0.004 ? `+${fmtUsd(x)}` : x < -0.004 ? `-${fmtUsd(-x)}` : fmtUsd(0));

function netWorth(market, u) {
  let total = 0;
  for (const [c, units] of Object.entries(u.balances ?? {})) if (COINS[c] && units > 0) total += market.usd(c, units);
  // A wallet is capped at WALLET_CAP_USD, so the Richest board (which ranks wallet value) never shows more than the cap.
  return Math.min(total, WALLET_CAP_USD);
}

const BOARDS = {
  rich: {
    label: 'Richest', emoji: '💰', title: '💰 Richest players',
    value: (market, u) => netWorth(market, u),
    show: (x) => fmtUsd(x),
    keep: (x) => x > 0.004,
  },
  wagered: {
    label: 'Wagered', emoji: '🎲', title: '🎲 Most wagered',
    value: (market, u) => lifetime(u).wagered,
    show: (x) => fmtUsd(x),
    keep: (x) => x > 0.004,
  },
  ranked: {
    label: 'Ranked', emoji: '🎖️', title: '🎖️ Ranked (duels)',
    // Sort by rank first, then by duel winnings within the rank.
    value: (market, u) => (rankIndex(u.ranked) + 1) * 1e13 + (u.ranked?.won ?? 0),
    show: (x, u) => `${rankLabel(u.ranked)} · ${fmtUsd(u.ranked?.won ?? 0)} won`,
    keep: (x, u) => (u.ranked?.matches ?? 0) > 0,
  },
  profit: {
    label: 'Profit', emoji: '📈', title: '📈 Biggest profit',
    value: (market, u) => lifetime(u).net,
    show: (x) => signed(x),
    keep: (x, u) => (u.lifetime?.bets ?? 0) > 0,
  },
};
const BOARD_ALIASES = {
  rich: 'rich', money: 'rich', bal: 'rich', balance: 'rich', networth: 'rich', worth: 'rich',
  wagered: 'wagered', wager: 'wagered', gambled: 'wagered', w: 'wagered',
  profit: 'profit', net: 'profit', pnl: 'profit', p: 'profit',
  ranked: 'ranked', rank: 'ranked', ranks: 'ranked', r: 'ranked', duels: 'ranked',
};

// Leaderboard privacy (!show lb / !hide lb): a player can keep their balance off the money leaderboards.
//   u.lb === 'show'  -> always shown     u.lb === 'hide' -> always hidden
//   unset            -> owners are hidden by default, everyone else is shown.
export function lbHidden(store, uid) {
  const pref = store.peek(uid)?.lb;
  if (pref === 'show') return false;
  if (pref === 'hide') return true;
  return OWNER_IDS.has(uid);
}

function ranking(store, market, key, withHidden = false) {
  const board = BOARDS[key];
  const rows = [];
  for (const [id, u] of Object.entries(store.data.users)) {
    // Before ranking wallets, sweep any over-cap wallet into its owner's vault (silent — no DM) so the money board
    // reflects the $2B wallet cap. Players without a vault keep their overflow in the wallet (nothing is destroyed),
    // and netWorth() still clamps the displayed value at the cap.
    if (key === 'rich') enforceWalletCap(store, id);
    // !hide keeps players off the money boards, but everyone shows on the Ranked board (it shows no wallet).
    // Owners' "See full LB" view (withHidden) includes hidden players too.
    if (!withHidden && key !== 'ranked' && (isHidden(store, market, id) || lbHidden(store, id))) continue;
    if (!withHidden && isBanned(id)) continue; // banned players are left off (their stats are kept)
    const v = board.value(market, u);
    if (board.keep(v, u)) rows.push({ id, v, u });
  }
  return rows.sort((a, b) => b.v - a.v);
}

// Newer Discord message layout ("components v2", discord.js 14.19+). Mentions written in it are real <@id> mentions
// that always show as blue @names (Discord sends the names with the message), unlike mentions inside an embed.
const V2 = Boolean(djs.ContainerBuilder && djs.TextDisplayBuilder && MessageFlags.IsComponentsV2);

/** The board as a message: real @mentions (no pings) in a gold card with the trophy, plus the board buttons. */
async function boardMessage(ctx, key) {
  const board = BOARDS[key];
  const rows = ranking(ctx.store, ctx.market, key);
  ctx.store.dirty = true; // lifetime() may have built totals for older players

  const myIndex = rows.findIndex((r) => r.id === ctx.user.id);
  let footer = `${rows.length} player${rows.length === 1 ? '' : 's'} ranked`;
  if (lbHidden(ctx.store, ctx.user.id)) footer += ` · your balance is hidden (${P}show lb to appear)`;
  else if (isHidden(ctx.store, ctx.market, ctx.user.id)) footer += ` · you're hidden (${P}hide off to show)`;
  else if (myIndex >= TOP) footer = `You're #${myIndex + 1} of ${rows.length} · ${board.show(rows[myIndex].v, rows[myIndex].u)}`;
  else if (myIndex === -1) footer += " · you're not on this board yet";

  if (!V2) { // older discord.js: the embed with written-out names
    return { embeds: [await boardEmbed(ctx, key, rows, footer)], components: buttons(key, false, ctx.owner) };
  }

  // Real <@mentions> only work for members of this server (anyone else shows as "@unknown-user"),
  // so members get a mention and everyone else gets their @username as a blue link to their profile.
  const top = rows.slice(0, TOP);
  const inServer = await Promise.all(top.map((r) => isMember(ctx, r.id)));
  const names = await Promise.all(top.map((r, i) => (inServer[i] ? null : displayName(ctx, r.id))));
  const lines = top.map((r, i) => {
    const place = MEDALS[i] ?? `\`#${i + 1}\``;
    const you = r.id === ctx.user.id ? ' ← you' : '';
    const who = inServer[i] ? `<@${r.id}>`
      : names[i] === 'Unknown player' ? '**Unknown player**'
        : `[${clean(names[i]).replace(/[[\]]/g, '')}](https://discord.com/users/${r.id})`;
    const eq = equippedName(ctx.store, r.id);
    return `${place} ${who}${eq ? ` \`@${eq}\`` : ''}${verifiedBadge(ctx.store, r.id) ? ` ${verifiedBadge(ctx.store, r.id)}` : ''} · **${board.show(r.v, r.u)}**${you}`;
  });
  const text = [
    `## 🏆 Leaderboard · ${board.title}`,
    lines.length ? lines.join('\n') : '*Nobody here yet. Go play something!*',
    `-# ${footer} · <t:${Math.floor(Date.now() / 1000)}:t>`,
  ].join('\n');

  const container = new djs.ContainerBuilder().setAccentColor(COLORS.gold);
  const trophy = iconImage('trophy');
  if (trophy && djs.SectionBuilder && djs.ThumbnailBuilder) {
    container.addSectionComponents(new djs.SectionBuilder()
      .addTextDisplayComponents(new djs.TextDisplayBuilder().setContent(text))
      .setThumbnailAccessory(new djs.ThumbnailBuilder().setURL(trophy)));
  } else {
    container.addTextDisplayComponents(new djs.TextDisplayBuilder().setContent(text));
  }
  return {
    flags: MessageFlags.IsComponentsV2,
    components: [container, ...buttons(key, false, ctx.owner)],
    allowedMentions: { parse: [], repliedUser: false }, // show the @names without pinging anyone
  };
}

async function boardEmbed(ctx, key, rows, footer) {
  const board = BOARDS[key];
  const names = await Promise.all(rows.slice(0, TOP).map((r) => displayName(ctx, r.id)));
  const lines = rows.slice(0, TOP).map((r, i) => {
    const place = MEDALS[i] ?? `\`#${i + 1}\``;
    const you = r.id === ctx.user.id ? ' ← you' : '';
    const name = names[i] === 'Unknown player' ? '**Unknown player**' : `[${clean(names[i]).replace(/[[\]]/g, '')}](https://discord.com/users/${r.id})`;
    const eq = equippedName(ctx.store, r.id);
    return `${place} ${name}${eq ? ` \`@${eq}\`` : ''}${verifiedBadge(ctx.store, r.id) ? ` ${verifiedBadge(ctx.store, r.id)}` : ''} · **${board.show(r.v, r.u)}**${you}`;
  });
  return makeEmbed({
    title: `🏆 Leaderboard · ${board.title}`,
    color: COLORS.gold,
    icon: 'trophy',
    description: lines.length ? lines.join('\n') : '*Nobody here yet. Go play something!*',
    footer,
  }).setTimestamp();
}

function buttons(active, disabled = false, owner = false) {
  const row = new ActionRowBuilder().addComponents(
    ...Object.entries(BOARDS).map(([key, b]) => new ButtonBuilder()
      .setCustomId(`lb_${key}`)
      .setLabel(b.label)
      .setEmoji(b.emoji)
      .setStyle(key === active ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(disabled || key === active)),
  );
  // Only on boards an owner opened: shows them the whole board, hidden players included, privately.
  if (owner) row.addComponents(new ButtonBuilder().setCustomId('lb_full').setLabel('See full LB').setStyle(ButtonStyle.Success).setDisabled(disabled));
  return [row];
}

const FULL_TOP = 50;
/** Owners only: the whole board including hidden players, as a message only they can see. */
async function fullBoard(ctx, key) {
  const board = BOARDS[key];
  const rows = ranking(ctx.store, ctx.market, key, true);
  const top = rows.slice(0, FULL_TOP);
  const names = await Promise.all(top.map((r) => displayName(ctx, r.id)));
  const lines = top.map((r, i) => {
    const place = MEDALS[i] ?? `\`#${i + 1}\``;
    const name = names[i] === 'Unknown player' ? `**Unknown player** (\`${r.id}\`)` : `[${clean(names[i]).replace(/[[\]]/g, '')}](https://discord.com/users/${r.id})`;
    const hidden = key !== 'ranked' && (isHidden(ctx.store, ctx.market, r.id) || lbHidden(ctx.store, r.id)) ? ' · *hidden*' : '';
    return `${place} ${name} · **${board.show(r.v, r.u)}**${hidden}`;
  });
  // Keep it under Discord's embed limit.
  let text = '';
  let shown = 0;
  for (const l of lines) { if (text.length + l.length + 1 > 3900) break; text += (text ? '\n' : '') + l; shown++; }
  const hiddenCount = key === 'ranked' ? 0 : rows.filter((r) => isHidden(ctx.store, ctx.market, r.id)).length;
  return makeEmbed({
    title: `🏆 Full leaderboard · ${board.title}`,
    color: COLORS.gold,
    icon: 'trophy',
    description: text || '*Nobody here yet.*',
    footer: `Only you can see this · top ${shown} of ${rows.length} players · ${hiddenCount} hidden player${hiddenCount === 1 ? '' : 's'} included`,
  }).setTimestamp();
}

export const showCommand = {
  name: 'show', aliases: [], category: 'wallet',
  usage: 'show lb', description: 'Show your balance on the leaderboard again',
  details: `Your balance is kept off the \`${P}lb\` money boards until you run \`${P}show lb\`. Hide it again with \`${P}hide lb\`. (Owners are hidden by default.)`,
  async run(ctx) {
    const { store, user } = ctx;
    const what = ctx.args[0]?.toLowerCase();
    if (!['lb', 'leaderboard', 'board', 'top', 'rich'].includes(what)) return ctx.fail(`Use \`${P}show lb\` to put your balance on the leaderboard, or \`${P}hide lb\` to take it off.`);
    const u = store.user(user.id);
    u.lb = 'show'; store.dirty = true;
    return ctx.reply({ embeds: [makeEmbed({ user, color: COLORS.win, title: '📊 On the leaderboard', description: `Your balance now shows on \`${P}lb\`. Hide it again with \`${P}hide lb\`.` })] });
  },
};

export const leaderboardCommand = {
  name: 'leaderboard', aliases: ['lb', 'top', 'rich'], category: 'wallet',
  usage: 'leaderboard [rich|wagered|profit]', description: 'Top players by money, wagered or profit',
  details: `\`${P}leaderboard\` shows the 10 richest players (total wallet value in dollars at current prices). Use the buttons, or type \`${P}lb wagered\` / \`${P}lb profit\`, to rank by all-time amount gambled or all-time profit.`,
  async run(ctx) {
    let key = 'rich';
    if (ctx.args[0]) {
      key = BOARD_ALIASES[ctx.args[0].toLowerCase()];
      if (!key) return ctx.fail('Pick a board: `rich`, `wagered`, `ranked` or `profit`.');
    }
    const owner = OWNER_IDS.has(ctx.user.id);
    let last = await boardMessage({ ...ctx, owner }, key);
    const msg = await ctx.reply(last);

    const collector = msg.createMessageComponentCollector({ time: 120_000 });
    collector.on('collect', safeHandler('leaderboard', async (i) => {
      if (i.customId === 'lb_full') {
        if (!OWNER_IDS.has(i.user.id)) return i.reply({ content: 'Only bot owners can see the full leaderboard.', flags: MessageFlags.Ephemeral });
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        return i.editReply({ embeds: [await fullBoard({ ...ctx, user: i.user }, key)] });
      }
      key = i.customId.slice(3);
      // Rank is shown from the clicker's point of view.
      const view = { ...ctx, user: i.user, owner };
      await i.deferUpdate(); // name lookups can take a moment
      last = await boardMessage(view, key);
      const { flags, ...next } = last; // the layout flag can't be changed on edit
      await i.editReply({ ...next, allowedMentions: { parse: [] } });
    }));
    collector.on('end', () => {
      // Grey out the buttons. In the newer layout the card itself is a component, so keep it.
      const components = last.flags ? [...last.components.slice(0, -1), ...buttons(key, true, owner)] : buttons(key, true, owner);
      msg.edit({ components, allowedMentions: { parse: [] } }).catch(() => {}); // never ping the players on the board
    });
  },
};
