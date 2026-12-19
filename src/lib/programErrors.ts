import { IS_DEVNET, MAX_FUNDING_TARGET, MIN_FUNDING_TARGET, SOL_FAUCET_URL } from '../config';
import type { LedgerErrorCode } from '../protocol/ledger';

/** Plain-language versions of the program's error codes: what happened and what to do. */
const MESSAGES: Partial<Record<LedgerErrorCode | ChainErrorCode, [string, string]>> = {
  SlippageExceeded: ['Price moved', 'The price changed before your order landed, so nothing happened. Check the new quote and try again.'],
  InsufficientFunds: ['Not enough balance', 'Your wallet doesn’t hold enough for this. Lower the amount and try again.'],
  InsufficientLiquidity: ['Too large for the vault', 'The vault can’t fill an order this size. Try a smaller amount.'],
  TradingClosed: ['Trading has closed', 'This market stopped taking trades before your order landed. Nothing was sent.'],
  FundingClosed: ['Funding has closed', 'The funding deadline passed before your deposit landed. Nothing was sent.'],
  FundingStillOpen: ['Funding is still open', 'A market can be cancelled only after its funding deadline passes without reaching the target.'],
  TargetReached: ['Already fully funded', 'This vault reached its target just before you. Trading is open now, so reload to trade.'],
  WrongState: ['This market has moved on', 'It’s in a different stage now. Reload the page to see what you can do next.'],
  TradingStillOpen: ['Trading is still open', 'The outcome can be proposed once trading closes. If it just closed, Solana’s clock may be a few seconds behind: try again shortly.'],
  ResolutionWindowOver: ['Resolution window passed', 'The resolver missed the deadline. Anyone can now settle the market as Invalid.'],
  ChallengeWindowOver: ['Challenge window closed', 'The window to challenge has ended, so the proposed outcome stands. Finalize the market to settle it.'],
  NotFinalizable: ['Not ready to settle', 'This market’s current window is still open. Try again once it ends; if it just ended, Solana’s clock may be a few seconds behind.'],
  ArbitrationWindowOver: ['Arbitration window closed', 'The arbitrator didn’t rule in time. Finalize the market to settle it as Invalid.'],
  NotResolver: ['Only the resolver can do this', 'Connect the wallet named as this market’s resolver.'],
  NotArbitrator: ['Only the arbitrator can do this', 'Disputed outcomes are decided by the arbitrator multisig.'],
  NothingToClaim: ['Nothing to claim', 'This wallet has nothing to collect from this market.'],
  ZeroAmount: ['Amount too small', 'After fees this amount buys nothing. Enter a larger amount.'],
  InvalidQuestion: ['Question length', 'Questions need 10 to 160 characters.'],
  InvalidTarget: ['Funding target out of range', `Choose a target between ${MIN_FUNDING_TARGET.toLocaleString('en-US')} and ${MAX_FUNDING_TARGET.toLocaleString('en-US')} USDC.`],
  InvalidPrice: ['Starting price out of range', 'Choose a starting Yes price between 5% and 95%.'],
  InvalidTimes: ['Dates don’t work', 'Funding must end within 14 days, and trading must stay open at least a day after that.'],
  Insolvent: ['Blocked by a safety check', 'This would leave the vault holding less than it owes, so the program refused it. Nothing changed.'],
  NotFound: ['Market not found', 'This market doesn’t exist. Check the link.'],
  // Errors from the network rather than the program's own checks.
  NoSol: IS_DEVNET
    ? ['You need devnet SOL', `Network fees and new accounts are paid in SOL. Get free devnet SOL at ${SOL_FAUCET_URL.replace('https://', '')}, then try again.`]
    : ['You need some SOL', 'Network fees and new accounts are paid in SOL. Add a little SOL to this wallet (0.01 SOL is plenty), then try again.'],
  TooLarge: ['Too much text for one transaction', 'The rules travel inside the transaction. Shorten “What counts as Yes” or the source link, then try again.'],
  Expired: ['Transaction expired', 'It wasn’t confirmed in time, so nothing changed. Try again.'],
  AccountNotInitialized: IS_DEVNET
    ? ['No test USDC yet', 'This wallet has no test USDC account. Open your wallet menu and press Get test USDC, then try again.']
    : ['No USDC yet', 'This wallet has no USDC account. Add USDC to it, then try again.'],
  InvalidRulesUri: ['Link too long', 'The resolution source link doesn’t fit on the market account. Use a shorter link, then try again.'],
  ConstraintSeeds: ['Someone got there first', 'Another transaction changed this market just before yours, so nothing happened. Reload and try again.'],
  DryRunFailed: ['Solana would reject this', 'A dry run failed, so your wallet wasn’t asked to sign and nothing was sent. Reload the page and try again.'],
  WalletNetwork: IS_DEVNET
    ? ['Set your wallet to Devnet', 'Your wallet couldn’t check this devnet transaction, which usually means it’s on another network. In Phantom: Settings → Developer Settings → turn on Testnet Mode → Solana Devnet. Then try again.']
    : ['Set your wallet to Mainnet', 'Your wallet couldn’t check this transaction, which usually means it’s set to a test network. Switch it to Solana Mainnet (in Phantom: Settings → Developer Settings → turn off Testnet Mode), then try again.'],
};

/** Codes the chain client adds (see classifyError in src/protocol/devnet/lantern.ts) plus common Anchor ones. */
export type ChainErrorCode = 'NoSol' | 'TooLarge' | 'Expired' | 'AccountNotInitialized' | 'ConstraintSeeds' | 'InvalidRulesUri' | 'DryRunFailed' | 'WalletNetwork';

export function describeProgramError(code: string): { title: string; description: string } {
  const [title, description] = MESSAGES[code as LedgerErrorCode | ChainErrorCode] ?? ['Transaction failed', `The program rejected it (${code}). Nothing changed.`];
  return { title, description };
}
