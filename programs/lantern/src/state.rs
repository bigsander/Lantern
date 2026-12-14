use anchor_lang::prelude::*;
use lantern_math as math;

use crate::errors::LanternError;

pub const CONFIG_SEED: &[u8] = b"config";
pub const MARKET_SEED: &[u8] = b"market";
pub const VAULT_SEED: &[u8] = b"vault";
pub const YES_SEED: &[u8] = b"yes";
pub const NO_SEED: &[u8] = b"no";
pub const LP_SEED: &[u8] = b"lp";

/// Outcome shares use the same decimals as USDC: 1 share redeems for 1 USDC.
pub const SHARE_DECIMALS: u8 = 6;
pub const QUESTION_MAX: usize = 160;
pub const QUESTION_MIN: usize = 10;
pub const RULES_URI_MAX: usize = 128;

/// Circle's USDC on Solana mainnet: the only collateral the mainnet build accepts.
pub const MAINNET_USDC: Pubkey = anchor_lang::solana_program::pubkey!("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

/// Shortest time window (funding, trading, resolution, challenge, arbitration) the Config accepts.
/// Mainnet: an hour, so no market runs on test-length windows. Devnet: any positive length, so a
/// test market can run its whole life in a few minutes.
#[cfg(not(feature = "devnet"))]
pub const MIN_WINDOW: i64 = 3_600;
#[cfg(feature = "devnet")]
pub const MIN_WINDOW: i64 = 1;

/// Protocol-wide settings. Markets copy what they need at creation, so later changes never
/// affect a live market.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    /// Decides disputed resolutions. Can only pick an outcome; cannot move funds.
    pub arbitrator: Pubkey,
    pub usdc_mint: Pubkey,
    /// USDC token account that receives the protocol's share of trade fees.
    pub treasury: Pubkey,
    pub params: ProtocolParams,
    pub market_count: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, InitSpace)]
pub struct ProtocolParams {
    /// Total trade fee, e.g. 150 = 1.5 %.
    pub fee_bps: u16,
    /// Part of the fee that stays with LPs, e.g. 8000 = 80 %.
    pub lp_fee_share_bps: u16,
    /// Price of the last LP share relative to the first, e.g. 20000 = 2×.
    pub curve_end_price_bps: u16,
    pub proposal_bond: u64,
    pub challenge_bond: u64,
    pub min_target: u64,
    pub max_target: u64,
    pub max_funding_period: i64,
    /// Trading must stay open at least this long after the funding deadline.
    pub min_trading_period: i64,
    /// Resolver must propose within this long after close.
    pub resolution_period: i64,
    pub challenge_period: i64,
    pub arbitration_period: i64,
}

impl ProtocolParams {
    pub fn validate(&self) -> Result<()> {
        require!(self.fee_bps <= 500, LanternError::InvalidParams);
        require!(self.lp_fee_share_bps <= 10_000, LanternError::InvalidParams);
        require!((10_000..=40_000).contains(&self.curve_end_price_bps), LanternError::InvalidParams);
        require!(self.min_target > 0 && self.min_target <= self.max_target, LanternError::InvalidParams);
        // Keeps every u128 intermediate in the math crate far from overflow.
        require!(self.max_target <= 10_000_000 * 1_000_000, LanternError::InvalidParams);
        for p in [self.max_funding_period, self.min_trading_period, self.resolution_period, self.challenge_period, self.arbitration_period] {
            require!(p >= MIN_WINDOW && p <= 365 * 86_400, LanternError::InvalidParams);
        }
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum MarketState {
    Funding,
    Trading,
    Resolving,
    Disputed,
    Settled,
    Cancelled,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Outcome {
    Unresolved,
    Yes,
    No,
    Invalid,
}

impl Outcome {
    pub fn to_math(self) -> Result<math::Outcome> {
        match self {
            Outcome::Yes => Ok(math::Outcome::Yes),
            Outcome::No => Ok(math::Outcome::No),
            Outcome::Invalid => Ok(math::Outcome::Invalid),
            Outcome::Unresolved => err!(LanternError::InvalidOutcome),
        }
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum Side {
    Yes,
    No,
}

impl From<Side> for math::Side {
    fn from(s: Side) -> Self {
        match s {
            Side::Yes => math::Side::Yes,
            Side::No => math::Side::No,
        }
    }
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub id: u64,
    pub proposer: Pubkey,
    /// Proposes the outcome after close (a person, a multisig, or an oracle adapter's PDA).
    pub resolver: Pubkey,
    pub usdc_mint: Pubkey,
    #[max_len(160)]
    pub question: String,
    /// sha256 of the full resolution rules, fixed at proposal.
    pub rules_hash: [u8; 32],
    #[max_len(128)]
    pub rules_uri: String,

    pub state: MarketState,
    pub created_ts: i64,
    pub funding_deadline: i64,
    pub close_ts: i64,
    pub resolve_by: i64,

    // Params snapshot.
    pub fee_bps: u16,
    pub lp_fee_share_bps: u16,
    pub yes_price_bps: u16,
    pub challenge_period: i64,
    pub arbitration_period: i64,
    pub challenge_bond: u64,

    // Funding curve.
    pub target: u64,
    pub supply_at_target: u64,
    pub lp_supply: u64,
    /// USDC raised; always equals curve cost(lp_supply) while funding. Reduced by refunds.
    pub raised: u64,
    pub backers: u32,

    // Pool (after graduation).
    pub yes_reserve: u64,
    pub no_reserve: u64,
    pub residual_yes: u64,
    pub residual_no: u64,
    /// Yes+No pairs in existence; each backed by 1 USDC in the vault.
    pub pairs: u64,
    pub lp_fees: u64,
    pub volume: u64,

    // Bonds.
    pub proposal_bond_held: u64,
    pub challenge_bond_held: u64,
    pub challenger: Pubkey,
    /// Bonds forfeited to LPs at settlement.
    pub forfeited: u64,

    // Resolution.
    pub proposed_outcome: Outcome,
    pub proposed_ts: i64,
    pub outcome: Outcome,
    pub settled_ts: i64,
    /// What share holders can still redeem (upper bound), set at settlement.
    pub users_remaining: u64,
    /// What LPs are owed in total, set at settlement, and how much they have claimed.
    pub lp_total: u64,
    pub lp_claimed: u64,

    pub bump: u8,
    pub vault_bump: u8,
    pub yes_mint_bump: u8,
    pub no_mint_bump: u8,
}

impl Market {
    pub fn curve(&self) -> math::Curve {
        math::Curve { target: self.target, supply_at_target: self.supply_at_target }
    }

    pub fn pool(&self) -> math::Pool {
        math::Pool { yes: self.yes_reserve, no: self.no_reserve }
    }

    pub fn set_pool(&mut self, p: math::Pool) {
        self.yes_reserve = p.yes;
        self.no_reserve = p.no;
    }

    /// Outcome shares held outside the vault (by traders).
    pub fn held(&self) -> (u64, u64) {
        (
            self.pairs - self.yes_reserve - self.residual_yes,
            self.pairs - self.no_reserve - self.residual_no,
        )
    }

    /// USDC the vault must hold right now to cover everything it owes.
    pub fn liability(&self) -> u64 {
        let bonds = self.proposal_bond_held.saturating_add(self.challenge_bond_held);
        let owed = match self.state {
            MarketState::Funding | MarketState::Cancelled => self.raised,
            MarketState::Trading | MarketState::Resolving | MarketState::Disputed => self.pairs.saturating_add(self.lp_fees),
            MarketState::Settled => self.users_remaining.saturating_add(self.lp_total.saturating_sub(self.lp_claimed)),
        };
        owed.saturating_add(bonds)
    }

    pub fn trading_open(&self, now: i64) -> bool {
        self.state == MarketState::Trading && now < self.close_ts
    }
}

/// One backer's stake in one market's vault.
#[account]
#[derive(InitSpace)]
pub struct LpPosition {
    pub market: Pubkey,
    pub owner: Pubkey,
    /// Exact USDC paid, refunded in full if funding fails.
    pub deposited: u64,
    pub shares: u64,
    pub bump: u8,
}
