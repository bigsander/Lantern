//! Checks the Rust math against tests/protocol/vectors.json, which the TypeScript tests produce.
//! If this passes, the app's quotes and the program's results agree to the base unit.

use lantern_math::*;
use serde_json::Value;

fn load() -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/protocol/vectors.json");
    serde_json::from_str(&std::fs::read_to_string(path).expect("vectors.json missing: run npm run test:protocol")).unwrap()
}

fn n(v: &Value, key: &str) -> u64 {
    v[key].as_str().unwrap().parse().unwrap()
}

#[test]
fn curve_vectors() {
    for v in load()["curve"].as_array().unwrap() {
        let c = make_curve(n(v, "target"), n(v, "end_price_bps")).unwrap();
        assert_eq!(c.supply_at_target, n(v, "supply_at_target"));
        assert_eq!(curve_cost(&c, n(v, "supply")).unwrap(), n(v, "cost_at_supply"));
        let b = curve_buy(&c, n(v, "supply"), n(v, "amount")).unwrap();
        assert_eq!(b.shares, n(v, "shares"));
        assert_eq!(b.cost, n(v, "cost"));
    }
}

#[test]
fn initial_pool_vectors() {
    for v in load()["initial_pool"].as_array().unwrap() {
        let ip = initial_pool(n(v, "target"), n(v, "yes_price_bps")).unwrap();
        assert_eq!(ip.pool.yes, n(v, "yes"));
        assert_eq!(ip.pool.no, n(v, "no"));
        assert_eq!(ip.residual_yes, n(v, "residual_yes"));
        assert_eq!(ip.residual_no, n(v, "residual_no"));
    }
}

#[test]
fn pool_vectors() {
    for v in load()["pool"].as_array().unwrap() {
        let side = if v["side"] == "yes" { Side::Yes } else { Side::No };
        let fee = n(v, "fee_bps") as u16;
        let b = buy(Pool { yes: n(v, "yes"), no: n(v, "no") }, side, n(v, "amount"), fee).unwrap();
        assert_eq!(b.shares, n(v, "buy_shares"));
        assert_eq!(b.fee, n(v, "buy_fee"));
        assert_eq!(b.net_in, n(v, "buy_net"));
        assert_eq!((b.pool.yes, b.pool.no), (n(v, "after_buy_yes"), n(v, "after_buy_no")));
        let s = sell(b.pool, side, n(v, "sell_shares"), fee).unwrap();
        assert_eq!(s.amount_out, n(v, "sell_out"));
        assert_eq!(s.gross, n(v, "sell_gross"));
        assert_eq!(s.fee, n(v, "sell_fee"));
        assert_eq!((s.pool.yes, s.pool.no), (n(v, "after_sell_yes"), n(v, "after_sell_no")));
    }
}
