# 🎰 Crypto Casino Bot

A Discord casino bot that uses **fake** crypto: BTC, ETH, USDT, USDC, SOL, XRP, BNB, DOGE, LTC and XMR.
Every coin is play money stored in `data.json`, but each coin is valued at its **real-world price**, refreshed every minute
from CoinGecko's free API. When BTC goes up or down in real life, it goes up or down in the casino too.
Commands use the **`!`** prefix.

## Setup

1. **Install Node.js 18 or newer** from https://nodejs.org
2. **Create the bot**
   - Go to https://discord.com/developers/applications → **New Application**
   - Open **Bot** → **Reset Token** → copy the token
   - On the same **Bot** page, turn ON **Message Content Intent** and click Save. The bot can't read `,` commands without it.
   - Open **OAuth2 → URL Generator**, tick `bot`, then under Bot Permissions tick
     `View Channels`, `Send Messages`, `Embed Links`, `Read Message History`, `Add Reactions`. Open the link to invite the bot.
3. **Configure**: copy `.env.example` to `.env` and paste your token into `DISCORD_TOKEN`.
4. **Run** (in this folder):
   ```
   npm install
   npm start
   ```

## Commands

| Command | Aliases | What it does |
|---|---|---|
| `!help [command]` | | Command list, or details for one command |
| `!updates [version]` | `!changelog`, `!news` | What's new, as numbered updates (**Update 0.1, 0.2, …**). Opens the newest; a dropdown like the wallet's lists every update with its title and date. `!updates 0.2` opens one directly. Add a new update at the top of `UPDATES` in `src/updates.js` with the next version number |
| `!balance [coin] [@user]` | `!bal` `!b` | Opens your wallet: portfolio total, a coin dropdown (logo, balance, $ value), and a page per coin with balance, price, 24h change, 7-day chart and recent activity, plus **Send** (pick a player + amount), **Receive** and **Swap** buttons. use `!stalk @user` for someone else's |
| `!stalk <@user\|userID> [coin]` | | Shows another player's balance: total and every coin they hold, or just one coin |
| `!hide [on\|off]` | `!unhide` | For wallets worth **$2m or more**: hides your wallet from `!stalk`, opens `!bal` privately, and keeps you off the money leaderboards (Richest, Wagered, Profit). You still show on the Ranked board. Only applies while you're at $2m+; drop below and you show up again until you're back up |
| `!spy buy [coin]` | `!spyglass` | **Spy perk**: one-time **$5,000,000**, paid from your biggest coins or all in one coin (`!spy buy sol`), after a Confirm button. Once owned, `!stalk @user` / `!spy @user` shows wallets even if they used `!hide` (marked "🕵️ Spy"). Leaderboards still leave hidden players off |
| `!daily` | `!d` | **2 claims a day** (every 12h): each is a **random coin worth $10k–$50k**, +10% per streak day (up to +70%; the streak counts days, not claims) |
| `!vc [@user]` | `!voice` `!vchours` | Voice chat hours. **Every full hour in a voice channel pays $100k of a random coin** (streak: rewards in a row pay 1x → 4x → 10x → 25x → 50x → 75x → 100x ($10M) → 135x → 200x ($20M), then back to 1x; a full 9-hour streak pays $60M; 30+ min inactive also resets it), and the bot pings you in that voice channel's chat (`!vc notify off` turns the ping off; you're still paid). AFK channel and bots don't count; progress is kept if you leave |
| `!chat [@user]` | `!messages` `!msgs` | Chat rewards. **Every 750 messages you send pays $100k of a random coin** (streak: rewards in a row pay 1x → 4x → 10x → 25x → 50x → 75x → 100x ($10M) → 135x → 200x ($20M), then back to 1x; 30+ min inactive also resets it), and the bot pings you in that channel (`!chat notify off` turns the ping off; you're still paid). Messages under 20 seconds apart, under 4 characters, and bot commands don't count |
| `!notify off\|on` | `!pings` | Turns your own voice **and** chat reward pings off or on in one go (you're still paid). Owners: `!vc notify all off\|on` and `!chat notify all off\|on` turn that ping off or on for everyone |
| `!prices [coin]` | `!p` `!price` | Live prices, 24h change and 7-day charts, or one coin in detail (1h/24h/7d, high/low, rank, market cap) |
| `!swap` | `!convert` | Opens a swap menu: From/To dropdowns, flip, 25% / 50% / Max, type an amount (`0.5` or `$10`), live quote, then Swap. `!swap sol eth $10` swaps instantly (0.5% fee) |
| `!clean all <coin>` | `!cleanall` | Turns every coin you hold into one coin at live prices, e.g. `!clean all eth` (0.5% fee). **Owners:** `!clean net @user` resets that player's net profit/loss to $0 (also their best win / worst loss); bets and total gambled are kept. `!clean net` alone resets your own |
| `!send <@user> <coin> <amount>` | `!pay` `!give` | Give coins to another player |
| `!trade <@user\|userID>` | `!tr` `!exchange` | **Trade with another player.** Sends a request they have **30 seconds** to accept (auto-declines after). Then a trade window shows two boxes; each player adds **coins** (any amount, e.g. `0.5`, `$100`, `all`), **usernames** or **Scared Cats** (up to 10 names + cats per side) and presses **Confirm**. Changing either box clears both confirms; nothing changes hands until both confirm, and everything is re-checked first (ownership, balances, `!frag` listings, the 50-username cap). Closes after 5 minutes of no activity. Trades show in `!scan` |
| `!gift @user username <name>` · `!gift @user rat <5-1\|silent>` · `!gift @user antivirus <name>` | `!present` | Buy a rat miner tier, Silent Rat or antivirus **for another player**, paid from your wallet. Usernames you own can be given away for free (`!gift @user <name>`). You confirm first; they get pinged with a Telegram-style gift card and a DM |
| `!gifts <off\|on>` | | **Turn gifts to you off or on.** With gifts off, nobody can send you cats, usernames, rat miners or antivirus with `!gift`, `!username gift` or `!cats gift`. `!gifts` on its own shows your setting. Trades still work |
| `!shop` | `!store` | **Scared Cat collectibles**, **$60M to $5B**. 6 cats per page with prices; sort by price or number; pick one from the menu to buy for yourself or **as a gift** (pick who gets it; they're pinged and DMed). There are 99 regular cat designs, priced by looks from $60M (Tabby and Mocha, the plainest) to $500M (Black Hole and Cherub, the best looking); better-looking ones are also rarer. There are also 50 **Mythic** cats, **$1B** (Lynx) to **$5B** (Event Horizon), priced by how cool they look and shown with a glowing MYTHIC frame. Mythics are one-of-one and numbered **#1** (Event Horizon) to **#50** (Lynx); every other cat is numbered in order from **#51**. Every card shows its rarity (common, uncommon, rare, epic, legendary, mythic) with a matching glowing frame. **Everyone sees the same shop: 12 cats.** Every 2 hours the whole shop is replaced with 12 new cats (a bought cat is not replaced until the next drop), and each drop has a **35% chance** to include a Mythic. **Every cat exists only once:** once bought it's gone from the shop for everyone, for good (a bought cat isn't replaced until the next drop). Purchases show in `!scan` |
| `!packs` | `!pack` | **Packs:** Common $2M · Rare $5M · Epic $15M · Legendary $40M · Mythic $100M · Celestial $250M (ticket/cat odds are lowered in cheaper packs so they average at most 45% of the price, `EXTRA_CAP`). Pick a pack to see its odds, **Buy & Open**, the pack's GIF plays (`assets/packs/<id>.gif`), then the pull is revealed. One pull per pack: coins, a **username ticket** (makes your next `!username claim` of that length free, once; stored as `nameTickets` on the player; shorter tickets in bigger packs; **2-letter names are locked** and can only be claimed with a 2-letter ticket: Mythic ~0.04%, Celestial 0.25%) or a brand-new Scared Cat (never from the shop; Legendary+ can pull a Mythic). Coin payouts are scaled so a pack pays back about 80% on average (`PAYBACK` in `src/packs.js`). `!pack open <name>` opens one straight away |
| `!cat drop [number]` | `!cats drop` | **Throw away one of your own Scared Cats** (pick from a dropdown, 25 per page, or give the number). Shows the cat's card and asks you to press **Drop**. The cat is deleted for good (kept in `cats.dropped` in `data.json` for records) and shows in `!scan` as dropped. Only your own cats: owners can't drop other players' cats |
| `!cats [@user]` | `!mycats` `!collection` | The Scared Cats someone owns, as a picture, with what they're worth. `!cats gift @user <number>` (or `!gift @user cat <number>`) gives one of your cats away for free, or buys a cat listed in `!shop` for them |
| `!username claim <name>` | `!usernames` `!names` | Claim a unique username. **Price by length: 3 letters $750M · 4 $550M · 5 $250M · 6 $150M · 7 $100M · 8 $50M · 9+ $25M** (paid from your biggest coins, after a Confirm button). Each player can have up to **50 usernames** (claimed, bought on `!frag`, won, or gifted; auctions you're winning count too). Anyone already over 50 keeps theirs but can't get more. `!username` lists yours, `!username @user` someone else's, `!username who <name>` shows the owner, `!username release <name>` gives one up (no refund). 3–20 letters, numbers, `_` or `.`; not case-sensitive |
| `!username drop <name>` | | Gives up one of **your own** usernames (same as `!username release`). Nobody can drop other players' usernames, owners included |
| `!username gift <@user\|userID> <name>` | `!username give` | **Buy an unclaimed username for another player** at its normal claim price (3 letters $750M … 9+ $25M), or give a name you own for free. You confirm first; they get the gift card, a ping and a DM |
| `!username equip <name>` | `!username unequip` | **Equip one of your usernames** (or pick it from the menu under `!usernames`). The equipped name shows in your wallet greeting, on `!stalk` and next to you on the leaderboard. If you sell, release or give it away it stops showing |
| `!frag [name]` | `!fragment` | **Username market.** `!frag` shows names On auction / For sale / Recently sold (sort by price or ending soon). `!frag <name>` shows one name with **Buy** / **Place bid** buttons. `!frag sell <name> <price>` lists at a fixed price (`2.5m`, `$500k`). `!frag auction <name> <min bid> [10m–7d, default 1d]` starts an auction. `!frag bid <name> <amount>` must beat the top bid by 5%; your coins are held and returned the moment you're outbid; late bids extend the auction to 5 min. `!frag cancel <name>` removes a listing any time before it sells (if an auction has bids, the top bidder is refunded). Paid from your biggest coins; the seller gets them, no fee. Auctions keep running across restarts |
| `!scan [1d\|7d\|14d] [swaps\|sends\|rats\|usernames\|cats] [@user]` | `!tx` | Every swap, send, rat, **username purchase** (claims, `!frag` buys and auction wins) and **Scared Cat** buy/gift by all players, newest first, with totals. Buttons switch period, filter and pages |
| `!rat <@user\|userID>` | `!miner` | Plants a crypto miner on a player (the bot DMs them a warning) whose **wallet is worth at least your miner's minimum**: Tier 5 $2.5m · Tier 4 $10m · Tier 3 $25m · Tier 2 $50m · Tier 1 $100m · Silent Rat $200m. It mines from their biggest coin until they remove it, at your **miner tier's** rate. `!rat` lists your miners, `!rat stop @user` / `!rat stop all` removes them **Limit:** 5 miners running at once (Silent Rat: 15). |
| `!rat immune [@user]` · `!rat immune list` | | **Owners only.** Makes a player (or yourself) immune to rats and Silent Rat, and removes miners already on them. Run it again to undo |
| `!ban <@user\|userID>` · `!unban <@user\|userID>` | | **Owners only.** `!ban` stops a player using the bot ("banned @user from wam"); any command or button they try just replies "you are banned." They earn no voice/chat rewards and are left off the leaderboard, but **nothing is wiped**: wallet, cats, usernames and stats are kept, and `!unban` gives everything back. `!ban` alone lists banned players. Owners can't be banned |
| `!rat shop` | `!rat upgrade` `!rat buy <tier>` | Buy miner tiers (needed to rat). Tier 5: $60k–$180k every 5 min, $5m once · Tier 4: $250k–$700k every 4 min, $25m once · Tier 3: $500k–$1.6m every 3 min, $75m once · Tier 2: $700k–$2.1m every 2 min, $150m per 3 days · Tier 1: $500k–$2.5m every minute, $300m per 7 days · **Silent Rat** ($1m–$5m every minute, no DM to the victim): $650m per 14 days (renewing adds 14 days; when it runs out your silent miners pause until you renew). Your best active tier applies to all your miners |
| `!malware` | `!antivirus` | Scans your wallet for miners and lists who planted each and how much it took, with a **Remove all** button that stops them, pings the attackers and puts them on a 1h cooldown. Your antivirus decides how long you're then protected |
| `!malware shop` | `!malware buy <name>` | Antivirus (your best active one is used): Avast $5m → 30 min protection · McAfee $25m → 1h · Norton $75m → 5h (these three are one-time) · Malwarebytes $150m per 3 days → 10h · Kaspersky $300m per 7 days → 24h · **Aid $650m per 14 days → 48h, counters Silent Rat** (blocks every normal miner; Silent Rat gets past it 25% of the time, and removing a silent miner works 50% of the time). Without one, removing miners gives no protection. Rentals add their days on top of any time left; when one runs out you fall back to your best one-time antivirus |
| `!net [@user]` | `!wagered` | All-time totals: "Gambled $X total", number of bets, win rate, net profit/loss, best win and worst loss (never expires) |
| `!leaderboard [rich\|wagered\|profit]` | `!lb` `!top` | Top 10 players with medals. Buttons switch between **Richest** (wallet value now), **Wagered** (all-time gambled) and **Profit** (all-time net). Shows your rank if you're outside the top 10. |
| `!history [1d\|7d\|14d]` | `!hist` | Bets, amount wagered and net profit/loss for the last 24h, 7d and 14d, with buttons for a per-game breakdown and recent bets |
| `!coinflip <coin> <amount> <heads/tails>` | `!cf` | 50/50, pays 1.96x. `!cf all [heads/tails]` flips your **whole wallet** (every coin) in one go, after a confirm button |
| `!dice <coin> <amount> <H\|L> <1-100>` | | Rolls 1–100. **H 60** wins if the roll is over 60, **L 40** wins if it's under 40. The crazier the pick, the bigger the multiplier: 1% chance pays 98x, 2% pays 49x, down to 97% chance at 1.01x |
| `!dice @user <coin> <amount>` | | **Dice duel.** Challenges a player (Accept/Decline buttons). Both stakes are held by the bot; players take turns with `!roll` (1–100), higher roll wins the round, ties replay, first to 3 wins the pot. 2 minutes without rolling = forfeit. Stakes are refunded if the bot restarts mid-duel |
| `!roll` | `!r` | Your turn in a dice duel |
| `!b4b <@user\|userID> [coin]` | | **Bet-for-bet duel** (coin defaults to USDT). The other player presses Accept (decline/timeout = nothing moves). Players alternate, 3 turns each, typing how much of their own coin to add to the pot (`250`, `$10`, `half`, `all`, `0`); a turn is rejected if you don't have it. Whoever put in more takes the whole pot, a tie refunds both. `cancel`, a missed turn (60s) or a bot restart refunds every coin to whoever put it in. No house cut |
| `!rank [@user]` | `!ranked` `!elo` | **Ranked (player-vs-player games only: duels, `!b4b` and paid Black Tea)**: your first one makes you 🥉 Bronze 3. Bronze 2/1 at $150k/$300k duel wagered or $300k/$557k duel won; then by duel **won**: 🥈 Silver 3/2/1 $1.1m/$3.1m/$5.1m · 🥇 Gold $8.6m/$12.1m/$18.1m · 💠 Platinum $28.1m/$44.1m/$66.1m · 💎 Diamond $90.1m/$131m/$170m · 🔮 Mythic $255m · 👑 Divine $400m · ♾️ Infinity $650m (**from the next season:** Mythic 3/2/1 $250m/$375m/$575m · 👑 Divine $875m · ♾️ Infinity $1.3B · 🌌 Celestial $2B, switched on automatically when the season ends). Rank-ups are announced after the duel; `!lb ranked` shows the top |
| `!ranked games` | `!rank games` | Lists the games that count toward your rank: dice, coinflip, RPS, blackjack and Connect 4 duels, `!b4b`, and Black Tea games with a buy-in, with how to start each |
| `!rank season` | | **Ranked seasons** (2 weeks, starting at Season 1; Season 10 is called Season X). When a season ends, everyone gets USDT for the rank they finished on, then all ranks reset and a new season starts. Rewards (each more than the least you'd gamble to reach the rank): Bronze 3/2/1 $25k/$400k/$750k · Silver $1.5m/$4m/$6.5m · Gold $11m/$15.5m/$23m · Platinum $35m/$55m/$82m · Diamond $112m/$164m/$212m · Mythic $320m · Divine $500m · Infinity $800m (next season: Mythic 3/2/1 $315m/$470m/$720m · Divine $1.1B · Infinity $1.625B · Celestial $2.5B). Winners get a DM and results are posted where ranked was last played. Owners: `!rank season end confirm` ends it early |
| `!ranks` | `!tiers` `!ranklist` | Picture of every rank with its icon and what it takes to reach it, plus how ranking works |
| `!progress [@user]` | `!rp` `!rankprogress` | Rank-up picture: your rank icon in a ring that fills toward the next rank, the %, what's left to reach it, duel wins and money won |
| `!stats [@user]` | `!duelstats` `!rankstats` `!record` | Ranked stats for this season: rank and progress, wins/losses/draws, win rate, duels, money won/lost, wagered, current and best streak, biggest win, record by game, season reward and past seasons |
| `!cf @user <coin> <amount> [heads\|tails]` | | **Coinflip duel.** You pick a side, they get the other, one flip, winner takes both stakes |
| `!rps @user <coin> <amount>` | | **RPS duel.** Both pick with hidden buttons, then reveal. Ties replay; 60s to pick or forfeit |
| `!c4 @user <coin> <amount>` | `!connect4` | **Connect 4 duel.** Random player starts, take turns with column buttons, first to four in a row takes the pot. 60s per move or forfeit; full board refunds |
| `!bj @user <coin> <amount>` | | **Blackjack duel.** Each plays a hand (Hit/Stand) in turn; closest to 21 wins, bust loses, tie refunds. 60s per turn then auto-stand |
| `!blacktea [coin amount]` | `!bl` | **Word race.** Each round shows letters like **ATE**; everyone types a real word containing them before time runs out (12s, getting faster). Miss and lose a ❤️ (2 each), no repeats, last one standing wins. Free, or add a buy-in (`!bl usdt $10`) and the winner takes the pot. Uses `assets/words.txt` |
| `!slots <coin> <amount>` | `!s` | 3 reels; triples pay 5x–1000x, pairs return your bet |
| `!roulette <coin> <amount> <bet>` | `!rl` | red/black/odd/even/low/high pay 2x, a number pays 36x |
| `!blackjack <coin> <amount>` | `!bj` | Hit / Stand / Double / **Split** buttons; blackjack pays 3:2 |

### Originals

| Command | Aliases | What it does |
|---|---|---|
| `!limbo <coin> <amount> <target>` | `!lim` | Pick a target like `2x`; win if the roll lands at or above it (90% ÷ target chance) |
| `!crash <coin> <amount> [auto]` | `!cr` | Live climbing multiplier; press **Cash out** before it crashes. Optional auto cash-out like `2x` |
| `!mines <coin> <amount> [3\|5\|10\|15\|19]` | `!m` | 25-tile button board (5×5, with the Cash out button on a small message below); reveal gems, avoid mines, cash out anytime |
| `!plinko <coin> <amount> [low\|medium\|high]` | `!pl` | 12-row plinko, up to 170x |
| `!hilo <coin> <amount> [over\|under] [number]` | `!hl` | Roll **0.00–100.00** over or under your number, shown on a red/green slider with Multiplier, Roll Over/Under and Win Chance. Default over 50 (50%, 1.98×). Pick by number (`over 75`, `under 10`), multiplier (`3x`) or chance (`25%`); win chance 0.01–98%, multiplier = 99 ÷ chance. **Bet again** / **Switch** buttons after each roll |
| `!keno <coin> <amount> <numbers \| random N>` | `!kn` | Pick up to 10 numbers from 1–40; 10 are drawn |
| `!tower <coin> <amount> [easy\|medium\|hard\|expert]` | `!dragon` | Climb 8 levels by picking safe tiles, cash out anytime |
| `!chicken <coin> <amount> [easy\|medium\|hard\|hardcore]` | `!road` `!ck` `!chickenroad` | **Chicken Road**: press **Go** to hop one lane at a time; each lane raises the multiplier, a car can hit you. **Cash out** anytime. Easy 24 lanes (10% hit per lane) · Medium 20 (16%) · Hard 16 (30%) · Hardcore 12 (45%). Lane pays 0.99 ÷ survive-chance^lane |
| `!wheel <coin> <amount> [low\|medium\|high]` | `!wh` | Spin a 20-segment multiplier wheel, up to 19.6x |
| `!baccarat <coin> <amount> <player\|banker\|tie>` | `!bc` | Real baccarat rules. Player 2x, Banker 1.95x, Tie 9x |
| `!rps <coin> <amount> [rock\|paper\|scissors]` | | **Win streak vs the house**, shown as a card table picture. Pick ✊ ✋ ✌️ each round: every win doubles your multiplier (1.96x → 3.92x → 7.84x … 1003.52x after 10 wins), a tie means pick again, a loss ends it. **Cash out** after any win |
| `!c4 <coin> <amount> [easy\|normal\|hard]` | `!connect4` | Connect 4 vs the bot. You're red and go first. Win pays Easy 1.5x · Normal 2x · Hard 3x; a full board refunds |

### Sports betting

| Command | Aliases | What it does |
|---|---|---|
| `!sports [league]` | `!sb` `!games` | Live scores and upcoming games for NFL, NBA, NHL, MLB, NCAAF, NCAAB, WNBA, EPL, La Liga, Champions League, MLS. Pick a game for score, records, top performers and odds; bet on moneyline (incl. draw for soccer), spread or total with any coin |
| `!mybets [@user]` | `!slip` | Open bets and recent results |

Data and odds come from ESPN's free public scoreboard (DraftKings lines). Bets close when the game starts and are settled automatically
every 2 minutes once it's final (wins paid at the locked odds, pushes and postponed games refunded, lost stakes go to the house wallet).
The bot posts the result in the channel where the bet was placed.

Interactive games (crash, mines, hi-lo, tower) time out after 2 minutes of no clicks: you're cashed out if you've made a move, refunded if you haven't.


Coins can be typed as the symbol or name (`btc`, `bitcoin`). Amounts accept coin amounts (`0.002`, `1,500`),
**dollar amounts** (`$10`, `$2.50`, `10usd`, and anything with **k** or **m** like `1k`, `2.5m`; converted to the coin at its live price), or `half` / `all`.

**Whole-wallet bets:** `all` (or `max`) with no coin, e.g. `!bj all` or `!mines all`, bets **every coin in your wallet** at once. The game is played with your biggest coin and every other coin wins or loses at the same multiplier. A warning lists everything at stake first. `!bj usdt all` bets just your USDT. (Duels and Black Tea buy-ins use your biggest coin.)
In games the coin and amount can go in either order: `!cf all btc` bets all your BTC (coinflip defaults to heads).

Examples: `!cf btc $10 heads` · `!swap eth usdt $50` · `!send @friend sol $5` · `!cf btc 0.001 heads` · `!slots doge 5k` · `!bj eth half` · `!rl usdt 100 red`

## House wallet

Turned off. `HOUSE_ACCOUNT_ID` in `src/config.js` is `null`, so nobody receives the coins other players lose gambling
or spend in `!rat shop` / `!malware shop`. Those coins just leave the game. Put a user ID back there to turn it on again
(it would only receive shop purchases).

## Coin logos

The logos in `assets/coins/` are uploaded once as the bot's own emojis the first time it starts
(you'll see them under your app's **Emojis** page in the Developer Portal). They work in every server the bot is in.
To change one, replace the PNG, delete the old `coin_xxx` emoji on that page, and restart the bot.

## Live prices

Prices come from https://www.coingecko.com (no account needed). If CoinGecko is down or rate-limits the bot,
it keeps using the last known prices and tries again every minute. If you get rate-limited a lot, make a free
"Demo" API key on CoinGecko and add `COINGECKO_API_KEY=your-key` to `.env`.

## Held updates (`!release`)

Some updates ship turned **off** so a restart doesn't switch them on. They stay off until an owner runs `!release`, and the switch is saved in `data.json`, so it survives restarts.

| Command | What it does |
|---|---|
| `!release` | Shows which updates are held and which are live |
| `!release rats` | Turns on the rats & antivirus rebalance: new miner/antivirus prices and blocking chances, Silent Rat + Malwarebytes/Kaspersky/Aid as rentals, rat minimums. **Also runs the one-time refund** (miners, Silent Rat and antivirus at what players paid, in USDT) and DMs everyone refunded. Runs once only |
| `!release trade` | Turns on `!trade` for everyone (owners can use it while held) |
| `!release all` | Both |

While held, players get the old rat/antivirus prices and rules, `!trade` replies "Trading is coming soon!", and those notes are hidden from `!help` and `!updates`. Owner-only.

## Disabling commands

Only the user IDs in `DISABLE_ADMIN_IDS` (`src/config.js`) can turn commands off:
`!disable <command|all> [#channel|all]` (no channel = this channel, `all` = whole server; `!disable all #general` turns off every command there), `!enable <command|all> [#channel|all]`,
and `!disabled` to list them. Aliases are covered too (disabling `coinflip` also blocks `!cf`). `!disable` and `!enable`
can't be disabled.

## Customizing

Everything adjustable is in `src/config.js`: prefix, coin icons, colors and CoinGecko ids, price refresh rate, daily reward and streaks,
house edge, convert fee and the spam cooldown. Slot odds and payouts are at `SLOT_SYMBOLS` in `src/commands.js`.

## Notes

- **Keep it play-money.** Don't let anyone buy coins or cash them out for anything of real value
  (money, Nitro, real crypto, items). That turns it into real gambling, which Discord's rules and many local laws forbid.
- Games use Node's `crypto.randomInt` for fair randomness.
- A blackjack hand that's in progress when the bot restarts is lost (the bet was already taken).
