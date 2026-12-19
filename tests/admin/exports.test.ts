// CSV and JSON exports: exact formatting, the same bytes as the snapshot script, the audit record.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allocationsCsv, presaleReport, presaleSettings, refundsCsv, summaryObject, toJson } from '../../src/lib/presaleReport.ts';
import { auditSnapshot, EXPORT_FILES, exportFiles } from '../../admin/lib/exports.ts';
import { A, B, C, MULTISIG, RULES, SOL, VAULT, history, transferTx } from './fixtures.ts';

function report() {
  let bal = 0n;
  const txs = [
    [B, 3n * SOL / 10n], [A, SOL / 20n], [A, 6n * SOL / 10n], [C, 123_456_789n],
  ].map(([from, l]) => {
    const tx = transferTx(from as string, VAULT, l as bigint, bal);
    bal += l as bigint;
    return tx;
  });
  return presaleReport(history(txs), VAULT, bal, RULES, 6);
}

test('allocations.csv: header, one row per eligible wallet sorted by address, exact decimals, no grouping', () => {
  assert.equal(allocationsCsv(report()), [
    'wallet,eligible_sol,lantern_tokens,lantern_raw_units,tx_count',
    // A: 0.05 dust refunded, then 0.6 → 0.5 counts (max), 0.1 over. 0.5 × 100,000 = 50,000.
    `${A},0.5,50000,50000000000,2`,
    `${B},0.3,30000,30000000000,1`,
    // C: 0.123456789 SOL → 12,345.6789 $LANTERN, floored to 6 decimals.
    `${C},0.123456789,12345.6789,12345678900,1`,
    '',
  ].join('\n'));
});

test('refunds.csv: wallets owed SOL, reasons and signatures joined with semicolons', () => {
  assert.equal(refundsCsv(report()), [
    'wallet,refund_sol,reasons,tx_signatures',
    `${A},0.15,under_min;over_wallet_max,sig001;sig002`,
    '',
  ].join('\n'));
});

test('the panel exports the very same CSV bytes as npm run presale:snapshot', () => {
  const r = report();
  const files = exportFiles(r, {
    generatedAt: '2027-01-02T00:00:00.000Z', rpcHost: 'rpc.example', status: 'ended', multisig: MULTISIG,
    squadsUrl: 'https://app.squads.so/squads/x', vaultSafety: null, configProblems: [],
  });
  assert.deepEqual(Object.keys(files), [EXPORT_FILES.allocations, EXPORT_FILES.refunds, EXPORT_FILES.audit]);
  assert.equal(files['presale-allocations.csv'], allocationsCsv(r));
  assert.equal(files['presale-refunds.csv'], refundsCsv(r));
  for (const text of Object.values(files)) assert.ok(text.endsWith('\n') && !text.includes('\r'), 'LF line endings, trailing newline');
});

test('audit snapshot: timestamped, with custody and the full summary; BigInts as strings', () => {
  const r = report();
  const meta = {
    generatedAt: '2027-01-02T00:00:00.000Z', rpcHost: 'mainnet.helius-rpc.com', status: 'ended' as const, multisig: MULTISIG,
    squadsUrl: 'https://app.squads.so/squads/x', vaultSafety: null, configProblems: [],
  };
  const audit = JSON.parse(toJson(auditSnapshot(r, meta)));
  assert.equal(audit.generatedAt, meta.generatedAt);
  assert.equal(audit.rpcHost, 'mainnet.helius-rpc.com');
  assert.deepEqual(audit.custody, { vault: VAULT, multisig: MULTISIG, squadsUrl: meta.squadsUrl, safety: null });
  const summary = JSON.parse(toJson(summaryObject(r, presaleSettings('', '2027-01-01T18:00:00Z', 6))));
  assert.deepEqual(audit.totals, summary.totals);
  assert.deepEqual(audit.reconciliation, { liveSol: '1.073456789', historySol: '1.073456789', historyGapSol: '0', unexplainedSol: '0', outgoingSol: '0', ok: true });
  assert.equal(audit.totals.eligibleSol, '0.923456789');
  assert.equal(audit.totals.refundSol, '0.15');
  assert.equal(audit.totals.unallocatedDustUnits, '0', 'BigInt written as a string');
  assert.equal(audit.transfers.length, 4);
  assert.ok(!toJson(auditSnapshot(r, meta)).includes('api-key'), 'only the RPC host, never its URL');
});
