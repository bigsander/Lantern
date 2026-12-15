/**
 * $LANTERN: the token's mint, the holder tiers for the weekly USDC fee rebate, and the Early LP
 * threshold. Edit the numbers here.
 *
 * One file for the app and the weekly rebate keeper (keeper/rebate.mjs imports it), so the tiers
 * people see in the app are the tiers that get paid. That's also why it stays Node-safe: no Vite APIs.
 * The mint comes from VITE_LANTERN_MINT (or the older TOKEN_CA), fixed into the app at build time by
 * vite.config.ts. Empty or not an address: the app shows "Token launching soon" and reads nothing.
 */

export const LANTERN_SYMBOL = '$LANTERN';

/** Holding at least this much $LANTERN shows the "Early LP unlocked" badge on vaults being funded. */
export const EARLY_LP_MIN_BALANCE = 100_000;

export interface LanternTier {
  name: string;
  /** Smallest balance, in whole tokens, that reaches this tier. */
  minBalance: number;
  /** Part of the protocol's fee on the wallet's own trades paid back each week (10,000 = all of it). */
  rebateShareBps: number;
}

/** Lowest tier first. Add, remove or change tiers here; the app and the keeper both follow. */
export const LANTERN_TIERS: readonly LanternTier[] = [
  { name: 'Tier 1', minBalance: 100_000, rebateShareBps: 2_500 },
  { name: 'Tier 2', minBalance: 500_000, rebateShareBps: 5_000 },
  { name: 'Tier 3', minBalance: 1_000_000, rebateShareBps: 10_000 },
];

/** The highest tier this balance reaches, or null below the first one. */
export function tierFor(balance: number): LanternTier | null {
  let tier: LanternTier | null = null;
  for (const t of LANTERN_TIERS) if (balance >= t.minBalance) tier = t;
  return tier;
}

/** The next tier up from this balance, or null at the top. */
export function nextTier(balance: number): LanternTier | null {
  return LANTERN_TIERS.find((t) => balance < t.minBalance) ?? null;
}

/** 0.25 for 2,500 bps. */
export const rebateShare = (t: LanternTier) => t.rebateShareBps / 10_000;

export const isEarlyLp = (balance: number) => balance >= EARLY_LP_MIN_BALANCE;

/** Replaced with the configured address by vite.config.ts; doesn't exist under Node. */
declare const __LANTERN_MINT__: string | undefined;

function readMint(): string {
  // In the app the build put the address in; under Node (the keeper) typeof is 'undefined', so the
  // environment is read instead.
  const built = typeof __LANTERN_MINT__ === 'string' ? __LANTERN_MINT__ : undefined;
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  const mint = (built ?? env.VITE_LANTERN_MINT ?? env.TOKEN_CA ?? '').trim();
  // A typo or a pasted link mustn't break anything: what isn't a base58 address counts as not launched.
  if (mint && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
    console.warn(`[lantern] VITE_LANTERN_MINT "${mint}" isn't a Solana address; treating ${LANTERN_SYMBOL} as not launched.`);
    return '';
  }
  return mint;
}

/** The token's mint (contract) address, or '' until launch. */
export const LANTERN_MINT: string = readMint();
export const LANTERN_LAUNCHED = LANTERN_MINT !== '';
export const LANTERN_EXPLORER_URL = (mint: string) => `https://solscan.io/token/${mint}`;
export const LANTERN_CHART_URL = (mint: string) => `https://dexscreener.com/solana/${mint}`;
