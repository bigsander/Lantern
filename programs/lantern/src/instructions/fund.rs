use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};
use lantern_math as math;

use crate::errors::{math_err, LanternError};
use crate::events::{Cancelled, Funded, Graduated, Refunded};
use crate::state::*;
use crate::util::*;

#[derive(Accounts)]
pub struct Fund<'info> {
    #[account(mut)]
    pub backer: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(
        init_if_needed, payer = backer, space = 8 + LpPosition::INIT_SPACE,
        seeds = [LP_SEED, market.key().as_ref(), backer.key().as_ref()], bump
    )]
    pub position: Box<Account<'info, LpPosition>>,
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = market.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = backer)]
    pub backer_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

/// Buys LP shares on the curve. The purchase that reaches the target graduates the market in
/// the same instruction, so there's never a funded-but-not-trading gap.
pub fn handle_fund(ctx: Context<Fund>, amount: u64, min_lp_out: u64) -> Result<()> {
    let now = now()?;
    let m = &ctx.accounts.market;
    require!(m.state == MarketState::Funding, LanternError::WrongState);
    require!(now < m.funding_deadline, LanternError::FundingClosed);

    let b = math::curve_buy(&m.curve(), m.lp_supply, amount).map_err(math_err)?;
    require!(b.shares > 0, LanternError::ZeroAmount);
    require!(b.shares >= min_lp_out, LanternError::SlippageExceeded);

    let a = &ctx.accounts;
    pay_in(&a.token_program, &a.backer_usdc, &a.vault, &a.usdc_mint, &a.backer, b.cost)?;

    let market_key = ctx.accounts.market.key();
    let backer_key = ctx.accounts.backer.key();
    let pos = &mut ctx.accounts.position;
    let is_new = pos.owner == Pubkey::default();
    if is_new {
        pos.market = market_key;
        pos.owner = backer_key;
        pos.bump = ctx.bumps.position;
    }
    pos.deposited = add(pos.deposited, b.cost)?;
    pos.shares = add(pos.shares, b.shares)?;

    let m = &mut ctx.accounts.market;
    if is_new {
        m.backers = m.backers.saturating_add(1);
    }
    m.raised = add(m.raised, b.cost)?;
    m.lp_supply = add(m.lp_supply, b.shares)?;
    emit!(Funded { market: market_key, backer: backer_key, cost: b.cost, shares: b.shares, raised: m.raised });

    if m.lp_supply == m.supply_at_target {
        // raised == target exactly here (see the curve notes in lantern-math).
        let ip = math::initial_pool(m.target, m.yes_price_bps as u64).map_err(math_err)?;
        m.set_pool(ip.pool);
        m.residual_yes = ip.residual_yes;
        m.residual_no = ip.residual_no;
        m.pairs = m.target;
        m.state = MarketState::Trading;
        emit!(Graduated { market: market_key, yes_reserve: m.yes_reserve, no_reserve: m.no_reserve });
    }
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}

#[derive(Accounts)]
pub struct CancelUnfunded<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
}

/// Anyone can cancel a market whose funding deadline passed without reaching the target.
pub fn handle_cancel_unfunded(ctx: Context<CancelUnfunded>) -> Result<()> {
    let now = now()?;
    let m = &mut ctx.accounts.market;
    require!(m.state == MarketState::Funding, LanternError::WrongState);
    require!(now >= m.funding_deadline, LanternError::FundingStillOpen);
    m.state = MarketState::Cancelled;
    emit!(Cancelled { market: m.key(), raised: m.raised });
    Ok(())
}

#[derive(Accounts)]
pub struct Refund<'info> {
    #[account(mut)]
    pub backer: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(
        mut, close = backer,
        seeds = [LP_SEED, market.key().as_ref(), backer.key().as_ref()], bump = position.bump,
        constraint = position.owner == backer.key()
    )]
    pub position: Box<Account<'info, LpPosition>>,
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = market.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = backer)]
    pub backer_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Returns a backer's exact deposit from a cancelled market and closes their position.
pub fn handle_refund(ctx: Context<Refund>) -> Result<()> {
    require!(ctx.accounts.market.state == MarketState::Cancelled, LanternError::WrongState);
    let amount = ctx.accounts.position.deposited;
    require!(amount > 0, LanternError::NothingToClaim);

    let a = &ctx.accounts;
    pay_out(&a.token_program, &a.vault, &a.backer_usdc, &a.usdc_mint, &a.market, amount)?;

    let m = &mut ctx.accounts.market;
    m.raised = sub(m.raised, amount)?;
    emit!(Refunded { market: m.key(), backer: ctx.accounts.backer.key(), amount });
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}
