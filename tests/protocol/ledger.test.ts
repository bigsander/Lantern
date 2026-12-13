// Lifecycle tests for the preview ledger (same rules as the program). Run: npm run test:protocol
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNIT } from '../../src/protocol/math.ts';
import { ARBITRATOR, DAY, Ledger, LedgerError, PARAMS, deserialize, serialize, type LedgerErrorCode } from '../../src/protocol/ledger.ts';
import { seedLedger } from '../../src/protocol/seed.ts';
import { yesPrice } from '../../src/protocol/indexer.ts';

const U = (n: number) => BigInt(Math.round(n * 1e6));
const T0 = 1_800_000_000;
const DEMO = 'E4229j6hfuhSNgvLcnqwLpXBZaEReLc5TQCuDbvphHHV';

function fresh(wallets: string[]) {
  const l = new Ledger();
  l.fixedNow = T0;
  for (const w of wallets) l.data.usdc[w] = U(100_000);
  return l;
}

function throwsCode(fn: () => unknown, code: LedgerErrorCode) {
  assert.throws(fn, (e: unknown) => e instanceof LedgerError && e.code === code, `expected ${code}`);
}

/** Total USDC anywhere: wallets + vaults + treasury. Must never change. */
const totalMoney = (l: Ledger) =>
  Object.values(l.data.usdc).reduce((a, b) => a + b, 0n) + l.data.markets.reduce((a, m) => a + m.vault, 0n) + l.data.treasury;

function assertInvariants(l: Ledger) {
  for (const m of l.data.markets) {
    assert.ok(m.vault >= l.liability(m), `market ${m.slug}: vault ${m.vault} < liability ${l.liability(m)}`);
    if (m.state === 'trading' || m.state === 'resolving' || m.state === 'disputed') {
      let yes = 0n;
      let no = 0n;
      for (const [k, v] of Object.entries(l.data.shares)) if (k.startsWith(`${m.id}:`)) { yes += v.yes; no += v.no; }
      assert.equal(m.yesReserve + m.residualYes + yes, m.pairs, `${m.slug}: Yes side doesn't add up`);
      assert.equal(m.noReserve + m.residualNo + no, m.pairs, `${m.slug}: No side doesn't add up`);
    }
  }
}

function propose(l: Ledger, who: string, target = 5_000, priceBps = 5_000n) {
  return l.proposeMarket(who, {
    question: 'Will this test market resolve Yes?', rules: 'Test rules.', source: 'test', category: 'Tech', resolver: who,
    fundingDeadline: T0 + 7 * DAY, closeTs: T0 + 20 * DAY, target: U(target), yesPriceBps: priceBps,
  }).id;
}

test('full life: fund → graduate → trade → resolve → challenge → arbitrate → redeem → claim', () => {
  const [prop, a, b, c, ch] = ['prop', 'alice', 'bob', 'carol', 'chal'];
  const l = fresh([prop, a, b, c, ch]);
  const start = totalMoney(l);
  const id = propose(l, prop, 5_000, 6_000n);
  throwsCode(() => l.buy(id, a, 'yes', U(10), 0n), 'TradingClosed');

  l.fund(id, a, U(2_000), 0n);
  l.fund(id, b, U(2_000), 0n);
  const last = l.fund(id, c, U(5_000), 0n); // more than needed: capped at the target
  assert.ok(last.graduated);
  const m = l.market(id);
  assert.equal(m.raised, U(5_000));
  assert.equal(m.state, 'trading');
  assert.ok(Math.abs(yesPrice(m) - 0.6) < 1e-6);
  assert.ok(l.lp(id, a)!.shares > l.lp(id, c)!.shares * 2_000n / 1_000n / 2n, 'early backers get more shares per USDC');

  l.buy(id, a, 'yes', U(300), 0n);
  l.buy(id, b, 'no', U(450), 0n);
  l.mintPair(id, c, U(100));
  l.mergePair(id, c, U(40));
  l.sell(id, a, 'yes', l.shares(id, a).yes / 3n, 0n);
  assertInvariants(l);
  throwsCode(() => l.proposeResolution(id, prop, 'yes'), 'TradingStillOpen');

  l.fixedNow = m.closeTs;
  throwsCode(() => l.buy(id, a, 'yes', U(10), 0n), 'TradingClosed');
  throwsCode(() => l.proposeResolution(id, a, 'yes'), 'NotResolver');
  l.proposeResolution(id, prop, 'no');
  throwsCode(() => l.finalize(id, a), 'NotFinalizable');
  l.challenge(id, ch);
  throwsCode(() => l.challenge(id, a), 'WrongState');
  throwsCode(() => l.arbitrate(id, a, 'yes'), 'NotArbitrator');
  l.arbitrate(id, ARBITRATOR, 'yes'); // the challenge was right
  assert.equal(m.outcome, 'yes');
  assertInvariants(l);

  for (const w of [a, b, c]) if (l.shares(id, w).yes + l.shares(id, w).no > 0n) l.redeem(id, w);
  for (const w of [a, b, c]) l.claimLp(id, w);
  l.claimBond(id, prop);
  l.claimBond(id, ch);
  assert.ok(m.vault < 10n, `only dust left, got ${m.vault}`);
  assert.equal(totalMoney(l), start, 'no USDC created or destroyed');
});

test('failed funding: cancel after the deadline refunds every backer exactly', () => {
  const l = fresh(['p', 'x', 'y']);
  const before = { x: l.usdc('x'), y: l.usdc('y'), p: l.usdc('p') };
  const id = propose(l, 'p', 10_000);
  l.fund(id, 'x', U(1_234.56), 0n);
  l.fund(id, 'y', U(777), 0n);
  throwsCode(() => l.cancelUnfunded(id, 'x'), 'FundingStillOpen');
  l.fixedNow = T0 + 7 * DAY;
  throwsCode(() => l.fund(id, 'x', U(1), 0n), 'FundingClosed');
  l.cancelUnfunded(id, 'x');
  l.refund(id, 'x');
  l.refund(id, 'y');
  throwsCode(() => l.refund(id, 'y'), 'NothingToClaim');
  l.claimBond(id, 'p');
  assert.deepEqual({ x: l.usdc('x'), y: l.usdc('y'), p: l.usdc('p') }, before);
  assert.equal(l.market(id).vault, 0n);
});

test('silent resolver: anyone can settle Invalid after the window; shares pay 0.5', () => {
  const l = fresh(['p', 'a', 'b']);
  const id = propose(l, 'p', 2_000);
  l.fund(id, 'a', U(2_000), 0n);
  const got = l.buy(id, 'b', 'yes', U(100), 0n).shares;
  const m = l.market(id);
  l.fixedNow = m.resolveBy;
  throwsCode(() => l.finalize(id, 'a'), 'NotFinalizable');
  l.fixedNow = m.resolveBy + 1;
  l.finalize(id, 'a');
  assert.equal(m.outcome, 'invalid');
  const before = l.usdc('b');
  l.redeem(id, 'b');
  assert.equal(l.usdc('b') - before, got / 2n);
  throwsCode(() => l.claimBond(id, 'p'), 'NothingToClaim'); // forfeited to LPs on Invalid
  l.claimLp(id, 'a');
  assert.ok(m.vault < 5n);
});

test('a failed instruction changes nothing (atomic like a transaction)', () => {
  const l = fresh(['p', 'a']);
  const id = propose(l, 'p', 1_000);
  l.fund(id, 'a', U(1_000), 0n);
  l.data.usdc.poor = U(5);
  const snap = serialize(l.data);
  throwsCode(() => l.buy(id, 'poor', 'yes', U(50), 0n), 'InsufficientFunds');
  throwsCode(() => l.buy(id, 'a', 'yes', U(50), U(1_000)), 'SlippageExceeded');
  throwsCode(() => l.sell(id, 'a', 'yes', U(1), 0n), 'InsufficientFunds');
  assert.equal(serialize(l.data), snap);
});

test('proposal checks mirror the program', () => {
  const l = fresh(['p']);
  const base = { question: 'Will this test market resolve Yes?', rules: '', source: '', category: 'Tech', resolver: 'p', fundingDeadline: T0 + DAY, closeTs: T0 + 3 * DAY, target: U(5_000), yesPriceBps: 5_000n };
  throwsCode(() => l.proposeMarket('p', { ...base, question: 'Too short' }), 'InvalidQuestion');
  throwsCode(() => l.proposeMarket('p', { ...base, target: U(10) }), 'InvalidTarget');
  throwsCode(() => l.proposeMarket('p', { ...base, yesPriceBps: 9_900n }), 'InvalidPrice');
  throwsCode(() => l.proposeMarket('p', { ...base, fundingDeadline: T0 + 20 * DAY, closeTs: T0 + 30 * DAY }), 'InvalidTimes');
  throwsCode(() => l.proposeMarket('p', { ...base, closeTs: T0 + DAY + 60 }), 'InvalidTimes');
  l.proposeMarket('p', base);
  assert.equal(l.usdc('p'), U(100_000) - PARAMS.proposalBond);
});

test('seeded preview world: every market solvent, money conserved, survives a save/load', () => {
  const now = Math.floor(Date.now() / 1000);
  const t = performance.now();
  const l = seedLedger(new Ledger(), { now, demo: DEMO, demoUsdc: 1_250 });
  const ms = performance.now() - t;
  assert.ok(ms < 4_000, `seeding took ${ms.toFixed(0)} ms`);
  assertInvariants(l);
  const states = Object.fromEntries(l.data.markets.map((m) => [m.slug, m.state]));
  assert.equal(states['sol-300-mar27'], 'trading');
  assert.equal(states['eurovision-english'], 'funding');
  assert.equal(states['lantern-100-backers'], 'resolving');
  assert.equal(states['lantern-1000-proposals'], 'settled');
  assert.equal(states['lantern-100k-vault'], 'cancelled');
  assert.ok(Math.abs(yesPrice(l.bySlug('sol-300-mar27')!) - 0.42) < 0.01);
  assert.equal(l.usdc(DEMO), U(1_250));
  assert.ok(l.shares(l.bySlug('lantern-1000-proposals')!.id, DEMO).no > 0n, 'demo can redeem a settled market');
  const back = new Ledger(deserialize(serialize(l.data)));
  assert.equal(serialize(back.data), serialize(l.data));
  console.log(`  seeded ${l.data.markets.length} markets, ${l.data.events.length} events in ${ms.toFixed(0)} ms, ${(serialize(l.data).length / 1024).toFixed(0)} KB`);
  void UNIT;
});
