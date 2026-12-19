//! Lantern: community-funded prediction markets.
//!
//! Lifecycle: Funding → Trading → Resolving (→ Disputed) → Settled, or Funding → Cancelled.
//! See docs/PROTOCOL.md for the design, the math and the risk notes.
//!
//! Safety rules this program keeps:
//! - The vault (one USDC token account per market, owned by the Market PDA) only pays out by
//!   formula: refunds, sells, merges, redemptions, LP claims, bonds, and the protocol's fee leg.
//! - No instruction lets the Config authority or the arbitrator move a market's funds.
//! - After every instruction that moves money, `vault.amount >= market.liability()`.

use anchor_lang::prelude::*;

pub mod errors;
pub mod events;
pub mod instructions;
pub mod state;
pub mod util;

pub use instructions::*;
pub use state::*;

// Matches target/deploy/lantern-keypair.json (anchor keys sync).
declare_id!("BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY");

// How to report a vulnerability, stored in the deployed program where explorers (Solscan, Solana
// Explorer) and solana-verify find it. Full policy: SECURITY.md. Left out of CPI builds
// (`no-entrypoint`) so a program that depends on this crate doesn't embed a second copy.
#[cfg(not(feature = "no-entrypoint"))]
solana_security_txt::security_txt! {
    name: "Lantern",
    project_url: "https://lanternmarkets.fun",
    contacts: "link:https://github.com/bigsander/Lantern/security/advisories/new,twitter:LanternPreps",
    policy: "https://github.com/bigsander/Lantern/blob/main/SECURITY.md",
    preferred_languages: "en",
    source_code: "https://github.com/bigsander/Lantern",
    auditors: "None"
}

#[program]
pub mod lantern {
    use super::*;

    // ── Protocol config ──
    pub fn initialize_config(ctx: Context<InitializeConfig>, arbitrator: Pubkey, params: ProtocolParams) -> Result<()> {
        instructions::config::handle_initialize_config(ctx, arbitrator, params)
    }

    pub fn update_config(
        ctx: Context<UpdateConfig>,
        new_authority: Option<Pubkey>,
        arbitrator: Option<Pubkey>,
        params: Option<ProtocolParams>,
    ) -> Result<()> {
        instructions::config::handle_update_config(ctx, new_authority, arbitrator, params)
    }

    // ── Funding phase ──
    pub fn propose_market(ctx: Context<ProposeMarket>, args: ProposeArgs) -> Result<()> {
        instructions::propose::handle_propose_market(ctx, args)
    }

    pub fn fund(ctx: Context<Fund>, amount: u64, min_lp_out: u64) -> Result<()> {
        instructions::fund::handle_fund(ctx, amount, min_lp_out)
    }

    pub fn cancel_unfunded(ctx: Context<CancelUnfunded>) -> Result<()> {
        instructions::fund::handle_cancel_unfunded(ctx)
    }

    pub fn refund(ctx: Context<Refund>) -> Result<()> {
        instructions::fund::handle_refund(ctx)
    }

    // ── Trading phase ──
    pub fn buy(ctx: Context<Trade>, side: Side, amount_in: u64, min_shares_out: u64) -> Result<()> {
        instructions::trade::handle_buy(ctx, side, amount_in, min_shares_out)
    }

    pub fn sell(ctx: Context<Trade>, side: Side, shares_in: u64, min_amount_out: u64) -> Result<()> {
        instructions::trade::handle_sell(ctx, side, shares_in, min_amount_out)
    }

    pub fn mint_pair(ctx: Context<Trade>, amount: u64) -> Result<()> {
        instructions::trade::handle_mint_pair(ctx, amount)
    }

    pub fn merge_pair(ctx: Context<Trade>, amount: u64) -> Result<()> {
        instructions::trade::handle_merge_pair(ctx, amount)
    }

    // ── Resolution ──
    pub fn propose_resolution(ctx: Context<ProposeResolution>, outcome: Outcome) -> Result<()> {
        instructions::resolve::handle_propose_resolution(ctx, outcome)
    }

    pub fn challenge(ctx: Context<Challenge>) -> Result<()> {
        instructions::resolve::handle_challenge(ctx)
    }

    pub fn arbitrate(ctx: Context<Arbitrate>, outcome: Outcome) -> Result<()> {
        instructions::resolve::handle_arbitrate(ctx, outcome)
    }

    pub fn finalize(ctx: Context<Finalize>) -> Result<()> {
        instructions::resolve::handle_finalize(ctx)
    }

    // ── Settlement ──
    pub fn redeem(ctx: Context<Redeem>) -> Result<()> {
        instructions::settle::handle_redeem(ctx)
    }

    pub fn claim_lp(ctx: Context<ClaimLp>) -> Result<()> {
        instructions::settle::handle_claim_lp(ctx)
    }

    pub fn claim_bond(ctx: Context<ClaimBond>) -> Result<()> {
        instructions::settle::handle_claim_bond(ctx)
    }
}
