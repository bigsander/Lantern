/**
 * Lantern protocol math. Integer-exact mirror of `crates/lantern-math` (Rust); both are checked
 * against the same vectors in tests/protocol/vectors.json.
 *
 * Units: every amount is an integer in base units with 6 decimals.
 *   1 USDC = 1_000_000, 1 Yes/No share = 1_000_000 (redeems for 1 USDC), 1 LP share = 1_000_000.
 * Rounding: always in the vault's favour (users receive floor, pay ceil), so the vault can never
 * owe more than it holds.
 */

export const BPS = 10_000n;
export const UNIT = 1_000_000n;

export type MathErrorCode = 'InvalidParams' | 'ZeroAmount' | 'TargetReached' | 'InsufficientLiquidity';

export class MathError extends Error {
  readonly code: MathErrorCode;
  constructor(code: MathErrorCode) {
    super(code);
    this.code = code;
  }
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/* ───────────────────────────── Funding curve ─────────────────────────────
 * LP shares are sold on a linear bonding curve. Start price is 1 USDC per share; the price rises
 * linearly with supply and ends at k USDC per share when the target T is raised.
 *
 *   supply at target   S_T = 2·T / (1 + k)
 *   cumulative cost    C(s) = s + D·s² / S_T²,   D = T − S_T
 *   marginal price     p(s) = 1 + 2·D·s / S_T²   (p(0) = 1, p(S_T) = 1 + 2D/S_T = k)
 *
 * C(S_T) = S_T + D = T exactly, whatever the rounding of S_T. The contract keeps raised == C(s)
 * at all times (each buyer pays C(s+Δ) − C(s), with C rounded up), so the last buyer always
 * lands exactly on T and graduation is exact.
 */
export interface Curve {
  target: bigint; // T
  supplyAtTarget: bigint; // S_T
}

export function makeCurve(target: bigint, endPriceBps: bigint): Curve {
  if (target <= 0n || endPriceBps < BPS || endPriceBps > 4n * BPS) throw new MathError('InvalidParams');
  const supplyAtTarget = (2n * target * BPS) / (BPS + endPriceBps);
  if (supplyAtTarget <= 0n) throw new MathError('InvalidParams');
  return { target, supplyAtTarget };
}

/** C(s), rounded up. */
export function curveCost(c: Curve, supply: bigint): bigint {
  const d = c.target - c.supplyAtTarget;
  return supply + ceilDiv(d * supply * supply, c.supplyAtTarget * c.supplyAtTarget);
}

export interface CurveBuy {
  shares: bigint; // LP shares minted
  cost: bigint; // USDC actually taken (≤ amount offered)
}

/**
 * Most LP shares that `amount` USDC buys at the current supply, capped at the target.
 * Binary search on the exact cost function: no square roots, no precision loss.
 */
export function curveBuy(c: Curve, supply: bigint, amount: bigint): CurveBuy {
  if (amount <= 0n) throw new MathError('ZeroAmount');
  if (supply >= c.supplyAtTarget) throw new MathError('TargetReached');
  const base = curveCost(c, supply);
  let lo = 0n;
  let hi = c.supplyAtTarget - supply;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    if (curveCost(c, supply + mid) - base <= amount) lo = mid;
    else hi = mid - 1n;
  }
  return { shares: lo, cost: curveCost(c, supply + lo) - base };
}

/** Marginal price in USDC per LP share (display only). */
export function curvePrice(c: Curve, supply: bigint): number {
  const d = Number(c.target - c.supplyAtTarget);
  const st = Number(c.supplyAtTarget);
  return 1 + (2 * d * Number(supply)) / (st * st);
}

/* ─────────────────────────────── Yes/No pool ───────────────────────────────
 * After graduation the vault is a fixed-product market maker over outcome shares (the Gnosis
 * FPMM design). Every Yes+No pair in existence is backed by exactly 1 USDC in the vault:
 *
 *   pairs P = yesReserve + residualYes + yesHeldByUsers = noReserve + residualNo + noHeldByUsers
 *   vault USDC = P + LP fees + bonds held
 *
 * Buy Yes with x USDC: the fee is taken, the rest mints x' pairs into the pool, and the pool pays
 * out Yes until yes·no returns to its previous value. Price of Yes = no / (yes + no).
 */
export type Side = 'yes' | 'no';

export interface Pool {
  yes: bigint;
  no: bigint;
}

export interface InitialPool extends Pool {
  residualYes: bigint; // outcome shares the LPs hold outside the pool
  residualNo: bigint;
}

/**
 * Seeds the pool with T pairs at the proposer's starting price. To start Yes at p > 0.5 the pool
 * keeps fewer Yes (yes = T·(1−p)/p); the remainder stays with the LPs as residual inventory.
 */
export function initialPool(target: bigint, yesPriceBps: bigint): InitialPool {
  if (yesPriceBps < 500n || yesPriceBps > 9_500n) throw new MathError('InvalidParams');
  if (yesPriceBps >= 5_000n) {
    const yes = (target * (BPS - yesPriceBps)) / yesPriceBps;
    return { yes, no: target, residualYes: target - yes, residualNo: 0n };
  }
  const no = (target * yesPriceBps) / (BPS - yesPriceBps);
  return { yes: target, no, residualYes: 0n, residualNo: target - no };
}

export function priceOf(pool: Pool, side: Side): number {
  const y = Number(pool.yes);
  const n = Number(pool.no);
  return side === 'yes' ? n / (y + n) : y / (y + n);
}

/** Fee on an amount, rounded up. */
export function feeOn(amount: bigint, feeBps: bigint): bigint {
  return ceilDiv(amount * feeBps, BPS);
}

/** LP part of a fee (floor); the protocol gets the rest. */
export function splitFee(fee: bigint, lpShareBps: bigint): { lp: bigint; protocol: bigint } {
  const lp = (fee * lpShareBps) / BPS;
  return { lp, protocol: fee - lp };
}

export interface BuyResult {
  shares: bigint; // outcome shares to the trader
  fee: bigint;
  netIn: bigint; // USDC that became collateral (new pairs)
  pool: Pool;
}

export function buy(pool: Pool, side: Side, amountIn: bigint, feeBps: bigint): BuyResult {
  if (amountIn <= 0n) throw new MathError('ZeroAmount');
  const fee = feeOn(amountIn, feeBps);
  const netIn = amountIn - fee;
  if (netIn <= 0n) throw new MathError('ZeroAmount');
  const [r, o] = side === 'yes' ? [pool.yes, pool.no] : [pool.no, pool.yes];
  const k = r * o;
  const o1 = o + netIn;
  const r1 = r + netIn;
  const rNew = ceilDiv(k, o1);
  const shares = r1 - rNew;
  if (shares <= 0n) throw new MathError('ZeroAmount');
  const next = side === 'yes' ? { yes: rNew, no: o1 } : { yes: o1, no: rNew };
  return { shares, fee, netIn, pool: next };
}

export interface SellResult {
  amountOut: bigint; // USDC to the trader, after fee
  gross: bigint; // pairs burned = collateral released
  fee: bigint;
  pool: Pool;
}

/** Sell `sharesIn` of a side back to the pool. */
export function sell(pool: Pool, side: Side, sharesIn: bigint, feeBps: bigint): SellResult {
  if (sharesIn <= 0n) throw new MathError('ZeroAmount');
  const [r, o] = side === 'yes' ? [pool.yes, pool.no] : [pool.no, pool.yes];
  const k = r * o;
  // Largest g (pairs burned) with (r + s − g)(o − g) ≥ k.
  let lo = 0n;
  let hi = o < r + sharesIn ? o : r + sharesIn;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    if ((r + sharesIn - mid) * (o - mid) >= k) lo = mid;
    else hi = mid - 1n;
  }
  const gross = lo;
  if (gross <= 0n) throw new MathError('InsufficientLiquidity');
  const fee = feeOn(gross, feeBps);
  const amountOut = gross - fee;
  const rNew = r + sharesIn - gross;
  const oNew = o - gross;
  const next = side === 'yes' ? { yes: rNew, no: oNew } : { yes: oNew, no: rNew };
  return { amountOut, gross, fee, pool: next };
}

/* ─────────────────────────────── Settlement ─────────────────────────────── */
export type Outcome = 'yes' | 'no' | 'invalid';

/** USDC paid for `shares` of `side` once the market settles. Invalid pays 0.5 per share. */
export function redeemValue(outcome: Outcome, side: Side, shares: bigint): bigint {
  if (outcome === 'invalid') return shares / 2n;
  return outcome === side ? shares : 0n;
}

/** What the LPs' outcome shares (pool + residual) are worth at settlement. */
export function lpInventoryValue(outcome: Outcome, pool: Pool, residualYes: bigint, residualNo: bigint): bigint {
  const yes = pool.yes + residualYes;
  const no = pool.no + residualNo;
  if (outcome === 'yes') return yes;
  if (outcome === 'no') return no;
  return yes / 2n + no / 2n;
}

/** One LP's claim on the settled vault: floor(total × shares / supply). */
export function lpClaim(total: bigint, shares: bigint, supply: bigint): bigint {
  if (supply === 0n) return 0n;
  return (total * shares) / supply;
}
