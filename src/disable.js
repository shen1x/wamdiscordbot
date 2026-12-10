// !disable / !enable / !disabled — turn commands off in a channel or the whole server.
// Only the IDs in DISABLE_ADMIN_IDS (src/config.js) can use these.
import { DISABLE_ADMIN_IDS, PREFIX as P } from './config.js';
import { COLORS, makeEmbed } from './util.js';

const PROTECTED = new Set(['disable', 'enable', 'disabled']); // can never be disabled, so you can't lock yourself out
const SERVER = '*'; // key for "every channel"

const canManage = (ctx) => DISABLE_ADMIN_IDS.has(ctx.user.id);

const guildRules = (store, guildId) => ((store.data.disabled ??= {})[guildId] ??= {});

/** True if `commandName` is disabled in this channel (or server-wide). Used by index.js before running a command. */
export function isDisabled(store, guildId, channelId, commandName) {
  const g = store.data.disabled?.[guildId];
  if (!g) return false;
  return !!(g[SERVER]?.includes(commandName) || g[channelId]?.includes(commandName));
}

/** Reads "<command> [#channel|channelID|all]". Returns { cmd, where } or replies with an error and returns null. */
async function parse(ctx, lookup, verb) {
  const [cmdArg, whereArg] = ctx.args;
  if (!cmdArg) {
    await ctx.fail(`Which command? e.g. \`${P}${verb} slots #general\` or \`${P}${verb} rat all\``);
    return null;
  }
  let cmds;
  if (/^(all|everything|\*)$/i.test(cmdArg)) {
    // every command except the ones that keep you from locking yourself out
    cmds = [...new Set(lookup.values())].filter((c) => !PROTECTED.has(c.name));
  } else {
    const cmd = lookup.get(cmdArg.toLowerCase().replace(P, ''));
    if (!cmd) { await ctx.fail(`There's no command called \`${cmdArg}\`.`); return null; }
    if (PROTECTED.has(cmd.name)) { await ctx.fail(`\`${P}${cmd.name}\` can't be disabled.`); return null; }
    cmds = [cmd];
  }

  let where;
  if (!whereArg) where = ctx.message.channelId ?? ctx.message.channel?.id; // default: this channel
  else if (/^(all|server|everywhere|\*)$/i.test(whereArg)) where = SERVER;
  else {
    const id = whereArg.match(/^<#(\d{17,20})>$/)?.[1] ?? whereArg.match(/^\d{17,20}$/)?.[0];
    const channel = id ? ctx.message.guild?.channels?.cache?.get(id) ?? (await ctx.message.guild?.channels?.fetch(id).catch(() => null)) : null;
    if (!channel) { await ctx.fail('Mention a channel (`#general`), paste a channel ID, or use `all` for the whole server.'); return null; }
    where = channel.id;
  }
  return { cmds, all: cmds.length > 1, where };
}

const whereText = (where) => (where === SERVER ? 'the whole server' : `<#${where}>`);

export function makeDisableCommands(lookup) {
  const TOTAL = () => new Set([...lookup.values()].filter((c) => !PROTECTED.has(c.name)).map((c) => c.name)).size;
  const disable = {
    name: 'disable', aliases: [], category: 'owner', ownerOnly: true,
    usage: 'disable <command|all> [#channel|all]', description: 'Turn a command (or every command) off in a channel or the server',
    details: `Only the allowed admin IDs can use this. \`${P}disable slots #general\` turns off slots in #general. Leave out the channel for this channel, or use \`all\` for every channel. Aliases count too (disabling \`coinflip\` also blocks \`${P}cf\`). \`${P}disable all #general\` turns off every command there (except disable/enable). Undo with \`${P}enable\`.`,
    async run(ctx) {
      if (!canManage(ctx)) return ctx.fail("You're not allowed to use this command.");
      if (!ctx.message.guild) return ctx.fail('Use this in a server.');
      const p = await parse(ctx, lookup, 'disable');
      if (!p) return;
      const rules = guildRules(ctx.store, ctx.message.guild.id);
      const list = (rules[p.where] ??= []);
      const added = p.cmds.filter((c) => !list.includes(c.name));
      if (!added.length) return ctx.fail(p.all ? `Every command is already disabled in ${whereText(p.where)}.` : `\`${P}${p.cmds[0].name}\` is already disabled in ${whereText(p.where)}.`);
      list.push(...added.map((c) => c.name));
      ctx.store.dirty = true;
      const back = `${P}enable ${p.all ? 'all' : p.cmds[0].name}${p.where === SERVER ? ' all' : p.where !== (ctx.message.channelId ?? ctx.message.channel?.id) ? ` <#${p.where}>` : ''}`;
      const c = p.cmds[0];
      return ctx.reply({
        embeds: [makeEmbed({
          user: ctx.user, title: p.all ? 'All commands disabled' : 'Command disabled', color: COLORS.lose,
          description: p.all
            ? `### ${added.length} commands off\nEverything is off in ${whereText(p.where)} except \`${P}disable\` and \`${P}enable\`.\nTurn them back on with \`${back}\`.`
            : `### ${P}${c.name}\nOff in ${whereText(p.where)}${c.aliases.length ? ` (also ${c.aliases.map((a) => `\`${P}${a}\``).join(' ')})` : ''}.\nTurn it back on with \`${back}\`.`,
        })],
      });
    },
  };

  const enable = {
    name: 'enable', aliases: [], category: 'owner', ownerOnly: true,
    usage: 'enable <command|all> [#channel|all]', description: 'Turn a disabled command (or all of them) back on',
    async run(ctx) {
      if (!canManage(ctx)) return ctx.fail("You're not allowed to use this command.");
      if (!ctx.message.guild) return ctx.fail('Use this in a server.');
      const p = await parse(ctx, lookup, 'enable');
      if (!p) return;
      const rules = guildRules(ctx.store, ctx.message.guild.id);
      const list = rules[p.where] ?? [];
      const names = new Set(p.cmds.map((c) => c.name));
      const removed = list.filter((n) => names.has(n));
      if (!removed.length) {
        const serverWide = !p.all && p.where !== SERVER && rules[SERVER]?.includes(p.cmds[0].name);
        return ctx.fail(serverWide
          ? `\`${P}${p.cmds[0].name}\` is disabled for the whole server. Use \`${P}enable ${p.cmds[0].name} all\`.`
          : p.all ? `Nothing is disabled in ${whereText(p.where)}.` : `\`${P}${p.cmds[0].name}\` isn't disabled in ${whereText(p.where)}.`);
      }
      rules[p.where] = list.filter((n) => !names.has(n));
      if (!rules[p.where].length) delete rules[p.where];
      ctx.store.dirty = true;
      const stillServer = p.where !== SERVER && (rules[SERVER]?.length ?? 0) > 0;
      return ctx.reply({
        embeds: [makeEmbed({
          user: ctx.user, title: p.all ? 'Commands enabled' : 'Command enabled', color: COLORS.win,
          description: `### ${p.all ? `${removed.length} command${removed.length === 1 ? '' : 's'} back on` : `${P}${p.cmds[0].name}`}\nOn again in ${whereText(p.where)}.${stillServer && p.all ? `\nSome commands are still disabled server-wide (\`${P}disabled\`).` : ''}`,
        })],
      });
    },
  };

  const disabled = {
    name: 'disabled', aliases: [], category: 'owner', ownerOnly: true,
    usage: 'disabled', description: 'List disabled commands in this server',
    async run(ctx) {
      if (!canManage(ctx)) return ctx.fail("You're not allowed to use this command.");
      const rules = ctx.store.data.disabled?.[ctx.message.guild?.id] ?? {};
      const lines = Object.entries(rules)
        .filter(([, cmds]) => cmds.length)
        .sort(([a], [b]) => (a === SERVER ? -1 : b === SERVER ? 1 : 0))
        .map(([where, cmds]) => `${where === SERVER ? '**Whole server**' : `<#${where}>`} · ${cmds.length >= TOTAL() ? '**everything**' : cmds.map((c) => `\`${P}${c}\``).join(' ')}`);
      return ctx.reply({
        embeds: [makeEmbed({ user: ctx.user, title: 'Disabled commands', color: COLORS.info, description: lines.join('\n') || 'Nothing is disabled.' })],
      });
    },
  };

  return [disable, enable, disabled];
}
