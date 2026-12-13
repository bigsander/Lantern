//! Devnet-only faucet for Lantern's test USDC. Never deployed to mainnet.
//!
//! The test USDC mint's authority is this program's PDA ["mint-authority"], so the app can hand out
//! test USDC without shipping a private key. One instruction, no state:
//!
//!   data:     amount as u64 little-endian (1 ..= 10,000 test USDC, 6 decimals)
//!   accounts: [mint (writable), destination token account (writable), mint authority PDA, token program]
//!
//! The client creates the destination token account first (createAssociatedTokenAccountIdempotent).
use solana_program::{
    account_info::{next_account_info, AccountInfo},
    entrypoint,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
    program_error::ProgramError,
    pubkey,
    pubkey::Pubkey,
};

pub const TOKEN_PROGRAM: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const AUTHORITY_SEED: &[u8] = b"mint-authority";
/// 10,000 test USDC per call; call again for more. It's test money, so there's no rate limit.
pub const MAX_DRIP: u64 = 10_000_000_000;
/// SPL Token instruction tag for MintTo.
const MINT_TO: u8 = 7;

entrypoint!(process);

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let amount = u64::from_le_bytes(data.try_into().map_err(|_| ProgramError::InvalidInstructionData)?);
    if amount == 0 || amount > MAX_DRIP {
        return Err(ProgramError::InvalidArgument);
    }
    let it = &mut accounts.iter();
    let mint = next_account_info(it)?;
    let destination = next_account_info(it)?;
    let authority = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    if *token_program.key != TOKEN_PROGRAM {
        return Err(ProgramError::IncorrectProgramId);
    }
    let (pda, bump) = Pubkey::find_program_address(&[AUTHORITY_SEED], program_id);
    if *authority.key != pda {
        return Err(ProgramError::InvalidSeeds);
    }
    let mut ix_data = Vec::with_capacity(9);
    ix_data.push(MINT_TO);
    ix_data.extend_from_slice(&amount.to_le_bytes());
    let ix = Instruction {
        program_id: TOKEN_PROGRAM,
        accounts: vec![
            AccountMeta::new(*mint.key, false),
            AccountMeta::new(*destination.key, false),
            AccountMeta::new_readonly(pda, true),
        ],
        data: ix_data,
    };
    invoke_signed(
        &ix,
        &[mint.clone(), destination.clone(), authority.clone(), token_program.clone()],
        &[&[AUTHORITY_SEED, &[bump]]],
    )
}
