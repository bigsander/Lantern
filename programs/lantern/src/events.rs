//! Events the indexer reads to build prices, volume, PnL and the leaderboard.
use anchor_lang::prelude::*;

use crate::state::{Outcome, Side};

#[event]
pub struct MarketProposed {
    pub market: Pubkey,
    pub id: u64,
    pub proposer: Pubkey,
    pub target: u64,
    pub funding_deadline: i64,
    pub close_ts: i64,
}

#[event]
pub struct Funded {
    pub market: Pubkey,
    pub backer: Pubkey,
    pub cost: u64,
    pub shares: u64,
    pub raised: u64,
}

#[event]
pub struct Graduated {
    pub market: Pubkey,
    pub yes_reserve: u64,
    pub no_reserve: u64,
}

#[event]
pub struct Cancelled {
    pub market: Pubkey,
    pub raised: u64,
}

#[event]
pub struct Refunded {
    pub market: Pubkey,
    pub backer: Pubkey,
    pub amount: u64,
}

#[event]
pub struct Traded {
    pub market: Pubkey,
    pub trader: Pubkey,
    pub side: Side,
    pub is_buy: bool,
    pub usdc: u64,
    pub shares: u64,
    pub fee: u64,
    pub yes_reserve: u64,
    pub no_reserve: u64,
}

#[event]
pub struct PairsChanged {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub minted: bool,
    pub amount: u64,
}

#[event]
pub struct ResolutionProposed {
    pub market: Pubkey,
    pub outcome: Outcome,
    pub challenge_ends: i64,
}

#[event]
pub struct Challenged {
    pub market: Pubkey,
    pub challenger: Pubkey,
}

#[event]
pub struct Settled {
    pub market: Pubkey,
    pub outcome: Outcome,
    pub lp_total: u64,
}

#[event]
pub struct Redeemed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
}

#[event]
pub struct LpClaimed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
}

#[event]
pub struct BondClaimed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
}
