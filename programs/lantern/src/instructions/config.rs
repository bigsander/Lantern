use anchor_lang::prelude::*;
use anchor_lang::solana_program::bpf_loader_upgradeable;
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
    /// This program's ProgramData account, which records its upgrade authority. Its address derives
    /// from the program id, so no other account can stand in for it.
    /// CHECK: the handler checks that `authority` is the upgrade authority.
    #[account(seeds = [crate::ID.as_ref()], bump, seeds::program = bpf_loader_upgradeable::ID)]
    pub program_data: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// ProgramData's first 45 bytes (bincode): u32 tag 3, u64 slot, then Option<Pubkey> (1 + 32 bytes).
/// Read by hand: a generic deserializer would add ~45 KB to the program, all of it rent.
fn is_upgrade_authority(program_data: &AccountInfo, authority: &Pubkey) -> Result<bool> {
    let data = program_data.try_borrow_data()?;
    Ok(*program_data.owner == bpf_loader_upgradeable::ID
        && data.get(..4) == Some(&[3, 0, 0, 0][..])
        && data.get(12) == Some(&1)
        && data.get(13..45) == Some(authority.as_ref()))
}

pub fn handle_initialize_config(ctx: Context<InitializeConfig>, arbitrator: Pubkey, params: ProtocolParams) -> Result<()> {
    // Only the program's upgrade authority may create the config, so nobody can front-run it right
    // after deploy.
    require!(is_upgrade_authority(&ctx.accounts.program_data, &ctx.accounts.authority.key())?, LanternError::NotAuthority);
    // The mainnet build takes Circle's USDC as collateral and nothing else.
    #[cfg(not(feature = "devnet"))]
    require!(ctx.accounts.usdc_mint.key() == MAINNET_USDC, LanternError::InvalidParams);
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
