// Admin panel accounting: the shared snapshot pipeline (src/lib/presaleReport.ts) and what the
// Presale tab shows from it (admin/lib/presaleView.ts). Run: npm run test:admin
import test from 'node:test';
import assert from 'node:assert/strict';
import { presaleReport, readVaultHistory, type HistoryRpc, type HistoryTx, type SignatureInfo } from '../../src/lib/presaleReport.ts';
import { contributorRows, filterLedger, ledgerRows, presaleAlerts, presaleKpis } from '../../admin/lib/presaleView.ts';
import { A, B, C, RULES, SOL, T0, VAULT, history, parsedTx, sys, transferTx } from './fixtures.ts';

/** Deposits in order, each moving the vault balance on; returns the history and the final balance. */
function deposits(list: [string, bigint, number?][]) {
  let bal = 0n;
  const txs = list.map(([from, l, at]) => {
    const tx = transferTx(from, VAULT, l, bal, at);
    bal += l;
    return tx;
  });
  return { txs, bal };
}

test('a clean presale: every lamport eligible, balance reconciles, no alerts', () => {
  const { txs, bal } = deposits([[A, SOL / 5n], [B, 3n * SOL / 10n]]);
  const r = presaleReport(history(txs), VAULT, bal, RULES, 6);
  assert.equal(r.snap.totalEligible, SOL / 2n);
  assert.equal(r.snap.totalRefund, 0n);
  assert.equal(r.rec.ok, true);
  assert.deepEqual(presaleAlerts(r), []);
  const k = presaleKpis(r);
  assert.equal(k.delta, 0n);
  assert.equal(k.deltaExplained, true);
  assert.equal(k.hardCapPct, 50);
  assert.equal(k.contributors, 2);
  assert.equal(k.units, 50_000_000_000n, '0.5 SOL × 100,000 = 50,000 $LANTERN at 6 decimals');
});

test('refunds owed: dust, over the wallet max, past the hard cap, after the end, with the delta explained', () => {
  const { txs, bal } = deposits([
    [A, SOL / 20n], // dust
    [A, 4n * SOL / 10n],
    [A, 2n * SOL / 10n], // 0.1 counts, 0.1 over A's 0.5 max
    [B, SOL / 2n], // B fills to 1 SOL total eligible
    [C, 3n * SOL / 10n], // past the hard cap
    [C, SOL / 5n, T0 + 90_000], // after the end
  ]);
  const r = presaleReport(history(txs), VAULT, bal, RULES, 6);
  assert.equal(r.snap.totalEligible, SOL);
  assert.equal(r.snap.totalRefund, bal - SOL);
  const k = presaleKpis(r);
  assert.equal(k.delta, r.snap.totalRefund, 'balance beyond eligible = exactly the refunds owed');
  assert.equal(k.deltaExplained, true);
  assert.equal(k.hardCapPct, 100);
  const alerts = presaleAlerts(r);
  assert.deepEqual(alerts.map((a) => [a.level, a.title]), [
    ['amber', 'Over the per-wallet maximum'],
    ['amber', 'Dust deposits'],
    ['amber', 'Past the hard cap'],
    ['amber', 'After the presale ended'],
  ]);
  assert.match(alerts[0].detail, /1 wallet, 1 transfer: 0\.1 SOL refundable/);

  // Ledger: newest first, with the right statuses.
  const rows = ledgerRows(r);
  assert.deepEqual(rows.map((x) => x.status), ['refund', 'refund', 'valid', 'partial', 'valid', 'refund']);
  assert.equal(filterLedger(rows, 'valid').length, 3, 'valid = SOL that counts, partial included');
  assert.equal(filterLedger(rows, 'flagged').length, 4, 'flagged = SOL owed back, partial included');
  assert.equal(filterLedger(rows, 'outgoing').length, 0);
  assert.equal(filterLedger(rows, 'all', 'cccc').length, 2, 'search is case-insensitive on the wallet');
  assert.equal(filterLedger(rows, 'all', rows[0].signature).length, 1, 'and matches signatures');

  // Contributors: one row per wallet, biggest eligible first; sent = eligible + refund.
  const c = contributorRows(r);
  assert.deepEqual(c.map((x) => [x.wallet, x.eligible, x.refund]), [
    [A, SOL / 2n, 3n * SOL / 20n],
    [B, SOL / 2n, 0n],
    [C, 0n, SOL / 2n],
  ]);
  for (const x of c) assert.equal(x.sent, x.eligible + x.refund);
  assert.equal(c[0].units, 50_000_000_000n);
  assert.deepEqual(c[2].reasons, ['over_hard_cap', 'after_end']);
});

test('SOL sent out of the vault: a red alert, a ledger row, and the delta no longer explained', () => {
  const { txs, bal } = deposits([[A, SOL / 2n]]);
  const out = transferTx(VAULT, C, SOL / 10n, bal);
  const r = presaleReport(history([...txs, out]), VAULT, bal - SOL / 10n, RULES, 6);
  assert.equal(r.rec.outgoing, SOL / 10n);
  assert.equal(r.rec.ok, false);
  const alerts = presaleAlerts(r);
  assert.equal(alerts[0].level, 'red');
  assert.equal(alerts[0].title, 'SOL sent out of the presale vault');
  assert.deepEqual(filterLedger(ledgerRows(r), 'outgoing').map((x) => [x.wallet, x.lamports]), [[C, SOL / 10n]]);
  assert.equal(presaleKpis(r).deltaExplained, false);
  assert.deepEqual(r.anomalies.map((a) => a.type), ['outgoing_transfer']);
});

test('reconciliation mismatch and SOL that arrived without a transfer are red alerts', () => {
  const { txs, bal } = deposits([[A, SOL / 2n]]);
  // The live balance is higher than the history explains: transactions are missing.
  const gap = presaleReport(history(txs), VAULT, bal + 7n, RULES, 6);
  assert.equal(gap.rec.historyGap, 7n);
  assert.ok(presaleAlerts(gap).some((a) => a.level === 'red' && a.title === 'Reconciliation mismatch'));
  // A closed account's rent landing in the vault: balance up, no System transfer.
  const closed = parsedTx([{ program: 'spl-token', parsed: { type: 'closeAccount', info: {} } }], [A, VAULT], [SOL, bal], [SOL - 5000n, bal + 2_039_280n]);
  const odd = presaleReport(history([...txs, closed]), VAULT, bal + 2_039_280n, RULES, 6);
  assert.equal(odd.rec.unexplained, 2_039_280n);
  assert.ok(presaleAlerts(odd).some((a) => a.level === 'red' && a.title === 'SOL moved without a plain transfer'));
});

test('failed and unreadable transactions: failed ones are skipped, unreadable ones are flagged', () => {
  const { txs, bal } = deposits([[A, SOL / 5n]]);
  const r = presaleReport(history(['failed', ...txs, null]), VAULT, bal, RULES, 6);
  assert.equal(r.snap.totalEligible, SOL / 5n);
  assert.deepEqual(r.anomalies.map((a) => a.type), ['unreadable_transaction']);
  assert.ok(presaleAlerts(r).some((a) => a.title === 'Transactions that couldn’t be read'));
});

/** An in-memory RPC: signatures newest first, as the real one returns them. */
function fakeRpc(entries: { sig: string; tx: HistoryTx | null; err?: unknown; unsupported?: boolean }[], balance: bigint) {
  const calls = { tx: 0 };
  const rpc: HistoryRpc<string> = {
    async getSignaturesForAddress(_a, opts) {
      const all: SignatureInfo[] = entries.map((e, i) => ({ signature: e.sig, slot: i, err: e.err ?? null })).reverse();
      const from = opts.before ? all.findIndex((s) => s.signature === opts.before) + 1 : 0;
      return all.slice(from, from + (opts.limit ?? 1000));
    },
    async getParsedTransaction(sig, opts) {
      calls.tx++;
      assert.equal(opts.maxSupportedTransactionVersion, 1, 'version 1 transactions are requested too');
      const e = entries.find((x) => x.sig === sig)!;
      if (e.unsupported) throw new Error('failed to get transaction: Transaction version (2) is not supported by the requesting client.');
      return e.tx;
    },
    async getBalance() {
      return Number(balance);
    },
  };
  return { rpc, calls };
}

test('reading the history: oldest first, failed ones not fetched, known ones not fetched again, order kept with concurrency', async () => {
  const { txs } = deposits([[A, SOL / 10n], [B, SOL / 10n], [C, SOL / 10n]]);
  const entries = [
    { sig: 's1', tx: txs[0] }, { sig: 's2', tx: null, err: { InstructionError: [0, 'x'] } }, { sig: 's3', tx: txs[1] }, { sig: 's4', tx: txs[2] },
  ];
  const { rpc, calls } = fakeRpc(entries, 3n * SOL / 10n);
  const known = new Map<string, HistoryTx>();
  const h = await readVaultHistory(rpc, VAULT, { known, concurrency: 3 });
  assert.deepEqual(h.map((x) => x.signature), ['s1', 's2', 's3', 's4']);
  assert.equal(calls.tx, 3, 'the failed transaction is not fetched');
  assert.equal(h[2].tx, txs[1]);
  const again = await readVaultHistory(rpc, VAULT, { known });
  assert.equal(calls.tx, 3, 'a refresh only reads new transactions');
  assert.deepEqual(again.map((x) => x.tx), h.map((x) => x.tx));
});

test('a transaction in a newer format is listed as unreadable, not retried for minutes', async () => {
  const { txs } = deposits([[A, SOL / 10n]]);
  const { rpc } = fakeRpc([{ sig: 's1', tx: txs[0] }, { sig: 's2', tx: null, unsupported: true }], SOL / 10n);
  const t0 = Date.now();
  const h = await readVaultHistory(rpc, VAULT);
  assert.ok(Date.now() - t0 < 1000, 'no backoff for an unsupported version');
  assert.equal(h[1].tx, null);
  const r = presaleReport(h, VAULT, SOL / 10n, RULES, 6);
  assert.deepEqual(r.anomalies.map((a) => [a.type, a.signature]), [['unreadable_transaction', 's2']]);
});

test('multiple transfers in one transaction keep their order under the hard cap', () => {
  // One transaction (a batch) pays the vault from A then B: A's transfer is first in chain order.
  const tx = parsedTx([sys(A, VAULT, SOL / 2n), sys(B, VAULT, SOL / 2n), sys(C, VAULT, SOL / 2n)], [A, B, C, VAULT], [SOL, SOL, SOL, 0n], [SOL / 2n, SOL / 2n, SOL / 2n, 3n * SOL / 2n]);
  const r = presaleReport(history([tx]), VAULT, 3n * SOL / 2n, RULES, 6);
  assert.deepEqual(r.snap.transfers.map((t) => [t.from, t.eligible]), [[A, SOL / 2n], [B, SOL / 2n], [C, 0n]]);
});
