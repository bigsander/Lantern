/**
 * Presale arithmetic and rules, shared by the /presale page and scripts/presale-snapshot.mjs (which
 * imports this file under Node), so the page's estimate and the final snapshot use the same math.
 * Plain TypeScript, no imports beyond the config: amounts are lamports (bigint), never floats.
 */
import {
  HARD_CAP_SOL, MAX_CONTRIBUTION_SOL, MIN_CONTRIBUTION_SOL, PRESALE_ADDRESS_PLACEHOLDER, PRESALE_END_ISO, PRESALE_ENABLED,
  PRESALE_MODEL, PRESALE_START_ISO, PRESALE_STATUS, PRESALE_WALLET_ADDRESS, TOKENS_PER_SOL, TOTAL_PRESALE_TOKENS,
} from '../config/presale.ts';

export const LAMPORTS_PER_SOL = 1_000_000_000n;
/**
 * Kept back in the sending wallet: the network fee, plus the minimum balance a Solana account must keep
 * (a transfer that leaves less than ~0.00089 SOL behind fails), with room for a wallet-added priority fee.
 */
export const WALLET_RESERVE_LAMPORTS = 2_000_000n;

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** "1.5" → 1_500_000_000n. Up to 9 decimals; anything else (empty, "abc", "1.2.3") is 0n. */
export function parseSol(s: string): bigint {
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s.trim());
  if (!m || (!m[1] && !m[2]) || (m[2] ?? '').length > 9) return 0n;
  return BigInt(m[1] || '0') * LAMPORTS_PER_SOL + BigInt((m[2] ?? '').padEnd(9, '0') || '0');
}

/** A whole-number SOL amount from config (e.g. 0.1) as lamports, without float drift. */
export const solToLamports = (sol: number): bigint => parseSol(sol.toFixed(9));

/** 1_500_000_000n → "1.5" (trailing zeros dropped, up to 9 decimals). `group: false` for CSV ("1234.5", not "1,234.5"). */
export function formatSol(lamports: bigint, maxDecimals = 9, group = true): string {
  const neg = lamports < 0n;
  const v = neg ? -lamports : lamports;
  const whole = v / LAMPORTS_PER_SOL;
  const frac = (v % LAMPORTS_PER_SOL).toString().padStart(9, '0').slice(0, maxDecimals).replace(/0+$/, '');
  return `${neg ? '-' : ''}${group ? whole.toLocaleString('en-US') : whole.toString()}${frac ? `.${frac}` : ''}`;
}

export const MIN_LAMPORTS = solToLamports(MIN_CONTRIBUTION_SOL);
export const MAX_LAMPORTS = solToLamports(MAX_CONTRIBUTION_SOL);
export const HARD_CAP_LAMPORTS = solToLamports(HARD_CAP_SOL);

/** The rate as a fraction (tokens per SOL, to 6 decimals), so token amounts stay exact. */
const RATE_NUM = BigInt(Math.round(TOKENS_PER_SOL * 1_000_000));
const RATE_DEN = 1_000_000n;

/**
 * Whole-token-unit allocation for `lamports` of SOL, in units of 10^-decimals tokens (floored).
 * Fixed rate: lamports × TOKENS_PER_SOL. Pro rata: TOTAL_PRESALE_TOKENS × lamports / totalLamports
 * (0 while nothing has been raised).
 */
export function allocationUnits(lamports: bigint, totalLamports: bigint, decimals = 0, model = PRESALE_MODEL): bigint {
  const scale = 10n ** BigInt(decimals);
  if (model === 'pro_rata') {
    if (totalLamports <= 0n) return 0n;
    return (BigInt(TOTAL_PRESALE_TOKENS) * scale * lamports) / totalLamports;
  }
  return (lamports * RATE_NUM * scale) / (LAMPORTS_PER_SOL * RATE_DEN);
}

/** Allocation as a number of tokens, for display. */
export const allocationTokens = (lamports: bigint, totalLamports: bigint, model = PRESALE_MODEL): number =>
  Number(allocationUnits(lamports, totalLamports, 6, model)) / 1e6;

/** "12.5" from 12_500_000n at 6 decimals: for the snapshot CSV. */
export function formatUnits(units: bigint, decimals: number): string {
  if (decimals === 0) return units.toString();
  const s = units.toString().padStart(decimals + 1, '0');
  const frac = s.slice(-decimals).replace(/0+$/, '');
  return frac ? `${s.slice(0, -decimals)}.${frac}` : s.slice(0, -decimals);
}

export const isPresaleAddressSet = (address = PRESALE_WALLET_ADDRESS) =>
  address !== PRESALE_ADDRESS_PLACEHOLDER && BASE58.test(address);

export type PresaleStatus = 'upcoming' | 'live' | 'ended';

const time = (iso: string) => (iso ? Date.parse(iso) : NaN);
export const PRESALE_START_MS = time(PRESALE_START_ISO);
export const PRESALE_END_MS = time(PRESALE_END_ISO);

/** The status right now: the configured one, moved on by the clock (opens at the start, closes at the end). */
export function presaleStatus(now = Date.now()): PresaleStatus {
  if (PRESALE_STATUS === 'ended') return 'ended';
  if (Number.isFinite(PRESALE_END_MS) && now >= PRESALE_END_MS) return 'ended';
  if (PRESALE_STATUS === 'upcoming') return Number.isFinite(PRESALE_START_MS) && now >= PRESALE_START_MS ? 'live' : 'upcoming';
  return 'live';
}

/** Settings that would make the presale unsafe to run. Sending stays off while there are any. */
export function configProblems(): string[] {
  const out: string[] = [];
  if (!isPresaleAddressSet()) out.push('PRESALE_WALLET_ADDRESS is still the placeholder (or isn’t a Solana address).');
  if (!Number.isFinite(PRESALE_END_MS)) out.push('PRESALE_END_ISO isn’t a valid date.');
  if (PRESALE_START_ISO && !Number.isFinite(PRESALE_START_MS)) out.push('PRESALE_START_ISO isn’t a valid date.');
  if (!(MIN_CONTRIBUTION_SOL > 0) || !(MAX_CONTRIBUTION_SOL >= MIN_CONTRIBUTION_SOL)) out.push('MIN/MAX_CONTRIBUTION_SOL: need 0 < min ≤ max.');
  if (!(HARD_CAP_SOL >= MAX_CONTRIBUTION_SOL)) out.push('HARD_CAP_SOL must be at least MAX_CONTRIBUTION_SOL.');
  if (!(TOTAL_PRESALE_TOKENS > 0)) out.push('TOTAL_PRESALE_TOKENS must be above 0.');
  if (PRESALE_MODEL === 'fixed_rate') {
    if (!(TOKENS_PER_SOL > 0)) out.push('TOKENS_PER_SOL must be above 0.');
    else if (HARD_CAP_SOL * TOKENS_PER_SOL > TOTAL_PRESALE_TOKENS)
      out.push('HARD_CAP_SOL × TOKENS_PER_SOL is more than TOTAL_PRESALE_TOKENS: a full presale would owe more tokens than set aside.');
  }
  return out;
}

/** Fixed rate: the most $LANTERN a full presale can owe (hard cap × rate). */
export const FIXED_RATE_MAX_TOKENS = HARD_CAP_SOL * TOKENS_PER_SOL;

export interface ContributionCheck {
  /** Why this amount can't be sent, or null. */
  error: string | null;
  /** The most this wallet can still send now (per-wallet max and the room under the hard cap). */
  maxLamports: bigint;
}

/**
 * Checks one contribution before signing: the minimum, what's left of the per-wallet maximum after
 * this wallet's earlier contributions, the room left under the hard cap, and the SOL in the wallet
 * (keeping WALLET_RESERVE_LAMPORTS back).
 */
export function checkContribution(amount: bigint, opts: { contributed: bigint; raised: bigint | null; walletLamports: bigint | null }): ContributionCheck {
  const perWallet = MAX_LAMPORTS - opts.contributed;
  const capRoom = opts.raised == null ? perWallet : HARD_CAP_LAMPORTS - opts.raised;
  const walletRoom = opts.walletLamports == null ? perWallet : opts.walletLamports - WALLET_RESERVE_LAMPORTS;
  const max = [perWallet, capRoom, walletRoom].reduce((a, b) => (b < a ? b : a));
  const maxLamports = max > 0n ? max : 0n;
  let error: string | null = null;
  if (capRoom <= 0n) error = 'The hard cap has been reached';
  else if (perWallet <= 0n) error = 'This wallet has reached the maximum';
  else if (amount <= 0n) error = 'Enter an amount';
  else if (amount < MIN_LAMPORTS) error = `The minimum is ${formatSol(MIN_LAMPORTS)} SOL`;
  else if (amount > perWallet) error = opts.contributed > 0n ? `This wallet can send ${formatSol(perWallet)} SOL more` : `The maximum is ${formatSol(MAX_LAMPORTS)} SOL per wallet`;
  else if (amount > capRoom) error = `Only ${formatSol(capRoom)} SOL is left under the hard cap`;
  else if (opts.walletLamports != null && amount > walletRoom) error = 'Not enough SOL';
  return { error, maxLamports };
}

/* ── Reading transfers from parsed transactions (jsonParsed, as getParsedTransaction returns) ── */

interface ParsedIx {
  program?: string;
  programId?: unknown;
  parsed?: { type?: string; info?: { source?: string; destination?: string; lamports?: number | string } };
}
export interface ParsedTxLike {
  meta?: { err?: unknown; innerInstructions?: { instructions: ParsedIx[] }[] | null } | null;
  transaction: { message: { instructions: ParsedIx[] } };
  blockTime?: number | null;
}

/**
 * SOL moved into `to` by System Program transfers in one transaction (top-level and inner
 * instructions), per sending wallet. Failed transactions move nothing. Other ways SOL can arrive
 * (transferWithSeed, closing an account into it…) aren't counted here: the snapshot script reports
 * them separately by comparing with the account's balance change.
 */
export function transfersTo(tx: ParsedTxLike, to: string): Map<string, bigint> {
  const out = new Map<string, bigint>();
  if (!tx || tx.meta?.err) return out;
  const all = [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions ?? []).flatMap((i) => i.instructions)];
  for (const ix of all) {
    if (ix.program !== 'system') continue;
    const t = ix.parsed?.type;
    if (t !== 'transfer') continue;
    const info = ix.parsed?.info;
    if (!info || info.destination !== to || !info.source || info.source === to) continue;
    out.set(info.source, (out.get(info.source) ?? 0n) + BigInt(info.lamports ?? 0));
  }
  return out;
}

export { PRESALE_ENABLED, PRESALE_WALLET_ADDRESS, PRESALE_MODEL };
