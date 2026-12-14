use anchor_lang::prelude::*;
use lantern_math::MathError;

/// Declares `LanternError`, once with messages and once without. The IDL (`idl-build`) and the devnet
/// build carry the messages; the mainnet build leaves them out to save rent and logs the error name
/// instead ("Error Code: SlippageExceeded"), which is what the app reads (src/lib/programErrors.ts).
/// Variant order is the error number (6000 + index), so append new errors at the end.
macro_rules! lantern_errors {
    ($($name:ident => $msg:tt,)*) => {
        #[cfg(any(feature = "devnet", feature = "idl-build"))]
        #[error_code]
        pub enum LanternError { $(#[msg($msg)] $name,)* }

        #[cfg(not(any(feature = "devnet", feature = "idl-build")))]
        #[error_code]
        pub enum LanternError { $($name,)* }
    };
}

// Error names match the codes the app's preview ledger throws (src/protocol/ledger.ts).
lantern_errors! {
    InvalidParams => "Protocol parameters are out of range",
    NotAuthority => "Only the protocol authority can do this",
    InvalidQuestion => "Question must be 10–160 characters",
    InvalidRulesUri => "Rules link is too long",
    InvalidTarget => "Funding target is outside the allowed range",
    InvalidPrice => "Starting Yes price must be between 5% and 95%",
    InvalidTimes => "Dates are out of order or too far out",
    WrongState => "The market isn't in the right stage for this",
    FundingClosed => "Funding has closed",
    FundingStillOpen => "Funding is still open",
    TradingClosed => "Trading has closed",
    TradingStillOpen => "Trading hasn't closed yet",
    ResolutionWindowOver => "The resolution window has passed",
    ChallengeWindowOver => "The challenge window has closed",
    NotFinalizable => "Nothing to finalize yet",
    ArbitrationWindowOver => "The arbitration window has closed",
    NotResolver => "Only this market's resolver can do this",
    NotArbitrator => "Only the arbitrator can do this",
    InvalidOutcome => "Outcome must be Yes, No or Invalid",
    ZeroAmount => "Amount must be greater than zero",
    SlippageExceeded => "Price moved: you'd receive less than your minimum",
    InsufficientLiquidity => "The pool can't fill this trade",
    TargetReached => "Funding target already reached",
    NothingToClaim => "Nothing to claim",
    Overflow => "Arithmetic overflow",
    Insolvent => "The vault would hold less than it owes",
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
