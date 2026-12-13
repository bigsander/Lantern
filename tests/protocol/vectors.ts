// Fixed input → output cases for the protocol math. Written to vectors.json, which the Rust
// crate (crates/lantern-math) also reads, so both implementations must agree to the unit.
import { buy, curveBuy, curveCost, initialPool, makeCurve, sell, UNIT } from '../../src/protocol/math.ts';

const s = (v: bigint) => v.toString();

export function makeVectors() {
  const curve = [
    { target: 10_000n * UNIT, endPriceBps: 20_000n, supply: 0n, amount: 100n * UNIT },
    { target: 10_000n * UNIT, endPriceBps: 20_000n, supply: 3_000n * UNIT, amount: 2_500n * UNIT },
    { target: 10_000n * UNIT, endPriceBps: 20_000n, supply: 6_600n * UNIT, amount: 1_000n * UNIT },
    { target: 5_000n * UNIT, endPriceBps: 15_000n, supply: 1_234_567n, amount: 777_777_777n },
    { target: 1_000_000n * UNIT, endPriceBps: 40_000n, supply: 100_000n * UNIT, amount: 250_000n * UNIT },
    { target: 500n * UNIT, endPriceBps: 10_000n, supply: 0n, amount: 499_999_999n },
  ].map((v) => {
    const c = makeCurve(v.target, v.endPriceBps);
    const b = curveBuy(c, v.supply, v.amount);
    return {
      target: s(v.target), end_price_bps: s(v.endPriceBps), supply: s(v.supply), amount: s(v.amount),
      supply_at_target: s(c.supplyAtTarget), cost_at_supply: s(curveCost(c, v.supply)), shares: s(b.shares), cost: s(b.cost),
    };
  });
  const init = [500n, 3_300n, 5_000n, 7_100n, 9_500n].map((p) => {
    const ip = initialPool(10_000n * UNIT, p);
    return { target: s(10_000n * UNIT), yes_price_bps: s(p), yes: s(ip.yes), no: s(ip.no), residual_yes: s(ip.residualYes), residual_no: s(ip.residualNo) };
  });
  const pool = [
    { yes: 10_000n * UNIT, no: 10_000n * UNIT, side: 'yes', amount: 100n * UNIT, fee: 150n },
    { yes: 10_000n * UNIT, no: 10_000n * UNIT, side: 'no', amount: 2_500n * UNIT, fee: 150n },
    { yes: 4_084_507_042n, no: 10_000n * UNIT, side: 'yes', amount: 1n * UNIT, fee: 100n },
    { yes: 7_000n * UNIT, no: 13_000n * UNIT, side: 'no', amount: 9_999n * UNIT, fee: 0n },
    { yes: 123_456_789n, no: 987_654_321n, side: 'yes', amount: 5_000_001n, fee: 200n },
  ].map((v) => {
    const b = buy({ yes: v.yes, no: v.no }, v.side as 'yes' | 'no', v.amount, v.fee);
    const back = sell(b.pool, v.side as 'yes' | 'no', b.shares / 2n, v.fee);
    return {
      yes: s(v.yes), no: s(v.no), side: v.side, amount: s(v.amount), fee_bps: s(v.fee),
      buy_shares: s(b.shares), buy_fee: s(b.fee), buy_net: s(b.netIn), after_buy_yes: s(b.pool.yes), after_buy_no: s(b.pool.no),
      sell_shares: s(b.shares / 2n), sell_out: s(back.amountOut), sell_gross: s(back.gross), sell_fee: s(back.fee),
      after_sell_yes: s(back.pool.yes), after_sell_no: s(back.pool.no),
    };
  });
  return { curve, initial_pool: init, pool };
}
