/**
 * $LANTERN presale: every setting in one place. Edit, then rebuild/redeploy.
 *
 * Used by the /presale page and by scripts/presale-snapshot.mjs (which imports this file under Node),
 * so it must stay plain TypeScript with no imports.
 *
 * How it works: people send SOL from their own wallet to PRESALE_WALLET_ADDRESS with a plain SOL
 * transfer. Nothing on-chain enforces the rate, caps or distribution: the page checks them before
 * a wallet signs, and after the presale the snapshot script adds up every transfer so the team can
 * send $LANTERN to each sending wallet.
 */

/** Shown in the address field until it's replaced. While it's here, nothing can be sent. */
export const PRESALE_ADDRESS_PLACEHOLDER = 'PASTE_YOUR_PRESALE_SOL_ADDRESS_HERE';

/**
 * ⚠️ PASTE YOUR DEDICATED PRESALE ADDRESS HERE (replace the placeholder, keep the quotes).
 *
 * - Use a wallet that receives nothing else during the presale: the page shows its balance as the
 *   amount raised, so any other SOL sent to it, or taken out of it, changes that figure.
 * - Squads multisig: paste the **Vault** address from the Squads app (where you'd deposit SOL),
 *   NOT the multisig account address. The page refuses addresses that belong to a program.
 * - Mainnet address: the live site sends real SOL to it.
 * - Telegram presale alerts: also add this address to the Helius webhook's account addresses
 *   (README → Telegram alerts).
 */
export const PRESALE_WALLET_ADDRESS: string = PRESALE_ADDRESS_PLACEHOLDER;

/** false: no /presale page and no Presale links anywhere. */
export const PRESALE_ENABLED = true;

/**
 * 'upcoming': page visible, sending off (opens by itself at PRESALE_START_ISO, if set).
 * 'live': open for contributions until PRESALE_END_ISO.
 * 'ended': closed. The page also counts as ended once PRESALE_END_ISO has passed.
 */
export const PRESALE_STATUS: 'upcoming' | 'live' | 'ended' = 'live';

/** Optional: when an 'upcoming' presale opens by itself (ISO 8601, UTC). '' = only when you set 'live'. */
export const PRESALE_START_ISO = '';

/** When the presale closes (ISO 8601, UTC). The countdown runs to this; sending stops at it. */
export const PRESALE_END_ISO = '2027-01-31T18:00:00Z';

/**
 * 'fixed_rate': each wallet gets SOL sent × TOKENS_PER_SOL.
 * 'pro_rata': TOTAL_PRESALE_TOKENS are split by each wallet's share of all SOL sent.
 */
export const PRESALE_MODEL: 'fixed_rate' | 'pro_rata' = 'fixed_rate';

/** Fixed rate: $LANTERN per 1 SOL. Editable. (Pro rata ignores it.) */
export const TOKENS_PER_SOL = 100_000;

/**
 * $LANTERN set aside for the presale. Pro rata: exactly this is split. Fixed rate: at most
 * HARD_CAP_SOL × TOKENS_PER_SOL is ever owed, so keep this at least that big.
 */
export const TOTAL_PRESALE_TOKENS = 200_000_000;

/** The page stops taking contributions once the presale wallet holds this much. */
export const HARD_CAP_SOL = 200;

/** Per contribution (minimum) and per wallet in total (maximum), in SOL. */
export const MIN_CONTRIBUTION_SOL = 0.1;
export const MAX_CONTRIBUTION_SOL = 10;
