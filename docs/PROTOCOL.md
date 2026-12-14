# Lantern protocol design (v1)

Community-funded prediction markets on Solana. Anyone proposes a market; the community funds
its counterparty vault on a bonding curve; once the target is reached, Yes/No trading opens
against that vault. Every Yes + No pair is backed by exactly 1 USDC, always.

This document covers the architecture, the program's accounts and instructions, the state
machine, the math, the frontend plan, and the risks. The math is implemented twice with
identical results: `crates/lantern-math` (Rust, used by the program) and `src/protocol/math.ts`
(TypeScript, used by the app for quotes and the preview ledger). Both are tested against
`tests/protocol/vectors.json`.

---

## 1. Architecture

```
┌──────────────────────── Browser: Vite + React ────────────────────────┐
│ Pages ─► hooks (useMarket, usePortfolio, useTx) ─► LanternClient       │
│                                                   ├─ LocalLedger       │  preview: runs the program's
│                                                   │  (same rules, same │  rules in the browser
│                                                   │   math, same errors)│
│                                                   └─ AnchorClient ─┐   │  live: builds + sends real
│ Wallet Standard adapter (Phantom, Solflare, Backpack) ── sign ◄────┤   │  transactions from the IDL
└────────────────────────────────────────────────────────────────────│───┘
                                                                     ▼
┌──────────────────────────── Solana ───────────────────────────────────┐
│ lantern program (Anchor)                                               │
│   Config PDA ─ fee/bond/timing bounds, arbitrator, treasury            │
│   Market PDA ─┬─ vault: USDC token account owned by the Market PDA     │
│               ├─ yes mint, no mint (authority = Market PDA, 6 dp)      │
│               └─ LpPosition PDA per backer (deposit + LP shares)       │
│   SPL Token program · USDC mint · treasury token account               │
└──────────────────────────────┬─────────────────────────────────────────┘
                               │ Anchor events (MarketProposed, Funded, Graduated,
                               ▼ Traded, ResolutionProposed, Challenged, Settled …)
┌──────────────────── Indexer (v1.1) ────────────────────┐
│ Helius webhook / Geyser → Postgres → read API          │──► feed, price history,
│ (prices, volume, PnL cost basis, leaderboard)          │    portfolio PnL, leaderboard
└─────────────────────────────────────────────────────────┘
```

Until the program is deployed, the app runs on `LocalLedger`: an in-browser implementation of
every instruction with the same checks, math and error codes. Each action in the UI shows the
instruction it maps to (program, instruction, accounts, arguments), so the transaction flow is
visible even before mainnet.

---

## 2. Program: accounts, instructions, state machine

### Accounts

| Account | Seeds | Holds |
|---|---|---|
| `Config` | `["config"]` | authority, arbitrator, USDC mint, treasury, fee bps, LP fee share, bond sizes, timing bounds, target bounds, curve end price, market counter |
| `Market` | `["market", id]` | question, rules hash + URI, proposer, resolver, timestamps, state, curve (target, supply at target, LP supply, raised), pool (yes, no reserves, residual yes/no), pairs outstanding, LP fees, bonds, proposed/final outcome, bumps. Snapshot of fee and timing params at creation. |
| `vault` | `["vault", market]` | USDC token account, authority = Market PDA. All of the market's money: LP deposits, trader collateral, LP fees, bonds. |
| `yes_mint`, `no_mint` | `["yes", market]`, `["no", market]` | Outcome-share mints, 6 decimals, authority = Market PDA. Shares are ordinary SPL tokens. |
| `LpPosition` | `["lp", market, owner]` | USDC deposited, LP shares, claimed flag. Not transferable in v1 (refunds must return each backer's exact deposit). |
| `treasury` | set in Config | USDC token account receiving the protocol's share of fees. |

### Instructions

| Instruction | Who | When | Effect |
|---|---|---|---|
| `initialize_config` | program's upgrade authority | once | Creates Config. The mainnet build only accepts Circle's USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) as the collateral mint, and every time window must be at least an hour (the devnet build, `--features devnet`, accepts any mint and any positive window). |
| `update_config` | Config authority | any time | Changes params **for future markets only**. Cannot touch any market or vault. |
| `propose_market` | anyone | — | Pays the proposal bond; creates Market, vault, mints. State `Funding`. |
| `fund(amount, min_lp_out)` | anyone | `Funding`, before deadline | Buys LP shares on the curve. If this purchase reaches the target, the market graduates in the same instruction: pool seeded, state `Trading`. |
| `cancel_unfunded` | anyone | `Funding`, after deadline | State `Cancelled`. |
| `refund` | backer | `Cancelled` | Returns the backer's exact deposit, closes LpPosition. |
| `buy(side, amount_in, min_shares_out)` | anyone | `Trading`, before close | Buys Yes or No from the vault. |
| `sell(side, shares_in, min_amount_out)` | anyone | `Trading`, before close | Sells back to the vault. |
| `mint_pair(amount)` | anyone | `Trading`, before close | 1 USDC → 1 Yes + 1 No. |
| `merge_pair(amount)` | anyone | `Trading` → before settlement | 1 Yes + 1 No → 1 USDC. |
| `propose_resolution(outcome)` | market's resolver | `Trading`, after close, before `resolve_by` | State `Resolving`, challenge window starts. |
| `challenge` | anyone | `Resolving`, inside window | Posts the challenge bond. State `Disputed`. |
| `arbitrate(outcome)` | Config arbitrator | `Disputed`, before arbitration deadline | State `Settled` with that outcome. |
| `finalize` | anyone | see state machine | Settles a market whose clock has run out. |
| `redeem` | share holder | `Settled` | Burns all Yes/No the caller holds, pays USDC. |
| `claim_lp` | backer | `Settled` | Pays the backer's share of the vault's remaining value, closes LpPosition. |
| `claim_bond` | proposer / challenger | `Settled` or `Cancelled` | Returns a bond if the rules say it's theirs. |

### State machine

```
             fund() reaches target                   resolver proposes (after close)
  Funding ───────────────────────────► Trading ────────────────────────────► Resolving
     │                                    │                                     │   │
     │ deadline passes                    │ resolve_by passes,                  │   │ 48 h, no challenge
     ▼                                    │ nobody proposed                     │   ▼
  Cancelled  (refunds)                    └──────────► Settled(Invalid)         │  Settled(proposed)
                                                                                │
                                                       challenge() + bond       ▼
                                                                             Disputed
                                                       arbitrate(outcome) ──►  Settled(outcome)
                                                       7 days, no ruling ───►  Settled(Invalid)
```

Every transition is either triggered by the party with that right or, when a deadline passes,
by anyone (`finalize`, `cancel_unfunded`). No market can get stuck: every path ends in
`Settled` or `Cancelled`, and both of those let every participant withdraw.

### Money only moves by formula

The vault is owned by the Market PDA and only these instructions move USDC out of it:
`refund` (exact deposit), `sell`, `merge_pair`, `redeem` (by share formula), `claim_lp` (by
LP formula), `claim_bond` (by bond rules), and the protocol fee leg of `buy`/`sell` (to the
treasury, at trade time). There is no admin withdrawal, no pause on exits, and no instruction
that lets the Config authority or the arbitrator send funds anywhere. The arbitrator can only
choose Yes, No or Invalid on a disputed market. After every instruction the program checks
`vault.amount ≥ pairs + lp_fees + bonds_held`.

### v1 defaults

| Parameter | Value |
|---|---|
| Trade fee | 1.5 % (1.2 % to LPs, 0.3 % to the protocol) |
| Funding target | 1,000 – 1,000,000 USDC (5,000 – 20,000 suggested) |
| Curve end price | 2× the start price (start 1 USDC per LP share) |
| Funding window | up to 14 days, ending ≥ 24 h before trading closes |
| Proposal bond | 25 USDC: returned on Yes/No settlement or failed funding; forfeited to LPs if the market settles Invalid |
| Starting Yes price | proposer's choice, 5 – 95 % |
| Resolution window | resolver must propose within 7 days of close |
| Challenge window | 48 h; challenge bond 100 USDC (returned if the challenge wins, otherwise to LPs) |
| Arbitration window | 7 days, then Invalid |

---

## 3. Math

All amounts are integers with 6 decimals. Rounding always favours the vault: users receive
`floor`, pay `ceil`.

### 3.1 Funding curve (LP shares)

Linear price in LP supply `s`, from 1 USDC per share to `k` USDC per share at the target `T`:

```
S_T  = 2·T / (1 + k)                    LP supply at the target
D    = T − S_T
C(s) = s + ⌈D·s² / S_T²⌉                USDC raised when supply is s
p(s) = 1 + 2·D·s / S_T²                 marginal price; p(0) = 1, p(S_T) = k
```

`C(S_T) = T` exactly. A backer offering `a` USDC receives the largest `Δ` with
`C(s+Δ) − C(s) ≤ a` (found by binary search on the exact integer cost, no square roots) and
pays exactly `C(s+Δ) − C(s)`. So `raised = C(supply)` always holds, the purchase that crosses
the target is cut at the target, and graduation is exact. Example with `T = 10,000`, `k = 2`:
`S_T = 6,666.67` shares; the first USDC buys ~1 share, the last ~0.5.

Early backers get more shares per USDC because they commit before the market is proven. Every
LP share has the same claim on the vault at settlement.

**Front-running:** LP shares can't be sold back during funding, so buying ahead of someone
and selling to them is impossible; the only effect of being first is a better price, and each
`fund` has a `min_lp_out` slippage guard. v1.1 adds a $LANTERN-staker priority window with a
per-wallet cap at the start of each funding round.

### 3.2 Trading pool (fixed-product market maker)

At graduation the raised `T` USDC becomes `T` Yes+No pairs. With starting Yes price `p`:

```
p ≥ ½:  yes = T·(1−p)/p,  no = T,  residual_yes = T − yes
p < ½:  yes = T,  no = T·p/(1−p),  residual_no  = T − no
Price(Yes) = no / (yes + no)
```

Buy side X with `x` USDC, fee `f = ⌈x·fee⌉`, `x' = x − f`:

```
mint x' pairs into the pool, then pay out X until the product is restored
X_new = ⌈X·Y / (Y + x')⌉
shares_out = X + x' − X_new
```

Sell `s` shares of X: burn the largest `g` pairs with `(X + s − g)(Y − g) ≥ X·Y`; the trader
receives `g − ⌈g·fee⌉`.

Invariants, checked in tests after every step:

```
pairs = yes_reserve + residual_yes + yes_held = no_reserve + residual_no + no_held
vault = pairs + lp_fees + bonds_held
yes_reserve · no_reserve never decreases
```

`mint_pair` / `merge_pair` let anyone turn 1 USDC into 1 Yes + 1 No and back, so Yes + No
can't drift from 1 USDC without an arbitrage.

### 3.3 Settlement

```
Yes:      each Yes share → 1 USDC, No → 0
No:       each No share → 1 USDC, Yes → 0
Invalid:  each share → 0.5 USDC
LP total  = value of (pool reserves + residual) at the outcome + LP fees + forfeited bonds
LP claim  = ⌊LP total × lp_shares / S_T⌋
```

Payouts never exceed the vault: proven by the invariant above and checked by a 150-market
randomised test across all three outcomes (dust only).

### 3.4 Fees

`1.5 %` on the input of a buy and the output of a sell. `80 %` stays in the vault for LPs,
`20 %` goes to the treasury. $LANTERN discounts come out of the protocol's part, so LPs are
never paid less.

---

## 4. Frontend plan

| Route | Page | Main components |
|---|---|---|
| `/` | Home | One-line description, Connect, contract line, live markets, funding now |
| `/markets` | Market feed | Search, stage filter, sort, MarketCard (price, 24 h volume, funding progress) |
| `/markets/:id` | Market detail | Price chart, TradePanel (buy/sell, mint/merge), CollateralPanel (pairs ↔ USDC), resolution timeline, rules |
| `/markets/:id/funding` | Funding curve | CurveChart (supply vs price, your position, what's left), FundPanel, backers |
| `/propose` | Propose | Question, rules, source, close time, target, starting odds, resolver; live curve preview |
| `/portfolio` | Portfolio | Positions (shares, avg price, value, PnL), LP shares (deposit, claim value), proposals, redeem/claim actions |
| `/vault` | Vaults and LPs | All vaults, your LP positions, how LP returns work, $LANTERN utility |
| `/leaderboard` | Leaderboard | Volume, PnL, funded |
| `/how-it-works` | How it works | The flow, the math in plain words, contract address |

Data flow: `src/protocol/math.ts` (pure math) → `src/protocol/ledger.ts` (instruction rules
and state) → `src/data/api.ts` (reads) and `src/lib/tx.ts` (writes) → pages. Swapping the
ledger for `AnchorClient` changes nothing above `api.ts` / `tx.ts`.

---

## 5. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Admin drains a vault | No instruction lets the Config authority or arbitrator move vault funds. Markets snapshot params at creation. Program upgrade authority held by a multisig with a timelock, then revoked after audit. |
| Program upgrade used as a backdoor | Same: multisig + timelock, published upgrade notice period, then immutable. Until then, the risk is disclosed in the app. |
| Dishonest resolver | 48 h challenge window, open to anyone with a 100 USDC bond; disputed markets go to the arbitrator. |
| Resolver disappears | If nobody proposes within 7 days of close, anyone can settle the market Invalid (everyone gets 0.5 per share, LPs get their share of the rest). |
| Arbitrator is captured or absent | Arbitrator can only pick an outcome, never move funds. Independent multisig signers; no ruling in 7 days settles Invalid. Roadmap: token-weighted or optimistic-oracle disputes. |
| Rounding drains the vault | Every rounding favours the vault; invariants checked on-chain after each instruction and by randomised tests. |
| Front-running funding | No sell-back during funding, `min_lp_out`, priority window (v1.1). |
| Sandwiching trades | `min_shares_out` / `min_amount_out` on every trade; price impact shown before signing. |
| LPs lose to informed traders | Trade fees; trading closes before the event; proposer sets a starting price; LP risk explained before funding. |
| Trading after the answer is known | `close_ts` must be before the event starts; resolver's early-close instruction (v1.1) for events that end early. |
| Ambiguous questions | Rules hash stored on-chain at proposal; Invalid outcome refunds fairly; proposer's bond goes to LPs. |
| Spam markets | Proposal bond and minimum target; markets that don't fund cost the proposer nothing but block nothing. |
| USDC issuer freeze | External risk of using USDC; disclosed. |
| Regulation | Prediction markets and fee-sharing tokens are regulated in many places. Needs legal review and likely geofencing before launch. This document is not legal advice. |

---

## 6. $LANTERN utility (design; staking program is v1.1)

- **Fee share:** the protocol's 0.3 % goes to the treasury; stakers claim it pro rata through a
  reward-per-share accumulator.
- **Lower fees:** staking tiers cut the trade fee to 1.25 % or 1.0 %. The discount comes out of
  the protocol's part, never the LPs'.
- **Early access:** a staker-only window (for example the first 6 hours) at the start of each
  funding round, with a per-wallet cap so it can't be monopolised.
- **LP boost:** part of the protocol's fees goes to LPs who also stake, paid on top of normal LP
  returns, so other LPs aren't diluted.

## 7. Parlays (design; program is v1.1)

A 2–3 leg parlay pays 1 USDC if every leg settles Yes for the chosen side. Its fair price is the
product of the leg prices if the legs are independent. Full collateralisation needs 1 USDC per
parlay share at entry: the trader pays `Π pᵢ` plus a spread, and a separate parlay vault adds the
rest. That vault carries correlation risk (two "independent" legs that aren't), so it needs its
own LPs, its own spread, a cap per leg combination, and a rule that legs come from different
markets and categories. Deferred from v1 so the core funding → trading → resolution flow ships
first and gets audited on its own.
