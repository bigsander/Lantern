// Presale accounting (src/lib/presale.ts): exact BigInt maths, classification in chain order, refunds,
// anomalies, reconciliation and the config checks. Run: npm run test:presale
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENT_CONFIG, allocationUnits, allocations, chainOrder, classifyContributions, configProblemsFor, formatSol, formatUnits,
  parseSol, reconcile, refundAllBelowSoftCap, solToLamports, vaultEffects, type IncomingTransfer, type PresaleConfigInput, type PresaleRules,
} from '../../src/lib/presale.ts';
import { presaleReport, summaryObject, presaleSettings, refundsCsv, allocationsCsv } from '../../src/lib/presaleReport.ts';

const SOL = 1_000_000_000n;
const VAULT = '33YZP94x5pmKTTqSUgrJDVp2QnXsnUsaP1rDGaLF9Rpe';
const A = 'AAAA1111111111111111111111111111111111111111';
const B = 'BBBB1111111111111111111111111111111111111111';
const C = 'CCCC1111111111111111111111111111111111111111';
const T0 = Date.parse('2027-01-01T00:00:00Z') / 1000;

// Small limits so every edge is easy to see: min 0.1, max 0.5 per wallet, hard cap 1 SOL, window [T0, T0 + 1 day).
const RULES: PresaleRules = {
  startMs: T0 * 1000, endMs: (T0 + 86_400) * 1000,
  minLamports: SOL / 10n, maxLamports: SOL / 2n, hardCapLamports: SOL,
};
let n = 0;
const tx = (from: string, lamports: bigint, at = T0 + 60, slot = 100 + n): IncomingTransfer =>
  ({ signature: `sig${++n}`, slot, order: n, blockTime: at, from, lamports });

test('SOL amounts are exact integers: parsing, formatting, config values', () => {
  assert.equal(parseSol('0.1'), 100_000_000n);
  assert.equal(parseSol('1.000000001'), 1_000_000_001n);
  assert.equal(parseSol('1.0000000001'), 0n, 'more than 9 decimals is rejected, not rounded');
  assert.equal(parseSol('abc'), 0n);
  assert.equal(solToLamports(0.1), 100_000_000n);
  assert.equal(solToLamports(0.3), 300_000_000n, 'no float drift (0.1 + 0.2 style)');
  assert.equal(formatSol(1_234_500_000_000n, 9, false), '1234.5');
  assert.equal(formatUnits(12_500_000n, 6), '12.5');
  assert.equal(formatUnits(7n, 6), '0.000007');
});

test('allocation maths: fixed rate and pro rata, floored in token units', () => {
  // Fixed: 2.5 SOL at 100,000 per SOL = 250,000 tokens; at 6 decimals = 250,000,000,000 units.
  assert.equal(allocationUnits(5n * SOL / 2n, 0n, 6, 'fixed_rate', 100_000), 250_000_000_000n);
  // 1 lamport at 100,000/SOL = 0.0001 tokens = 100 units at 6 decimals.
  assert.equal(allocationUnits(1n, 0n, 6, 'fixed_rate', 100_000), 100n);
  // Pro rata: 1 of 3 SOL of 20,000,000 → 6,666,666.666666 (floored).
  assert.equal(allocationUnits(SOL, 3n * SOL, 6, 'pro_rata', 0, 20_000_000), 6_666_666_666_666n);
  assert.equal(allocationUnits(SOL, 0n, 6, 'pro_rata', 0, 20_000_000), 0n, 'nothing raised yet: nothing allocated');
});

test('eligible SOL in the window; a transfer under the minimum is refunded whole', () => {
  const s = classifyContributions([tx(A, SOL / 5n), tx(B, SOL / 20n)], RULES);
  const [a, b] = s.transfers;
  assert.deepEqual([a.eligible, a.refund, a.reasons], [SOL / 5n, 0n, []]);
  assert.deepEqual([b.eligible, b.refund, b.reasons], [0n, SOL / 20n, ['under_min']]);
});

test('per-wallet maximum: the crossing transfer is split; later ones from that wallet are refunded', () => {
  const s = classifyContributions([tx(A, 3n * SOL / 10n), tx(A, 3n * SOL / 10n), tx(A, SOL / 5n)], RULES);
  assert.deepEqual(s.transfers.map((t) => [t.eligible, t.refund, t.reasons]), [
    [3n * SOL / 10n, 0n, []],
    [2n * SOL / 10n, SOL / 10n, ['over_wallet_max']],
    [0n, SOL / 5n, ['over_wallet_max']],
  ]);
  const a = s.wallets.find((w) => w.wallet === A)!;
  assert.equal(a.eligible, SOL / 2n);
  assert.equal(a.refund, 3n * SOL / 10n);
  assert.deepEqual(a.refundSignatures, [s.transfers[1].signature, s.transfers[2].signature]);
});

test('hard cap: the boundary transfer is split exactly; everything after is refunded', () => {
  const s = classifyContributions([tx(A, SOL / 2n), tx(B, 4n * SOL / 10n), tx(C, 3n * SOL / 10n), tx(A, 2n * SOL / 10n)], RULES);
  assert.deepEqual(s.transfers.map((t) => [t.eligible, t.refund, t.reasons]), [
    [SOL / 2n, 0n, []],
    [4n * SOL / 10n, 0n, []],
    [SOL / 10n, 2n * SOL / 10n, ['over_hard_cap']], // only 0.1 SOL was left under the cap
    [0n, 2n * SOL / 10n, ['over_wallet_max']], // A was already at its 0.5 max
  ]);
  assert.equal(s.totalEligible, SOL);
  assert.equal(s.hardCapReached, true);
});

test('before the start and at or after the end: refunded, whatever the amount', () => {
  const early = tx(A, SOL / 5n, T0 - 1);
  const atEnd = tx(B, SOL / 5n, T0 + 86_400);
  const late = tx(C, SOL / 5n, T0 + 90_000);
  const s = classifyContributions([early, atEnd, late], RULES);
  assert.deepEqual(s.transfers.map((t) => t.reasons), [['before_start'], ['after_end'], ['after_end']]);
  assert.equal(s.totalEligible, 0n);
  // No start configured: early transfers count.
  assert.equal(classifyContributions([tx(A, SOL / 5n, T0 - 1)], { ...RULES, startMs: NaN }).totalEligible, SOL / 5n);
});

test('a transfer with no block time is held back for review, not counted', () => {
  const s = classifyContributions([{ ...tx(A, SOL / 5n), blockTime: null }], RULES);
  assert.deepEqual(s.transfers[0].reasons, ['unknown_time']);
  assert.equal(s.transfers[0].refund, SOL / 5n);
});

test('chain order decides who gets in under the cap, whatever order the input is in', () => {
  const first = { ...tx(A, SOL / 2n), slot: 10, order: 1 };
  const second = { ...tx(B, SOL / 2n), slot: 10, order: 2 };
  const third = { ...tx(C, SOL / 2n), slot: 11, order: 3 };
  const s = classifyContributions([third, second, first], RULES);
  assert.deepEqual(s.transfers.map((t) => t.from), [A, B, C]);
  assert.deepEqual(s.transfers.map((t) => t.eligible), [SOL / 2n, SOL / 2n, 0n]);
  assert.ok(chainOrder(first, second) < 0 && chainOrder(second, third) < 0);
});

test('invariants on a busy random presale: every lamport is eligible or refunded; limits always hold', () => {
  let seed = 42;
  const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31;
  const wallets = Array.from({ length: 12 }, (_, i) => `W${String(i).padStart(3, '0')}${'1'.repeat(40)}`);
  const input = Array.from({ length: 200 }, () => tx(wallets[Math.floor(rnd() * 12)], BigInt(Math.floor(rnd() * 0.8 * 1e9)), T0 + Math.floor(rnd() * 100_000)));
  const s = classifyContributions(input, RULES);
  for (const t of s.transfers) {
    assert.equal(t.eligible + t.refund, t.lamports);
    assert.ok(t.eligible >= 0n && t.refund >= 0n);
  }
  assert.equal(s.totalEligible + s.totalRefund, s.totalIncoming);
  assert.ok(s.totalEligible <= RULES.hardCapLamports);
  for (const w of s.wallets) assert.ok(w.eligible <= RULES.maxLamports, `${w.wallet} over its max`);
  // Fixed rate at cap × rate = total: what's owed never exceeds the allocation.
  const fixed = allocations(s, 6, 'fixed_rate', 100_000, 100_000);
  assert.ok(fixed.totalUnits <= 100_000n * 1_000_000n);
  // Pro rata: the floored shares never exceed the total; dust is what flooring left.
  const pro = allocations(s, 6, 'pro_rata', 0, 20_000_000);
  assert.ok(pro.totalUnits <= 20_000_000n * 1_000_000n);
  assert.equal(pro.totalUnits + pro.dust, 20_000_000n * 1_000_000n);
  assert.ok(pro.dust < BigInt(pro.rows.length), 'at most one unit lost per wallet');
  // Wallets come out sorted, so files are the same every run.
  assert.deepEqual(s.wallets.map((w) => w.wallet), [...s.wallets.map((w) => w.wallet)].sort());
});

// A jsonParsed transaction touching the vault.
const parsed = (instructions: object[], keys: string[], pre: number[], post: number[], fee = 5000) => ({
  meta: { err: null, innerInstructions: [], preBalances: pre, postBalances: post, fee },
  transaction: { message: { instructions, accountKeys: keys.map((pubkey) => ({ pubkey })) } },
});
const sys = (source: string, destination: string, lamports: number) => ({ program: 'system', parsed: { type: 'transfer', info: { source, destination, lamports } } });

test('vault effects: plain transfers in are explained; SOL sent out is an anomaly', () => {
  const buy = vaultEffects(parsed([sys(A, VAULT, 1e9)], [A, VAULT], [5e9, 0], [3.999995e9, 1e9]), VAULT);
  assert.equal(buy.incoming.get(A), SOL);
  assert.equal(buy.balanceDelta, SOL);
  assert.equal(buy.unexplained, 0n);
  const out = vaultEffects(parsed([sys(VAULT, B, 2e8)], [A, VAULT, B], [1e9, 1e9, 0], [0.999995e9, 0.8e9, 2e8]), VAULT);
  assert.equal(out.outgoing.get(B), 2n * SOL / 10n);
  assert.equal(out.unexplained, 0n, 'an outgoing transfer is explained, but reported as outgoing');
});

test('vault effects: account keys as web3.js returns them (PublicKey objects) are read too', () => {
  const asPubkey = (s: string) => ({ pubkey: { toString: () => s, toBase58: () => s } });
  const t = parsed([sys(A, VAULT, 1e9)], [A, VAULT], [5e9, 0], [4e9, 1e9]);
  t.transaction.message.accountKeys = [A, VAULT].map(asPubkey) as never;
  const e = vaultEffects(t, VAULT);
  assert.equal(e.balanceDelta, SOL);
  assert.equal(e.unexplained, 0n);
});

test('vault effects: SOL that arrives some other way is unexplained', () => {
  // e.g. an account closed into the vault: its balance rises with no System transfer.
  const e = vaultEffects(parsed([{ program: 'spl-token', parsed: { type: 'closeAccount', info: {} } }], [A, VAULT], [1e9, 1e9], [0.999995e9, 1.002e9]), VAULT);
  assert.equal(e.incoming.size, 0);
  assert.equal(e.unexplained, 2_000_000n);
});

test('reconciliation: complete history and only plain transfers in is OK; gaps and outflows are not', () => {
  const inA = vaultEffects(parsed([sys(A, VAULT, 1e9)], [A, VAULT], [5e9, 0], [4e9, 1e9]), VAULT);
  const inB = vaultEffects(parsed([sys(B, VAULT, 5e8)], [B, VAULT], [5e9, 1e9], [4.5e9, 1.5e9]), VAULT);
  assert.equal(reconcile(15n * SOL / 10n, [inA, inB]).ok, true);
  const gap = reconcile(2n * SOL, [inA, inB]);
  assert.equal(gap.ok, false);
  assert.equal(gap.historyGap, SOL / 2n, 'half a SOL arrived in a transaction that was not read');
  const out = vaultEffects(parsed([sys(VAULT, C, 1e8)], [A, VAULT, C], [1e9, 1.5e9, 0], [1e9, 1.4e9, 1e8]), VAULT);
  const r = reconcile(14n * SOL / 10n, [inA, inB, out]);
  assert.equal(r.historyGap, 0n);
  assert.equal(r.outgoing, SOL / 10n);
  assert.equal(r.ok, false);
});

const good: PresaleConfigInput = {
  walletAddress: VAULT, status: 'upcoming', startIso: '', endIso: '2027-01-01T18:00:00Z', model: 'fixed_rate',
  tokensPerSol: 100_000, totalTokens: 20_000_000, hardCapSol: 200, minSol: 0.1, maxSol: 10, softCapSol: 50, maxTotalSupply: 33_333_333.333333336,
  squadsMultisig: 'DwLQuxzsXXo79T64EL8VDvvwq7jZLmPCwFazEPEYaD17', squadsUrl: 'https://app.squads.so/squads/x',
};
const problems = (over: Partial<PresaleConfigInput>) => configProblemsFor({ ...good, ...over });

test('config checks: a sound configuration passes, and so does the one in src/config/presale.ts', () => {
  assert.deepEqual(problems({}), []);
  assert.deepEqual(configProblemsFor(CURRENT_CONFIG), []);
  assert.equal(CURRENT_CONFIG.hardCapSol * CURRENT_CONFIG.tokensPerSol, CURRENT_CONFIG.totalTokens, 'cap × rate = total allocation');
  assert.ok(['upcoming', 'live', 'paused'].includes(CURRENT_CONFIG.status), 'the presale is scheduled, open or paused, never ended by config');
});

test('config checks catch every unsafe setting', () => {
  const has = (over: Partial<PresaleConfigInput>, re: RegExp) => assert.ok(problems(over).some((p) => re.test(p)), `${JSON.stringify(over)} → ${problems(over).join(' | ')}`);
  has({ walletAddress: 'PASTE_YOUR_PRESALE_SOL_ADDRESS_HERE' }, /placeholder/);
  has({ walletAddress: 'not an address' }, /placeholder/);
  has({ walletAddress: 'CS63BkfZLqbn9VYiVdQJsLGcEgj1fMxrdc4QJ6qdxWMv' }, /protocol admin\/fee wallet/);
  has({ walletAddress: 'DwLQuxzsXXo79T64EL8VDvvwq7jZLmPCwFazEPEYaD17' }, /multisig account itself/);
  has({ endIso: 'soon' }, /PRESALE_END_ISO isn’t a valid date/);
  has({ startIso: '2027-13-40' }, /PRESALE_START_ISO isn’t a valid date/);
  has({ startIso: '2027-01-02T00:00:00Z' }, /must be after PRESALE_START_ISO/);
  has({ startIso: '2027-01-01T18:00:00Z' }, /must be after PRESALE_START_ISO/);
  has({ totalTokens: 19_999_999 }, /more than TOTAL_PRESALE_TOKENS/);
  has({ totalTokens: 20_000_001 }, /less than TOTAL_PRESALE_TOKENS/);
  has({ softCapSol: 200 }, /SOFT_CAP_SOL/);
  has({ softCapSol: 250 }, /SOFT_CAP_SOL/);
  has({ softCapSol: 0.05 }, /SOFT_CAP_SOL/);
  has({ supplySplit: { presale: 60, liquidity: 30, promotion: 11 } }, /SUPPLY_SPLIT_PCT/);
  has({ supplySplit: { presale: 60.5, liquidity: 29.5, promotion: 10 } }, /SUPPLY_SPLIT_PCT/);
  has({ solSplit: { liquidity: 60, promotion: 30 } }, /RAISED_SOL_SPLIT_PCT/);
  has({ supplySplit: { presale: 60, liquidity: 30, promotion: 10 }, maxTotalSupply: 30_000_000 }, /MAX_TOTAL_SUPPLY/);
  has({ minSol: 0 }, /0 < min ≤ max/);
  has({ minSol: 11 }, /0 < min ≤ max/);
  has({ hardCapSol: 5 }, /at least MAX_CONTRIBUTION_SOL/);
  has({ status: 'open' }, /PRESALE_STATUS/);
  has({ model: 'auction' }, /PRESALE_MODEL/);
  has({ squadsUrl: 'http://app.squads.so' }, /https/);
});

/* ── Soft cap ── */

// Same small limits, with a 0.6 SOL soft cap.
const SOFT: PresaleRules = { ...RULES, softCapLamports: 6n * SOL / 10n };

test('soft cap: reached is reported, and a snapshot that reached it is left as it is', () => {
  const s = classifyContributions([tx(A, SOL / 2n), tx(B, SOL / 5n)], SOFT);
  assert.equal(s.totalEligible, 7n * SOL / 10n);
  assert.equal(s.softCapReached, true);
  assert.equal(refundAllBelowSoftCap(s), s);
  assert.equal(classifyContributions([tx(A, SOL / 5n)], RULES).softCapReached, true, 'no soft cap: always reached');
});

test('soft cap missed at the end: every lamport is refunded to its sender and nothing is allocated', () => {
  const dust = tx(C, SOL / 20n);
  const s = classifyContributions([tx(A, 3n * SOL / 10n), tx(B, 3n * SOL / 20n), dust, tx(A, SOL / 10n)], SOFT);
  assert.equal(s.totalEligible, 11n * SOL / 20n, '0.55 SOL counted: under the 0.6 soft cap');
  assert.equal(s.softCapReached, false);
  const r = refundAllBelowSoftCap(s);
  assert.equal(r.softCapMissed, true);
  assert.equal(r.totalEligible, 0n);
  assert.equal(r.totalRefund, r.totalIncoming);
  assert.equal(r.totalIncoming, 6n * SOL / 10n);
  for (const t of r.transfers) {
    assert.equal(t.eligible, 0n);
    assert.equal(t.refund, t.lamports);
  }
  assert.deepEqual(r.transfers.map((t) => t.reasons), [['under_min'], ['soft_cap_missed'], ['soft_cap_missed'], ['soft_cap_missed']], 'dust (made first, so first in chain order) keeps its own reason');
  const byWallet = Object.fromEntries(r.wallets.map((w) => [w.wallet, w.refund]));
  assert.deepEqual(byWallet, { [A]: 4n * SOL / 10n, [B]: 3n * SOL / 20n, [C]: SOL / 20n });
  assert.equal(allocations(r, 6, 'fixed_rate', 100_000).rows.length, 0);
});

test('presaleReport judges the soft cap only once the presale is closed', () => {
  const T = T0 + 60;
  const hist = (from: string, lamports: bigint, slot: number, pre: bigint) => ({
    signature: `h${slot}`, slot, err: null,
    tx: {
      slot, blockTime: T, meta: { err: null, fee: 5000, preBalances: [Number(10n * SOL), Number(pre)], postBalances: [Number(10n * SOL - lamports - 5000n), Number(pre + lamports)] },
      transaction: { message: { accountKeys: [from, VAULT], instructions: [{ program: 'system', parsed: { type: 'transfer', info: { source: from, destination: VAULT, lamports: Number(lamports) } } }] } },
    },
  });
  const h = [hist(A, 3n * SOL / 10n, 1, 0n), hist(B, SOL / 5n, 2, 3n * SOL / 10n)];
  const live = presaleReport(h, VAULT, SOL / 2n, SOFT, 6);
  assert.equal(live.closed, false);
  assert.equal(live.snap.totalEligible, SOL / 2n, 'still running: counted so far');
  assert.equal(live.mint.presaleUnits, 50_000_000_000n, 'mint so far: 0.5 SOL × 100,000');
  const ended = presaleReport(h, VAULT, SOL / 2n, SOFT, 6, { closed: true });
  assert.equal(ended.snap.softCapMissed, true);
  assert.equal(ended.alloc.rows.length, 0);
  assert.equal(ended.mint.supplyUnits, 0n, 'no launch: nothing minted');
  assert.equal(allocationsCsv(ended), 'wallet,eligible_sol,lantern_tokens,lantern_raw_units,tx_count\n');
  assert.equal(refundsCsv(ended), `wallet,refund_sol,reasons,tx_signatures\n${A},0.3,soft_cap_missed,h1\n${B},0.2,soft_cap_missed,h2\n`);
  const sum = summaryObject(ended, presaleSettings('', '2027-01-02T00:00:00Z', 6));
  assert.equal(sum.totals.softCapMissed, true);
  assert.equal(sum.mint.totalSupply, '0');
  assert.equal(sum.settings.softCapSol, 100);
  assert.equal(sum.settings.hardCapSol, 600);
  assert.equal(sum.settings.maxTotalSupply, 100_000_000);
  assert.deepEqual(sum.settings.supplySplitPct, { presale: 60, liquidity: 30, promotion: 10 });
  const reached = presaleReport([...h, hist(C, SOL / 5n, 3, SOL / 2n)], VAULT, 7n * SOL / 10n, SOFT, 6, { closed: true });
  assert.equal(reached.snap.softCapMissed, undefined);
  assert.equal(reached.snap.totalEligible, 7n * SOL / 10n);
  // 0.7 SOL sold 70,000 $LANTERN: 35,000 + 0.42 SOL to the pool, 11,666.666666 + 0.28 SOL to promotion.
  const m = summaryObject(reached, presaleSettings('', '2027-01-02T00:00:00Z', 6)).mint;
  assert.deepEqual(
    [m.presaleTokens, m.liquidityTokens, m.promotionTokens, m.totalSupply, m.liquiditySol, m.promotionSol, m.launchPriceSol, m.launchFdvSol],
    ['70000', '35000', '11666.666666', '116666.666666', '0.42', '0.28', '0.000012', '1.4'],
  );
});
