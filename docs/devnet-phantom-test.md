# Testing Lantern on devnet with Phantom

A full market lifecycle with your own Phantom wallet: faucet, vault deposit, trading, resolution,
settlement and payouts. Everything runs on Solana **devnet** with test USDC and devnet SOL: no real
money. Allow about 10 minutes.

Devnet uses short windows so the whole life of a market fits in minutes. Trading can close 30 seconds
after funding ends, a proposed outcome can be challenged for 1 minute, and a challenge must be ruled
on within 5 minutes. Mainnet will use 1 day, 48 hours and 7 days.

## Before you start (once)

1. **Set Phantom to devnet.** Phantom → Settings → Developer Settings → turn on **Testnet Mode** →
   choose **Solana Devnet** (not "Solana Testnet"). Phantom shows a banner while testnet mode is on.
   Lantern sends every transaction to devnet itself, but Phantom checks transactions and shows
   balances on whichever network it's set to.
2. **Get devnet SOL for fees.** Copy your Phantom address, open https://faucet.solana.com, choose
   **Devnet**, paste the address and request 1 SOL. A whole test run uses about 0.05 SOL (fees,
   plus rent for the new market's accounts).
3. **Open the app** in the browser where Phantom is installed: the deployed site, or locally with
   `npm install` then `npm run dev:devnet` in the project folder and http://localhost:5173.

## The test

| # | Do this | Phantom | You should see |
|---|---|---|---|
| 1 | **Connect wallet** (top right) → **Phantom** | Approve the connection | "Wallet connected"; your test-USDC balance in the header |
| 2 | Click your wallet address (top right) to open the wallet menu → **Get 1,000 test USDC** | Approve | "Transaction confirmed · Added 1,000 test USDC", with **View on Solana Explorer** |
| 3 | Press **Get 1,000 test USDC** again | Approve | Balance 2,000 (the test market needs 1,075: a 25 bond, 1,000 to fill the vault, 50 to trade) |
| 4 | **Propose** (top bar) → **Devnet test market** → **2 minutes** → **Create test market (25 USDC bond)** | Approve | You land on the new market, with a countdown: "Funding ends in 1m 2…s" |
| 5 | **Fund the vault**: press **Max** (1,000) → **Fund vault** | Approve | "Funded 1,000.00 USDC for 667 vault shares. That filled the vault: trading is open"; the panel becomes **Trade** |
| 6 | **Buy** → **Yes** → enter 50 → **Buy Yes** | Approve | "Bought 96.19 Yes shares for 50.00 USDC" (about); the Yes price goes up |
| 7 | **Make another** → **Buy** → **No** → enter 30 → **Buy No** | Approve | "Bought 61.10 No shares for 30.00 USDC" (about) |
| 8 | **Make another** → **Sell** → **Yes** → enter 40 → **Sell Yes** | Approve | "Sold 40.00 Yes shares for 19.85 USDC" (about). Keep some Yes so step 12 pays out |
| 9 | Wait for the countdown in the header to reach zero (2 minutes after step 4) | | The panel switches to **Trading closed** |
| 10 | You're the resolver: pick **Yes** → **Propose Yes** | Approve | "Proposed Yes. The challenge window is open for 1 minute" |
| 11 | **See what's next**, wait for the countdown → **Finalize market** | Approve | "Settled: Yes"; the page shows **Resolved Yes** |
| 12 | **See what's next** → **Redeem** | Approve | "Redeemed 56.19 USDC": 1 USDC per Yes share you still hold, nothing for No |
| 13 | **See what's next** → **Claim vault share** | Approve | "Claimed 1,003.66 USDC from the vault" (about): your deposit, plus fees, plus what the pool held at the end |
| 14 | **See what's next** → **Collect bond** | Approve | "Collected 25.00 USDC"; then "Nothing to collect" |

Steps 5 to 8 have to happen before trading closes, and step 5 before funding ends (90 seconds after
step 4). If time runs out, create another test market and pick **5 minutes**. The panels switch on
their own at each deadline; there's no need to reload.

The amounts are from a run with these exact inputs; yours will be close. Afterwards your test-USDC
balance is back to about where it started (that run ended 0.30 USDC down: the protocol's share of
the trading fees), and every step has its transaction on Solana Explorer (the link in each toast).

## Error messages to try (optional)

- **No devnet SOL:** connect a Phantom account with 0 devnet SOL. Action buttons read **Get devnet SOL
  first**, with a link to the faucet, and Phantom never opens.
- **Wallet on another network:** turn Testnet Mode off and press **Get 1,000 test USDC**. Either
  Phantom signs anyway (Lantern still sends to devnet, so it works) or it can't check the devnet
  transaction and Lantern shows **Set your wallet to Devnet** with the Phantom steps.
- **Declined:** press Reject in Phantom. "Transaction declined. Nothing was sent."
- **Too late:** try to trade after the countdown ends without reloading. Lantern's dry run catches it
  before Phantom opens: "Trading has closed".

## Notes

- **Phantom warnings:** Phantom may warn that it can't verify Lantern's program or the test-USDC
  token. They're unknown to its scanner because they're devnet test contracts, so this is expected.
- **Dry runs:** before asking Phantom to sign, Lantern simulates every transaction on devnet. If the
  program would refuse it (no SOL, a closed market, a price that moved), you get the reason and
  Phantom never opens.
- **History lag:** charts and P/L come from transaction history, which the public devnet RPC
  rate-limits. Balances and market states are read right after each transaction; history can lag a
  minute.
- **Automated version:** `npm run devnet:lifecycle` runs the same lifecycle plus failed funding and a
  dispute with two script wallets (needs the deployer keypair; see the README).
