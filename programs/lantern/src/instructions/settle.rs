use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};
use lantern_math as math;

use crate::errors::{math_err, LanternError};
use crate::events::{BondClaimed, LpClaimed, Redeemed};
use crate::state::*;
use crate::util::*;

#[derive(Accounts)]
pub struct Redeem<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [YES_SEED, market.key().as_ref()], bump = market.yes_mint_bump)]
    pub yes_mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [NO_SEED, market.key().as_ref()], bump = market.no_mint_bump)]
    pub no_mint: Box<Account<'info, Mint>>,
    #[account(address = market.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = owner)]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = yes_mint, token::authority = owner)]
    pub owner_yes: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = no_mint, token::authority = owner)]
    pub owner_no: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Burns all of the caller's Yes and No shares and pays what they're worth at the outcome.
pub fn handle_redeem(ctx: Context<Redeem>) -> Result<()> {
    let m = &ctx.accounts.market;
    require!(m.state == MarketState::Settled, LanternError::WrongState);
    let o = m.outcome.to_math()?;
    let yes = ctx.accounts.owner_yes.amount;
    let no = ctx.accounts.owner_no.amount;
    require!(yes > 0 || no > 0, LanternError::NothingToClaim);
    let payout = add(math::redeem_value(o, math::Side::Yes, yes), math::redeem_value(o, math::Side::No, no))?;

    let a = &ctx.accounts;
    burn_shares(&a.token_program, &a.yes_mint, &a.owner_yes, &a.owner, yes)?;
    burn_shares(&a.token_program, &a.no_mint, &a.owner_no, &a.owner, no)?;
    pay_out(&a.token_program, &a.vault, &a.owner_usdc, &a.usdc_mint, &a.market, payout)?;

    let m = &mut ctx.accounts.market;
    m.users_remaining = m.users_remaining.saturating_sub(payout);
    emit!(Redeemed { market: m.key(), owner: ctx.accounts.owner.key(), amount: payout });
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}

#[derive(Accounts)]
pub struct ClaimLp<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(
        mut, close = owner,
        seeds = [LP_SEED, market.key().as_ref(), owner.key().as_ref()], bump = position.bump,
        constraint = position.owner == owner.key()
    )]
    pub position: Box<Account<'info, LpPosition>>,
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = market.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = owner)]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Pays an LP their share of what the vault holds for LPs after settlement.
pub fn handle_claim_lp(ctx: Context<ClaimLp>) -> Result<()> {
    let m = &ctx.accounts.market;
    require!(m.state == MarketState::Settled, LanternError::WrongState);
    let shares = ctx.accounts.position.shares;
    require!(shares > 0, LanternError::NothingToClaim);
    let amount = math::lp_claim(m.lp_total, shares, m.lp_supply).map_err(math_err)?;

    let a = &ctx.accounts;
    pay_out(&a.token_program, &a.vault, &a.owner_usdc, &a.usdc_mint, &a.market, amount)?;

    let m = &mut ctx.accounts.market;
    m.lp_claimed = add(m.lp_claimed, amount)?;
    emit!(LpClaimed { market: m.key(), owner: ctx.accounts.owner.key(), amount });
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}

#[derive(Accounts)]
pub struct ClaimBond<'info> {
    #[account(mut)]
    pub claimant: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = market.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = claimant)]
    pub claimant_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Returns bonds to whoever the rules say they belong to:
/// - proposer: after a failed funding round, or a Yes/No settlement;
/// - challenger: after a challenge that changed the outcome (or that the arbitrator never ruled on).
pub fn handle_claim_bond(ctx: Context<ClaimBond>) -> Result<()> {
    let m = &ctx.accounts.market;
    let who = ctx.accounts.claimant.key();
    let proposer_ok = who == m.proposer
        && m.proposal_bond_held > 0
        && (m.state == MarketState::Cancelled || (m.state == MarketState::Settled && m.outcome != Outcome::Invalid));
    let challenger_ok = who == m.challenger && m.challenge_bond_held > 0 && m.state == MarketState::Settled;
    let amount = (if proposer_ok { m.proposal_bond_held } else { 0 }) + (if challenger_ok { m.challenge_bond_held } else { 0 });
    require!(amount > 0, LanternError::NothingToClaim);

    let a = &ctx.accounts;
    pay_out(&a.token_program, &a.vault, &a.claimant_usdc, &a.usdc_mint, &a.market, amount)?;

    let m = &mut ctx.accounts.market;
    if proposer_ok {
        m.proposal_bond_held = 0;
    }
    if challenger_ok {
        m.challenge_bond_held = 0;
    }
    emit!(BondClaimed { market: m.key(), owner: who, amount });
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}
