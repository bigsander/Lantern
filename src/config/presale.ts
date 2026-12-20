/**
 * $LANTERN presale: every setting in one place. Edit, then rebuild/redeploy.
 *
 * Used by the /presale page, the Telegram presale alerts (server/alerts) and scripts/presale-snapshot.mjs,
 * which import this file under Node, so it must stay plain TypeScript with no imports.
 *
 * How it works: people send SOL from their own wallet to PRESALE_WALLET_ADDRESS (the Squads multisig
 * vault) with a plain SOL transfer. Nothing on-chain enforces the rate, caps or distribution: the page
 * checks them before a wallet signs, and after the presale the snapshot script classifies every transfer
 * (eligible, or refundable and why) so the team can send $LANTERN, and refunds, to each sending wallet.
 *
 * SCHEDULE: opens 19 Dec 2026 19:00 UTC (20:00 CET), closes 31 Dec 2026 17:00 UTC (18:00 CET); the token
 * launch (TGE) follows on 1 January 2027, once the final snapshot has been verified. With a start time
 * set, the page shows "Upcoming" with a countdown until then and switches to live by itself (no deploy
 * or reload needed); the snapshot lists anything sent before the start or after the end as refundable.
 *
 * TOKENOMICS (fixed rate, 60 / 30 / 10). 1 SOL = 100,000 $LANTERN. Supply is minted after the presale,
 * in proportion to what was raised, so the split and the launch price are the same at any raise:
 *   60% presale   eligible SOL × TOKENS_PER_SOL ($LANTERN to contributors)
 *   30% liquidity half the presale tokens, paired with 60% of the raised SOL: launch price
 *                 0.6 SOL / 50,000 $LANTERN = 0.000012 SOL, 20% above the presale price
 *   10% promotion, marketing & reserve: a sixth of the presale tokens, plus the other 40% of the SOL
 *   Soft cap 100 SOL → 16,666,666.67 supply, 200 SOL launch FDV. Hard cap 600 SOL → 100,000,000 supply,
 *   1,200 SOL launch FDV. Below the soft cap at the deadline, every contribution is refunded.
 */

/** Shown in the address field until it's replaced. While it's here, nothing can be sent. */
export const PRESALE_ADDRESS_PLACEHOLDER = 'PASTE_YOUR_PRESALE_SOL_ADDRESS_HERE';

/**
 * The presale wallet: vault #0 of the Squads multisig below (checked on mainnet: a
 * System-owned account derived from PRESALE_SQUADS_MULTISIG). Never the protocol's admin/fee wallet.
 *
 * - It must receive nothing else during the presale: the page shows its balance as the amount raised,
 *   and the snapshot reconciles that balance against every transfer.
 * - Telegram presale alerts: also add this address to the Helius webhook's account addresses
 *   (README → Telegram alerts).
 */
export const PRESALE_WALLET_ADDRESS: string = '33YZP94x5pmKTTqSUgrJDVp2QnXsnUsaP1rDGaLF9Rpe';

/** The Squads multisig account (PDA) that controls the vault. Shown for verification; never sent to. */
export const PRESALE_SQUADS_MULTISIG = 'DwLQuxzsXXo79T64EL8VDvvwq7jZLmPCwFazEPEYaD17';
/** Public Squads page for the multisig, linked next to the presale address. */
export const PRESALE_SQUADS_URL = 'https://app.squads.so/squads/33YZP94x5pmKTTqSUgrJDVp2QnXsnUsaP1rDGaLF9Rpe';
/**
 * How the vault is controlled, shown as a badge next to the address. Checked on mainnet on 20 Dec 2026:
 * threshold 2, three members who can vote. The home page reads it live; the admin panel compares the two.
 */
export const PRESALE_MULTISIG_LABEL = '2-of-3 Squads Multisig';

/** false: no /presale page and no Presale links anywhere. */
export const PRESALE_ENABLED = true;

/**
 * 'upcoming': page visible, contributions locked (opens by itself at PRESALE_START_ISO, if set).
 * 'live': open for contributions from PRESALE_START_ISO (if set; before it the page shows the presale
 *   as upcoming, with a countdown) until PRESALE_END_ISO.
 * 'paused': an emergency switch, not in use: the website stops taking contributions (the page stays up as
 *   an information page, Telegram presale alerts stop) until set back to 'live'. Website only: the vault
 *   is an ordinary Squads vault and can still receive SOL sent to it directly; the snapshot refunds what
 *   arrives inside a pause listed in PRESALE_PAUSES (the config checks require an open one while paused).
 * 'ended': closed. The page also counts as ended once PRESALE_END_ISO has passed.
 */
export const PRESALE_STATUS: 'upcoming' | 'live' | 'paused' | 'ended' = 'live';

/**
 * Only used while PRESALE_STATUS is 'paused': the day the presale would reopen, as YYYY-MM-DD (shown
 * as a date, never a countdown). '' = none announced. Not the development update date: that is
 * NEXT_DEV_UPDATE in src/content/roadmap.ts, which never touches the presale.
 */
export const PRESALE_REOPENS_ON = '';

/**
 * Every pause the presale has had, as UTC ISO times (from / until, until '' = still paused). SOL that
 * reaches the vault inside one isn't a contribution: the snapshot lists it for a refund (reason
 * 'during_pause'), and it uses up neither that wallet's maximum nor the hard cap. Empty: the presale has
 * been live without a pause since it opened on 19 Dec 2026, so every transfer in the window counts.
 */
export const PRESALE_PAUSES: readonly { from: string; until: string }[] = [];

/** When contributions open (ISO 8601, UTC): 19 Dec 2026, 20:00 CET. '' = as soon as PRESALE_STATUS is 'live'. */
export const PRESALE_START_ISO = '2026-12-19T19:00:00Z';

/**
 * When the presale closes (ISO 8601, UTC): 31 Dec 2026, 18:00 CET. The countdown runs to this; sending
 * stops at it, the snapshot treats anything later as refundable, and the soft cap is judged at it.
 */
export const PRESALE_END_ISO = '2026-12-31T17:00:00Z';

/** The token launch (TGE), when $LANTERN is distributed: after the final snapshot has been verified. Shown on /presale. */
export const TOKEN_LAUNCH_DATE = '1 January 2027';

/**
 * 'fixed_rate': each wallet gets eligible SOL × TOKENS_PER_SOL.
 * 'pro_rata': TOTAL_PRESALE_TOKENS are split by each wallet's share of all eligible SOL.
 */
export const PRESALE_MODEL: 'fixed_rate' | 'pro_rata' = 'fixed_rate';

/**
 * Fixed rate: $LANTERN per 1 SOL. (Pro rata ignores it.) 100,000 = 1 SOL buys exactly the 100,000+
 * $LANTERN fee-rebate threshold (src/config/lanternToken.ts).
 */
export const TOKENS_PER_SOL = 100_000;

/**
 * The minimum for launch. If the eligible SOL at PRESALE_END_ISO is below this, there is no launch and
 * every contribution is refunded in full.
 */
export const SOFT_CAP_SOL = 100;

/**
 * Contributions stop counting once this much eligible SOL has come in (the page also stops sending).
 * A strict ceiling: never raised while the presale runs.
 */
export const HARD_CAP_SOL = 600;

/**
 * $LANTERN set aside for the presale. Fixed rate: exactly HARD_CAP_SOL × TOKENS_PER_SOL
 * (600 × 100,000 = 60,000,000), so a full presale owes exactly this. Pro rata: exactly this is split.
 */
export const TOTAL_PRESALE_TOKENS = 60_000_000;

/** The most $LANTERN that can ever exist: the supply minted when the hard cap fills (60,000,000 / 60%). */
export const MAX_TOTAL_SUPPLY = 100_000_000;

/**
 * How the minted supply is split, in percent of the supply (they add up to 100). The presale share is
 * what contributors receive; the other two are minted in proportion to it, never on their own.
 */
export const SUPPLY_SPLIT_PCT = { presale: 60, liquidity: 30, promotion: 10 } as const;

/** How the raised SOL is split, in percent (they add up to 100): paired with the liquidity tokens, and the rest. */
export const RAISED_SOL_SPLIT_PCT = { liquidity: 60, promotion: 40 } as const;

/** Per transfer (minimum) and per wallet in total (maximum, 5% of the hard cap), in SOL. */
export const MIN_CONTRIBUTION_SOL = 0.1;
export const MAX_CONTRIBUTION_SOL = 30;
