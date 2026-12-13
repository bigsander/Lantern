use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{Mint, Token, TokenAccount};
use lantern_math as math;

use crate::errors::{math_err, LanternError};
use crate::events::{PairsChanged, Traded};
use crate::state::*;
use crate::util::*;

/// Shared accounts for buy, sell, mint_pair and merge_pair.
#[derive(Accounts)]
pub struct Trade<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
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
    #[account(mut, token::mint = usdc_mint, token::authority = trader)]
    pub trader_usdc: Box<Account<'info, TokenAccount>>,
    #[account(init_if_needed, payer = trader, associated_token::mint = yes_mint, associated_token::authority = trader)]
    pub trader_yes: Box<Account<'info, TokenAccount>>,
    #[account(init_if_needed, payer = trader, associated_token::mint = no_mint, associated_token::authority = trader)]
    pub trader_no: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = config.treasury)]
    pub treasury: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

impl<'info> Trade<'info> {
    fn side_accounts(&self, side: Side) -> (&Account<'info, Mint>, &Account<'info, TokenAccount>) {
        match side {
            Side::Yes => (&*self.yes_mint, &*self.trader_yes),
            Side::No => (&*self.no_mint, &*self.trader_no),
        }
    }
}

/// Buy Yes or No from the vault. The fee is taken from the input; 80 % stays with LPs.
pub fn handle_buy(ctx: Context<Trade>, side: Side, amount_in: u64, min_shares_out: u64) -> Result<()> {
    let now = now()?;
    let m = &ctx.accounts.market;
    require!(m.trading_open(now), LanternError::TradingClosed);

    let r = math::buy(m.pool(), side.into(), amount_in, m.fee_bps).map_err(math_err)?;
    require!(r.shares >= min_shares_out, LanternError::SlippageExceeded);
    let (lp_fee, protocol_fee) = math::split_fee(r.fee, m.lp_fee_share_bps);

    let a = &ctx.accounts;
    pay_in(&a.token_program, &a.trader_usdc, &a.vault, &a.usdc_mint, &a.trader, sub(amount_in, protocol_fee)?)?;
    pay_in(&a.token_program, &a.trader_usdc, &a.treasury, &a.usdc_mint, &a.trader, protocol_fee)?;
    let (mint, dest) = a.side_accounts(side);
    mint_shares(&a.token_program, mint, dest, &a.market, r.shares)?;

    let market_key = ctx.accounts.market.key();
    let m = &mut ctx.accounts.market;
    m.set_pool(r.pool);
    m.pairs = add(m.pairs, r.net_in)?;
    m.lp_fees = add(m.lp_fees, lp_fee)?;
    m.volume = add(m.volume, amount_in)?;
    emit!(Traded {
        market: market_key,
        trader: ctx.accounts.trader.key(),
        side,
        is_buy: true,
        usdc: amount_in,
        shares: r.shares,
        fee: r.fee,
        yes_reserve: m.yes_reserve,
        no_reserve: m.no_reserve,
    });
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}

/// Sell shares back to the vault. The fee is taken from the output.
pub fn handle_sell(ctx: Context<Trade>, side: Side, shares_in: u64, min_amount_out: u64) -> Result<()> {
    let now = now()?;
    let m = &ctx.accounts.market;
    require!(m.trading_open(now), LanternError::TradingClosed);

    let r = math::sell(m.pool(), side.into(), shares_in, m.fee_bps).map_err(math_err)?;
    require!(r.amount_out >= min_amount_out, LanternError::SlippageExceeded);
    let (lp_fee, protocol_fee) = math::split_fee(r.fee, m.lp_fee_share_bps);

    let a = &ctx.accounts;
    let (mint, src) = a.side_accounts(side);
    burn_shares(&a.token_program, mint, src, &a.trader, shares_in)?;
    pay_out(&a.token_program, &a.vault, &a.trader_usdc, &a.usdc_mint, &a.market, r.amount_out)?;
    pay_out(&a.token_program, &a.vault, &a.treasury, &a.usdc_mint, &a.market, protocol_fee)?;

    let market_key = ctx.accounts.market.key();
    let m = &mut ctx.accounts.market;
    m.set_pool(r.pool);
    m.pairs = sub(m.pairs, r.gross)?;
    m.lp_fees = add(m.lp_fees, lp_fee)?;
    m.volume = add(m.volume, r.gross)?;
    emit!(Traded {
        market: market_key,
        trader: ctx.accounts.trader.key(),
        side,
        is_buy: false,
        usdc: r.amount_out,
        shares: shares_in,
        fee: r.fee,
        yes_reserve: m.yes_reserve,
        no_reserve: m.no_reserve,
    });
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}

/// 1 USDC → 1 Yes + 1 No. No fee; keeps Yes + No pinned to 1 USDC by arbitrage.
pub fn handle_mint_pair(ctx: Context<Trade>, amount: u64) -> Result<()> {
    let now = now()?;
    require!(amount > 0, LanternError::ZeroAmount);
    require!(ctx.accounts.market.trading_open(now), LanternError::TradingClosed);

    let a = &ctx.accounts;
    pay_in(&a.token_program, &a.trader_usdc, &a.vault, &a.usdc_mint, &a.trader, amount)?;
    mint_shares(&a.token_program, &a.yes_mint, &a.trader_yes, &a.market, amount)?;
    mint_shares(&a.token_program, &a.no_mint, &a.trader_no, &a.market, amount)?;

    let m = &mut ctx.accounts.market;
    m.pairs = add(m.pairs, amount)?;
    emit!(PairsChanged { market: m.key(), owner: ctx.accounts.trader.key(), minted: true, amount });
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}

/// 1 Yes + 1 No → 1 USDC. Allowed until the market settles (after that, redeem instead).
pub fn handle_merge_pair(ctx: Context<Trade>, amount: u64) -> Result<()> {
    require!(amount > 0, LanternError::ZeroAmount);
    require!(
        matches!(ctx.accounts.market.state, MarketState::Trading | MarketState::Resolving | MarketState::Disputed),
        LanternError::WrongState
    );

    let a = &ctx.accounts;
    burn_shares(&a.token_program, &a.yes_mint, &a.trader_yes, &a.trader, amount)?;
    burn_shares(&a.token_program, &a.no_mint, &a.trader_no, &a.trader, amount)?;
    pay_out(&a.token_program, &a.vault, &a.trader_usdc, &a.usdc_mint, &a.market, amount)?;

    let m = &mut ctx.accounts.market;
    m.pairs = sub(m.pairs, amount)?;
    emit!(PairsChanged { market: m.key(), owner: ctx.accounts.trader.key(), minted: false, amount });
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}
