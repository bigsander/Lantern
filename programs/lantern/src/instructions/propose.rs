use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};
use lantern_math as math;

use crate::errors::{math_err, LanternError};
use crate::events::MarketProposed;
use crate::state::*;
use crate::util::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ProposeArgs {
    pub question: String,
    pub rules_hash: [u8; 32],
    pub rules_uri: String,
    pub resolver: Pubkey,
    pub funding_deadline: i64,
    pub close_ts: i64,
    pub target: u64,
    pub yes_price_bps: u16,
}

#[derive(Accounts)]
pub struct ProposeMarket<'info> {
    #[account(mut)]
    pub proposer: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(
        init, payer = proposer, space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, &config.market_count.to_le_bytes()], bump
    )]
    pub market: Box<Account<'info, Market>>,
    #[account(
        init, payer = proposer, seeds = [VAULT_SEED, market.key().as_ref()], bump,
        token::mint = usdc_mint, token::authority = market
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(
        init, payer = proposer, seeds = [YES_SEED, market.key().as_ref()], bump,
        mint::decimals = SHARE_DECIMALS, mint::authority = market
    )]
    pub yes_mint: Box<Account<'info, Mint>>,
    #[account(
        init, payer = proposer, seeds = [NO_SEED, market.key().as_ref()], bump,
        mint::decimals = SHARE_DECIMALS, mint::authority = market
    )]
    pub no_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = usdc_mint, token::authority = proposer)]
    pub proposer_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_propose_market(ctx: Context<ProposeMarket>, args: ProposeArgs) -> Result<()> {
    let now = now()?;
    let p = ctx.accounts.config.params;

    require!((QUESTION_MIN..=QUESTION_MAX).contains(&args.question.len()), LanternError::InvalidQuestion);
    require!(args.rules_uri.len() <= RULES_URI_MAX, LanternError::InvalidRulesUri);
    require!(args.target >= p.min_target && args.target <= p.max_target, LanternError::InvalidTarget);
    require!((500..=9_500).contains(&args.yes_price_bps), LanternError::InvalidPrice);
    require!(
        args.funding_deadline > now && args.funding_deadline <= now + p.max_funding_period,
        LanternError::InvalidTimes
    );
    require!(args.close_ts >= args.funding_deadline + p.min_trading_period, LanternError::InvalidTimes);
    require!(args.close_ts <= now + 5 * 365 * 86_400, LanternError::InvalidTimes);
    let curve = math::make_curve(args.target, p.curve_end_price_bps as u64).map_err(math_err)?;

    // The proposal bond sits in the market's own vault.
    let a = &ctx.accounts;
    pay_in(&a.token_program, &a.proposer_usdc, &a.vault, &a.usdc_mint, &a.proposer, p.proposal_bond)?;

    let id = ctx.accounts.config.market_count;
    let market_key = ctx.accounts.market.key();
    let m = &mut ctx.accounts.market;
    m.id = id;
    m.proposer = ctx.accounts.proposer.key();
    m.resolver = args.resolver;
    m.usdc_mint = ctx.accounts.usdc_mint.key();
    m.question = args.question;
    m.rules_hash = args.rules_hash;
    m.rules_uri = args.rules_uri;
    m.state = MarketState::Funding;
    m.created_ts = now;
    m.funding_deadline = args.funding_deadline;
    m.close_ts = args.close_ts;
    m.resolve_by = args.close_ts + p.resolution_period;
    m.fee_bps = p.fee_bps;
    m.lp_fee_share_bps = p.lp_fee_share_bps;
    m.yes_price_bps = args.yes_price_bps;
    m.challenge_period = p.challenge_period;
    m.arbitration_period = p.arbitration_period;
    m.challenge_bond = p.challenge_bond;
    m.target = curve.target;
    m.supply_at_target = curve.supply_at_target;
    m.proposal_bond_held = p.proposal_bond;
    m.proposed_outcome = Outcome::Unresolved;
    m.outcome = Outcome::Unresolved;
    m.bump = ctx.bumps.market;
    m.vault_bump = ctx.bumps.vault;
    m.yes_mint_bump = ctx.bumps.yes_mint;
    m.no_mint_bump = ctx.bumps.no_mint;

    ctx.accounts.config.market_count = id.checked_add(1).ok_or(LanternError::Overflow)?;

    emit!(MarketProposed {
        market: market_key,
        id,
        proposer: ctx.accounts.proposer.key(),
        target: args.target,
        funding_deadline: args.funding_deadline,
        close_ts: args.close_ts,
    });
    assert_solvent(&mut ctx.accounts.vault, &ctx.accounts.market)
}
