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
 * TO OPEN THE PRESALE (nothing else needs to change):
 *   1. PRESALE_END_ISO   → the real closing time. ⚠️ Still a placeholder: set it before launch.
 *   2. Either PRESALE_STATUS → 'live' (opens on the next deploy), or keep 'upcoming' and set
 *      PRESALE_START_ISO → the opening time (opens by itself then; also lets the snapshot flag SOL
 *      sent before the opening). Setting the start time is the recommended way.
 *   3. Rebuild and deploy, then check /presale shows "Live" and the countdown.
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
 * How the vault is controlled, shown as a badge next to the address.
 * ⚠️ On 19 Dec 2026 the multisig on mainnet was still 2-of-2 (two members, threshold 2): add the third
 * member in Squads before this label goes live. The admin panel's readiness check compares the two.
 */
export const PRESALE_MULTISIG_LABEL = '2-of-3 Squads Multisig';

/** false: no /presale page and no Presale links anywhere. */
export const PRESALE_ENABLED = true;

/**
 * 'upcoming': page visible, contributions locked (opens by itself at PRESALE_START_ISO, if set).
 * 'live': open for contributions until PRESALE_END_ISO.
 * 'ended': closed. The page also counts as ended once PRESALE_END_ISO has passed.
 * Kept at 'upcoming' so merging this branch never opens the presale by itself.
 */
export const PRESALE_STATUS: 'upcoming' | 'live' | 'ended' = 'upcoming';

/**
 * Optional: when an 'upcoming' presale opens by itself (ISO 8601, UTC). '' = only when you set 'live'.
 * ⚠️ Not set yet: set the real opening time before launch.
 */
export const PRESALE_START_ISO = '';

/**
 * When the presale closes (ISO 8601, UTC). The countdown runs to this; sending stops at it, and the
 * snapshot treats anything later as refundable.
 * ⚠️ PLACEHOLDER (14 days from 18 Dec 2026): set the real closing time before launch. Once this time
 * has passed the page shows the presale as ended, and the soft cap is judged at this time.
 */
export const PRESALE_END_ISO = '2027-01-01T18:00:00Z';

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
