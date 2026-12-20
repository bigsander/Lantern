/**
 * Facts the site states about Lantern's own transparency, in one place for the owner to keep true.
 * Every value here is shown as written: change it when the fact changes, never ahead of it.
 * Figures that come from the chain or src/config are read there, not repeated here.
 */

/** Public source code. */
export const GITHUB_URL = 'https://github.com/bigsander/Lantern';
/** How to report a vulnerability (the security policy in the repository). */
export const SECURITY_POLICY_URL = 'https://github.com/bigsander/Lantern/blob/main/SECURITY.md';
/** The project's documentation on the site. */
export const DOCS_PATH = '/how-it-works';

/**
 * Independent security audit of the Lantern program. While `null`, the site says
 * "Independent security audit: Not yet completed." Set it only once a report is public.
 */
export const AUDIT: { firm: string; reportUrl: string; date: string } | null = null;

/**
 * Whether the deployed program is a verified build (its on-chain bytes reproducibly match the public
 * source, e.g. with solana-verify). False until that verification is published.
 */
export const VERIFIED_BUILD = false;

/** What the site says about who is behind Lantern. Keep it to what is actually published. */
export const TEAM_DISCLOSURE = 'Team members aren’t named on this site. The wallets that control the program and the presale vault are public, and listed here.';

/**
 * Presale and token details not decided or not published yet. `null` shows "Not published yet":
 * fill each in (plain text) once it is announced.
 */
export const PENDING_DISCLOSURES: Record<'liquidityLock' | 'promotionVesting', string | null> = {
  /** Whether the launch liquidity pool's LP tokens are locked or burned, and for how long. */
  liquidityLock: null,
  /** How the promotion, marketing & reserve tokens are released (vesting / unlock schedule). */
  promotionVesting: null,
};

/**
 * Wallets checked to be ordinary single-key wallets (on the ed25519 curve, so one private key controls
 * each; checked on mainnet on 20 Dec 2026). The site calls the upgrade authority "a single wallet"
 * only while it is one of these; any other address is shown without that description.
 */
export const SINGLE_KEY_WALLETS: readonly string[] = ['CS63BkfZLqbn9VYiVdQJsLGcEgj1fMxrdc4QJ6qdxWMv'];
