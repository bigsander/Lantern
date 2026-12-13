use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};
use lantern_math as math;

use crate::errors::LanternError;
use crate::events::{Challenged, ResolutionProposed, Settled};
use crate::state::*;
use crate::util::*;

#[derive(Accounts)]
pub struct ProposeResolution<'info> {
    pub resolver: Signer<'info>,
    #[account(
        mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump,
        constraint = market.resolver == resolver.key() @ LanternError::NotResolver
    )]
    pub market: Account<'info, Market>,
}

/// The market's resolver proposes the outcome after close. Starts the challenge window.
pub fn handle_propose_resolution(ctx: Context<ProposeResolution>, outcome: Outcome) -> Result<()> {
    let now = now()?;
    let m = &mut ctx.accounts.market;
    require!(m.state == MarketState::Trading, LanternError::WrongState);
    require!(now >= m.close_ts, LanternError::TradingStillOpen);
    require!(now <= m.resolve_by, LanternError::ResolutionWindowOver);
    outcome.to_math()?;
    m.proposed_outcome = outcome;
    m.proposed_ts = now;
    m.state = MarketState::Resolving;
    emit!(ResolutionProposed { market: m.key(), outcome, challenge_ends: now + m.challenge_period });
    Ok(())
}

#[derive(Accounts)]
pub struct Challenge<'info> {
    #[account(mut)]
    pub challenger: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = market.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = challenger)]
    pub challenger_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Anyone can dispute a proposed outcome inside the window by posting the challenge bond.
pub fn handle_challenge(ctx: Context<Challenge>) -> Result<()> {
    let now = now()?;
    let m = &ctx.accounts.market;
    require!(m.state == MarketState::Resolving, LanternError::WrongState);
    require!(now < m.proposed_ts + m.challenge_period, LanternError::ChallengeWindowOver);
    let bond = m.challenge_bond;

    let a = &ctx.accounts;
    pay_in(&a.token_program, &a.challenger_usdc, &a.vault, &a.usdc_mint, &a.challenger, bond)?;

    let m = &mut ctx.accounts.market;
    m.challenge_bond_held = bond;
    m.challenger = ctx.accounts.challenger.key();
    m.state = MarketState::Disputed;
    emit!(Challenged { market: m.key(), challenger: m.challenger });
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}

#[derive(Accounts)]
pub struct Arbitrate<'info> {
    pub arbitrator: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = arbitrator @ LanternError::NotArbitrator)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
}

/// The arbitrator rules on a disputed market. It can only choose an outcome.
pub fn handle_arbitrate(ctx: Context<Arbitrate>, outcome: Outcome) -> Result<()> {
    let now = now()?;
    let m = &mut ctx.accounts.market;
    require!(m.state == MarketState::Disputed, LanternError::WrongState);
    require!(now < m.proposed_ts + m.challenge_period + m.arbitration_period, LanternError::ArbitrationWindowOver);
    outcome.to_math()?;
    let upheld = outcome != m.proposed_outcome;
    settle_market(m, outcome, upheld, now)
}

#[derive(Accounts)]
pub struct Finalize<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
}

/// Permissionless: settles any market whose clock has run out, so nothing can get stuck.
/// - Resolving, challenge window over → the proposed outcome.
/// - Disputed, arbitration window over → Invalid (challenger gets the bond back).
/// - Trading, resolution window over with no proposal → Invalid.
pub fn handle_finalize(ctx: Context<Finalize>) -> Result<()> {
    let now = now()?;
    let m = &mut ctx.accounts.market;
    match m.state {
        MarketState::Resolving if now >= m.proposed_ts + m.challenge_period => {
            let o = m.proposed_outcome;
            settle_market(m, o, false, now)
        }
        MarketState::Disputed if now >= m.proposed_ts + m.challenge_period + m.arbitration_period => {
            settle_market(m, Outcome::Invalid, true, now)
        }
        MarketState::Trading if now > m.resolve_by => settle_market(m, Outcome::Invalid, false, now),
        _ => err!(LanternError::NotFinalizable),
    }
}

/// Fixes the outcome and computes what holders and LPs are owed. Bonds:
/// - proposal bond is forfeited to LPs when the market settles Invalid;
/// - challenge bond is forfeited to LPs when the challenge fails, otherwise returned.
pub(crate) fn settle_market(m: &mut Account<Market>, outcome: Outcome, challenge_upheld: bool, now: i64) -> Result<()> {
    let mo = outcome.to_math()?;
    if mo == math::Outcome::Invalid {
        m.forfeited = add(m.forfeited, m.proposal_bond_held)?;
        m.proposal_bond_held = 0;
    }
    if m.challenge_bond_held > 0 && !challenge_upheld {
        m.forfeited = add(m.forfeited, m.challenge_bond_held)?;
        m.challenge_bond_held = 0;
    }
    let (yes_held, no_held) = m.held();
    m.users_remaining = match mo {
        math::Outcome::Yes => yes_held,
        math::Outcome::No => no_held,
        math::Outcome::Invalid => yes_held / 2 + no_held / 2,
    };
    let inventory = math::lp_inventory_value(mo, m.pool(), m.residual_yes, m.residual_no);
    m.lp_total = add(add(inventory, m.lp_fees)?, m.forfeited)?;
    m.outcome = outcome;
    m.state = MarketState::Settled;
    m.settled_ts = now;
    emit!(Settled { market: m.key(), outcome, lp_total: m.lp_total });
    Ok(())
}
