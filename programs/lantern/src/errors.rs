use anchor_lang::prelude::*;
use lantern_math::MathError;

/// Error names match the codes the app's preview ledger throws (src/protocol/ledger.ts).
#[error_code]
pub enum LanternError {
    #[msg("Protocol parameters are out of range")]
    InvalidParams,
    #[msg("Only the protocol authority can do this")]
    NotAuthority,
    #[msg("Question must be 10–160 characters")]
    InvalidQuestion,
    #[msg("Rules link is too long")]
    InvalidRulesUri,
    #[msg("Funding target is outside the allowed range")]
    InvalidTarget,
    #[msg("Starting Yes price must be between 5% and 95%")]
    InvalidPrice,
    #[msg("Dates are out of order or too far out")]
    InvalidTimes,
    #[msg("The market isn't in the right stage for this")]
    WrongState,
    #[msg("Funding has closed")]
    FundingClosed,
    #[msg("Funding is still open")]
    FundingStillOpen,
    #[msg("Trading has closed")]
    TradingClosed,
    #[msg("Trading hasn't closed yet")]
    TradingStillOpen,
    #[msg("The resolution window has passed")]
    ResolutionWindowOver,
    #[msg("The challenge window has closed")]
    ChallengeWindowOver,
    #[msg("Nothing to finalize yet")]
    NotFinalizable,
    #[msg("The arbitration window has closed")]
    ArbitrationWindowOver,
    #[msg("Only this market's resolver can do this")]
    NotResolver,
    #[msg("Only the arbitrator can do this")]
    NotArbitrator,
    #[msg("Outcome must be Yes, No or Invalid")]
    InvalidOutcome,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Price moved: you'd receive less than your minimum")]
    SlippageExceeded,
    #[msg("The pool can't fill this trade")]
    InsufficientLiquidity,
    #[msg("Funding target already reached")]
    TargetReached,
    #[msg("Nothing to claim")]
    NothingToClaim,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("The vault would hold less than it owes")]
    Insolvent,
}

pub fn math_err(e: MathError) -> Error {
    match e {
        MathError::InvalidParams => LanternError::InvalidParams.into(),
        MathError::ZeroAmount => LanternError::ZeroAmount.into(),
        MathError::TargetReached => LanternError::TargetReached.into(),
        MathError::InsufficientLiquidity => LanternError::InsufficientLiquidity.into(),
        MathError::Overflow => LanternError::Overflow.into(),
    }
}
