/**
 * Presale arithmetic and rules, shared by the /presale page and scripts/presale-snapshot.mjs (which
 * imports this file under Node), so the page's estimate and the final snapshot use the same math.
 * Plain TypeScript, no imports beyond the config: amounts are lamports (bigint), never floats.
 */
import {
  HARD_CAP_SOL, MAX_CONTRIBUTION_SOL, MIN_CONTRIBUTION_SOL, PRESALE_ADDRESS_PLACEHOLDER, PRESALE_END_ISO, PRESALE_ENABLED,
  PRESALE_MODEL, PRESALE_SQUADS_MULTISIG, PRESALE_SQUADS_URL, PRESALE_START_ISO, PRESALE_STATUS, PRESALE_WALLET_ADDRESS,
  TOKENS_PER_SOL, TOTAL_PRESALE_TOKENS,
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
}

/** The configuration in src/config/presale.ts. */
export const CURRENT_CONFIG: PresaleConfigInput = {
  walletAddress: PRESALE_WALLET_ADDRESS, status: PRESALE_STATUS, startIso: PRESALE_START_ISO, endIso: PRESALE_END_ISO,
  model: PRESALE_MODEL, tokensPerSol: TOKENS_PER_SOL, totalTokens: TOTAL_PRESALE_TOKENS, hardCapSol: HARD_CAP_SOL,
  minSol: MIN_CONTRIBUTION_SOL, maxSol: MAX_CONTRIBUTION_SOL, squadsMultisig: PRESALE_SQUADS_MULTISIG, squadsUrl: PRESALE_SQUADS_URL,
};

/** Settings that would make a presale unsafe to run. Contributions stay locked while there are any. */
export function configProblemsFor(c: PresaleConfigInput): string[] {
  const out: string[] = [];
  const startMs = time(c.startIso);
  const endMs = time(c.endIso);
  if (!isPresaleAddressSet(c.walletAddress)) out.push('PRESALE_WALLET_ADDRESS is still the placeholder (or isn’t a Solana address).');
  else if (PROTECTED_ADDRESSES[c.walletAddress]) out.push(`PRESALE_WALLET_ADDRESS is ${PROTECTED_ADDRESSES[c.walletAddress]}, not a dedicated presale wallet.`);
  else if (c.squadsMultisig && c.walletAddress === c.squadsMultisig) out.push('PRESALE_WALLET_ADDRESS is the Squads multisig account itself: use its vault address.');
  if (!['upcoming', 'live', 'ended'].includes(c.status)) out.push('PRESALE_STATUS must be upcoming, live or ended.');
  if (!Number.isFinite(endMs)) out.push('PRESALE_END_ISO isn’t a valid date.');
  if (c.startIso && !Number.isFinite(startMs)) out.push('PRESALE_START_ISO isn’t a valid date.');
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) out.push('PRESALE_END_ISO must be after PRESALE_START_ISO.');
  if (!(Number.isFinite(c.minSol) && c.minSol > 0) || !(Number.isFinite(c.maxSol) && c.maxSol >= c.minSol)) out.push('MIN/MAX_CONTRIBUTION_SOL: need 0 < min ≤ max.');
  if (!(Number.isFinite(c.hardCapSol) && c.hardCapSol >= c.maxSol)) out.push('HARD_CAP_SOL must be at least MAX_CONTRIBUTION_SOL.');
  if (!(c.totalTokens > 0)) out.push('TOTAL_PRESALE_TOKENS must be above 0.');
  if (c.model !== 'fixed_rate' && c.model !== 'pro_rata') out.push('PRESALE_MODEL must be fixed_rate or pro_rata.');
  if (c.model === 'fixed_rate') {
    if (!(c.tokensPerSol > 0)) out.push('TOKENS_PER_SOL must be above 0.');
    else if (Math.round(c.hardCapSol * c.tokensPerSol) > c.totalTokens)
      out.push('HARD_CAP_SOL × TOKENS_PER_SOL is more than TOTAL_PRESALE_TOKENS: a full presale would owe more tokens than set aside.');
  }
  if (c.squadsMultisig && !BASE58.test(c.squadsMultisig)) out.push('PRESALE_SQUADS_MULTISIG isn’t a Solana address.');
  if (c.squadsUrl && !/^https:\/\/\S+$/.test(c.squadsUrl)) out.push('PRESALE_SQUADS_URL must be an https link.');
  return out;
}

/** Problems with the configuration in src/config/presale.ts. */
export const configProblems = (): string[] => configProblemsFor(CURRENT_CONFIG);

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
export type RefundReason = 'under_min' | 'over_wallet_max' | 'over_hard_cap' | 'after_end' | 'before_start' | 'unknown_time';

export interface PresaleRules {
  /** Contributions count from this time (ms); NaN = no start limit. */
  startMs: number;
  /** Contributions count until (not including) this time (ms); NaN = no end limit. */
  endMs: number;
  minLamports: bigint;
  maxLamports: bigint;
  hardCapLamports: bigint;
}

/** The rules from src/config/presale.ts. */
export const presaleRules = (): PresaleRules => ({
  startMs: PRESALE_START_MS, endMs: PRESALE_END_MS, minLamports: MIN_LAMPORTS, maxLamports: MAX_LAMPORTS, hardCapLamports: HARD_CAP_LAMPORTS,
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
  return { transfers, wallets, totalIncoming, totalEligible, totalRefund: totalIncoming - totalEligible, hardCapReached: totalEligible >= rules.hardCapLamports };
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
