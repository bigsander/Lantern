# Lantern

Community-funded prediction markets on Solana. Anyone proposes a yes/no market, the community funds its counterparty vault on a bonding curve, and Yes/No trading opens once the vault is full.

This repo holds the whole protocol:

- **`programs/lantern`**: the Anchor program (accounts, instructions, state machine).
- **`crates/lantern-math`**: the curve, pool and settlement math, integer-exact, with no Solana dependencies.
- **`programs/faucet`**: a devnet-only test-USDC faucet (one instruction, no state). Never deployed to mainnet.
- **The app** (Vite + React + TypeScript): runs on **Solana mainnet** with USDC once the mainnet program is deployed and set up, and on **Solana devnet** until then (test USDC from the faucet, the Devnet beta badge, test markets): real transactions signed in your wallet either way. `VITE_NETWORK` forces one, and `VITE_NETWORK=preview` runs the **preview ledger**: the program's instructions implemented in the browser with the same checks, error codes and math, with nothing sent on-chain.

The design (architecture, accounts, instructions, state machine, math, risks, $LANTERN, parlays) is in **[docs/PROTOCOL.md](docs/PROTOCOL.md)**.

## How a market works

```
propose_market ─► Funding ─(fund reaches target: graduates in the same instruction)─► Trading
                     │ deadline passes                                                   │ close
                     ▼                                                                   ▼
                 Cancelled ─► refund (exact deposit)         propose_resolution (resolver) ─► Resolving
                                                                 48 h, no challenge ─► finalize ─► Settled
                                                                 challenge (+100 USDC) ─► Disputed ─► arbitrate ─► Settled
Settled ─► redeem (1 USDC per winning share, 0.5 on Invalid) · claim_lp (pro-rata) · claim_bond
```

The rules that matter:

- Every Yes + No pair is backed by exactly 1 USDC in the market's vault. After every instruction the program checks `vault ≥ pairs + LP fees + bonds`.
- The vault only pays out by formula. No instruction lets the config authority or the arbitrator move funds.
- No market can get stuck: every deadline can be acted on by anyone (`cancel_unfunded`, `finalize`).

## Run it

```
npm install
npm run dev            # http://localhost:5173: mainnet once deployments/mainnet.json is filled in, devnet until then
npm run dev:devnet     # devnet, whatever the mainnet state: test USDC, faucet, Devnet beta badge, test markets
npm run dev:preview    # preview ledger instead of a chain
npm run build          # type-check + production build into dist/ + per-route HTML (network chosen as for dev)
npm run build:devnet   # the same for devnet
npm run build:preview  # preview ledger, with the preview tools below switched on
npm run preview        # serve dist/ on http://localhost:4173 (add `-- --mode devnet` for a devnet build's share pages)
npm run typecheck      # TypeScript, no build
npm run lint           # ESLint (eslint.config.js): app, server, api, scripts, keeper, tests; `-- --fix` for safe fixes
npm run test:protocol  # math + ledger tests (Node 22.6+; writes/checks tests/protocol/vectors.json)
npm run test:e2e       # browser tests (e2e/, Playwright) on the preview ledger, desktop + phone size; see below
npm run screens -- ../lantern-screens/after   # full-page screenshots of every route at 375, 768 and 1440 px (needs a running dev server)
npm run devnet:smoke   # real devnet transactions through the app's client (needs the deployer keypair; see below)
npm run devnet:lifecycle  # every instruction on devnet: three short markets settled, cancelled and disputed (~4 min)
npm run devnet:leaderboard  # checks leaderboard volume, shares and P/L against the chain itself
npm run mainnet:init   # once, after the mainnet program deploy: Config + treasury (dry run unless --send; docs/mainnet-deploy.md)
npm run check:secrets  # before a push: keypairs, private keys, RPC API keys or .env files in anything git would send (-- --history: old commits too)
npm run rebate         # weekly $LANTERN fee rebates (keeper/rebate.mjs): dry run by default; npm run rebate -- --pay to send
npm run check:deploy -- https://your-site.example   # checks a deployed site: pages, deep links, share pages, card, 404s, headers
```

**Browser tests** (`npm run test:e2e`, config in [playwright.config.ts](playwright.config.ts)) start `npm run dev:preview` on port 5180 and drive it in your installed Google Chrome, at desktop and phone (Pixel 7) size, so there's no browser to download. `PW_CHANNEL=msedge` uses Edge instead; on a machine with neither, run `npx playwright install chromium` and set `PW_CHANNEL=chromium`. They run on the preview's simulated ledger with the demo wallet: nothing is signed, and every request outside the local server is blocked and fails the test, as does any console error. They cover each main page loading without sideways scrolling, search, the watchlist, a demo buy, a declined signature, an over-balance amount, the portfolio (ready to collect, results, history), the leaderboard's URL choices, the phone share sheet, and basic accessibility on every main page (every control has a name, one h1, no skipped heading levels, unique ids). Add `--ui` to watch them run; a failure leaves a screenshot and trace in `test-results/`.

The network is fixed at build time (`vite.config.ts`, which logs its choice): `VITE_NETWORK` picks `mainnet`, `devnet` (`.env.devnet` sets it for the devnet scripts) or `preview` (`.env.preview`). Unset, it's mainnet once `scripts/mainnet-init.ts` has filled in `deployments/mainnet.json`, devnet until then. The RPC is `VITE_MAINNET_RPC_URL` or `VITE_DEVNET_RPC_URL` for that network, else `VITE_RPC_URL`; only that URL goes into the bundle, and mainnet builds stop without one. Every transaction gets a compute-unit limit from its dry run and a priority fee (recent fees on the same accounts, 100,000 to 2,000,000 µlamports per compute unit). Every RPC call in the app goes through one fetch ([src/protocol/devnet/rpc.ts](src/protocol/devnet/rpc.ts)): at most four requests at a time, HTTP 429 and 5xx retried after `Retry-After` or an exponential backoff with jitter, and a shared cool-down after a 429, so a rate limit slows the app down instead of breaking it. Every variable is listed in [.env.example](.env.example).

## Deploy (Vercel)

Import the repository in Vercel (the framework preset is detected as Vite). [vercel.json](vercel.json) sets the build (`npm run build` into `dist/`), the two functions in `api/`, the rewrites and the headers. No variable is required today: until [the mainnet program is deployed and set up](docs/mainnet-deploy.md), the site builds for devnet. Committing the filled-in [deployments/mainnet.json](deployments/mainnet.json) switches it to mainnet; if that build has no mainnet RPC it stops with a message, and Vercel keeps the last good deployment live.

| Variable | Read by | What it's for |
|---|---|---|
| `VITE_MAINNET_RPC_URL` | browsers, set at build | Required for mainnet: a dedicated RPC (Helius, QuickNode…) for visitors. It's compiled into the JavaScript, so use a key locked to your domain. Devnet builds ignore it, so add it any time before launch. |
| `LANTERN_MAINNET_RPC` | functions, at runtime | Strongly recommended: a mainnet RPC for share pages and cards. All functions share Vercel's IP addresses, which the public RPC rate-limits. Stays on the server. |
| `VITE_DEVNET_RPC_URL`, `LANTERN_DEVNET_RPC` | as above | Optional: dedicated devnet RPCs while the site is on devnet. The generic `VITE_RPC_URL` and `LANTERN_RPC` (or `RPC_URL`) apply to whichever network is live. |
| `VITE_NETWORK` | build and functions | Leave unset: it follows deployments/mainnet.json. `devnet` or `mainnet` forces one. |
| `SITE_URL` | build and functions | Optional: your public origin (`https://…`, no trailing slash) for absolute share-image and canonical URLs. Without it, builds use Vercel's production domain (`VERCEL_PROJECT_PRODUCTION_URL`) and share pages use the request's host. |
| `VITE_LANTERN_MINT` | browsers, set at build | Leave unset until $LANTERN launches: the app shows "Token launching soon" until then. Then the mint address (the older name `TOKEN_CA` also works). Balances are read through the mainnet RPC above. |
| `VITE_ANALYTICS` (+ `VITE_ANALYTICS_ID`, `VITE_ANALYTICS_DOMAIN`, `VITE_ANALYTICS_SRC`) | browsers, set at build | Optional product analytics, off when unset: `umami`, `plausible` or `vercel`. See Analytics below. |

Variables read at build time need a redeploy after a change. Never put `KEEPER_KEYPAIR` or any key on Vercel: the rebate keeper runs on your own machine. After each deploy, run `npm run check:deploy -- https://<your-domain>`.

Routing: with `cleanUrls`, Vercel serves `index.html` at `/` only, so the SPA fallback rewrites to `/` (a rewrite to `/index.html` would 404 every deep link). `/api/`, `/assets/` and `/fonts/` are left out of the fallback, so a missing file is a real 404. A tab left open across a redeploy still points at the old build's page files, which are gone; when one fails to load, the app reloads once (Vite's `vite:preloadError`, at most once a minute) instead of showing a blank page.

## Devnet

On devnet (automatically until the mainnet launch, or forced with `VITE_NETWORK=devnet`, `npm run dev:devnet`, `npm run build:devnet`) the app talks to the Lantern program on devnet (addresses in [deployments/devnet.json](deployments/devnet.json)). The faucet, badge, test markets, burner wallet and devnet instructions below never appear on mainnet.

- **Getting started:** connect Phantom, Solflare or Backpack. You need a little devnet SOL for fees (free at faucet.solana.com: choose Devnet, paste your address). Then press **Get 1,000 test USDC** in the wallet menu. That calls the faucet program, which owns the test-USDC mint authority, so no key is shipped in the app.
- **Signing:** every transaction is dry-run on devnet first (`simulateTransaction`, no signature needed). If the program would refuse it (no SOL for fees, a closed market, a moved price), the app says why and the wallet never opens. Then the wallet signs and the app sends through its own devnet RPC, so the transaction goes to devnet whatever network the wallet is set to. Wallets still check transactions on their own network, so set Phantom to devnet (Settings → Developer Settings → Testnet Mode → Solana Devnet). A signing error that looks like a network mismatch says exactly that. Every confirmed transaction has a Solana Explorer link in its toast. If the RPC won't serve the confirmed transaction's logs (rate limits), the dry run's events stand in, so a transaction that landed is never reported as failed.
- **No SOL:** while the wallet has no devnet SOL, action buttons read "Get devnet SOL first" with a faucet link.
- **Short windows:** devnet's Config uses `DEVNET_PARAMS` (`src/protocol/ledger.ts`): trading can close 30 s after funding ends, a proposed outcome can be challenged for 1 minute, and the arbitrator has 5 minutes. Mainnet will use `PARAMS` (1 day, 48 hours, 7 days). Markets copy the windows when they're proposed, so the earlier devnet markets (#0 to #4) keep the long ones. `devnet:smoke` applies them with `update_config`. The UI shows each market's own windows.
- **Test market:** on devnet the Propose page has a **Devnet test market** panel. It creates a market that closes in 2, 5 or 10 minutes with your wallet as its resolver, so the whole lifecycle (fund, trade, propose the outcome, settle, redeem, claim) runs from one wallet in minutes. Step-by-step: [docs/devnet-phantom-test.md](docs/devnet-phantom-test.md).
- **Clock:** deadlines are checked against the chain's clock (the Clock sysvar), which can be seconds off this computer's. Each snapshot reads it, and the app runs on chain time, leaning a second late. Market pages re-read right after each deadline, and the last ten minutes count down in seconds.
- **Reading:** the app builds the same `LedgerData` the preview ledger uses from the chain, so the indexer and every page work unchanged. It reads market and LP accounts, vault balances, your wallet's token accounts and SOL, and every program event from transaction logs. Accounts are read every 20 s while the tab is visible and right after each transaction. Event history is cached in localStorage and only new transactions are fetched.
- **History and rate limits:** each historical transaction costs one `getTransaction` call, which the public RPC rate-limits hard. So history loads after the markets, at most 25 transactions per refresh, and a rate limit just ends that read; the next one resumes where it stopped. Charts, volume and P/L can lag on a first visit. For heavier use set `VITE_RPC_URL` to a dedicated devnet RPC, or add an indexer.
- **Market metadata:** the market account holds the question, `rules_hash` and a 128-byte `rules_uri`. `rules_uri` is `lantern:<category>|<source URL>`, and the rules text goes in a Memo instruction in the propose transaction, verified against `rules_hash` when read back. Everything has to fit in one 1,232-byte transaction, so the propose form shows how many characters of rules are left (about 250 to 400). Mainnet works the same way.
- **Roles on devnet:** the deployer `2dS5…W8R5` is the upgrade authority, config authority, arbitrator and the "resolver council" option. On mainnet, `scripts/mainnet-init.ts` takes the treasury owner, arbitrator and council as options; a multisig is the right home for each, and for the upgrade authority.
- **First visit:** the header's **Devnet beta** badge links to How it works → Try the devnet beta (wallet, devnet mode, SOL faucet, test USDC). The connect dialog repeats the Phantom steps and links wallets to install when none is found.
- **Burner wallet (preview tools only):** in `npm run dev`, the connect dialog offers a burner wallet: a throwaway devnet keypair kept in this browser's localStorage, for trying devnet without an extension. It still needs devnet SOL. It reconnects after reloads until you press Disconnect.

## Share cards (X and other link previews)

Link previews don't run JavaScript, so market links get their card from the server:

- **`/m/<number>`** is the link to share (the market page's **Post to X** and **Copy market link** use it). It returns a small HTML page with the market's own Open Graph and Twitter tags (`summary_large_image`), then forwards people to `/markets/<slug>`. An unknown number gets a 404 page with the site card.
- **`/api/card?id=<number>`** is a 1200×630 PNG: the question, the Yes/No odds bar (or funding progress, the outcome, or "didn't reach its target"), volume and the Lantern logo, in the site's colours and fonts. The page's image URL includes the stage, price and volume, so a re-shared link shows the current odds instead of a cached card.
- **Where the code is:** `server/` (plain Node ESM: `market.mjs` reads the market account, `share.mjs`, `card.mjs`, `routes.mjs` with Web-standard handlers). `api/card.mjs` and `api/m/[id].mjs` mount them as Vercel Functions, and [vercel.json](vercel.json) rewrites `/m/:id` to them. The same config sends link-preview bots that fetch `/markets/<slug>` to the share page, and adds the SPA fallback. Search engines (Googlebot, Bingbot and others) are sent to the same function but get the market as a plain page to index instead (`crawlerPage`: question, stage, odds, volume, funding, closing date, source, canonical URL, no redirect). `/sitemap.xml` is a function too (`handleSitemap`): the static pages from `src/meta.json` plus every on-chain market that wasn't cancelled, cached for an hour; if Solana doesn't answer it still lists the static pages. In `npm run dev` and `npm run preview`, a Vite plugin serves the same routes.
- **Rendering:** satori lays the card out as SVG and resvg turns it into PNG (about 45 KB, 0.2 s once warm). satori can't read woff2, so `server/fonts` holds TTF copies of the site's own fonts, made by `node scripts/card-fonts.mjs` (rerun it only if the fonts change). Questions get smaller type as they get longer and are clamped to 3 or 4 lines, so the odds bar always stays in frame.
- **Absolute URLs:** previews need them. The server uses `SITE_URL` if set, else the request's host. The static pages' share tags use `SITE_URL`, else Vercel's production domain.

## Telegram alerts and bot

Two Vercel Functions, both stateless (no database), with their logic in `server/alerts/` (plain Node ESM) and tests in `npm run test:alerts`:

- **`/api/helius-webhook`**: Helius calls it with each confirmed transaction and it posts alerts to the Lantern Telegram group. (The old address, `/api/telegram-webhook`, is forwarded to it by [vercel.json](vercel.json), so an older Helius setup keeps working.)
- **`/api/telegram-bot`**: Telegram calls it with each message to the bot and it answers commands in the same chat and topic.

**Alerts:**

- **New presale contribution:** SOL sent into the presale wallet while the presale is live, counted the way the /presale page counts it (System transfers into the wallet; nothing from the wallet itself; nothing under `MIN_CONTRIBUTION_SOL`). It shows the amount, the estimated $LANTERN from the page's own maths (`src/lib/presale.ts`, capped at the per-wallet maximum), the sender, and the progress in the page's two stages: toward the soft cap (the 100 SOL initial target), then from it toward the hard cap. "Raised" is the wallet's balance, the same number the page shows.
- **New market proposed:** the question, the vault target, where vault shares start, the Yes price trading opens at, when funding ends.
- **Almost funded (75% and 90%)** and **Vault funded: trading is live (100%):** one alert per line crossed. The `Funded` event carries the vault total after the deposit and the deposit itself, so "before" is total − deposit: an alert fires when before < line ≤ after.
- **Vault backed** (a deposit that didn't cross a line) and **trades** (Yes/No bought or sold, with the odds after it): from `MIN_ALERT_USDC` up, 10 USDC by default. On a buy the amount is what the trader paid, fee included; on a sell what they received.

Every alert has link buttons (the market or the presale page, and the transaction on Solscan). Numbers come from the program's own events and accounts, read from the server-side mainnet RPC.

**Bot commands:** `/presale` (status, raised in SOL and the stage, rate, wallet limits, deadline, vault address), `/stats` (presale raised, markets live and funding, the trading fee split), `/markets`, `/ping` (shows the chat and topic id, for setting up), `/help`.

**Settings** (Vercel → Settings → Environment Variables, Production; then redeploy):

| Variable | Needed | What it is |
|---|---|---|
| `HELIUS_WEBHOOK_SECRET` | yes | A long random string you make up. Helius must send it as the Authorization header. Without it every alert request is refused. |
| `TELEGRAM_WEBHOOK_SECRET` | yes, for the bot | Another long random string (letters, digits, `_` and `-` only). Given to Telegram's `setWebhook` as `secret_token`. Without it every bot request is refused. |
| `TELEGRAM_BOT_TOKEN` | yes | The bot's token from @BotFather. |
| `TELEGRAM_CHAT_ID` | yes | The group's id (`-100…`). Use `/ping` in the group to see it. |
| `TELEGRAM_THREAD_ID` | no | The forum topic alerts go to. |
| `TG_TOPIC_PRESALE`, `TG_TOPIC_MARKETS` | no | Separate topics for presale and market alerts (else `TELEGRAM_THREAD_ID`). |
| `TG_PRESALE_BANNER_URL`, `TG_MARKET_BANNER_URL` | no | An https image posted with each presale or market alert. If Telegram can't fetch it, the alert posts as text. |
| `MIN_ALERT_USDC` | no | The smallest deposit or trade with its own alert, in USDC (default 10). |
| `HELIUS_RPC_URL` | no | A server-side mainnet RPC for the reads (else `LANTERN_MAINNET_RPC`, else the app's RPC). Never sent to browsers. |

The presale's wallet, caps, rate and dates are not settings here: they come from `src/config/presale.ts`, so the alerts, the bot and the page always agree.

**Set up:**

1. Set the variables above and redeploy. The bot must be a member of the group, allowed to post in the topics used.
2. Helius dashboard → Webhooks → New webhook: URL `https://lanternmarkets.fun/api/helius-webhook`, type **Enhanced**, network **mainnet**, transaction types **Any**, account addresses: the Lantern program, `BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY`, and the presale wallet (the address in `src/config/presale.ts`). Authentication header: the same value as `HELIUS_WEBHOOK_SECRET`.
3. Point the bot at its function, once, with the same secret as `TELEGRAM_WEBHOOK_SECRET`: `https://api.telegram.org/bot<token>/setWebhook?url=https://lanternmarkets.fun/api/telegram-bot&secret_token=<secret>&allowed_updates=["message"]`. `getWebhookInfo` shows whether Telegram's calls succeed.

**How it behaves:** without the right secret either function answers 401 and posts nothing. Once a request is authenticated it always answers 200 (Helius and Telegram resend anything else, which would post twice) and logs failures. Failed transactions are skipped. Helius's payload has no program logs, so the alerts read the transaction and the market account from the RPC. The presale settings and maths load as TypeScript (Node's type stripping, Node 22.18 or later); if they ever fail to load, the error is logged and the market alerts carry on. A repeat delivery of the same transaction is skipped while the function instance is warm; after a cold start a Helius retry could post twice, which is the cost of keeping no storage. Messages use Telegram's HTML mode with text escaped and link previews off. Code: `format.mjs` (formatting and threshold maths), `markets.mjs` and `presale.mjs` (the alerts), `telegram.mjs` (posting: topics, banners, buttons), `webhook.mjs` and `bot.mjs` (the two functions).

## Analytics

Off unless a provider is set at build time (Vercel → Settings → Environment Variables, then redeploy). [src/lib/analytics.ts](src/lib/analytics.ts) loads the provider's script and sends the events below; nothing else is tracked, and browsers that send Do Not Track load nothing.

| Provider | Set | What it costs and collects |
|---|---|---|
| Umami | `VITE_ANALYTICS=umami`, `VITE_ANALYTICS_ID=<website id>` | Umami Cloud has a free tier; or host it yourself (`VITE_ANALYTICS_SRC`). Cookieless: page, referrer, browser, device, country. |
| Plausible | `VITE_ANALYTICS=plausible`, `VITE_ANALYTICS_DOMAIN=lanternmarkets.fun` | Paid (a few euros a month), EU-hosted; or self-hosted. Cookieless, same kind of data. |
| Vercel Web Analytics | `VITE_ANALYTICS=vercel`, and switch Web Analytics on in the Vercel project | Page views on every plan; custom events need a paid plan. Cookieless. |

Events (attempts and results are separate, so the funnel shows where people stop): `Market viewed` (market, stage), `Wallet connect opened`, `Wallet connected` (wallet app name, only for connections someone started), `Transaction started` / `Transaction confirmed` / `Transaction failed` (action such as buy, fund, propose, redeem; market; for failures the error's title), `Market shared` and `Rank shared` (X, copy, or the phone's share sheet), `Search used` (that a search happened, never what was typed), `Filter changed` (which filter and its value: category, stage, sort or watching), `Market saved` (Watch pressed) and `Returning visitor` (roughly how long since the last visit). Every event also carries the network. No wallet address, amount or form text is ever sent. Page views come from the provider's script. In `npm run dev`, events are kept in `window.__lanternEvents` to check the wiring. If you switch analytics on, say so in your privacy notice (`src/content/legal.ts`).

## $LANTERN and the weekly fee rebate

- **In the app:**
  - A **$LANTERN** button in the header opens the utility panel: the connected wallet's balance and tier, the tier table, how the weekly rebate works, Early LP access and the contract address. The header button shows the tier once the wallet has one.
  - A dismissible banner under the header (it opens the same panel), and a $LANTERN section on the Vaults page.
  - **Early LP:** where vaults are funded (the Vaults page and each market's funding panel), wallets holding `EARLY_LP_MIN_BALANCE` (100,000) see an "Early LP unlocked" badge; others see how much more they'd need. It's a badge in the app, not a rule in the program: funding stays open to everyone.
  - Before launch (no `VITE_LANTERN_MINT`) all of these say "Token launching soon" and nothing reads balances. Setting the mint shows it with a copy button, Solscan and DexScreener links, and brings the banner back for people who dismissed it.
  - Balances are read from mainnet with one `getTokenAccountsByOwner` call per wallet (cached for a minute), through the app's mainnet RPC and the same rate-limit handling as the rest of the app. Devnet and preview builds don't read balances: the public mainnet RPC refuses requests from web pages (HTTP 403) and mainnet keys stay out of those bundles, so they say balances show on the mainnet app. With preview tools on, `?lantern=250000` pretends the wallet holds that much, to check each tier.
- **Settings:** [src/config/lanternToken.ts](src/config/lanternToken.ts): `LANTERN_TIERS` (Tier 1: 100,000+ for 25% of the protocol's 0.3% fee, Tier 2: 500,000+ for 50%, Tier 3: 1,000,000+ for all of it) and `EARLY_LP_MIN_BALANCE`. The app and the keeper both read this file, so the panel and the payouts can't disagree.
- **Keeper:** [keeper/rebate.mjs](keeper/rebate.mjs).
  - **What it computes:** for one ISO week (Monday 00:00 → Monday 00:00 UTC; default: the last full week), it reads every `Traded` event from the chain and sums each wallet's protocol fee with the program's own split.
  - **Fee check:** in every trade transaction it checks the fee against what the treasury actually received.
  - **Who qualifies:** each wallet's tier is set by its balance of `VITE_LANTERN_MINT` when the keeper runs; below Tier 1 gets nothing. The report and CSV include each wallet's tier.
  - **Dry run (default):** prints a table and writes `keeper/out/rebates-<week>.json` and `.csv`.
  - **`--pay`:** sends the USDC from the treasury and needs `KEEPER_KEYPAIR`, the treasury token account's owner. If the treasury is a multisig, pay from the CSV instead. Every payment carries the memo `lantern-rebate:<week>`, and `keeper/paid/<week>.json` records each wallet as its transaction confirms. Reruns skip paid wallets and stop if the chain shows rebate payments for that week that aren't in the record.
  - **Refuses** to pay a week that isn't over (unless `--allow-open-week`, for tests) and won't pay the treasury's own owner. `--force` overrides the on-chain payment check.
  - Other flags: `--week 2026-W50|current`, `--min-payout`, `--only`, `--no-cache`. For tests, `--min-tokens N` and `--share-bps N` replace the tiers with a single one.
  - **Cache:** transactions it has read are kept in `keeper/cache` (git-ignored), so the `--pay` run after a dry run doesn't read them all again.
- **Run it weekly** (cron or a scheduled job) with a dedicated RPC in `LANTERN_RPC`: it makes one `getTransaction` per program transaction, which the public RPC rate-limits.
- **Eligibility** is the balance when the keeper runs, so a wallet could buy the token just before it runs and sell after. A time-weighted or snapshot-at-a-random-time balance closes that; not built.
- **Market-cap milestones:** [src/config/lanternMilestones.ts](src/config/lanternMilestones.ts) lists "Will $LANTERN hit $X MC?" templates: $50k and $100k `active`, $250k, $500k and $1M `upcoming`. The Markets page shows them as a strip; an active one opens its market (`activeMarketPubkey` if set, else the newest market with exactly that question) or, if there isn't one yet, Propose with the template filled in. On Propose, "Use a $LANTERN milestone template" fills in the question, resolution rule, category and source. Markets made from a template are ordinary Lantern markets: proposed, funded and resolved like any other. To move a target along, change its `status` (and set `activeMarketPubkey` once its market exists).
- **Legal:** a token that pays holders out of protocol fees may be treated as a security in some places. docs/PROTOCOL.md already flags fee-sharing tokens for legal review before launch.

## Program (Rust / Anchor)

Program ID: `BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY` on both networks: **live on devnet** (test USDC, no real money) and ready for mainnet: [docs/mainnet-deploy.md](docs/mainnet-deploy.md) has the exact cost, the commands and how to recover the SOL. Every devnet address (config, test USDC mint, treasury, markets) is in [deployments/devnet.json](deployments/devnet.json). The program keypair and the upgrade-authority keypair live only on the build machine (WSL); never commit them.

Built in WSL (Ubuntu) with **Agave/Solana CLI 4.5.0**, **cargo-build-sbf 4.5.0** (platform-tools v1.57, Rust 1.95) and Anchor 0.31 (program crates; the Anchor CLI is only used for the IDL).

```
cargo test -p lantern-math                                   # math + parity with tests/protocol/vectors.json
cargo build-sbf --arch v3 --manifest-path programs/lantern/Cargo.toml --sbf-out-dir target/deploy      # mainnet binary (the default build)
cargo build-sbf --arch v3 --manifest-path programs/lantern/Cargo.toml --sbf-out-dir target/devnet --features devnet   # devnet binary
cargo build-sbf --arch v0 --manifest-path programs/lantern/Cargo.toml --sbf-out-dir target/deploy-v0   # test binary (--features devnet here and in cargo test for the devnet build)
cargo test -p lantern --test lifecycle -- --nocapture        # the compiled program, end to end, in LiteSVM
anchor idl build -p lantern -o idl/lantern.json              # IDL for the Anchor client
```

**Mainnet and devnet builds.** The default build is the mainnet build:

- **Collateral:** it only accepts Circle's USDC.
- **Time windows:** each must be at least an hour, so no test markets.
- **Size:** it leaves out Anchor's on-chain IDL instructions, the per-instruction log line and the error message text. Logs still carry the error name, which is what the app reads, and the IDL keeps the messages.
- **Rent:** with the size-optimised profile in `Cargo.toml` it's 329,224 bytes instead of 539,352, which is 0.8486 SOL of rent on mainnet instead of 1.3897.

`--features devnet` lifts the mint and window limits (test markets) and keeps the messages.

Deploy and smoke-test on devnet:

```
solana program deploy target/devnet/lantern.so --program-id BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY -u devnet --with-compute-unit-price 10000   # upgrade
cargo build-sbf --arch v3 --manifest-path programs/faucet/Cargo.toml --sbf-out-dir target/deploy
solana program deploy target/deploy/lantern_faucet.so --program-id target/deploy/lantern_faucet-keypair.json
npm run devnet:smoke                                         # LANTERN_DEPLOYER_KEYPAIR=<upgrade authority keypair> on Windows
```

The smoke test sends every transaction through the app's own client (`src/protocol/devnet/lantern.ts`). On its first run it hands the test-USDC mint authority to the faucet's PDA. Faucet program: `Hm6YRMzofuk9WNmTT1mtFsXo1UR1KJ7ENaYNz7R5awFd`, mint authority PDA `6pkaC8GVkiFCRPNKgiCi6XiooiCHzwEgNRwoqt7ZsGeY` (25 KB, up to 10,000 test USDC per call, no rate limit).

Notes:

- **SBPF v3 is required to deploy.** Since SIMD-0500, devnet only accepts new deploys and upgrades built for SBPF v3 (mainnet was scheduled to follow with Agave 4.4). `cargo build-sbf` still defaults to v0, so always pass `--arch v3`. The 2.2 build tools' v3 output is rejected (`invalid file header`); use cargo-build-sbf 4.x.
- **Agave 4 doesn't bundle the build tools.** Install them with `cargo install cargo-build-sbf --version 4.5.0 --locked` (installs `cargo-test-sbf` too).
- **Tests run a v0 build.** LiteSVM 0.6 runs the Solana 2.2 runtime and can't load final v3 binaries, so `lifecycle.rs` loads `target/deploy-v0/lantern.so`: same source, same compiler. The deployed v3 binary is exercised by `scripts/devnet-smoke.ts`. Moving to Anchor 1.x and a current LiteSVM removes the split.
- **Deploy through validators, not RPC.** Leave out `--use-rpc`: through the public devnet RPC, the upload managed ~3 writes a minute. Sent directly to validators, it took 20 seconds. The devnet program account was sized at 700 KB (binary: 539 KB) to leave room for upgrades. On mainnet it's sized to the binary exactly (upgrades grow it automatically), and a paid RPC makes `--use-rpc` the better choice there.
- `scripts/devnet-smoke.ts` sets up devnet once (test USDC mint it controls, treasury, Config with `DEVNET_PARAMS`, applied with `update_config` if they differ), then runs a fresh market through propose → fund → graduate → buy/sell/mint/merge. It checks every fill against `src/protocol/math.ts` and the vault against what the market owes. Negative checks (wrong authority, trading before graduation, slippage) run as simulations. It writes only public addresses.
- On devnet the deployer is also the Config authority, the arbitrator, the test-USDC mint authority and the treasury owner. On mainnet they're separate (docs/mainnet-deploy.md).
- `scripts/devnet-lifecycle.ts` runs every remaining instruction on devnet with short markets: a happy path (fund ×2 → graduate → buy, sell, mint, merge → close → propose Yes → finalize → redeem → LP claims → bond), failed funding (cancel → refund → bond), and a dispute (propose No → challenge → arbitrate Yes → redeem → both bonds). Every payout is checked against the math and every vault ends with only rounding dust.
- `programs/lantern/tests/lifecycle.rs` covers the full lifecycle, failed funding and refunds, and the silent-resolver Invalid path. Every instruction fits the default 200k compute budget (largest: a first buy, ~120k in the v0 test build and ~83k on SBPF v3, because it creates the trader's token accounts). The mainnet-only checks (other mints, windows under an hour) are tested there too.
- `rust-version = "1.84"` and the `blake3` 1.5.5 pin date from the 2.2 build tools; they still build with the 4.5 tools and can be relaxed later.
- Next: a real-wallet run of [docs/devnet-phantom-test.md](docs/devnet-phantom-test.md), an indexer (so history doesn't depend on public-RPC `getTransaction` limits), then the mainnet deploy ([docs/mainnet-deploy.md](docs/mainnet-deploy.md)). Anchor 1.x is current; upgrading is a separate step.

## Pages

| Route | Page |
|---|---|
| `/` | Landing |
| `/markets` | Markets (app home): stats + milestones, category tabs, search (`/` to focus; every word must start a word in the question, category, rules or source), sort, stage tabs, active-filter chips, card grid. Filters live in the address (`?q=`, `cat`, `sort`, `stage`, `watching=1`): a click is a Back step, typing isn't. Sorts: Trending = USDC traded or deposited in the last 24 h; Ending soon = next deadline (funding end while funding, else trading close); Newest = proposal time; Most funded = share of the target; Most traded = all-time volume |
| `/markets/:id` | Market detail: price or curve chart, trade/fund/resolution panel (quick amounts, profit if it wins, fee split), stat explanations, how it resolves (status from on-chain events with explorer link, rules, Yes/No/Invalid, source, resolver, after settlement, key dates), activity, collateral breakdown, lifecycle, related open markets in the same category |
| `/markets/:id/funding` | Funding curve: full curve, your deposits on it, the math with this market's numbers, deposit list |
| `/vault` | Vaults: totals, every vault, your LP stakes, how backing works, $LANTERN (planned) |
| `/propose` | Propose a market: three numbered steps, live preview, clarity checks and cost panel |
| `/portfolio` | Ready to collect, positions, vault stakes, your proposals, results, history |
| `/wallet/:address` | A wallet's public profile: ranks, positions, results, proposals, history (linked from the leaderboard and market activity) |
| `/leaderboard` | Ranked by volume, profit or vault funding |
| `/how-it-works` | Propose, fund, trade, resolve, settle, contract address, risks |

## Checking every state (preview tools)

Only in `npm run dev` and `npm run build:preview`. A normal `npm run build` ignores all of this.

Add `?state=` to any URL (combine with commas):

| Value | What you see |
|---|---|
| `loading` | Skeletons in the same layout, forever |
| `empty` | Empty states (no markets, no positions, no leaderboard rows) |
| `error` | Error states with a Try again button |
| `connected` | The demo wallet (it holds positions, LP stakes and a proposal in the sample world) |
| `disconnected` | Forces the wallet-not-connected state |
| `wrong-network` | Wrong-network banner, warning header button, blocked actions |
| `tx-rejected` | The next transaction is declined in the wallet (error toast) |
| `tx-failed` | The next transaction fails at the network (error toast) |

Examples: `/portfolio?state=connected,empty`, `/markets/sol-300-mar27?state=wrong-network`.

With preview tools on the preview ledger, the connect dialog also offers a **demo wallet**, and each market page has a **preview clock** to skip past deadlines (funding, close, challenge, arbitration) and a **reset** for the preview data. Real wallets get 1,250 test USDC on the preview ledger the first time they connect. Sample traders keep trading every 20–45 seconds while a tab is open. On devnet, preview tools offer the burner wallet instead, and `?state=` still works for the loading, empty, error and toast states.

## Where things live

```
src/
  config.ts              network switch (mainnet / devnet / preview), RPC, USDC mint, fees, bond, program address, preview tools
  config/                lanternToken.ts ($LANTERN mint, holder tiers, Early LP threshold; the keeper reads it too),
                         lanternMilestones.ts (the market-cap milestone templates)
  protocol/              math.ts (mirror of crates/lantern-math), ledger.ts (the program's instructions),
                         indexer.ts (prices, volume, PnL from events), seed.ts (sample world),
                         store.ts (the ledger the app reads: preview ledger, or chain snapshots),
                         chain.ts (every instruction the UI runs, on either network)
  protocol/devnet/       the chain client for mainnet and devnet: lantern.ts (PDAs, instruction builders, sending,
                         snapshot reader; also used by the scripts), backend.ts (loaded on demand: client, event
                         cache, burner), rpc.ts (web3 connections over lib/rpcFetch.ts)
  data/                  types and the data layer (api.ts): reads the ledger through the indexer
  lib/                   formatting, clipboard, wallet + program error messages, transaction runner (tx.ts),
                         rpcFetch.ts (the rate-limit-aware fetch every RPC call uses), useLanternBalance.ts
  wallet/                Solana Wallet Adapter wrapper (status, balance, modal, faucet button), signer.ts
  components/            shell (header, nav, wallet button, banner, footer), ui primitives,
                         Icon (the only way icons render), Select, DateTimePicker, Address,
                         Toaster (sonner), market card / odds / funding bars, charts, panels,
                         LanternUtility ($LANTERN panel, Early LP status), LanternMilestones (Markets strip)
  assets/brands/         third-party logos from SVGL (X, Solana)
  content/               legal.ts (Terms and Privacy) and social.ts (footer social links): hidden until filled in
  pages/                 one file per page
  styles/                tokens.css (colours, fonts, sizes) → base → components → pages
deployments/            public addresses only: mainnet.json (written by scripts/mainnet-init.ts), devnet.json
scripts/                 mainnet-deploy.sh, mainnet-init.ts, check-secrets.mjs, devnet-smoke.ts, devnet-lifecycle.ts, devnet-leaderboard-check.ts,
                         card-fonts.mjs, prerender-meta.mjs, check-deploy.mjs
docs/                    PROTOCOL.md (design), mainnet-deploy.md (deploy steps and costs), devnet-phantom-test.md
server/                  share pages and PNG cards (plain Node ESM), mounted by api/ (Vercel) and vite.config.ts
keeper/rebate.mjs        weekly $LANTERN fee-rebate keeper (pays by the tiers in src/config/lanternToken.ts)
tests/protocol/          Node tests for the math, ledger and indexer (npm run test:protocol)
e2e/                     Playwright browser tests on the preview ledger (npm run test:e2e)
```

## Brand

Starter identity, easy to swap in `src/styles/tokens.css`: dark night background, amber accent for actions only (buttons, links, focus, selection), teal for Yes, rose for No, neutral grey for funding. Fonts are Space Grotesk (headings), Manrope (UI) and JetBrains Mono (numbers), self-hosted as Latin-only woff2 files in `public/fonts` (licences alongside), with the three most-used weights preloaded.

Design tokens: one type scale (`--fs-*`), one spacing scale (`--sp-4` to `--sp-64`), one radius (`--radius`, plus `--radius-inner` for nested elements and `--radius-full` for pills), two shadows (`--shadow-raised`, `--shadow-overlay`), and motion tokens (`--dur-1..3` = 150/200/300ms, `--ease`). Use them; don't add raw values. The logo (lantern mark with an amber flame + outlined "Lantern" wordmark) lives as vector paths in `src/brand/logo.ts`; the header, footer and share cards draw it from there. `npm run brand:assets` regenerates every brand file in `public/` from those paths: `favicon.svg`, `favicon.ico`, `favicon-32x32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `logo-mark.svg`, `logo-full.svg` and the `og-image.png` link preview.

## Conventions

- **Icons:** always `<Icon as={…} size="sm|md|lg" />` (lucide-react, 1.75px stroke, 16/20/24px). Brand marks use `<BrandLogo>` with SVGL files only.
- **Feedback:** toasts go through sonner (`toast` from `sonner`). Every error says what happened and what to do next. Wallet errors go through `describeWalletError`.
- **Transactions:** use `useTx().run({ label, exec })` with an async `exec` that calls `chain.<instruction>()` (on-chain: signs, sends, confirms, re-reads; preview: runs on the ledger). It shows one toast (waiting → done with an explorer link, or failed with the program error explained) and blocks double presses. Every action panel also shows the instruction it signs ("What you'll sign").
- **Addresses:** always `<Address address={…} />` (first 4 … last 4, with copy).

## Known gaps

- **Real wallets:** connect uses Wallet Standard (Phantom, Solflare, Backpack…). Every devnet instruction has run through the app's client (scripts) and the burner wallet (same signing path: dry run, `signTransaction`, send); a run with a real extension is in [docs/devnet-phantom-test.md](docs/devnet-phantom-test.md).
- **Wrong network:** wallets don't tell apps which network they're on. The app sends to its own network itself, tells people which network to set their wallet to (connect dialog, wallet menu), and explains signing errors that look like a network mismatch. `?state=wrong-network` previews the warning state.
- **Shared reads (not built):** every browser reads the chain itself: accounts every 20 s while the tab is open, and on a first visit the whole history, one `getTransaction` per program transaction. That's fine at today's volume. Before a marketing push, a cached snapshot served by a Vercel Function would let all visitors share one read; it needs somewhere to keep the history between requests (Vercel KV or Blob, or Helius webhooks feeding one), which means a store set up in your Vercel or Helius account and its costs.
- **No indexer yet:** devnet history comes from public-RPC transaction reads, which are rate-limited (see Devnet). Running scripts and the app from one machine at the same time makes the app's reads fail with 429s until the script ends. While history is still loading, the leaderboard says how many transactions are left and reads the next chunk right away (backing off when rate-limited) instead of waiting for the 20 s poll.
- **Leaderboard accuracy:** `scripts/devnet-leaderboard-check.ts` checks it against the chain itself. Each market's event volume equals its on-chain counter. The shares replayed from events equal every wallet's token accounts. Each wallet's P/L equals the USDC that actually moved in its trades plus its holdings at today's price. Each ranking lists only wallets that have that metric (traders for volume and P/L, backers for funded), and refunds come out of "funded".
- **Share cards on a host:** the routes run in `npm run dev`/`preview` and as Vercel Functions (`api/`, `vercel.json`). Cards were checked for every stage (trading, funding, closed, resolved, cancelled) and for 160-character questions. The live Vercel deployment passes `npm run check:deploy` (14 Dec 2026). Vercel's function runtime can't `require()` ES-module-only packages, so `package.json` pins the `uuid` inside `rpc-websockets` (pulled in by `@solana/web3.js`) to 11.1.0: uuid 14 is ES-module-only. After upgrading web3.js, check that `node --no-experimental-require-module --input-type=module -e "await import('@solana/web3.js')"` still loads. The functions set themselves up on the first request and log the reason for any failure (Vercel → Logs). X's own card preview hasn't been tried yet; other hosts need a thin adapter around `server/routes.mjs`.
- **Dependency advisories:** routing is on React Router 7 (`react-router` 7.18.7, which fixes the v6 advisories; v8 needs React 19). `npm audit` still flags old packages inside Anchor and web3.js (TOML parsing in Anchor's workspace loader, JSON-stream parsing of RPC replies), all on trusted input and with no upstream fix.
- **Parlays and $LANTERN staking:** designed in docs/PROTOCOL.md, not built (v1.1).
- **Bundle size:** the first load is about 100 kB gzipped. Each page loads its own chunk. On-chain, the chain client (Anchor + IDL, about 49 kB gzipped, plus the shared web3.js chunk) loads right after the first paint to read markets. The wallet stack (Wallet Adapter) loads only when someone hovers or presses Connect, or on idle for returning visitors with a remembered wallet.
