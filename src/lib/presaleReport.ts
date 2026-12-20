/**
 * The presale snapshot as one pipeline, shared by scripts/presale-snapshot.mjs and the local admin
 * panel (admin/), so both read the vault the same way and export byte-identical files:
 *   readVaultHistory  →  presaleReport  →  allocationsCsv / refundsCsv / summaryObject
 * The maths itself (classification, caps, refunds, allocation, reconciliation) is in ./presale.ts.
 * No web3.js import here: the RPC is any object with the three Connection methods used below, so
 * Node (the script, tests) and the browser (admin) pass their own Connection.
 */
import { PRESALE_PAUSES,
  HARD_CAP_SOL, MAX_CONTRIBUTION_SOL, MAX_TOTAL_SUPPLY, MIN_CONTRIBUTION_SOL, PRESALE_MODEL, RAISED_SOL_SPLIT_PCT, SOFT_CAP_SOL,
  SUPPLY_SPLIT_PCT, TOKENS_PER_SOL, TOTAL_PRESALE_TOKENS,
} from '../config/presale.ts';
import {
  allocations, classifyContributions, formatSol, formatUnits, MAX_TX_VERSION, mintPlan, reconcile, refundAllBelowSoftCap, vaultEffects,
  type AllocationRow, type ContributionSnapshot, type IncomingTransfer, type MintPlan, type ParsedTxWithBalances, type PresaleRules,
  type Reconciliation, type VaultEffects,
} from './presale.ts';

export { MAX_TX_VERSION };

/* ── Reading the vault's history ── */

export interface SignatureInfo { signature: string; slot: number; err: unknown; blockTime?: number | null }
/** A parsed transaction as getParsedTransaction returns it (slot and blockTime included). */
export type HistoryTx = ParsedTxWithBalances & { slot: number; blockTime?: number | null };
/** One signature of the vault's history, oldest first; `tx` is null for a failed or unreadable transaction. */
export interface HistoryEntry { signature: string; slot: number; err: unknown; tx: HistoryTx | null }

/** The three read-only RPC calls the snapshot needs (a web3.js Connection has them). */
export interface HistoryRpc<K> {
  getSignaturesForAddress(address: K, opts: { before?: string; until?: string; limit?: number }, commitment?: 'finalized'): Promise<SignatureInfo[]>;
  getParsedTransaction(signature: string, opts: { commitment: 'finalized'; maxSupportedTransactionVersion: number }): Promise<HistoryTx | null>;
  getBalance(address: K, commitment?: 'finalized'): Promise<number>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The RPC refuses a transaction newer than MAX_TX_VERSION: retrying can't help. */
export const isUnsupportedVersion = (e: unknown) => /Transaction version \(\d+\) is not supported/i.test(String((e as Error)?.message ?? e));

/** Retries a read with exponential backoff (1 s, 2 s, 4 s… up to 30 s), then gives up with what failed. */
export async function retry<T>(what: string, f: () => Promise<T>, attempts = 8): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= attempts || isUnsupportedVersion(e)) throw new Error(`${what}: ${(e as Error)?.message ?? e}`, { cause: e });
      await sleep(Math.min(1000 * 2 ** i, 30_000));
    }
  }
}

/**
 * Every finalized signature of `address`, oldest first. With `until`, only the ones newer than that
 * signature (for a refresh that already has the older history).
 */
export async function readSignatures<K>(rpc: HistoryRpc<K>, address: K, until?: string): Promise<SignatureInfo[]> {
  const sigs: SignatureInfo[] = [];
  for (let before: string | undefined; ;) {
    const page = await retry('getSignaturesForAddress', () => rpc.getSignaturesForAddress(address, { before, until, limit: 1000 }, 'finalized'));
    sigs.push(...page);
    if (page.length < 1000) break;
    before = page[page.length - 1].signature;
  }
  return sigs.reverse();
}

/**
 * The vault's whole history, oldest first: signatures, then each successful transaction (failed ones
 * move no SOL into the vault, so they aren't read). `known` holds transactions already read (they never
 * change once finalized), so a refresh only reads new ones. `delay` paces reads for rate limits;
 * `concurrency` reads several at once (the order of the result doesn't depend on it).
 * onProgress(read, total) counts the transactions that had to be read from the RPC.
 */
export async function readVaultHistory<K>(rpc: HistoryRpc<K>, address: K, opts: {
  delay?: number; concurrency?: number; known?: Map<string, HistoryTx>; onProgress?: (read: number, total: number) => void;
} = {}): Promise<HistoryEntry[]> {
  const sigs = await readSignatures(rpc, address);
  const todo = sigs.filter((s) => !s.err && !opts.known?.has(s.signature));
  const fetched = new Map<string, HistoryTx | null>();
  let next = 0;
  let read = 0;
  const worker = async () => {
    while (next < todo.length) {
      const s = todo[next++];
      let tx: HistoryTx | null = null;
      try {
        tx = await retry(`getParsedTransaction ${s.signature}`, () =>
          rpc.getParsedTransaction(s.signature, { commitment: 'finalized', maxSupportedTransactionVersion: MAX_TX_VERSION }));
      } catch (e) {
        // A format newer than this code reads: listed as an unreadable_transaction anomaly, not skipped silently.
        if (!isUnsupportedVersion(e)) throw e;
      }
      fetched.set(s.signature, tx);
      if (tx) opts.known?.set(s.signature, tx);
      opts.onProgress?.(++read, todo.length);
      if (opts.delay) await sleep(opts.delay);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 1, 16)) }, worker));
  return sigs.map((s) => ({
    signature: s.signature, slot: s.slot, err: s.err,
    tx: s.err ? null : opts.known?.get(s.signature) ?? fetched.get(s.signature) ?? null,
  }));
}

/* ── From history to the snapshot ── */

export type Anomaly =
  | { type: 'unreadable_transaction'; signature: string; slot: number }
  | { type: 'outgoing_transfer'; signature: string; slot: number; to: string; sol: string }
  | { type: 'unexplained_balance_change'; signature: string; slot: number; sol: string }
  | { type: 'vault_not_in_transaction'; signature: string; slot: number };

/** SOL that left the vault by a plain transfer (always an anomaly before the payout). */
export interface OutgoingTransfer { signature: string; slot: number; blockTime: number | null; to: string; lamports: bigint }

export interface PresaleReport {
  vault: string;
  /** Signatures in the vault's history, failed ones included. */
  transactions: number;
  incoming: IncomingTransfer[];
  outgoing: OutgoingTransfer[];
  effects: VaultEffects[];
  anomalies: Anomaly[];
  snap: ContributionSnapshot;
  alloc: { rows: AllocationRow[]; totalUnits: bigint; dust: bigint };
  rec: Reconciliation;
  /** The 60 / 30 / 10 mint for what was sold (all zero after a missed soft cap). */
  mint: MintPlan;
  /** The presale has closed: the soft cap was judged (and, if missed, everything is refundable). */
  closed: boolean;
  decimals: number;
  rules: PresaleRules;
}

/**
 * Classifies a vault history: every transfer in (chain order), what each transaction did to the vault,
 * and anything that doesn't add up. `order` follows the history, so transfers in one slot keep ledger order.
 * `closed`: the presale is over, so a soft cap that wasn't reached means everything is refunded. While it
 * runs (the default), a total under the soft cap is just a total so far.
 */
export function presaleReport(
  history: HistoryEntry[], vault: string, liveLamports: bigint, rules: PresaleRules, decimals: number, opts: { closed?: boolean } = {},
): PresaleReport {
  const incoming: IncomingTransfer[] = [];
  const outgoing: OutgoingTransfer[] = [];
  const effects: VaultEffects[] = [];
  const anomalies: Anomaly[] = [];
  let order = 0;
  for (const h of history) {
    if (h.err) {
      order++;
      continue; // a failed transaction moves no SOL into the vault (only fees, paid by its signer)
    }
    const tx = h.tx;
    if (!tx) {
      anomalies.push({ type: 'unreadable_transaction', signature: h.signature, slot: h.slot });
      order++;
      continue;
    }
    const e = vaultEffects(tx, vault);
    effects.push(e);
    const blockTime = tx.blockTime ?? null;
    for (const [from, lamports] of e.incoming) incoming.push({ signature: h.signature, slot: tx.slot, order: order++, blockTime, from, lamports });
    for (const [to, lamports] of e.outgoing) {
      outgoing.push({ signature: h.signature, slot: tx.slot, blockTime, to, lamports });
      anomalies.push({ type: 'outgoing_transfer', signature: h.signature, slot: tx.slot, to, sol: formatSol(lamports, 9, false) });
    }
    if (e.unexplained) anomalies.push({ type: 'unexplained_balance_change', signature: h.signature, slot: tx.slot, sol: formatSol(e.unexplained, 9, false) });
    if (e.balanceDelta == null) anomalies.push({ type: 'vault_not_in_transaction', signature: h.signature, slot: tx.slot });
  }
  const closed = opts.closed ?? false;
  const counted = classifyContributions(incoming, rules);
  const snap = closed ? refundAllBelowSoftCap(counted) : counted;
  const alloc = allocations(snap, decimals);
  return {
    vault, transactions: history.length, incoming, outgoing, effects, anomalies, snap, alloc,
    rec: reconcile(liveLamports, effects), mint: mintPlan(alloc.totalUnits, snap.totalEligible, decimals), closed, decimals, rules,
  };
}

/* ── Exports: the files a payout is made from ── */

const sol = (l: bigint) => formatSol(l, 9, false);
const csv = (rows: (string | number)[][]) => rows.map((r) => r.join(',')).join('\n') + '\n';

export const ALLOCATIONS_HEADER = ['wallet', 'eligible_sol', 'lantern_tokens', 'lantern_raw_units', 'tx_count'];
export const REFUNDS_HEADER = ['wallet', 'refund_sol', 'reasons', 'tx_signatures'];

/** allocations.csv: one row per wallet with eligible SOL, sorted by wallet (ready for a multisender). */
export const allocationsCsv = (r: Pick<PresaleReport, 'alloc' | 'decimals'>) => csv([
  ALLOCATIONS_HEADER,
  ...r.alloc.rows.map((a) => [a.wallet, sol(a.eligible), formatUnits(a.units, r.decimals), a.units.toString(), a.txCount]),
]);

/** refunds.csv: one row per wallet owed SOL back, with the reasons and the transfers concerned. */
export const refundsCsv = (r: Pick<PresaleReport, 'snap'>) => csv([
  REFUNDS_HEADER,
  ...r.snap.wallets.filter((w) => w.refund > 0n).map((w) => [w.wallet, sol(w.refund), w.reasons.join(';'), w.refundSignatures.join(';')]),
]);

/** The settings a snapshot was taken with (the window can be overridden from the script's command line). */
export const presaleSettings = (start: string, end: string, decimals: number) => ({
  model: PRESALE_MODEL, tokensPerSol: TOKENS_PER_SOL, totalPresaleTokens: TOTAL_PRESALE_TOKENS, maxTotalSupply: MAX_TOTAL_SUPPLY,
  softCapSol: SOFT_CAP_SOL, hardCapSol: HARD_CAP_SOL, minContributionSol: MIN_CONTRIBUTION_SOL, maxContributionSol: MAX_CONTRIBUTION_SOL,
  supplySplitPct: SUPPLY_SPLIT_PCT, raisedSolSplitPct: RAISED_SOL_SPLIT_PCT,
  start: start || null, end, pauses: PRESALE_PAUSES, tokenDecimals: decimals,
});

/** The mint as written to summary.json: token amounts as decimal strings, SOL as SOL. */
export function mintSummary(m: MintPlan) {
  const t = (u: bigint) => formatUnits(u, m.decimals);
  return {
    rule: 'supply = presale tokens sold ÷ 60%; nothing unsold is minted',
    presaleTokens: t(m.presaleUnits), liquidityTokens: t(m.liquidityUnits), promotionTokens: t(m.promotionUnits), totalSupply: t(m.supplyUnits),
    raisedSol: sol(m.raisedLamports), liquiditySol: sol(m.liquidityLamports), promotionSol: sol(m.promotionLamports),
    launchPriceSol: (m.launchPriceLamports / 1e9).toFixed(9).replace(/0+$/, '').replace(/\.$/, ''), launchFdvSol: sol(m.launchFdvLamports),
  };
}

/** summary.json: settings, totals, reconciliation, anomalies and every transfer's classification. */
export function summaryObject(r: PresaleReport, settings: ReturnType<typeof presaleSettings>) {
  const { snap, alloc, rec } = r;
  return {
    vault: r.vault,
    settings,
    totals: {
      transactions: r.transactions, transfersIn: snap.transfers.length, wallets: snap.wallets.length, eligibleWallets: alloc.rows.length,
      incomingSol: sol(snap.totalIncoming), eligibleSol: sol(snap.totalEligible), refundSol: sol(snap.totalRefund),
      hardCapReached: snap.hardCapReached, softCapReached: snap.softCapReached, presaleClosed: r.closed, softCapMissed: !!snap.softCapMissed,
      lanternTokens: formatUnits(alloc.totalUnits, r.decimals), unallocatedDustUnits: alloc.dust,
    },
    mint: mintSummary(r.mint),
    reconciliation: {
      liveSol: sol(rec.live), historySol: sol(rec.fromHistory), historyGapSol: sol(rec.historyGap),
      unexplainedSol: sol(rec.unexplained), outgoingSol: sol(rec.outgoing), ok: rec.ok,
    },
    anomalies: r.anomalies,
    transfers: snap.transfers.map((t) => ({ ...t, lamports: sol(t.lamports), eligible: sol(t.eligible), refund: sol(t.refund) })),
  };
}

/** JSON with BigInts written as strings, two-space indented, ending in a newline. */
export const toJson = (value: unknown) => JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n';
