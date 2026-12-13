// Property and vector tests for src/protocol/math.ts. Run: npm run test:protocol
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  BPS, UNIT, buy, curveBuy, curveCost, feeOn, initialPool, lpClaim, lpInventoryValue, makeCurve, priceOf, redeemValue, sell, splitFee,
  type Outcome, type Pool, type Side,
} from '../../src/protocol/math.ts';
import { makeVectors } from './vectors.ts';

/** Small deterministic PRNG so failures are reproducible. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), big: (lo: bigint, hi: bigint) => lo + BigInt(Math.floor(next() * Number(hi - lo + 1n))) };
}

test('curve: C(0) = 0 and C(S_T) = T exactly', () => {
  for (const t of [500n, 5_000n, 12_345n, 1_000_000n]) {
    for (const k of [10_000n, 15_000n, 20_000n, 40_000n]) {
      const c = makeCurve(t * UNIT, k);
      assert.equal(curveCost(c, 0n), 0n);
      assert.equal(curveCost(c, c.supplyAtTarget), c.target);
    }
  }
});

test('curve: raised always equals C(supply); last buyer lands exactly on the target', () => {
  const r = rng(1);
  for (let run = 0; run < 200; run++) {
    const c = makeCurve(r.big(500n, 50_000n) * UNIT, r.big(10_000n, 40_000n));
    let supply = 0n;
    let raised = 0n;
    while (supply < c.supplyAtTarget) {
      const amount = r.big(1n, c.target / 3n + 1n);
      const b = curveBuy(c, supply, amount);
      assert.ok(b.cost <= amount, 'never takes more than offered');
      if (b.shares === 0n) { assert.equal(b.cost, 0n); continue; }
      supply += b.shares;
      raised += b.cost;
      assert.equal(raised, curveCost(c, supply));
    }
    assert.equal(supply, c.supplyAtTarget);
    assert.equal(raised, c.target);
  }
});

test('curve: splitting a purchase never gets more shares; later buyers pay more per share', () => {
  const r = rng(2);
  for (let run = 0; run < 300; run++) {
    const c = makeCurve(r.big(1_000n, 20_000n) * UNIT, 20_000n);
    const s0 = r.big(0n, c.supplyAtTarget / 2n);
    const a1 = r.big(1n, c.target / 10n);
    const a2 = r.big(1n, c.target / 10n);
    const once = curveBuy(c, s0, a1 + a2);
    const first = curveBuy(c, s0, a1);
    const second = curveBuy(c, s0 + first.shares, a2);
    assert.ok(first.shares + second.shares <= once.shares);
    if (first.shares > 1000n && second.shares > 1000n) {
      // average price = cost/shares; compare by cross-multiplying
      assert.ok(second.cost * first.shares >= first.cost * second.shares);
    }
  }
});

test('pool: initial price matches the proposer’s starting odds', () => {
  for (const p of [500n, 2_500n, 5_000n, 6_200n, 9_500n]) {
    const ip = initialPool(10_000n * UNIT, p);
    assert.ok(Math.abs(priceOf(ip, 'yes') - Number(p) / 10_000) < 1e-6);
    assert.equal(ip.yes + ip.residualYes, 10_000n * UNIT);
    assert.equal(ip.no + ip.residualNo, 10_000n * UNIT);
  }
});

/** A whole market's life with random traders, tracking every balance like the program does. */
function simulateMarket(seed: number) {
  const r = rng(seed);
  const feeBps = BigInt(r.int(0, 200));
  const lpShareBps = 8_000n;
  const target = r.big(500n, 20_000n) * UNIT;
  const curve = makeCurve(target, 20_000n);
  // Funding: a few LPs buy the whole curve.
  const lps: bigint[] = [];
  let supply = 0n;
  while (supply < curve.supplyAtTarget) {
    const b = curveBuy(curve, supply, r.big(UNIT, target / 2n));
    if (b.shares === 0n) continue;
    lps.push(b.shares);
    supply += b.shares;
  }
  const ip = initialPool(target, BigInt(r.int(5, 95) * 100));
  let pool: Pool = { yes: ip.yes, no: ip.no };
  let pairs = target;
  let vault = target; // USDC held for collateral + LP fees (protocol fees leave immediately)
  let lpFees = 0n;
  const users = Array.from({ length: 6 }, () => ({ yes: 0n, no: 0n, paid: 0n, got: 0n }));
  let lastK = pool.yes * pool.no;
  for (let i = 0; i < 120; i++) {
    const u = users[r.int(0, users.length - 1)];
    const side: Side = r.next() < 0.5 ? 'yes' : 'no';
    const action = r.next();
    if (action < 0.5) {
      const amt = r.big(UNIT / 10n, target / 4n);
      const b = buy(pool, side, amt, feeBps);
      const f = splitFee(b.fee, lpShareBps);
      pool = b.pool; pairs += b.netIn; vault += b.netIn + f.lp; lpFees += f.lp;
      u[side] += b.shares; u.paid += amt;
    } else if (action < 0.8 && u[side] > 0n) {
      const s = r.big(1n, u[side]);
      const before = { ...pool };
      const out = sell(pool, side, s, feeBps);
      const f = splitFee(out.fee, lpShareBps);
      pool = out.pool; pairs -= out.gross; vault -= out.gross; vault += f.lp; lpFees += f.lp;
      u[side] -= s; u.got += out.amountOut;
      assert.ok(pool.yes * pool.no >= before.yes * before.no);
    } else if (action < 0.9) {
      const a = r.big(UNIT, 50n * UNIT);
      u.yes += a; u.no += a; pairs += a; vault += a; u.paid += a;
    } else {
      const a = u.yes < u.no ? u.yes : u.no;
      if (a > 0n) { u.yes -= a; u.no -= a; pairs -= a; vault -= a; u.got += a; }
    }
    const k = pool.yes * pool.no;
    assert.ok(k >= lastK, 'yes·no never decreases');
    lastK = k;
    const p = priceOf(pool, 'yes');
    assert.ok(p > 0 && p < 1);
    // Full collateralisation: both sides add up to the same number of pairs.
    const heldYes = users.reduce((a, x) => a + x.yes, 0n);
    const heldNo = users.reduce((a, x) => a + x.no, 0n);
    assert.equal(pool.yes + ip.residualYes + heldYes, pairs);
    assert.equal(pool.no + ip.residualNo + heldNo, pairs);
    assert.equal(vault, pairs + lpFees);
  }
  return { pool, ip, users, lps, supply, vault, lpFees };
}

test('settlement: every outcome pays out at most what the vault holds, with dust only', () => {
  for (let seed = 1; seed <= 150; seed++) {
    const m = simulateMarket(seed);
    for (const outcome of ['yes', 'no', 'invalid'] as Outcome[]) {
      const userPay = m.users.reduce((a, u) => a + redeemValue(outcome, 'yes', u.yes) + redeemValue(outcome, 'no', u.no), 0n);
      const lpTotal = lpInventoryValue(outcome, m.pool, m.ip.residualYes, m.ip.residualNo) + m.lpFees;
      const lpPay = m.lps.reduce((a, s) => a + lpClaim(lpTotal, s, m.supply), 0n);
      const paid = userPay + lpPay;
      assert.ok(paid <= m.vault, `seed ${seed} ${outcome}: pays ${paid} > vault ${m.vault}`);
      assert.ok(m.vault - paid <= BigInt(m.lps.length + m.users.length * 2 + 2), `seed ${seed} ${outcome}: dust ${m.vault - paid}`);
    }
  }
});

test('pool: buying then selling everything never returns more than was paid', () => {
  const r = rng(3);
  for (let i = 0; i < 500; i++) {
    const t = r.big(500n, 20_000n) * UNIT;
    const ip = initialPool(t, BigInt(r.int(5, 95) * 100));
    const side: Side = r.next() < 0.5 ? 'yes' : 'no';
    const amt = r.big(UNIT / 100n, t);
    const feeBps = BigInt(r.int(0, 200));
    const b = buy(ip, side, amt, feeBps);
    const s = sell(b.pool, side, b.shares, feeBps);
    assert.ok(s.amountOut <= amt);
  }
});

test('fees: rounded up, split floors the LP part', () => {
  assert.equal(feeOn(1n, 150n), 1n);
  assert.equal(feeOn(1_000_000n, 150n), 15_000n);
  assert.deepEqual(splitFee(15_000n, 8_000n), { lp: 12_000n, protocol: 3_000n });
  assert.deepEqual(splitFee(7n, 8_000n), { lp: 5n, protocol: 2n });
  assert.equal(BPS, 10_000n);
});

test('vectors: math matches tests/protocol/vectors.json (shared with the Rust tests)', () => {
  const file = new URL('./vectors.json', import.meta.url);
  const fresh = JSON.stringify(makeVectors(), null, 1);
  if (!fs.existsSync(file) || process.env.UPDATE_VECTORS === '1') fs.writeFileSync(file, fresh + '\n');
  assert.equal(fs.readFileSync(file, 'utf8').trim(), fresh.trim());
});
