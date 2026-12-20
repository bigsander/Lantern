// The presale settings themselves (src/config/presale.ts), checked strictly so a tokenomics mismatch can
// never pass: a fixed-rate presale that fills its hard cap must owe exactly the $LANTERN set aside for it,
// the soft cap sits below the hard cap, the supply splits 60 / 30 / 10, and the proportional mint gives
// the agreed figures at both caps. Run: npm run test:presale
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HARD_CAP_SOL, MAX_CONTRIBUTION_SOL, MAX_TOTAL_SUPPLY, MIN_CONTRIBUTION_SOL, PRESALE_END_ISO, PRESALE_MODEL, PRESALE_REOPENS_ON, PRESALE_START_ISO, PRESALE_STATUS, RAISED_SOL_SPLIT_PCT,
  SOFT_CAP_SOL, SUPPLY_SPLIT_PCT, TOKENS_PER_SOL, TOTAL_PRESALE_TOKENS,
} from '../../src/config/presale.ts';
import { EARLY_LP_MIN_BALANCE, LANTERN_TIERS } from '../../src/config/lanternToken.ts';
import { overridePresaleStatus,
  configProblems, HARD_CAP_LAMPORTS, mintPlan, mintPlanAt, nextPresaleChangeAt, PRESALE_PRICE_LAMPORTS, presaleStatusAt, shownPresaleStatus,
  SOFT_CAP_LAMPORTS,
} from '../../src/lib/presale.ts';

const UNIT = 1_000_000n; // $LANTERN raw units at 6 decimals
const SOL = 1_000_000_000n;

test('HARD_CAP_SOL × TOKENS_PER_SOL === TOTAL_PRESALE_TOKENS', () => {
  assert.strictEqual(
    HARD_CAP_SOL * TOKENS_PER_SOL,
    TOTAL_PRESALE_TOKENS,
    `HARD_CAP_SOL (${HARD_CAP_SOL}) × TOKENS_PER_SOL (${TOKENS_PER_SOL}) = ${HARD_CAP_SOL * TOKENS_PER_SOL}, but TOTAL_PRESALE_TOKENS is ${TOTAL_PRESALE_TOKENS}`,
  );
});

test('the same equality, exactly: hard cap in lamports × rate = allocation × 10^9 (no float rounding)', () => {
  assert.ok(Number.isSafeInteger(TOKENS_PER_SOL) && TOKENS_PER_SOL > 0, 'TOKENS_PER_SOL must be a whole number above 0');
  assert.ok(Number.isSafeInteger(TOTAL_PRESALE_TOKENS) && TOTAL_PRESALE_TOKENS > 0, 'TOTAL_PRESALE_TOKENS must be a whole number above 0');
  assert.strictEqual(HARD_CAP_LAMPORTS * BigInt(TOKENS_PER_SOL), BigInt(TOTAL_PRESALE_TOKENS) * SOL);
});

test('the agreed numbers: 100,000 per SOL, 100 SOL soft cap, 600 SOL hard cap, 60M presale, 100M max supply, 0.1–30 SOL', () => {
  assert.equal(PRESALE_MODEL, 'fixed_rate');
  assert.equal(TOKENS_PER_SOL, 100_000);
  assert.equal(SOFT_CAP_SOL, 100);
  assert.equal(HARD_CAP_SOL, 600);
  assert.equal(TOTAL_PRESALE_TOKENS, 60_000_000);
  assert.equal(MAX_TOTAL_SUPPLY, 100_000_000);
  assert.equal(MIN_CONTRIBUTION_SOL, 0.1);
  assert.equal(MAX_CONTRIBUTION_SOL, 30);
  assert.deepEqual(configProblems(), []);
});

test('SOFT_CAP_SOL < HARD_CAP_SOL, and the per-wallet maximum is 5% of the hard cap', () => {
  assert.ok(SOFT_CAP_SOL < HARD_CAP_SOL, `soft cap ${SOFT_CAP_SOL} must be below hard cap ${HARD_CAP_SOL}`);
  assert.ok(SOFT_CAP_SOL >= MIN_CONTRIBUTION_SOL);
  assert.ok(SOFT_CAP_LAMPORTS < HARD_CAP_LAMPORTS);
  assert.strictEqual(MAX_CONTRIBUTION_SOL * 20, HARD_CAP_SOL);
});

test('60% + 30% + 10% === 100%, and the raised SOL splits 60% + 40% === 100%', () => {
  assert.deepEqual({ ...SUPPLY_SPLIT_PCT }, { presale: 60, liquidity: 30, promotion: 10 });
  assert.strictEqual(SUPPLY_SPLIT_PCT.presale + SUPPLY_SPLIT_PCT.liquidity + SUPPLY_SPLIT_PCT.promotion, 100);
  assert.deepEqual({ ...RAISED_SOL_SPLIT_PCT }, { liquidity: 60, promotion: 40 });
  assert.strictEqual(RAISED_SOL_SPLIT_PCT.liquidity + RAISED_SOL_SPLIT_PCT.promotion, 100);
  // The presale share of the maximum supply is exactly the presale allocation.
  assert.strictEqual(MAX_TOTAL_SUPPLY * SUPPLY_SPLIT_PCT.presale, TOTAL_PRESALE_TOKENS * 100);
});

test('1 SOL buys exactly the 100,000 $LANTERN rebate threshold', () => {
  assert.strictEqual(TOKENS_PER_SOL, LANTERN_TIERS[0].minBalance);
  assert.strictEqual(TOKENS_PER_SOL, EARLY_LP_MIN_BALANCE);
  assert.strictEqual(PRESALE_PRICE_LAMPORTS, 10_000, '0.00001 SOL per $LANTERN');
});

test('proportional mint at the hard cap (600 SOL): 60M / 30M + 360 SOL / 10M + 240 SOL, 100M supply, +20%, 1,200 SOL FDV', () => {
  const m = mintPlanAt(HARD_CAP_SOL);
  assert.equal(m.raisedLamports, 600n * SOL);
  assert.equal(m.presaleUnits, 60_000_000n * UNIT);
  assert.equal(m.liquidityUnits, 30_000_000n * UNIT);
  assert.equal(m.promotionUnits, 10_000_000n * UNIT);
  assert.equal(m.supplyUnits, 100_000_000n * UNIT);
  assert.equal(m.supplyUnits, BigInt(MAX_TOTAL_SUPPLY) * UNIT, 'a full presale mints exactly MAX_TOTAL_SUPPLY');
  assert.equal(m.liquidityLamports, 360n * SOL);
  assert.equal(m.promotionLamports, 240n * SOL);
  assert.equal(m.launchPriceLamports, 12_000, '0.000012 SOL per $LANTERN');
  assert.equal(m.launchPriceLamports, PRESALE_PRICE_LAMPORTS * 1.2, '+20% on the presale price');
  assert.equal(m.launchFdvLamports, 1_200n * SOL);
});

test('proportional mint at the soft cap (100 SOL): 10M / 5M + 60 SOL / 1,666,666.67 + 40 SOL, +20%, 200 SOL FDV', () => {
  const m = mintPlanAt(SOFT_CAP_SOL);
  assert.equal(m.presaleUnits, 10_000_000n * UNIT);
  assert.equal(m.liquidityUnits, 5_000_000n * UNIT);
  assert.equal(m.promotionUnits, 1_666_666_666_666n, '10,000,000 / 6, floored to the raw unit');
  assert.equal(m.supplyUnits, 16_666_666_666_666n, 'supply = presale tokens ÷ 60% (floored)');
  assert.equal(m.liquidityLamports, 60n * SOL);
  assert.equal(m.promotionLamports, 40n * SOL);
  assert.equal(m.launchPriceLamports, 12_000);
  assert.equal(m.launchFdvLamports, 200n * SOL);
});

test('at any raise between the caps: 60/30/10 holds to a raw unit, SOL adds up exactly, launch price stays +20%', () => {
  for (const sol of [SOFT_CAP_SOL, 100.1, 123.456789, 250, 300, 333.333333333, 599.9, HARD_CAP_SOL]) {
    const m = mintPlanAt(sol);
    assert.equal(m.liquidityUnits * 2n, m.presaleUnits, `${sol}: liquidity is half the presale tokens`);
    assert.ok(m.presaleUnits - m.promotionUnits * 6n < 6n, `${sol}: promotion is a sixth of the presale tokens, floored`);
    assert.equal(m.liquidityLamports + m.promotionLamports, m.raisedLamports, `${sol}: every lamport is assigned`);
    // Presale share of the supply: 60% to within one raw unit in 10^13.
    const share = Number((m.presaleUnits * 10n ** 12n) / m.supplyUnits) / 1e12;
    assert.ok(Math.abs(share - 0.6) < 1e-9, `${sol}: presale share ${share}`);
    assert.ok(Math.abs(m.launchPriceLamports - 12_000) < 1e-3, `${sol}: launch price ${m.launchPriceLamports}`);
    assert.ok(m.supplyUnits <= BigInt(MAX_TOTAL_SUPPLY) * UNIT, `${sol}: never more than the max supply`);
  }
});

test('nothing sold: nothing minted', () => {
  const m = mintPlan(0n, 0n, 6);
  assert.equal(m.supplyUnits, 0n);
  assert.equal(m.launchFdvLamports, 0n);
  assert.equal(m.launchPriceLamports, 0);
});

test('the schedule: live from 19 Dec 2026 19:00 UTC (20:00 CET) to 31 Dec 2026 17:00 UTC (18:00 CET), never paused', () => {
  assert.equal(PRESALE_STATUS, 'live');
  assert.equal(PRESALE_REOPENS_ON, '', 'no reopening date: the presale isn’t paused');
  assert.equal(PRESALE_START_ISO, '2026-12-19T19:00:00Z');
  assert.equal(PRESALE_END_ISO, '2026-12-31T17:00:00Z');
  assert.ok(Date.parse(PRESALE_START_ISO) < Date.parse(PRESALE_END_ISO));
  assert.ok(Date.parse(PRESALE_END_ISO) < Date.parse('2027-01-01T00:00:00Z'), 'closes before the 1 January token launch');
});

test('status over time: a live presale with a start time opens at the start, never before, and closes at the end', () => {
  const start = Date.parse('2026-12-19T19:00:00Z');
  const end = Date.parse('2026-12-31T17:00:00Z');
  const at = (status: string, iso: string, s = start) => presaleStatusAt(status, s, end, Date.parse(iso));
  assert.equal(at('live', '2026-12-19T18:59:59Z'), 'upcoming', "'live' before the start: not open yet (the snapshot would refund it)");
  assert.equal(at('live', '2026-12-19T19:00:00Z'), 'live', 'opens exactly at the start');
  assert.equal(at('live', '2026-12-31T16:59:59Z'), 'live');
  assert.equal(at('live', '2026-12-31T17:00:00Z'), 'ended', 'closes exactly at the end');
  assert.equal(at('upcoming', '2026-12-19T18:00:00Z'), 'upcoming');
  assert.equal(at('upcoming', '2026-12-20T00:00:00Z'), 'live', "'upcoming' with a start time opens by itself");
  assert.equal(at('upcoming', '2026-12-20T00:00:00Z', NaN), 'upcoming', "'upcoming' without a start time stays shut");
  assert.equal(at('live', '2026-12-20T00:00:00Z', NaN), 'live', "'live' without a start time is open");
  assert.equal(at('ended', '2026-12-20T00:00:00Z'), 'ended');
});

test('what the site shows (page, header link, banner): live inside the window, never live with a setup problem', () => {
  const t = (iso: string) => Date.parse(iso);
  // As configured to be live (the state the presale reopens in), through the same switch the previews use.
  overridePresaleStatus('live');
  try {
    assert.equal(shownPresaleStatus(t('2026-12-19T18:59:59Z'), false), 'upcoming');
    assert.equal(shownPresaleStatus(t('2026-12-20T12:00:00Z'), false), 'live');
    assert.equal(shownPresaleStatus(t('2026-12-20T12:00:00Z'), true), 'upcoming', 'a setup problem keeps it from showing as live');
    assert.equal(shownPresaleStatus(t('2026-12-31T17:00:00Z'), false), 'ended');
    assert.equal(shownPresaleStatus(t('2026-12-31T17:00:00Z'), true), 'ended');
    assert.equal(shownPresaleStatus(t('2026-12-20T12:00:00Z')), 'live', 'the current config has no setup problem');
  } finally {
    overridePresaleStatus(null);
  }
  // As configured now: live inside the window, closed at its end.
  assert.equal(shownPresaleStatus(t('2026-12-20T12:00:00Z')), 'live');
  assert.equal(shownPresaleStatus(t('2026-12-31T17:00:00Z')), 'ended');
});

test('the header and banner move on by themselves at the start and at the end', () => {
  const start = Date.parse('2026-12-19T19:00:00Z');
  const end = Date.parse('2026-12-31T17:00:00Z');
  assert.equal(nextPresaleChangeAt(start - 1, start, end), start);
  assert.equal(nextPresaleChangeAt(start, start, end), end, 'at the start, the next change is the end');
  assert.equal(nextPresaleChangeAt(end - 1, start, end), end);
  assert.equal(nextPresaleChangeAt(end, start, end), null, 'nothing after the end');
  assert.equal(nextPresaleChangeAt(start - 1, NaN, end), end, 'no start time: only the end');
  assert.equal(nextPresaleChangeAt(start - 1), start, 'the current config: opens 19 Dec 19:00 UTC');
});
