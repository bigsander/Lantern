/**
 * Presale arithmetic and rules, shared by the /presale page and scripts/presale-snapshot.mjs (which
 * imports this file under Node), so the page's estimate and the final snapshot use the same math.
 * Plain TypeScript, no imports beyond the config: amounts are lamports (bigint), never floats.
 */
import {
  HARD_CAP_SOL, MAX_CONTRIBUTION_SOL, MAX_TOTAL_SUPPLY, MIN_CONTRIBUTION_SOL, PRESALE_ADDRESS_PLACEHOLDER, PRESALE_END_ISO, PRESALE_ENABLED,
  PRESALE_MODEL, PRESALE_PAUSES, PRESALE_SQUADS_MULTISIG, PRESALE_SQUADS_URL, PRESALE_REOPENS_ON, PRESALE_START_ISO, PRESALE_STATUS, PRESALE_WALLET_ADDRESS,
  RAISED_SOL_SPLIT_PCT, SOFT_CAP_SOL, SUPPLY_SPLIT_PCT, TOKENS_PER_SOL, TOTAL_PRESALE_TOKENS,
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
export const SOFT_CAP_LAMPORTS = solToLamports(SOFT_CAP_SOL);

/** The rate as a fraction (tokens per SOL, to 6 decimals), so token amounts stay exact. */
const RATE_DEN = 1_000_000n;
const rateNum = (tokensPerSol: number) => BigInt(Math.round(tokensPerSol * 1_000_000));

/**
 * Whole-token-unit allocation for `lamports` of SOL, in units of 10^-decimals tokens (floored).
 * Fixed rate: lamports × TOKENS_PER_SOL. Pro rata: TOTAL_PRESALE_TOKENS × lamports / totalLamports
 * (0 while nothing has been raised). The rate and total default to the config; the snapshot and its
 * tests can pass others.
 */
export function allocationUnits(
  lamports: bigint, totalLamports: bigint, decimals = 0, model: string = PRESALE_MODEL,
  tokensPerSol: number = TOKENS_PER_SOL, totalTokens: number = TOTAL_PRESALE_TOKENS,
): bigint {
  const scale = 10n ** BigInt(decimals);
  if (model === 'pro_rata') {
    if (totalLamports <= 0n) return 0n;
    return (BigInt(totalTokens) * scale * lamports) / totalLamports;
  }
  return (lamports * rateNum(tokensPerSol) * scale) / (LAMPORTS_PER_SOL * RATE_DEN);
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

export type PresaleStatus = 'upcoming' | 'live' | 'paused' | 'ended';

const time = (iso: string) => (iso ? Date.parse(iso) : NaN);
export const PRESALE_START_MS = time(PRESALE_START_ISO);
export const PRESALE_END_MS = time(PRESALE_END_ISO);

/** A pause, in ms: from (inclusive) until (exclusive); untilMs NaN = still paused. */
export interface PauseWindow { fromMs: number; untilMs: number }
export const PRESALE_PAUSE_WINDOWS: PauseWindow[] = PRESALE_PAUSES.map((p) => ({ fromMs: time(p.from), untilMs: time(p.until) }));
/** Whether `ms` falls inside one of the pauses. */
export const inPause = (ms: number, pauses: readonly PauseWindow[] = PRESALE_PAUSE_WINDOWS) =>
  pauses.some((p) => Number.isFinite(p.fromMs) && ms >= p.fromMs && (!Number.isFinite(p.untilMs) || ms < p.untilMs));

/**
 * The status at `now` for a configured status and window (NaN = not set). The clock moves it on: it
 * closes at the end, and it opens at the start, whether the configured status is 'upcoming' or 'live',
 * so a 'live' setting never takes contributions before PRESALE_START_ISO (the snapshot would refund them).
 */
export function presaleStatusAt(status: string, startMs: number, endMs: number, now: number): PresaleStatus {
  if (status === 'ended') return 'ended';
  if (Number.isFinite(endMs) && now >= endMs) return 'ended';
  // A pause is lifted by hand (PRESALE_STATUS back to 'live'), never by the clock.
  if (status === 'paused') return 'paused';
  if (Number.isFinite(startMs) && now < startMs) return 'upcoming';
  if (status === 'live') return 'live';
  return Number.isFinite(startMs) ? 'live' : 'upcoming';
}

/**
 * Preview builds only (dev servers, e2e tests): a stand-in for PRESALE_STATUS, so every presale state can
 * be shown and tested whatever the config says. Set from ?presale= in src/main.tsx when PREVIEW_TOOLS is on;
 * never set in production builds, the server or scripts.
 */
let statusOverride: string | null = null;
export const overridePresaleStatus = (status: string | null) => {
  statusOverride = status;
};

/** The status right now, from src/config/presale.ts. */
export const presaleStatus = (now = Date.now()): PresaleStatus => presaleStatusAt(statusOverride ?? PRESALE_STATUS, PRESALE_START_MS, PRESALE_END_MS, now);

const DAY_MS = 86_400_000;
/** "22 December 2026" from a YYYY-MM-DD day, read in UTC so it's the same day everywhere. */
export function formatDay(day: string): string {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(ms) && /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : '';
}

/**
 * The reopening line shown while paused: "Opening on 22 December 2026" until that day is over (UTC),
 * then "Reopening date to be confirmed", so the site never shows a passed date as a plan. No time of
 * day is ever shown: none has been announced.
 */
export function reopeningText(now = Date.now(), day = PRESALE_REOPENS_ON): string {
  const start = Date.parse(`${day}T00:00:00Z`);
  if (!formatDay(day) || !Number.isFinite(start)) return 'Reopening date to be announced';
  return now >= start + DAY_MS ? 'Reopening date to be confirmed' : `Opening on ${formatDay(day)}`;
}

/**
 * The status the site shows (the /presale page, the header link, the banner): presaleStatus, except
 * that a setup problem (configProblems) keeps it from showing as live, as the page then locks contributions.
 */
export const shownPresaleStatus = (now = Date.now(), hasProblems = configProblems().length > 0): PresaleStatus => {
  const status = presaleStatus(now);
  return hasProblems && status === 'live' ? 'upcoming' : status;
};

/** When the status next changes by itself: the start or the end, whichever comes first after `now`; null if neither does. */
export function nextPresaleChangeAt(now: number, startMs = PRESALE_START_MS, endMs = PRESALE_END_MS): number | null {
  const next = [startMs, endMs].filter((t) => Number.isFinite(t) && t > now);
  return next.length ? Math.min(...next) : null;
}

/**
 * Addresses the presale wallet must never be: the protocol's own wallets and program (kept entirely
 * separate from the presale), and programs that can't hold contributions.
 */
export const PROTECTED_ADDRESSES: Readonly<Record<string, string>> = {
  CS63BkfZLqbn9VYiVdQJsLGcEgj1fMxrdc4QJ6qdxWMv: 'the protocol admin/fee wallet',
  BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY: 'the Lantern program',
  AfA4eBqkA2D7DxkdraNWZM9yCxnUNBxkLqKJ7Rt7NFVR: 'the protocol treasury',
  '11111111111111111111111111111111': 'the System Program',
  SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf: 'the Squads program',
};

/** Every setting configProblemsFor checks, so other configurations can be checked too (tests, admin tools). */
export interface PresaleConfigInput {
  walletAddress: string;
  status: string;
  /** While paused: the planned reopening day (YYYY-MM-DD), or ''. */
  reopensOn?: string;
  /** Every pause (PRESALE_PAUSES): from / until as ISO times, until '' = still paused. */
  pauses?: readonly { from: string; until: string }[];
  startIso: string;
  endIso: string;
  model: string;
  tokensPerSol: number;
  totalTokens: number;
  hardCapSol: number;
  minSol: number;
  maxSol: number;
  squadsMultisig?: string;
  squadsUrl?: string;
  /** Optional, so older inputs still check: the soft cap, the supply cap and the two splits. */
  softCapSol?: number;
  maxTotalSupply?: number;
  supplySplit?: { presale: number; liquidity: number; promotion: number };
  solSplit?: { liquidity: number; promotion: number };
}

/** The configuration in src/config/presale.ts. */
export const CURRENT_CONFIG: PresaleConfigInput = {
  walletAddress: PRESALE_WALLET_ADDRESS, status: PRESALE_STATUS, reopensOn: PRESALE_REOPENS_ON, pauses: PRESALE_PAUSES, startIso: PRESALE_START_ISO, endIso: PRESALE_END_ISO,
  model: PRESALE_MODEL, tokensPerSol: TOKENS_PER_SOL, totalTokens: TOTAL_PRESALE_TOKENS, hardCapSol: HARD_CAP_SOL,
  minSol: MIN_CONTRIBUTION_SOL, maxSol: MAX_CONTRIBUTION_SOL, squadsMultisig: PRESALE_SQUADS_MULTISIG, squadsUrl: PRESALE_SQUADS_URL,
  softCapSol: SOFT_CAP_SOL, maxTotalSupply: MAX_TOTAL_SUPPLY, supplySplit: SUPPLY_SPLIT_PCT, solSplit: RAISED_SOL_SPLIT_PCT,
};

const wholePcts = (o: Record<string, number>) => Object.values(o).every((v) => Number.isInteger(v) && v > 0) && Object.values(o).reduce((a, b) => a + b, 0) === 100;

/** Settings that would make a presale unsafe to run. Contributions stay locked while there are any. */
export function configProblemsFor(c: PresaleConfigInput): string[] {
  const out: string[] = [];
  const startMs = time(c.startIso);
  const endMs = time(c.endIso);
  if (!isPresaleAddressSet(c.walletAddress)) out.push('PRESALE_WALLET_ADDRESS is still the placeholder (or isn’t a Solana address).');
  else if (PROTECTED_ADDRESSES[c.walletAddress]) out.push(`PRESALE_WALLET_ADDRESS is ${PROTECTED_ADDRESSES[c.walletAddress]}, not a dedicated presale wallet.`);
  else if (c.squadsMultisig && c.walletAddress === c.squadsMultisig) out.push('PRESALE_WALLET_ADDRESS is the Squads multisig account itself: use its vault address.');
  if (!['upcoming', 'live', 'paused', 'ended'].includes(c.status)) out.push('PRESALE_STATUS must be upcoming, live, paused or ended.');
  if (c.reopensOn && !formatDay(c.reopensOn)) out.push('PRESALE_REOPENS_ON must be a date as YYYY-MM-DD, or empty.');
  if (c.pauses) {
    const open = c.pauses.filter((p) => !p.until);
    if (c.pauses.some((p) => !Number.isFinite(time(p.from)) || (p.until && !(time(p.until) > time(p.from)))))
      out.push('PRESALE_PAUSES: each pause needs a valid from time, and an until time after it (or \'\' while still paused).');
    if (open.length > 1) out.push('PRESALE_PAUSES: only one pause can be open (until \'\').');
    if (c.status === 'paused' && !open.length) out.push('PRESALE_STATUS is \'paused\' but PRESALE_PAUSES has no open pause: SOL sent during this pause wouldn’t be refunded.');
    if ((c.status === 'live' || c.status === 'upcoming') && open.length) out.push('PRESALE_PAUSES still has an open pause: set its until to the moment contributions reopen.');
  }
  if (!Number.isFinite(endMs)) out.push('PRESALE_END_ISO isn’t a valid date.');
  if (c.startIso && !Number.isFinite(startMs)) out.push('PRESALE_START_ISO isn’t a valid date.');
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) out.push('PRESALE_END_ISO must be after PRESALE_START_ISO.');
  if (!(Number.isFinite(c.minSol) && c.minSol > 0) || !(Number.isFinite(c.maxSol) && c.maxSol >= c.minSol)) out.push('MIN/MAX_CONTRIBUTION_SOL: need 0 < min ≤ max.');
  if (!(Number.isFinite(c.hardCapSol) && c.hardCapSol >= c.maxSol)) out.push('HARD_CAP_SOL must be at least MAX_CONTRIBUTION_SOL.');
  if (!(c.totalTokens > 0)) out.push('TOTAL_PRESALE_TOKENS must be above 0.');
  if (c.model !== 'fixed_rate' && c.model !== 'pro_rata') out.push('PRESALE_MODEL must be fixed_rate or pro_rata.');
  if (c.model === 'fixed_rate') {
    // Exactly equal: more would owe tokens that aren't there, less would set aside tokens nobody can buy.
    const sold = c.hardCapSol * c.tokensPerSol;
    if (!(c.tokensPerSol > 0)) out.push('TOKENS_PER_SOL must be above 0.');
    else if (sold > c.totalTokens) out.push('HARD_CAP_SOL × TOKENS_PER_SOL is more than TOTAL_PRESALE_TOKENS: a full presale would owe more tokens than set aside.');
    else if (sold < c.totalTokens) out.push('HARD_CAP_SOL × TOKENS_PER_SOL is less than TOTAL_PRESALE_TOKENS: part of the allocation could never be bought.');
  }
  if (c.softCapSol != null && !(Number.isFinite(c.softCapSol) && c.softCapSol >= c.minSol && c.softCapSol < c.hardCapSol))
    out.push('SOFT_CAP_SOL must be at least MIN_CONTRIBUTION_SOL and below HARD_CAP_SOL.');
  if (c.supplySplit && !wholePcts(c.supplySplit)) out.push('SUPPLY_SPLIT_PCT must be whole percentages above 0 that add up to 100.');
  if (c.solSplit && !wholePcts(c.solSplit)) out.push('RAISED_SOL_SPLIT_PCT must be whole percentages above 0 that add up to 100.');
  if (c.maxTotalSupply != null && c.supplySplit && c.maxTotalSupply * c.supplySplit.presale !== c.totalTokens * 100)
    out.push('MAX_TOTAL_SUPPLY must be TOTAL_PRESALE_TOKENS ÷ the presale share of the supply.');
  if (c.squadsMultisig && !BASE58.test(c.squadsMultisig)) out.push('PRESALE_SQUADS_MULTISIG isn’t a Solana address.');
  if (c.squadsUrl && !/^https:\/\/\S+$/.test(c.squadsUrl)) out.push('PRESALE_SQUADS_URL must be an https link.');
  return out;
}

/** Problems with the configuration in src/config/presale.ts. */
export const configProblems = (): string[] => configProblemsFor(CURRENT_CONFIG);

/** Fixed rate: the most $LANTERN a full presale can owe (hard cap × rate). */
export const FIXED_RATE_MAX_TOKENS = HARD_CAP_SOL * TOKENS_PER_SOL;

/* ── The mint after the presale: supply in proportion to what was sold (60 / 30 / 10) ── */

export interface MintPlan {
  /** Eligible SOL raised. */
  raisedLamports: bigint;
  /** $LANTERN to contributors, in 10^-decimals units: the presale share of the supply. */
  presaleUnits: bigint;
  /** $LANTERN for the liquidity pool: presale × liquidity% / presale% (floored). */
  liquidityUnits: bigint;
  /** $LANTERN for promotion, marketing and reserve: presale × promotion% / presale% (floored). */
  promotionUnits: bigint;
  /** Everything minted: the three together. Nothing else is ever minted. */
  supplyUnits: bigint;
  /** SOL paired with the liquidity tokens: raised × liquidity% (floored). */
  liquidityLamports: bigint;
  /** The rest of the SOL: promotion, marketing and reserve. liquidity + promotion = raised. */
  promotionLamports: bigint;
  /** The pool's opening price, in lamports per whole $LANTERN (liquidity SOL ÷ liquidity tokens). */
  launchPriceLamports: number;
  /** Supply × launch price, rounded to the nearest lamport. */
  launchFdvLamports: bigint;
  decimals: number;
}

/**
 * What gets minted for a presale that sold `presaleUnits` for `raisedLamports` of eligible SOL. The
 * supply is the presale tokens ÷ 60%, so tokens nobody bought are never minted, the 60 / 30 / 10 split
 * holds at any raise, and the launch price is the same: 0.6 SOL / 50,000 $LANTERN = 0.000012 SOL, 20%
 * above the presale price. Rounding only ever floors, by at most one raw unit per share.
 */
export function mintPlan(
  presaleUnits: bigint, raisedLamports: bigint, decimals: number,
  split: { presale: number; liquidity: number; promotion: number } = SUPPLY_SPLIT_PCT,
  solSplit: { liquidity: number; promotion: number } = RAISED_SOL_SPLIT_PCT,
): MintPlan {
  const share = BigInt(split.presale);
  const liquidityUnits = (presaleUnits * BigInt(split.liquidity)) / share;
  const promotionUnits = (presaleUnits * BigInt(split.promotion)) / share;
  const supplyUnits = presaleUnits + liquidityUnits + promotionUnits;
  const liquidityLamports = (raisedLamports * BigInt(solSplit.liquidity)) / 100n;
  const scale = 10n ** BigInt(decimals);
  return {
    raisedLamports, presaleUnits, liquidityUnits, promotionUnits, supplyUnits, liquidityLamports,
    promotionLamports: raisedLamports - liquidityLamports,
    launchPriceLamports: liquidityUnits > 0n ? (Number(liquidityLamports) * Number(scale)) / Number(liquidityUnits) : 0,
    launchFdvLamports: liquidityUnits > 0n ? (supplyUnits * liquidityLamports * 2n + liquidityUnits) / (2n * liquidityUnits) : 0n,
    decimals,
  };
}

/** The mint for `sol` of eligible SOL at the fixed rate (the /presale page's soft-cap and hard-cap columns). */
export const mintPlanAt = (sol: number, decimals = 6): MintPlan => {
  const lamports = solToLamports(sol);
  return mintPlan(allocationUnits(lamports, lamports, decimals, 'fixed_rate'), lamports, decimals);
};

/** The presale price, in lamports per whole $LANTERN (1 SOL / TOKENS_PER_SOL). */
export const PRESALE_PRICE_LAMPORTS = 1e9 / TOKENS_PER_SOL;

/**
 * The two fundraising stages the site shows, from the caps in src/config/presale.ts (the only source):
 * - initial: progress toward SOFT_CAP_SOL, the initial target (below it at the close, all refunded);
 * - extended: past the soft cap, progress from it toward HARD_CAP_SOL (the bar starts at the soft cap);
 * - full: the hard cap is reached.
 * Contributions are accepted up to the hard cap the whole time: the stages are how progress is shown,
 * not a gate. `raised` is lamports (the vault's balance on the site).
 */
export interface MilestoneView {
  stage: 'initial' | 'extended' | 'full';
  /** Where this stage's bar starts and ends, in lamports. */
  from: bigint;
  to: bigint;
  /** Progress within this stage, 0–100. */
  pct: number;
  /** SOL still to go to this stage's target, in lamports. */
  remaining: bigint;
}

export function presaleMilestone(raised: bigint, soft: bigint = SOFT_CAP_LAMPORTS, hard: bigint = HARD_CAP_LAMPORTS): MilestoneView {
  const r = raised < 0n ? 0n : raised;
  const pct = (a: bigint, b: bigint) => (b > 0n ? Math.min(100, Number((a * 10_000n) / b) / 100) : 100);
  if (r >= hard) return { stage: 'full', from: soft, to: hard, pct: 100, remaining: 0n };
  if (r >= soft) return { stage: 'extended', from: soft, to: hard, pct: pct(r - soft, hard - soft), remaining: hard - r };
  return { stage: 'initial', from: 0n, to: soft, pct: pct(r, soft), remaining: soft - r };
}

/** SOL raised within the view's stage (above `from`), in lamports. */
export const raisedInStage = (v: MilestoneView): bigint => v.to - v.remaining - v.from;

/**
 * A stage's progress as text, the same way market funding is shown: "<1%" once anything is raised in
 * the stage but less than 1% (never a bare "0%" beside SOL that did arrive), one decimal under 10%,
 * whole percent otherwise, and 100% only when the stage is full.
 */
export function milestonePercentText(v: MilestoneView): string {
  if (v.pct >= 100) return '100%';
  if (raisedInStage(v) > 0n && v.pct < 1) return '<1%';
  return v.pct < 10 && v.pct > 0 ? `${v.pct.toFixed(1)}%` : `${Math.floor(v.pct)}%`;
}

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

/**
 * Newest transaction format read. Solana now has version 1 transactions (wallets already send them);
 * asking for version 0 at most makes the RPC refuse to return those, so a SOL transfer sent in one
 * would be missing from a contribution lookup or the snapshot.
 */
export const MAX_TX_VERSION = 1;

/** SOL moved out of `from` by System Program transfers in one transaction, per receiver (anomalies for the presale wallet). */
export function transfersFrom(tx: ParsedTxLike, from: string): Map<string, bigint> {
  const out = new Map<string, bigint>();
  if (!tx || tx.meta?.err) return out;
  const all = [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions ?? []).flatMap((i) => i.instructions)];
  for (const ix of all) {
    if (ix.program !== 'system' || ix.parsed?.type !== 'transfer') continue;
    const info = ix.parsed?.info;
    if (!info || info.source !== from || !info.destination || info.destination === from) continue;
    out.set(info.destination, (out.get(info.destination) ?? 0n) + BigInt(info.lamports ?? 0));
  }
  return out;
}

/** A parsed transaction with what's needed to read one account's balance change. */
export interface ParsedTxWithBalances extends ParsedTxLike {
  meta?: (ParsedTxLike['meta'] & { preBalances?: number[]; postBalances?: number[]; fee?: number }) | null;
  /** accountKeys: strings, or objects whose pubkey is a string or a PublicKey (as web3.js returns them). */
  transaction: { message: { instructions: ParsedIx[]; accountKeys?: (string | { pubkey: string | { toString(): string } })[] } };
}

export interface VaultEffects {
  incoming: Map<string, bigint>;
  outgoing: Map<string, bigint>;
  /** The wallet's balance change in this transaction (post − pre), or null if the transaction doesn't list it. */
  balanceDelta: bigint | null;
  /** balanceDelta minus the plain transfers in and out: SOL that moved some other way (0n when fully explained). */
  unexplained: bigint | null;
}

/** What one transaction did to the presale wallet: plain transfers in and out, and anything else that moved its SOL. */
export function vaultEffects(tx: ParsedTxWithBalances, wallet: string): VaultEffects {
  const incoming = transfersTo(tx, wallet);
  const outgoing = transfersFrom(tx, wallet);
  const keys = (tx?.transaction?.message?.accountKeys ?? []).map((k) => (typeof k === 'string' ? k : String(k.pubkey)));
  const i = keys.indexOf(wallet);
  const pre = tx?.meta?.preBalances?.[i];
  const post = tx?.meta?.postBalances?.[i];
  if (i < 0 || pre == null || post == null) return { incoming, outgoing, balanceDelta: null, unexplained: null };
  const balanceDelta = BigInt(post) - BigInt(pre);
  // The wallet can only lose the network fee if it paid it (fee payer is account 0).
  const fee = i === 0 ? BigInt(tx.meta?.fee ?? 0) : 0n;
  const sum = (m: Map<string, bigint>) => [...m.values()].reduce((a, b) => a + b, 0n);
  return { incoming, outgoing, balanceDelta, unexplained: balanceDelta - (sum(incoming) - sum(outgoing) - fee) };
}

/* ── The snapshot: every SOL transfer into the presale wallet, classified in chain order ── */

/** Why some or all of a transfer isn't a contribution (and is owed back to the sender). */
export type RefundReason = 'under_min' | 'over_wallet_max' | 'over_hard_cap' | 'after_end' | 'before_start' | 'unknown_time' | 'during_pause' | 'soft_cap_missed';

export interface PresaleRules {
  /** Contributions count from this time (ms); NaN = no start limit. */
  startMs: number;
  /** Contributions count until (not including) this time (ms); NaN = no end limit. */
  endMs: number;
  minLamports: bigint;
  maxLamports: bigint;
  hardCapLamports: bigint;
  /** The minimum for launch; below it at the end, everything is refunded. Absent: no soft cap. */
  softCapLamports?: bigint;
  /** Pauses: SOL arriving inside one is refunded whole ('during_pause'). Absent: none. */
  pauses?: readonly PauseWindow[];
}

/** The rules from src/config/presale.ts. */
export const presaleRules = (): PresaleRules => ({
  startMs: PRESALE_START_MS, endMs: PRESALE_END_MS, minLamports: MIN_LAMPORTS, maxLamports: MAX_LAMPORTS, hardCapLamports: HARD_CAP_LAMPORTS,
  softCapLamports: SOFT_CAP_LAMPORTS, pauses: PRESALE_PAUSE_WINDOWS,
});

/**
 * One transfer into the presale wallet. `slot` then `order` is chain order: `order` is the position in
 * the wallet's own history (oldest first), which keeps transactions in the same slot in ledger order;
 * several transfers in one transaction keep their instruction order through `order` too.
 */
export interface IncomingTransfer {
  signature: string;
  slot: number;
  order: number;
  blockTime: number | null;
  from: string;
  lamports: bigint;
}

export interface ClassifiedTransfer extends IncomingTransfer {
  /** The part that counts as a contribution. */
  eligible: bigint;
  /** The part owed back: lamports − eligible. */
  refund: bigint;
  reasons: RefundReason[];
}

export interface WalletTally {
  wallet: string;
  eligible: bigint;
  refund: bigint;
  txCount: number;
  signatures: string[];
  refundSignatures: string[];
  reasons: RefundReason[];
}

export interface ContributionSnapshot {
  transfers: ClassifiedTransfer[];
  /** Sorted by wallet address, so outputs are the same every run. */
  wallets: WalletTally[];
  totalIncoming: bigint;
  totalEligible: bigint;
  totalRefund: bigint;
  hardCapReached: boolean;
  /** Eligible SOL reached the soft cap (always true without one). */
  softCapReached: boolean;
  /** The presale closed under the soft cap, so every contribution is refunded (see refundAllBelowSoftCap). */
  softCapMissed?: boolean;
}

/** Chain order: slot, then position in the wallet's history, then signature (only to break exact ties). */
export const chainOrder = (a: IncomingTransfer, b: IncomingTransfer) =>
  a.slot - b.slot || a.order - b.order || (a.signature < b.signature ? -1 : a.signature > b.signature ? 1 : 0);

/**
 * Classifies every transfer in chain order. A transfer counts (fully or partly) only if it arrives
 * inside the window, is at least the minimum on its own, fits under the sender's per-wallet maximum
 * (eligible SOL so far) and under the hard cap (eligible SOL from everyone so far). Whatever doesn't fit
 * is refundable, with the reason: the transfer that crosses a limit is split exactly at it.
 * Integer lamports throughout: eligible + refund = incoming, for every transfer and in total.
 */
export function classifyContributions(incoming: IncomingTransfer[], rules: PresaleRules): ContributionSnapshot {
  const sorted = [...incoming].sort(chainOrder);
  const tallies = new Map<string, WalletTally>();
  const transfers: ClassifiedTransfer[] = [];
  let totalEligible = 0n;
  let totalIncoming = 0n;
  for (const t of sorted) {
    const w = tallies.get(t.from) ?? { wallet: t.from, eligible: 0n, refund: 0n, txCount: 0, signatures: [], refundSignatures: [], reasons: [] };
    tallies.set(t.from, w);
    const reasons: RefundReason[] = [];
    let eligible = 0n;
    const ms = t.blockTime == null ? NaN : t.blockTime * 1000;
    if (!Number.isFinite(ms)) reasons.push('unknown_time');
    else if (Number.isFinite(rules.startMs) && ms < rules.startMs) reasons.push('before_start');
    else if (Number.isFinite(rules.endMs) && ms >= rules.endMs) reasons.push('after_end');
    else if (rules.pauses && inPause(ms, rules.pauses)) reasons.push('during_pause');
    else if (t.lamports < rules.minLamports) reasons.push('under_min');
    else {
      const walletRoom = rules.maxLamports > w.eligible ? rules.maxLamports - w.eligible : 0n;
      const capRoom = rules.hardCapLamports > totalEligible ? rules.hardCapLamports - totalEligible : 0n;
      const afterWallet = t.lamports < walletRoom ? t.lamports : walletRoom;
      eligible = afterWallet < capRoom ? afterWallet : capRoom;
      if (t.lamports > walletRoom) reasons.push('over_wallet_max');
      if (afterWallet > capRoom) reasons.push('over_hard_cap');
    }
    const refund = t.lamports - eligible;
    totalIncoming += t.lamports;
    totalEligible += eligible;
    w.eligible += eligible;
    w.refund += refund;
    w.txCount += 1;
    w.signatures.push(t.signature);
    if (refund > 0n) {
      w.refundSignatures.push(t.signature);
      for (const r of reasons) if (!w.reasons.includes(r)) w.reasons.push(r);
    }
    transfers.push({ ...t, eligible, refund, reasons });
  }
  const wallets = [...tallies.values()].sort((a, b) => (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0));
  return {
    transfers, wallets, totalIncoming, totalEligible, totalRefund: totalIncoming - totalEligible,
    hardCapReached: totalEligible >= rules.hardCapLamports, softCapReached: totalEligible >= (rules.softCapLamports ?? 0n),
  };
}

/**
 * The presale closed below the soft cap: there is no launch, so every lamport that came in is owed
 * back to the wallet that sent it. Transfers that counted get the reason 'soft_cap_missed'; nothing is
 * allocated. Leaves a snapshot that reached the soft cap unchanged.
 */
export function refundAllBelowSoftCap(snap: ContributionSnapshot): ContributionSnapshot {
  if (snap.softCapReached) return snap;
  const transfers = snap.transfers.map((t) => ({
    ...t, eligible: 0n, refund: t.lamports, reasons: t.eligible > 0n ? [...t.reasons, 'soft_cap_missed' as const] : t.reasons,
  }));
  const wallets = snap.wallets.map((w) => {
    const mine = transfers.filter((t) => t.from === w.wallet);
    const reasons: RefundReason[] = [];
    for (const t of mine) for (const r of t.reasons) if (!reasons.includes(r)) reasons.push(r);
    return { ...w, eligible: 0n, refund: mine.reduce((a, t) => a + t.lamports, 0n), refundSignatures: [...new Set(mine.map((t) => t.signature))], reasons };
  });
  return { ...snap, transfers, wallets, totalEligible: 0n, totalRefund: snap.totalIncoming, hardCapReached: false, softCapMissed: true };
}

export interface AllocationRow {
  wallet: string;
  eligible: bigint;
  /** In 10^-decimals token units, floored. */
  units: bigint;
  txCount: number;
}

/**
 * $LANTERN per wallet from its eligible SOL (wallets with none are left out), with the same maths as
 * the page. Pro rata splits over all eligible SOL; flooring leaves a few units unallocated (`dust`).
 */
export function allocations(
  snap: ContributionSnapshot, decimals: number,
  model: string = PRESALE_MODEL, tokensPerSol: number = TOKENS_PER_SOL, totalTokens: number = TOTAL_PRESALE_TOKENS,
): { rows: AllocationRow[]; totalUnits: bigint; dust: bigint } {
  const rows = snap.wallets.filter((w) => w.eligible > 0n).map((w) => ({
    wallet: w.wallet, eligible: w.eligible, txCount: w.txCount,
    units: allocationUnits(w.eligible, snap.totalEligible, decimals, model, tokensPerSol, totalTokens),
  }));
  const totalUnits = rows.reduce((a, r) => a + r.units, 0n);
  const target = model === 'pro_rata' && snap.totalEligible > 0n ? BigInt(totalTokens) * 10n ** BigInt(decimals) : totalUnits;
  return { rows, totalUnits, dust: target - totalUnits };
}

export interface Reconciliation {
  /** The wallet's balance now, as read from the chain. */
  live: bigint;
  /** The sum of its balance changes over every transaction read: equals `live` if the history is complete. */
  fromHistory: bigint;
  /** live − fromHistory: non-zero means transactions are missing from what was read. */
  historyGap: bigint;
  /** Balance changes not explained by plain System transfers (closed accounts, other programs…). */
  unexplained: bigint;
  outgoing: bigint;
  ok: boolean;
}

/** Checks the snapshot against the chain: history complete, every lamport explained, nothing sent out. */
export function reconcile(live: bigint, effects: VaultEffects[]): Reconciliation {
  let fromHistory = 0n;
  let unexplained = 0n;
  let outgoing = 0n;
  for (const e of effects) {
    fromHistory += e.balanceDelta ?? 0n;
    unexplained += e.unexplained ?? 0n;
    for (const v of e.outgoing.values()) outgoing += v;
  }
  const historyGap = live - fromHistory;
  return { live, fromHistory, historyGap, unexplained, outgoing, ok: historyGap === 0n && unexplained === 0n && outgoing === 0n };
}

export { PRESALE_ENABLED, PRESALE_WALLET_ADDRESS, PRESALE_MODEL };
