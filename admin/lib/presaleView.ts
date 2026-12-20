/**
 * What the Presale tab shows, computed from the shared snapshot (src/lib/presaleReport.ts). No maths
 * of its own: every amount comes from the same classification the payout files are made from.
 */
import { TOTAL_PRESALE_TOKENS } from '../../src/config/presale.ts';
import { formatSol, type RefundReason } from '../../src/lib/presale.ts';
import type { PresaleReport } from '../../src/lib/presaleReport.ts';

export type LedgerStatus = 'valid' | 'partial' | 'refund' | 'outgoing';
export interface LedgerRow {
  key: string;
  kind: 'in' | 'out';
  signature: string;
  slot: number;
  blockTime: number | null;
  /** Sender for a deposit, receiver for SOL sent out. */
  wallet: string;
  lamports: bigint;
  eligible: bigint;
  refund: bigint;
  status: LedgerStatus;
  reasons: RefundReason[];
}

/** Every transfer in and out of the vault, newest first. */
export function ledgerRows(r: PresaleReport): LedgerRow[] {
  const rows: (LedgerRow & { seq: number })[] = r.snap.transfers.map((t) => ({
    key: `in:${t.signature}:${t.from}:${t.order}`, kind: 'in', signature: t.signature, slot: t.slot, blockTime: t.blockTime, wallet: t.from,
    lamports: t.lamports, eligible: t.eligible, refund: t.refund, reasons: t.reasons, seq: t.order,
    status: t.refund === 0n ? 'valid' : t.eligible > 0n ? 'partial' : 'refund',
  }));
  r.outgoing.forEach((o, i) => rows.push({
    key: `out:${o.signature}:${o.to}:${i}`, kind: 'out', signature: o.signature, slot: o.slot, blockTime: o.blockTime, wallet: o.to,
    lamports: o.lamports, eligible: 0n, refund: 0n, reasons: [], status: 'outgoing', seq: -1,
  }));
  return rows.sort((a, b) => b.slot - a.slot || b.seq - a.seq).map(({ seq: _seq, ...row }) => row);
}

export type LedgerFilter = 'all' | 'valid' | 'flagged' | 'outgoing';

/** Valid: SOL that counts (fully or partly). Flagged: SOL owed back. Search matches a wallet or signature. */
export function filterLedger(rows: LedgerRow[], filter: LedgerFilter, query = ''): LedgerRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => {
    if (filter === 'valid' && !(r.kind === 'in' && r.eligible > 0n)) return false;
    if (filter === 'flagged' && !(r.kind === 'in' && r.refund > 0n)) return false;
    if (filter === 'outgoing' && r.kind !== 'out') return false;
    return !q || r.wallet.toLowerCase().includes(q) || r.signature.toLowerCase().includes(q);
  });
}

export interface ContributorRow {
  wallet: string;
  sent: bigint;
  eligible: bigint;
  refund: bigint;
  /** $LANTERN in raw units (10^-decimals), as in allocations.csv. */
  units: bigint;
  txCount: number;
  reasons: RefundReason[];
}

/** One row per sending wallet, biggest eligible first. */
export function contributorRows(r: PresaleReport): ContributorRow[] {
  const units = new Map(r.alloc.rows.map((a) => [a.wallet, a.units]));
  return r.snap.wallets
    .map((w) => ({ wallet: w.wallet, sent: w.eligible + w.refund, eligible: w.eligible, refund: w.refund, units: units.get(w.wallet) ?? 0n, txCount: w.txCount, reasons: w.reasons }))
    .sort((a, b) => (b.eligible > a.eligible ? 1 : b.eligible < a.eligible ? -1 : a.wallet < b.wallet ? -1 : 1));
}

export interface Alert { level: 'red' | 'amber'; title: string; detail: string }

const sol = (l: bigint) => `${formatSol(l, 9)} SOL`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Everything that needs a look before a payout: red for money that moved wrongly, amber for refunds owed. */
export function presaleAlerts(r: PresaleReport): Alert[] {
  const out: Alert[] = [];
  if (r.outgoing.length) {
    const total = r.outgoing.reduce((a, o) => a + o.lamports, 0n);
    out.push({ level: 'red', title: 'SOL sent out of the presale vault', detail: `${plural(r.outgoing.length, 'transfer')} out, ${sol(total)} in total. Before the payout the vault should only receive.` });
  }
  if (r.rec.historyGap !== 0n) {
    out.push({ level: 'red', title: 'Reconciliation mismatch', detail: `The vault holds ${sol(r.rec.live)} but its history adds up to ${sol(r.rec.fromHistory)}: ${sol(r.rec.historyGap)} unaccounted for. Refresh; if it stays, transactions are missing from what the RPC returned.` });
  }
  if (r.rec.unexplained !== 0n) {
    out.push({ level: 'red', title: 'SOL moved without a plain transfer', detail: `${sol(r.rec.unexplained)} changed the vault’s balance outside System transfers (closed accounts, other programs). Check the transactions in the audit snapshot.` });
  }
  const odd = r.anomalies.filter((a) => a.type === 'unreadable_transaction' || a.type === 'vault_not_in_transaction');
  if (odd.length) out.push({ level: 'amber', title: 'Transactions that couldn’t be read', detail: `${plural(odd.length, 'transaction')} in the vault’s history couldn’t be classified: ${odd.map((a) => a.signature.slice(0, 8)).join(', ')}.` });

  const byReason = (reason: RefundReason) => {
    const ts = r.snap.transfers.filter((t) => t.reasons.includes(reason) && t.refund > 0n);
    return { wallets: new Set(ts.map((t) => t.from)).size, lamports: ts.reduce((a, t) => a + t.refund, 0n), count: ts.length };
  };
  const amber = (reason: RefundReason, title: string, what: string) => {
    const x = byReason(reason);
    if (x.count) out.push({ level: 'amber', title, detail: `${plural(x.wallets, 'wallet')}, ${plural(x.count, 'transfer')}: ${sol(x.lamports)} refundable ${what}.` });
  };
  amber('over_wallet_max', 'Over the per-wallet maximum', '(above MAX_CONTRIBUTION_SOL)');
  amber('under_min', 'Dust deposits', '(single transfers under MIN_CONTRIBUTION_SOL)');
  amber('over_hard_cap', 'Past the hard cap', '(arrived after HARD_CAP_SOL filled)');
  amber('after_end', 'After the presale ended', '(arrived at or after PRESALE_END_ISO)');
  amber('before_start', 'Before the presale opened', '(arrived before PRESALE_START_ISO)');
  amber('during_pause', 'Sent during a pause', '(arrived while the presale was paused: PRESALE_PAUSES)');
  amber('unknown_time', 'No block time', '(held back for a manual check)');
  if (r.snap.softCapMissed) {
    out.unshift({ level: 'red', title: 'Soft cap missed: refund everyone', detail: `The presale closed under the soft cap, so there is no launch: all ${sol(r.snap.totalRefund)} that came in is owed back (refunds.csv) and nothing is allocated.` });
  }
  return out;
}

export interface PresaleKpis {
  live: bigint;
  eligible: bigint;
  /** Live balance minus eligible SOL: what the vault holds beyond contributions. */
  delta: bigint;
  refundOwed: bigint;
  /** The delta is exactly the refunds owed, and the history reconciles. */
  deltaExplained: boolean;
  hardCapPct: number;
  contributors: number;
  validTransfers: number;
  transfers: number;
  units: bigint;
  capUnits: bigint;
  unitsPct: number;
}

const pct = (a: bigint, b: bigint) => (b > 0n ? Number((a * 1_000_000n) / b) / 10_000 : 0);

export function presaleKpis(r: PresaleReport): PresaleKpis {
  const eligible = r.snap.totalEligible;
  const capUnits = BigInt(TOTAL_PRESALE_TOKENS) * 10n ** BigInt(r.decimals);
  const delta = r.rec.live - eligible;
  return {
    live: r.rec.live, eligible, delta, refundOwed: r.snap.totalRefund,
    deltaExplained: r.rec.ok && delta === r.snap.totalRefund,
    hardCapPct: pct(eligible, r.rules.hardCapLamports),
    contributors: r.alloc.rows.length,
    validTransfers: r.snap.transfers.filter((t) => t.eligible > 0n).length,
    transfers: r.snap.transfers.length,
    units: r.alloc.totalUnits, capUnits, unitsPct: pct(r.alloc.totalUnits, capUnits),
  };
}
