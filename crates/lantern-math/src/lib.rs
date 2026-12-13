//! Lantern protocol math: funding curve, Yes/No pool, settlement.
//!
//! Integer-exact mirror of `src/protocol/math.ts`; both are checked against
//! `tests/protocol/vectors.json`. No Solana dependencies, so it builds and tests on any host.
//!
//! Units: all amounts are base units with 6 decimals (1 USDC = 1 share = 1 LP share = 1_000_000).
//! Rounding always favours the vault: users receive floor, pay ceil.

#![forbid(unsafe_code)]

pub const BPS: u128 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MathError {
    InvalidParams,
    ZeroAmount,
    TargetReached,
    InsufficientLiquidity,
    Overflow,
}

pub type MathResult<T> = Result<T, MathError>;

#[inline]
fn mul(a: u128, b: u128) -> MathResult<u128> {
    a.checked_mul(b).ok_or(MathError::Overflow)
}

#[inline]
fn ceil_div(a: u128, b: u128) -> MathResult<u128> {
    if b == 0 {
        return Err(MathError::InvalidParams);
    }
    Ok(a.checked_add(b - 1).ok_or(MathError::Overflow)? / b)
}

#[inline]
fn to_u64(v: u128) -> MathResult<u64> {
    u64::try_from(v).map_err(|_| MathError::Overflow)
}

// ───────────────────────────── Funding curve ─────────────────────────────
//
// Linear price in LP supply s, from 1 USDC per share to k USDC per share at the target T:
//   S_T  = 2·T / (1 + k),  D = T − S_T
//   C(s) = s + ⌈D·s² / S_T²⌉        (USDC raised at supply s; C(S_T) = T exactly)
// A backer offering `a` gets the largest Δ with C(s+Δ) − C(s) ≤ a and pays exactly that.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Curve {
    pub target: u64,
    pub supply_at_target: u64,
}

pub fn make_curve(target: u64, end_price_bps: u64) -> MathResult<Curve> {
    let k = end_price_bps as u128;
    if target == 0 || k < BPS || k > 4 * BPS {
        return Err(MathError::InvalidParams);
    }
    let supply_at_target = to_u64(mul(mul(2, target as u128)?, BPS)? / (BPS + k))?;
    if supply_at_target == 0 {
        return Err(MathError::InvalidParams);
    }
    Ok(Curve { target, supply_at_target })
}

/// C(s), rounded up.
pub fn curve_cost(c: &Curve, supply: u64) -> MathResult<u64> {
    let d = (c.target - c.supply_at_target) as u128;
    let s = supply as u128;
    let st = c.supply_at_target as u128;
    let extra = ceil_div(mul(mul(d, s)?, s)?, mul(st, st)?)?;
    to_u64(s + extra)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CurveBuy {
    pub shares: u64,
    pub cost: u64,
}

/// Most LP shares `amount` buys at `supply`, capped at the target. Binary search, ≤ 64 steps.
pub fn curve_buy(c: &Curve, supply: u64, amount: u64) -> MathResult<CurveBuy> {
    if amount == 0 {
        return Err(MathError::ZeroAmount);
    }
    if supply >= c.supply_at_target {
        return Err(MathError::TargetReached);
    }
    let base = curve_cost(c, supply)?;
    let (mut lo, mut hi) = (0u64, c.supply_at_target - supply);
    while lo < hi {
        let mid = lo + (hi - lo + 1) / 2;
        if curve_cost(c, supply + mid)? - base <= amount {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    Ok(CurveBuy { shares: lo, cost: curve_cost(c, supply + lo)? - base })
}

// ─────────────────────────────── Yes/No pool ───────────────────────────────
//
// Fixed-product market maker over outcome shares. Every pair in existence is backed by 1 USDC:
//   pairs = yes_reserve + residual_yes + yes_held = no_reserve + residual_no + no_held

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Yes,
    No,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pool {
    pub yes: u64,
    pub no: u64,
}

impl Pool {
    fn split(&self, side: Side) -> (u64, u64) {
        match side {
            Side::Yes => (self.yes, self.no),
            Side::No => (self.no, self.yes),
        }
    }
    fn join(side: Side, reserve: u64, other: u64) -> Pool {
        match side {
            Side::Yes => Pool { yes: reserve, no: other },
            Side::No => Pool { yes: other, no: reserve },
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InitialPool {
    pub pool: Pool,
    pub residual_yes: u64,
    pub residual_no: u64,
}

/// Seeds the pool with `target` pairs priced at `yes_price_bps` (5 %–95 %).
pub fn initial_pool(target: u64, yes_price_bps: u64) -> MathResult<InitialPool> {
    let p = yes_price_bps as u128;
    let t = target as u128;
    if !(500..=9_500).contains(&p) {
        return Err(MathError::InvalidParams);
    }
    if p >= 5_000 {
        let yes = to_u64(mul(t, BPS - p)? / p)?;
        Ok(InitialPool { pool: Pool { yes, no: target }, residual_yes: target - yes, residual_no: 0 })
    } else {
        let no = to_u64(mul(t, p)? / (BPS - p))?;
        Ok(InitialPool { pool: Pool { yes: target, no }, residual_yes: 0, residual_no: target - no })
    }
}

/// Fee on an amount, rounded up.
pub fn fee_on(amount: u64, fee_bps: u16) -> MathResult<u64> {
    to_u64(ceil_div(mul(amount as u128, fee_bps as u128)?, BPS)?)
}

/// (LP part, protocol part) of a fee; the LP part is floored.
pub fn split_fee(fee: u64, lp_share_bps: u16) -> (u64, u64) {
    let lp = ((fee as u128 * lp_share_bps as u128) / BPS) as u64;
    (lp, fee - lp)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BuyResult {
    pub shares: u64,
    pub fee: u64,
    pub net_in: u64,
    pub pool: Pool,
}

pub fn buy(pool: Pool, side: Side, amount_in: u64, fee_bps: u16) -> MathResult<BuyResult> {
    if amount_in == 0 {
        return Err(MathError::ZeroAmount);
    }
    let fee = fee_on(amount_in, fee_bps)?;
    let net_in = amount_in - fee;
    if net_in == 0 {
        return Err(MathError::ZeroAmount);
    }
    let (r, o) = pool.split(side);
    let k = mul(r as u128, o as u128)?;
    let o1 = (o as u128) + net_in as u128;
    let r1 = (r as u128) + net_in as u128;
    let r_new = ceil_div(k, o1)?;
    let shares = to_u64(r1 - r_new)?;
    if shares == 0 {
        return Err(MathError::ZeroAmount);
    }
    Ok(BuyResult { shares, fee, net_in, pool: Pool::join(side, to_u64(r_new)?, to_u64(o1)?) })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SellResult {
    pub amount_out: u64,
    pub gross: u64,
    pub fee: u64,
    pub pool: Pool,
}

pub fn sell(pool: Pool, side: Side, shares_in: u64, fee_bps: u16) -> MathResult<SellResult> {
    if shares_in == 0 {
        return Err(MathError::ZeroAmount);
    }
    let (r, o) = pool.split(side);
    let k = mul(r as u128, o as u128)?;
    let rs = (r as u128) + shares_in as u128;
    let o = o as u128;
    // Largest g with (r + s − g)(o − g) ≥ k.
    let (mut lo, mut hi) = (0u128, o.min(rs));
    while lo < hi {
        let mid = lo + (hi - lo + 1) / 2;
        if mul(rs - mid, o - mid)? >= k {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    if lo == 0 {
        return Err(MathError::InsufficientLiquidity);
    }
    let gross = to_u64(lo)?;
    let fee = fee_on(gross, fee_bps)?;
    Ok(SellResult {
        amount_out: gross - fee,
        gross,
        fee,
        pool: Pool::join(side, to_u64(rs - lo)?, to_u64(o - lo)?),
    })
}

// ─────────────────────────────── Settlement ───────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Yes,
    No,
    Invalid,
}

/// USDC paid for `shares` of `side` at settlement. Invalid pays 0.5 per share (floor).
pub fn redeem_value(outcome: Outcome, side: Side, shares: u64) -> u64 {
    match (outcome, side) {
        (Outcome::Invalid, _) => shares / 2,
        (Outcome::Yes, Side::Yes) | (Outcome::No, Side::No) => shares,
        _ => 0,
    }
}

/// Value of the LPs' outcome shares (pool + residual) at settlement.
pub fn lp_inventory_value(outcome: Outcome, pool: Pool, residual_yes: u64, residual_no: u64) -> u64 {
    let yes = pool.yes + residual_yes;
    let no = pool.no + residual_no;
    match outcome {
        Outcome::Yes => yes,
        Outcome::No => no,
        Outcome::Invalid => yes / 2 + no / 2,
    }
}

/// One LP's claim: ⌊total × shares / supply⌋.
pub fn lp_claim(total: u64, shares: u64, supply: u64) -> MathResult<u64> {
    if supply == 0 {
        return Ok(0);
    }
    to_u64(mul(total as u128, shares as u128)? / supply as u128)
}

#[cfg(test)]
mod tests {
    use super::*;
    const UNIT: u64 = 1_000_000;

    #[test]
    fn curve_ends_exactly_on_target() {
        for t in [500u64, 5_000, 12_345, 1_000_000] {
            for k in [10_000u64, 15_000, 20_000, 40_000] {
                let c = make_curve(t * UNIT, k).unwrap();
                assert_eq!(curve_cost(&c, 0).unwrap(), 0);
                assert_eq!(curve_cost(&c, c.supply_at_target).unwrap(), c.target);
            }
        }
    }

    #[test]
    fn raised_tracks_cost_through_a_full_round() {
        let c = make_curve(10_000 * UNIT, 20_000).unwrap();
        let (mut supply, mut raised) = (0u64, 0u64);
        let mut amount = 123 * UNIT;
        while supply < c.supply_at_target {
            let b = curve_buy(&c, supply, amount).unwrap();
            supply += b.shares;
            raised += b.cost;
            assert_eq!(raised, curve_cost(&c, supply).unwrap());
            amount = amount * 3 / 2;
        }
        assert_eq!(raised, c.target);
    }

    #[test]
    fn pool_conserves_pairs_and_never_shrinks_k() {
        let ip = initial_pool(10_000 * UNIT, 6_200).unwrap();
        let mut pool = ip.pool;
        let (mut pairs, mut held_yes, mut held_no) = (10_000 * UNIT, 0u64, 0u64);
        let mut k = pool.yes as u128 * pool.no as u128;
        for i in 1..200u64 {
            let side = if i % 3 == 0 { Side::No } else { Side::Yes };
            if i % 4 == 0 && held_yes > 10 {
                let s = sell(pool, Side::Yes, held_yes / 3, 150).unwrap();
                pool = s.pool;
                pairs -= s.gross;
                held_yes -= held_yes / 3;
            } else {
                let b = buy(pool, side, i * 7 * UNIT, 150).unwrap();
                pool = b.pool;
                pairs += b.net_in;
                match side {
                    Side::Yes => held_yes += b.shares,
                    Side::No => held_no += b.shares,
                }
            }
            assert_eq!(pool.yes + ip.residual_yes + held_yes, pairs);
            assert_eq!(pool.no + ip.residual_no + held_no, pairs);
            let k2 = pool.yes as u128 * pool.no as u128;
            assert!(k2 >= k);
            k = k2;
        }
    }

    #[test]
    fn largest_allowed_target_does_not_overflow() {
        let c = make_curve(1_000_000 * UNIT, 40_000).unwrap();
        let b = curve_buy(&c, 0, c.target).unwrap();
        assert_eq!(b.cost, c.target);
        assert_eq!(b.shares, c.supply_at_target);
    }
}
