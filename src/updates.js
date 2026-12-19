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
    version: '0.31',
    date: '2026-12-19',
    title: 'Realistic economy, heists, hits, watches & more',
    added: [
      '🪙 **Meme coins:** **SHIB, PEPE, BONK, WIF, FLOKI** and **POPCAT** join the real coins — hold, swap, send and trade them like any other.',
      '💵 **Money laundering:** money from crimes (callers, hackers, rats) now comes in **dirty**. Clean it by **swapping** it into other coins a few times. Random **audit sweeps** can seize a slice of any dirty money you\'re sitting on.',
      '🏦 **`!heist`:** rally a crew for a bank heist. Everyone antes in, the crew shares one roll, and a **bigger crew means better odds**. Pull it off and the payout is split.',
      '🔪 **`!hit`:** put an **anonymous** bounty on a player (`!hit @player <amount>`). Only the new **Assassin** job can see the board and collect — they call the target and get them to deposit.',
      '🕵️ **Assassin** job: see the hit board and collect bounties.',
      '⌚ **Swiss Watches** are now in the item shop: **18 designs** from **$95** to **$750**, plus Mythic watches — they work just like cats, Ribits, Dolls and Dogs.',
      '🎲 **2v2 dice duels:** team up with `!dice @teammate @opp1 @opp2 <coin> <amount>` for 2‑on‑2 duels.',
      '🏷️ **`!cat badge <number>`:** set one of your **Mythic** cats as your badge — its picture shows on your wallet (`!bal`) instead of your avatar. One at a time; `!cat badge off` removes it.',
    ],
    changed: [
      '💲 **Realistic prices:** the whole economy was rescaled to real dollar amounts. **Jobs** pay **$27–$100/hour**, **packs** are **$2–$250**, **shop** collectibles **$60–$5,000** (Mythics $1,000–$5,000), **daily** is **$50–$500**, and coin prices are the real market prices. Balances were reset to a fresh start so everything lines up.',
      '🏆 **Rank rewards rescaled** to match: season payouts run from **$1** (Bronze 3) up to **$60,000** (Celestial). Everyone\'s rank progress was reset for the fresh season.',
      '🎨 **New Scared Cat artwork:** every Scared Cat design got a fresh look.',
      '💎 **Nitro** still shows in packs but can **no longer be won**.',
    ],
  },
  {
    version: '0.30',
    date: '2026-12-11',
    title: 'Vaults, jobs & 100× packs',
    added: [
      '🔐 **`!vault`:** lock coins away in a vault (only in the bot chat). Press **Create vault**, pick a name and a **4-number password**, and the password is DMed to you. Your vault ID (like `a7f2c9`) is shown when you make it: **don\'t forget it**.',
      '🔑 **Open a vault** with `!vault <id>` and its password. It looks like your wallet: balance, coins and who moved what. **Deposit** moves coins in, **Withdraw** moves them to your wallet. **Anyone** with the ID and password can open it and take coins out.',
      '💣 **Breach a vault:** crack someone else\'s 4-number code in **4 guesses** within 3 minutes (🟩 right spot, 🟨 wrong spot, ⬛ not in the code). Crack it and the vault opens for you. One breach every 30 minutes, and you can\'t breach your own.',
      '📈 **Vault interest:** the more you keep in your own vault, the more extra you earn on **gambling wins** and **job pay**: $100M+ = +5%, $500M+ = +20%, $1B+ = +35%, $5B+ = +45%, $10B+ = +52%, $50B+ = +58%, $100B+ = +63%, $500B+ = +67%, $1T+ = +70%.',
      '🏦 **One vault each.** It\'s free; to make a new one, empty your old vault first and pay **$660M** (the old one closes). 5 wrong passwords lock you out for 10 minutes.',
      '💼 **`!jobs`:** apply for a job by answering a couple of questions. You get a DM when you\'re accepted or denied. Every job pays you in USDT **every hour**:',
      '💻 **Cybersecurity** · $70M–$145M/hour · gets a DM when someone is ratted and can clear rats with `!malware clear @user` (if that player has an antivirus).',
      '🏦 **Banker** · $60M–$150M/hour · gets a DM for every vault breach, deposit and withdrawal.',
      '🎤 **Event Host** · $59M–$119M/hour · controls the lottery: `!lottery draw`, `time 2h`, `length 6h`, `bonus $50m` (house adds to the pot) and `here`.',
      '🎨 **Designer** · $62M–$127M/hour.',
      '💬 **Support** · $35M–$95M/hour.',
      '🎁 **Packs:** open **100 at once** (`!pack open epic 100` or the 100× button). You get a summary and your 10 best pulls.',
    ],
    changed: [
      '🎟️ **`!lottery`** can now get a 🎁 **house bonus** from Event Hosts. It adds to the prize but doesn\'t change anyone\'s chance.',
      '🎈 **`!pump`** no longer shows the "% safe" line.',
    ],
  },
  {
    version: '0.29',
    date: '2026-12-11',
    title: 'Calm Dogs, live games & new stats',
    added: [
      '🐶 **Calm Dogs** in the item shop (`!shop`): 46 plush dogs from **$95M** (Void Pup) to **$750M** (Hellfire Pup). They work just like cats, Ribits and Dolls.',
      '🔴 **`!plinko`** can drop **1, 5 or 10 balls** at once.',
    ],
    changed: [
      '🎬 **`!crash`, `!limbo`, `!roulette`, `!plinko`, `!wheel` and `!chicken`** now play like a live video.',
      '📈 **`!net`** is a dashboard: net P&L, wagered, win rate, rounds and a daily chart you can flip by month.',
      '📊 **`!stats`** has a new look: rank progress, profit & loss, balance, rounds, day streak and your records.',
      '🎯 **`!limbo`** odds are better: the house edge went from 10% to **1%** (e.g. 2x now wins 49.5% of the time, up from 45%).',
      '🛒 The item shop now has **50 items**, a random mix of Scared Cats, Ribits, Dolls and Calm Dogs.',
      '🔒 **Packs:** you can only pull **one** 2-letter ticket, Nitro, Scared Cat, Ribit, Doll and Calm Dog from packs. After a 3/4-letter ticket you can\'t pull that kind again until you\'ve opened **100 more packs**.',
    ],
  },
  {
    version: '0.28',
    date: '2026-12-11',
    title: 'Pump & a new Limbo look',
    added: [
      '🎈 **`!pump <coin> <amount>`:** pump the balloon to raise your multiplier, from **1.23x** up to **152.15x**, and cash out before it pops.',
    ],
    changed: [
      '🎯 **`!limbo`** has a new look: recent results along the top and the roll shown big, with a green (win) or red (loss) card.',
    ],
  },
  {
    version: '0.27',
    date: '2026-12-11',
    title: 'Mythic Ribits & Mythic Dolls',
    added: [
      '🐸 **15 Mythic Ribits**, numbered **#R1–#R15**, from **$1B** (Moonpearl) to **$5B** (Phoenix Ribit). One of each exists, with the grey backdrop and glowing mythic frame. Each hourly shop has a **30% chance** of one, and they can be pulled from **Mythic** and **Celestial** packs.',
      '🪡 **9 Mythic Dolls**, numbered **#-1 to #-9**, from **$1B** (Rosehex) to **$5B** (Invisible Hex). Each hourly shop has a **25% chance** of one, and they can be pulled from **Celestial** packs.',
      'Use the new numbers anywhere: `!gift @user cat R1`, `!qs cat -1`.',
    ],
  },
  {
    version: '0.26',
    date: '2026-12-11',
    title: 'Item shop: Ribits & Dolls',
    added: [
      '🐸 **Ribits:** 104 collectible frogs from **$95M** to **$750M**, with the same rarities, backdrops and rings as Scared Cats.',
      '🪆 **Dolls:** 33 collectible voodoo dolls from **$95M** (Burlap) to **$750M** (Galaxy Doll).',
      'Ribits and Dolls work just like cats: buy, gift, trade, pull from packs and quick sell them.',
    ],
    changed: [
      '🛍️ The shop is now the **Item shop**: **35 items** every hour, a random mix of Scared Cats, Ribits and Dolls, shown in a random order (**Sort** still switches to price or number).',
    ],
  },
  {
    version: '0.25',
    date: '2026-12-11',
    title: 'Inventory & quick sell',
    added: [
      '⚡ **`!qs` (quick sell):** sell a cat, Ribit, Doll or username ticket straight back to the bot for **80%** of its value, paid in USDT. It opens a small panel with a dropdown that **only you can see**.',
    ],
    changed: [
      '🎒 **`!cats` is now `!inv` (Inventory):** see everything you own. `!inv @user`, `!inv gift` and `!inv drop` work like before, and `!cats` still works too.',
    ],
  },
  {
    version: '0.24',
    date: '2026-12-11',
    title: 'Username market (!frag) redesign',
    changed: [
      '`!frag` now looks like a real auction board: **Top Auctions**, minimum bid, time left and the end date for every name.',
      'Under each name you see **who is selling it**. Names the seller bought, traded for or was gifted are tagged **Resale**.',
      'Names show up on the board as soon as they\'re listed and disappear when they\'re taken down or sold.',
      '`!frag <name>` for a name that isn\'t for sale now shows who it **belongs to**, with their profile picture.',
    ],
  },
  {
    version: '0.23',
    date: '2026-12-11',
    title: 'Packs, rewards & limbo',
    changed: [
      '🎙️ **Voice and chat rewards buffed again:** up to **$375M** for 9 hours of activity.',
      '📦 **Packs rebalanced:** every pack now pays back about **65%** of its price on average (some players were pulling far too much).',
      '🎟️ After you pull a **2-letter ticket** or **Nitro**, you can\'t pull that one again until you\'ve opened **100 more** Mythic or Celestial packs.',
      '🐀 **Owners are no longer rat immune:** anyone can be ratted.',
    ],
    added: [
      '🚀 **`!limbo` is back** as a game.',
    ],
    fixed: [
      '🛡️ **Antivirus:** after `!malware`, your protection now only starts once **every** miner is gone. Before, it could say "protecting you" while a Silent miner that resisted removal was still mining.',
    ],
  },
  {
    version: '0.22',
    date: '2026-12-11',
    title: 'Lottery',
    added: [
      '🎰 **`!lottery`:** buy in with any amount; the more you put in, the higher your chance to win. Every **12 hours** one winner takes the whole pot, then a new round starts.',
    ],
  },
  {
    version: '0.21',
    date: '2026-12-11',
    title: 'Forex trading',
    added: [
      '📈 **`!fx` (forex trading):** trade EUR/USD, GBP/USD, USD/JPY, AUD/USD and USD/CAD with live charts, **1–100× leverage**, take-profit and stop-loss. Play money only.',
    ],
  },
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
