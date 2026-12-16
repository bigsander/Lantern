// Indexer tests: per-wallet P/L split into realized and unrealized, win rate and periods. Run: npm run test:protocol
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, Ledger } from '../../src/protocol/ledger.ts';
import { seedLedger } from '../../src/protocol/seed.ts';
import { costBasis, fundedSince, leaderboard, shareValue, toUsdc, walletStats, yesPrice } from '../../src/protocol/indexer.ts';

const U = (n: number) => BigInt(Math.round(n * 1e6));
const T0 = 1_800_000_000;
const DEMO = 'E4229j6hfuhSNgvLcnqwLpXBZaEReLc5TQCuDbvphHHV';

const close = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) < 1e-6, `${what}: got ${got}, want ${want}`);
const byAddress = <T extends { address: string }>(rows: T[]) => new Map(rows.map((r) => [r.address, r]));

function fresh(wallets: string[]) {
  const l = new Ledger();
  l.fixedNow = T0;
  for (const w of wallets) l.data.usdc[w] = U(100_000);
  return l;
}

/** The leaderboard's P/L for one wallet: what it received + its shares at today's value − what it paid. */
function pnl(l: Ledger, owner: string) {
  const { paid, received } = costBasis(l.data.events, owner);
  let held = 0;
  for (const m of l.data.markets) {
    const s = l.shares(m.id, owner);
    held += toUsdc(s.yes) * shareValue(m, 'yes') + toUsdc(s.no) * shareValue(m, 'no');
  }
  return received + held - paid;
}

test('walletStats: a sale realizes P/L, the rest stays unrealized until the market settles', () => {
  const l = fresh(['p', 'a', 'b', 'lp']);
  const id = l.proposeMarket('p', {
    question: 'Will this test market resolve Yes?', rules: 'Test rules.', source: 'test', category: 'Tech', resolver: 'p',
    fundingDeadline: T0 + 7 * DAY, closeTs: T0 + 20 * DAY, target: U(2_000), yesPriceBps: 5_000n,
  }).id;
  l.fund(id, 'lp', U(2_000), 0n);
  const m = l.market(id);
  assert.equal(m.state, 'trading');
  close(fundedSince(l.data.events, id, T0), 2_000, 'funded since the start');
  close(fundedSince(l.data.events, id, T0 + 1), 0, 'funded later');

  l.fixedNow = T0 + DAY;
  const bought = l.buy(id, 'a', 'yes', U(100), 0n).shares;
  l.buy(id, 'b', 'no', U(100), 0n);
  l.fixedNow = T0 + 2 * DAY;
  const half = bought / 2n;
  const proceeds = toUsdc(l.sell(id, 'a', 'yes', half, 0n).amountOut);
  const kept = bought - half;
  const keptCost = (100 * Number(kept)) / Number(bought);

  let a = byAddress(walletStats(l.data.events, l.data.markets)).get('a')!;
  close(a.realized, proceeds - (100 - keptCost), 'realized from selling half');
  close(a.unrealized, toUsdc(kept) * yesPrice(m) - keptCost, 'unrealized on the half still held');
  close(a.paid, 100, 'paid');
  assert.equal(a.trades, 2);
  close(a.volume, 100 + proceeds + toUsdc(l.data.events.at(-1)!.fee ?? 0n), 'volume counts the sale with its fee');
  assert.equal(a.settled, 0);

  // Settle Yes: the half still held is realized at its payout of 1 USDC a share.
  l.fixedNow = m.closeTs;
  l.proposeResolution(id, 'p', 'yes');
  l.fixedNow = m.proposedTs + m.challengePeriod + 1;
  l.finalize(id, 'b');
  const settledAt = l.fixedNow;
  const all = byAddress(walletStats(l.data.events, l.data.markets));
  a = all.get('a')!;
  const b = all.get('b')!;
  close(a.unrealized, 0, 'nothing unrealized once settled');
  close(a.realized, proceeds - (100 - keptCost) + (toUsdc(kept) - keptCost), 'realized after settlement');
  close(a.realized + a.unrealized, pnl(l, 'a'), 'a matches the leaderboard P/L');
  close(b.realized, -100, 'No shares pay nothing');
  close(b.realized + b.unrealized, pnl(l, 'b'), 'b matches the leaderboard P/L');
  assert.deepEqual([a.settled, a.won, b.settled, b.won], [1, 1, 1, 0], 'win rate counts settled markets');

  // Periods: since the settlement, only the settlement's part is realized; the sale came before.
  const recent = byAddress(walletStats(l.data.events, l.data.markets, { since: settledAt })).get('a')!;
  close(recent.realized, toUsdc(kept) - keptCost, 'realized within the period');
  close(recent.realizedAllTime, a.realized, 'all-time realized does not depend on the period');
  assert.equal(recent.trades, 0);
  close(recent.volume, 0, 'no volume within the period');

  // Collecting the payout changes nothing: it was already realized at settlement.
  l.redeem(id, 'a');
  const after = byAddress(walletStats(l.data.events, l.data.markets)).get('a')!;
  close(after.realized, a.realized, 'redeeming nets zero');
  close(after.realized + after.unrealized, pnl(l, 'a'), 'still matches after redeeming');

  // Protocol accounts can be left out.
  assert.ok(!walletStats(l.data.events, l.data.markets, { exclude: ['b'] }).some((s) => s.address === 'b'));
});

test('walletStats: realized + unrealized equals the leaderboard P/L for every wallet in the sample world', () => {
  const l = seedLedger(new Ledger(), { now: T0, demo: DEMO, demoUsdc: 1_250 });
  const stats = walletStats(l.data.events, l.data.markets);
  const old = byAddress(leaderboard(l));
  assert.ok(stats.length >= 30, `only ${stats.length} wallets`);
  for (const s of stats) {
    close(s.realized + s.unrealized, pnl(l, s.address), `${s.address} P/L`);
    close(s.paid, costBasis(l.data.events, s.address).paid, `${s.address} paid`);
    const o = old.get(s.address);
    if (!o) continue;
    close(s.volume, o.volume, `${s.address} volume`);
    assert.equal(s.trades, o.trades, `${s.address} trades`);
    close(s.funded, o.funded, `${s.address} funded`);
  }
  for (const o of old.values()) assert.ok(stats.some((s) => s.address === o.address), `${o.address} missing`);
  // The per-market results add up to each wallet's totals.
  for (const s of stats) {
    close(s.markets.reduce((a, m) => a + m.realized, 0), s.realizedAllTime, `${s.address} realized by market`);
    close(s.markets.reduce((a, m) => a + m.unrealized, 0), s.unrealized, `${s.address} unrealized by market`);
    close(s.markets.reduce((a, m) => a + m.paid, 0), s.paid, `${s.address} paid by market`);
  }
  // The world has every case: realized and open P/L, settled markets won and lost.
  assert.ok(stats.some((s) => Math.abs(s.realized) > 1), 'some realized P/L');
  assert.ok(stats.some((s) => Math.abs(s.unrealized) > 1), 'some unrealized P/L');
  assert.ok(stats.some((s) => s.won > 0) && stats.some((s) => s.settled > s.won), 'settled markets won and lost');

  // A period from the future holds nothing; all-time figures don't move.
  const none = walletStats(l.data.events, l.data.markets, { since: T0 + DAY });
  for (const s of none) {
    assert.equal(s.trades, 0);
    close(s.realized, 0, 'nothing realized in the future');
    close(s.realizedAllTime + s.unrealized, pnl(l, s.address), `${s.address} all-time P/L`);
  }
});
