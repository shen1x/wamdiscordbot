// !updates: what's new in the bot. Each update has a version (Update 0.1, 0.2, ...), newest first.
//   !updates          the newest update, with a dropdown (like the wallet's) to pick any other one
//   !updates 0.2      open a specific update
// To add one: put a new entry at the TOP of UPDATES with the next version number.

import { ActionRowBuilder, StringSelectMenuBuilder } from 'discord.js';
import { PREFIX as P } from './config.js';
import { COLORS, makeEmbed, safeHandler } from './util.js';
import { visible } from './release.js';

// version · date 'YYYY-MM-DD' · title · added / changed / fixed: short player-facing lines
export const UPDATES = [
  {
    version: '0.20',
    date: '2026-12-10',
    title: 'Clearer reward pings & faster malware retry',
    changed: [
      '`!malware`: if a miner resists removal, you can try again after **2 min 30 sec** (was 10 minutes).',
      'Voice and chat reward pings now ask **"Turn off these pings?"** with **Turn off pings** / **Keep pings** buttons. Either way **you keep getting paid** for every hour in voice and every 750 messages; the buttons only change whether the bot pings you.',
    ],
  },
  {
    version: '0.19',
    date: '2026-12-10',
    title: '100 new Scared Cats',
    added: [
      '🐱 **100 new Scared Cat designs**, from **$60M** (Panda, Koi, Citrus) up to **$500M** (Singularity, Northern Lights). There are now **200 designs** in the shop.',
      '🎉 For 2 hours the shop shows **all 100 new designs at once**, one of each. After that they show up in the normal drops with the rest.',
    ],
  },
  {
    version: '0.18',
    hold: 'dec10',
    date: '2026-12-10',
    title: 'Bigger daily + streak',
    changed: [
      '**`!daily` pays a lot more:** each claim is now a random coin worth **$5M–$50M** (was $10k–$50k). It now resets every **24 hours** (was 12), so you claim once a day.',
    ],
    added: [
      '🔥 **Daily streak:** claim on days in a row and every day adds **+10%**, up to **+70%** on day 8. Your `!daily` card now shows your streak, a bar to the max bonus and what tomorrow gives. Miss 48 hours and it resets.',
    ],
  },
  {
    version: '0.17',
    hold: 'dec10',
    date: '2026-12-10',
    title: 'RPS duels look like RPS',
    changed: [
      '**`!rps @user` duels** now use the same picture and hand buttons (✊ ✋ ✌️) as solo `!rps`: both players\' cards, a ✓ when someone has picked (their pick stays hidden), tied rounds kept on the left, and the winner\'s card glowing green.',
    ],
  },
  {
    version: '0.16',
    date: '2026-12-10',
    title: 'Username cap for everyone',
    changed: [
      '**60 usernames max for everyone**, bot owners included. Claiming, buying, winning, trading and gifts all count. Anyone already over 60 keeps their names but can\'t get more until they\'re under.',
    ],
  },
  {
    version: '0.15',
    hold: 'dec10',
    date: '2026-12-10',
    title: 'Xmas cats',
    added: [
      '🎄 **10 Xmas Scared Cats** with their own **Xmas** rarity: Cookie, Candy Cane, Wreath, Present, Elf, Snowman, Red Nose, Xmas Tree, Jack Frost and **Saint Nick**. They cost **$1B** to **$2.5B**, and the cooler ones are rarer.',
      'Every shop drop has a **10% chance** to include one. Like Mythics, each Xmas cat **exists only once**: once it\'s bought it never comes back.',
      'Xmas cats have a dark grey backdrop with falling snowflakes and a glowing **ice ring** with a matching ice-blue ribbon (icicles and snow included).',
      'Xmas cats have their own numbers, **#01** (Saint Nick) to **#010** (Cookie). Type the 0 when you use one, e.g. `!gift @user cat 05`.',
    ],
  },
  {
    version: '0.14',
    hold: 'dec10',
    date: '2026-12-10',
    title: 'Cat shop every hour',
    changed: [
      '**New cats every hour** (was every 2 hours). The whole shop is replaced with 12 new cats each time, and each drop still has a **35% chance** of a **Mythic**.',
    ],
  },
  {
    version: '0.13',
    hold: 'dec10',
    date: '2026-12-10',
    title: 'Rat & malware shop prices',
    changed: [
      '**New rat shop prices:** Tier 5 **$25M** · Tier 4 **$50M** · Tier 3 **$100M** · Tier 2 **$125M** per 3 days · Tier 1 **$200M** per 7 days · Silent Rat **$400M** per 14 days. Tiers you already own stay yours.',
      '**Lower rat minimums:** you can now rat players whose wallet is worth at least: Tier 5 **$5M** · Tier 4 **$10M** · Tier 3 **$15M** · Tier 2 **$20M** · Tier 1 **$35M** · Silent Rat **$50M**.',
      '**New antivirus prices** (matching the rat shop): Avast **$25M** · McAfee **$50M** · Norton **$100M** · Malwarebytes **$125M** per 3 days · Kaspersky **$200M** per 7 days · Aid **$400M** per 14 days. Antivirus you already own stays yours.',
    ],
  },
  {
    version: '0.12',
    hold: 'dec10',
    date: '2026-12-10',
    title: 'Cheaper usernames',
    changed: [
      '**Usernames cost less:** 3 letters **$300M** · 4 **$150M** · 5 **$100M** · 6 **$75M** · 7 **$50M** · 8 **$25M** · 9+ **$10M**. 2-letter names are still ticket only. Names you already own stay yours.',
    ],
  },
  {
    version: '0.11',
    date: '2026-12-10',
    title: 'Drop cats & usernames',
    added: [
      '**`!cat drop`:** get rid of a Scared Cat you own. Pick it from the list (or `!cat drop 123`), check its card, and press **Drop**. It is deleted for good and you get nothing back. You can only drop your own cats.',
      '**`!username drop <name>`** now only gives up **your own** usernames, the same for everyone. Nobody can drop other players\' usernames anymore.',
    ],
  },
  {
    version: '0.10',
    date: '2026-12-10',
    hold: 'packs', // shown once packs are released
    title: 'Packs',
    added: [
      '**`!packs`:** six packs to open: **Common** $2M · **Rare** $5M · **Epic** $15M · **Legendary** $40M · **Mythic** $100M · **Celestial** $250M. Pick one to see its odds, press **Buy & Open**, watch it open, and see what you pulled.',
      'Each pack is one pull: **coins**, a **username ticket**, or a brand-new **Scared Cat** (never one from the shop). Legendary, Mythic and Celestial packs can pull a **Mythic** cat.',
      '🎄 The **Celestial Pack** can also pull an **Xmas** cat: **1 in 777** (about 0.13%).',
      '🎟️ **Username tickets:** a 3-letter ticket makes your next `!username claim` of a 3-letter name **free** (normally $300M), once. Every length has its own ticket (9+ covers any longer name), and bigger packs give shorter ones. Your tickets show on `!usernames`.',
      '🎟️ **2-letter tickets:** 2-letter usernames are **locked** for everyone. The only way to claim one is a very rare 2-letter ticket from a **Mythic** or **Celestial** pack, and it unlocks **one** claim.',
      '🎟️ The **Mythic Pack** can also give **3-letter** (1 in 433) and **4-letter** (1 in 72) tickets.',
      '🎟️ The **Legendary Pack** can also give **4-letter** (1 in 249) and **5-letter** (1 in 83) tickets.',
      '🎟️ The **Epic Pack** can also give **5-letter** (1 in 559) and **6-letter** (1 in 168) tickets.',
      '🚀 **Boosters:** packs can give a **VC & chat booster** (every voice and chat reward pays more for a few hours, starting right away) or a **daily booster** (your next `!daily` pays more). Common: 2x for 1h or +25% · Rare: 3x for 2h or +35% · Epic: 4x for 3h or +45% · Legendary: 5x for 4h or +50% · Mythic and Celestial: 5x for 5h or +55%. Getting another VC booster while one is running adds its time.',
      '🏆 **Special prizes:** **1 month of VC God** (only in **Celestial** packs) and **1 month of VC Boss** (only in **Mythic** packs). **Only one of each exists**: once someone pulls it, it is gone for good! And **Free Discord Nitro** can come out of **Mythic** and **Celestial** packs.',
      '**Open 1, 5 or 10 at once:** 5× and 10× open together with one animation and list every pull, with your best pull on the card. `!pack open epic 10` skips the menu. On average a pack pays back about 80% of its price, so big pulls are the exciting part.',
    ],
  },
  {
    version: '0.9',
    date: '2026-12-10',
    title: '50 new Scared Cats',
    added: [
      '**50 new Scared Cats** in `!shop`: Pumpkin, Wizard, Santa, Reindeer, Gingerbread, Kraken, Samurai, Dragon, Aurora, Constellation, Vortex, Halo, **Monarch** and more. From **$60M** (Checkers) to **$500M** (Monarch), with the same rarity tiers as the others.',
      '**Editions:** every numbered cat is still one-of-one. When every regular design has been bought, a **new edition** starts: the same designs again with new numbers, backdrops and symbols.',
    ],
    changed: [
      '**New cats every 2 hours** (was every 6 hours). Each drop has a **35% chance** of a **Mythic**. Mythics are never remade: when one is bought it is gone for good.',
      '**No more refills:** each drop is 12 cats. When one is bought, its spot stays empty until the next drop.',
      'The second batch of cats (Mocha, Cow, Lovebug and the rest) has left the shop. If you own one, you keep it.',
    ],
  },
  {
    version: '0.8',
    date: '2026-12-10',
    hold: 'ranks', // shown once the season ends and the new ranks start
    title: 'Mythic & Celestial ranks',
    added: [
      '**New top rank: Celestial** at **$2B** duel winnings (season reward **$2.5B**).',
      '**Mythic is now 3 ranks** with new icons: **Mythic 3** at $250M duel winnings, **Mythic 2** at $375M and **Mythic 1** at $575M.',
    ],
    changed: [
      '**Top ranks rebalanced:** Diamond 1 ($170M) → Mythic 3 **$250M** → Mythic 2 **$375M** → Mythic 1 **$575M** → Divine **$875M** → Infinity **$1.3B** → Celestial **$2B**. Season rewards: Mythic 3 $315M · Mythic 2 $470M · Mythic 1 $720M · Divine $1.1B · Infinity $1.625B · Celestial $2.5B. These start with the new season.',
    ],
  },
  {
    version: '0.7',
    date: '2026-12-09',
    title: 'Rewards, gifts & new shops',
    added: [
      '**`!gifts off`:** stop other players sending you gifts. Anyone who tries sees *This person is not accepting gifts.* `!gifts on` turns them back on, and `!gifts` shows your setting.',
    ],
    changed: [
      '**Voice and chat rewards lowered:** each reward in a row pays $100k → $400k → $1M → $2.5M → $5M → $7.5M → $10M → $13.5M → **$20M**, then starts over. A full 9-hour voice streak pays **$60M** in total. Chat pays the same steps every 750 messages.',
      '**`!rat shop` and `!malware shop` are now dropdowns:** pick a miner or antivirus to see what it does and its price, then press **Buy**. Much shorter than the old list.',
      '**New icons** for rats and antivirus across the bot.',
    ],
    fixed: [
      '`!help` shows the new voice and chat reward amounts.',
    ],
  },
  {
    version: '0.6',
    date: '2026-12-09',
    hold: 'trade', // shown after !release trade
    title: 'Trading',
    added: [
      '**`!trade @user`:** swap coins, usernames and Scared Cats with another player. They get **30 seconds** to accept, then you each fill your box and both press **Confirm**. If either box changes, both confirms reset, and nothing moves until you both confirm.',
      '**Pick from your inventory:** **Add username** and **Add cat** open a dropdown of what you own (25 per page with Back/Next), and you can pick several at once. No typing names or numbers.',
    ],
  },
  {
    version: '0.5',
    date: '2026-12-09',
    title: 'Updates page & small fixes',
    added: [
      `\`${P}updates\` (this page): pick any update from the dropdown to see what changed.`,
    ],
    changed: [
      '`!scan` shows amounts short and clean: **$121M**, **$29.6B**, **$561B**, and big coin amounts like **342k XMR**.',
      '**Limbo** is down for maintenance for now.',
    ],
  },
  {
    version: '0.4',
    date: '2026-12-09',
    hold: 'rats', // shown after !release rats
    title: 'Rats & antivirus rebalance',
    changed: [
      '**Miners cost more:** Silent Rat **$650M per 14 days** (renew to keep it; your silent miners pause if it runs out) · Tier 1 **$300M** per 7 days · Tier 2 **$150M** per 3 days · Tier 3 **$75M** · Tier 4 **$25M** · Tier 5 **$5M**. Miners you already own keep working.',
      '**Miners mine more** to match their price: Tier 2 $700k–$2.1M every 2 min · Tier 3 $500k–$1.6M every 3 min · Tier 4 $250k–$700k every 4 min · Tier 5 $60k–$180k every 5 min.',
      '**Rat minimums:** you can only rat players whose wallet is worth at least: Tier 5 **$2.5M** · Tier 4 **$10M** · Tier 3 **$25M** · Tier 2 **$50M** · Tier 1 **$100M** · Silent Rat **$200M**.',
      '**Antivirus costs more:** Aid **$650M** · Kaspersky **$300M** · Malwarebytes **$150M** · Norton **$75M** · McAfee **$25M** · Avast **$5M**. Antivirus you already own stays yours.',
      '**Top antivirus are now rented:** Aid **$650M per 14 days** · Kaspersky **$300M per 7 days** · Malwarebytes **$150M per 3 days**. Renewing adds days on top of the time left; when one runs out you fall back to your best one-time antivirus (Norton, McAfee, Avast).',
      '**Refunds:** because of the new prices, every miner tier, Silent Rat and antivirus was taken back and **refunded in USDT** at the price you paid. Check your DMs, then buy again with `!rat shop` and `!malware shop`.',
      '**Antivirus blocks more:** every antivirus now stops miners much more often. Aid blocks Silent Rat 75% of the time (was 50%). See the chances in `!malware shop` and `!rat shop`.',
    ],
  },
  {
    version: '0.3',
    date: '2026-12-09',
    title: 'Usernames',
    added: [
      '**Equip a username:** open `!usernames` and pick one of your names from the dropdown (or `!username equip <name>`). It shows in your wallet, on `!stalk` and on the leaderboard. `!username unequip` hides it.',
    ],
    changed: [
      '`!usernames` is now a short card with a **dropdown** of your names instead of a long list.',
      '**New username prices:** 3 letters **$750M** · 4 **$550M** · 5 **$250M** · 6 **$150M** · 7 **$100M** · 8 **$50M** · 9+ **$25M**. Names you already own keep what you paid.',
      '**Username cap:** you can have up to **50 usernames** (claimed, bought, won or gifted). If you already have more than 50 you keep them all, but you can\'t get more until you\'re under 50.',
    ],
    fixed: [
      '`!usernames` no longer errors for players who own lots of names.',
    ],
  },
  {
    version: '0.2',
    date: '2026-12-09',
    title: 'New cats & shop drops',
    added: [
      '**49 new regular Scared Cats**, from **$60M** (Mocha) to **$500M** (Cherub): Cow, Shark, Witch, Agent, Gamer, Nine Tails, Vampire, Butterfly, Royal and more.',
      '**Shop drops:** everyone sees the same **12 cats**. Every **6 hours** (1am, 7am, 1pm, 7pm Eastern) the whole shop is replaced with **12 new cats**. Each drop has a **35% chance** to include a Mythic.',
      '**Every cat exists only once.** When a cat is bought it\'s gone for good, and a different cat takes its spot until the next drop.',
    ],
    fixed: [
      'New cats now drop right on time, even if nobody has the shop open.',
      'All cats now stand on the same floor at the same size (no more floating or tiny cats).',
    ],
  },
  {
    version: '0.1',
    date: '2026-12-09',
    title: 'Mythic Scared Cats',
    added: [
      '**Mythic Scared Cats:** 50 brand-new one-of-one cats, numbered **#1** (Event Horizon) to **#50** (Lynx), costing **$1B to $5B**. The cooler the Mythic, the rarer it is.',
      'Mythics have a dark grey backdrop, a glowing rainbow frame, and a number ribbon in the cat\'s own color.',
      '**Rarity badges** on every cat (common, uncommon, rare, epic, legendary, mythic), each with its own glowing frame color.',
    ],
    changed: [
      'Every regular cat now has a number in order, starting at **#51**. Your cats, gifts and logs use the new numbers.',
      'Prices of $1B and up show as **$4.84B** instead of $4840M.',
    ],
    fixed: [
      'The number ribbon on cat cards now reaches the frame, and numbers are centered on it.',
      'Duplicate Mythics in the shop were removed.',
    ],
  },
];

const fmtDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function page(ctx, u) {
  const section = (label, items) => (items?.length ? `**${label}**\n${items.map((x) => `• ${x}`).join('\n')}` : null);
  return makeEmbed({
    user: ctx.user,
    title: `Update ${u.version}`,
    color: COLORS.info,
    description: [`### ${u.title}`, section('Added', u.added), section('Changed', u.changed), section('Fixed', u.fixed)].filter(Boolean).join('\n\n').slice(0, 4000),
    footer: `${fmtDate(u.date)} · pick another update below`,
  });
}

// Dropdown like the wallet's coin menu: "Update 0.3" with its title and date under it; the open one is ticked.
const menu = (list, shown, off = false) => [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
  .setCustomId('upd_pick').setDisabled(off).setPlaceholder('Pick an update')
  .addOptions(list.slice(0, 25).map((u, i) => ({
    label: `Update ${u.version}${i === 0 ? ' · newest' : ''}`,
    value: u.version,
    description: `${u.title} · ${fmtDate(u.date)}`.slice(0, 100),
    default: u.version === shown,
  }))))];

export const updatesCommand = {
  name: 'updates', aliases: ['update', 'changelog', 'news', 'whatsnew'], category: 'basics',
  usage: 'updates [version]', description: "See what's been added and fixed in the bot",
  details: `\`${P}updates\` shows the newest update. Pick any other update from the dropdown, or open one directly with \`${P}updates 0.2\`.`,
  async run(ctx) {
    const list = UPDATES.filter((u) => visible(ctx.store, u)); // held updates show once they're released
    const want = ctx.args[0]?.replace(/^v/i, '');
    let shown = (list.find((u) => u.version === want) ?? list[0]).version;
    const get = () => list.find((u) => u.version === shown);
    const msg = await ctx.reply({ embeds: [page(ctx, get())], components: menu(list, shown) });
    if (!msg?.createMessageComponentCollector) return msg;
    const col = msg.createMessageComponentCollector({ time: 180_000 });
    col.on('collect', safeHandler('updates', async (i) => {
      shown = i.values[0];
      await i.update({ embeds: [page({ ...ctx, user: i.user }, get())], components: menu(list, shown) });
    }));
    col.on('end', () => msg.edit({ components: menu(list, shown, true) }).catch(() => {}));
    return msg;
  },
};
