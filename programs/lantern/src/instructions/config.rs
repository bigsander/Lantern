use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, TokenAccount};

use crate::errors::LanternError;
use crate::state::*;

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    pub usdc_mint: Account<'info, Mint>,
    #[account(token::mint = usdc_mint)]
    pub treasury: Account<'info, TokenAccount>,
    /// Only the program's upgrade authority may create the config, so nobody can front-run it
    /// right after deploy.
    #[account(constraint = program.programdata_address()? == Some(program_data.key()))]
    pub program: Program<'info, crate::program::Lantern>,
    #[account(constraint = program_data.upgrade_authority_address == Some(authority.key()) @ LanternError::NotAuthority)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_config(ctx: Context<InitializeConfig>, arbitrator: Pubkey, params: ProtocolParams) -> Result<()> {
    params.validate()?;
    let c = &mut ctx.accounts.config;
    c.authority = ctx.accounts.authority.key();
    c.arbitrator = arbitrator;
    c.usdc_mint = ctx.accounts.usdc_mint.key();
    c.treasury = ctx.accounts.treasury.key();
    c.params = params;
    c.market_count = 0;
    c.bump = ctx.bumps.config;
    Ok(())
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ LanternError::NotAuthority)]
    pub config: Account<'info, Config>,
}

/// Changes apply to markets proposed afterwards. Existing markets keep their snapshot.
pub fn handle_update_config(
    ctx: Context<UpdateConfig>,
    new_authority: Option<Pubkey>,
    arbitrator: Option<Pubkey>,
    params: Option<ProtocolParams>,
) -> Result<()> {
    let c = &mut ctx.accounts.config;
    if let Some(p) = params {
        p.validate()?;
        c.params = p;
    }
    if let Some(a) = arbitrator {
        c.arbitrator = a;
    }
    if let Some(a) = new_authority {
        c.authority = a;
    }
    Ok(())
}
