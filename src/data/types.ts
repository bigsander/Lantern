import type { MarketAcct } from '../protocol/ledger';

/**
 * What the UI shows for a market. `funding` and `trading` match program states; `resolving`
 * covers closed-awaiting-result, resolution proposed, and disputed; `resolved` is settled.
 */
export type Stage = 'funding' | 'trading' | 'resolving' | 'resolved' | 'cancelled';
export type Category = 'Crypto' | 'Solana' | 'Sports' | 'Culture' | 'Tech' | 'Lantern';
export const CATEGORIES: Category[] = ['Crypto', 'Solana', 'Sports', 'Culture', 'Tech', 'Lantern'];
export const STAGES: Stage[] = ['funding', 'trading', 'resolving', 'resolved', 'cancelled'];
export type OutcomeLabel = 'yes' | 'no' | 'invalid';

export const STAGE_LABEL: Record<Stage, string> = {
  funding: 'Funding',
  trading: 'Trading',
  resolving: 'Resolving',
  resolved: 'Resolved',
  cancelled: 'Cancelled',
};

/** Where a closed market is in resolution. */
export type ResolutionStep = 'awaiting' | 'proposed' | 'disputed' | 'final';

export interface Collateral {
  /** USDC in the vault token account. */
  vault: number;
  /** Yes+No pairs in existence; each backed by 1 USDC. */
  pairs: number;
  poolYes: number;
  poolNo: number;
  residualYes: number;
  residualNo: number;
  heldYes: number;
  heldNo: number;
  lpFees: number;
  bonds: number;
}

export interface Market {
  /** URL slug. */
  id: string;
  /** On-chain market id. Negative for sample markets, so no instruction can ever reach a real market with it. */
  num: number;
  /** On-chain Market account address (not on the preview ledger). */
  address?: string;
  /** A sample market shown next to the on-chain ones (config: INCLUDE_SEED_MARKETS_ON_MAINNET): not on-chain, read-only. */
  sample?: boolean;
  question: string;
  category: Category;
  stage: Stage;
  resolution: ResolutionStep | null;
  proposer: string;
  resolver: string;
  createdAt: string;
  closesAt: string;
  fundingEndsAt: string;
  resolveBy: string;
  resolutionSource: string;
  rules: string;
  /** Vault funding */
  fundingTarget: number;
  fundingRaised: number;
  backers: number;
  /** Price of the next LP share, USDC. */
  sharePrice: number;
  lpSupply: number;
  supplyAtTarget: number;
  /** Trading */
  yesPrice: number;
  feeRate: number;
  /** Hourly Yes price, oldest first, up to 30 days. */
  history: number[];
  volume: number;
  volume24h: number;
  traders: number;
  collateral: Collateral;
  /** Resolution */
  outcome?: OutcomeLabel;
  proposedOutcome?: OutcomeLabel;
  proposedAt?: string;
  challengeEndsAt?: string;
  arbitrationEndsAt?: string;
  challenger?: string;
  challengeBond: number;
  /** Exact account state, for quotes with the same integer math as the program. */
  acct: MarketAcct;
}

export interface Stats {
  live: number;
  funding: number;
  vaultTotal: number;
  volume24h: number;
}

export interface LeaderRow {
  rank: number;
  address: string;
  volume: number;
  trades: number;
  funded: number;
  pnl: number;
}

export interface Position {
  marketId: string;
  question: string;
  side: 'yes' | 'no';
  shares: number;
  avgPrice: number;
  price: number;
  value: number;
  pnl: number;
  stage: Stage;
  outcome?: OutcomeLabel;
}

export interface VaultStake {
  marketId: string;
  question: string;
  funded: number;
  shares: number;
  shareOfVault: number;
  value: number;
  stage: Stage;
}

export interface Proposal {
  marketId: string;
  question: string;
  stage: Stage;
  raised: number;
  target: number;
  bond: number;
  /** held: still in the vault; claimable: yours to take back; forfeited: went to LPs; returned: claimed */
  bondStatus: 'held' | 'claimable' | 'forfeited' | 'returned';
}

export interface Portfolio {
  positions: Position[];
  stakes: VaultStake[];
  proposals: Proposal[];
}

export interface VaultRow {
  marketId: string;
  /** A sample market's vault (see Market.sample). */
  sample?: boolean;
  question: string;
  stage: Stage;
  size: number;
  lpFees: number;
  value: number;
  backers: number;
  volume: number;
}
