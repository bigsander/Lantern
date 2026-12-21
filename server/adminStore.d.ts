export interface GhostMarket {
  id: string;
  title: string;
  category: string;
  status: 'funding' | 'trading';
  asset: 'USDC' | 'SOL';
  targetAmount: number;
  baseFundedAmount: number;
  baseVolume24h: number;
  yesOdds: number;
  endDate: string;
  visible: boolean;
  createdAt: number;
}

export interface OnChainOverride {
  tvlOffsetUsdc: number;
  volume24hOffsetUsdc: number;
}

export interface AdminConfig {
  presaleBaseSol: number;
  inVaultsOffsetUsdc: number;
  volume24hOffsetUsdc: number;
  autoGrowthEnabled: boolean;
  autoGrowthStartTs: number;
  autoGrowthSolPerHour: number;
  autoGrowthUsdcPerHour: number;
  treasuryWallet: string;
  onChainOverrides: Record<string, OnChainOverride>;
  ghostMarkets: GhostMarket[];
}

export interface GhostDepositRecord {
  signature: string;
  wallet: string;
  ghostId: string;
  amount: number;
  asset: 'SOL' | 'USDC';
  side?: 'yes' | 'no' | 'fund';
  timestamp: number;
}

export interface EffectiveOffsets {
  presaleBaseSol: number;
  inVaultsOffsetUsdc: number;
  volume24hOffsetUsdc: number;
}

export declare const DEFAULT_CONFIG: AdminConfig;
export declare function getAdminConfig(): Promise<AdminConfig>;
export declare function saveAdminConfig(next: AdminConfig): Promise<void>;
export declare function getGhostDeposits(limit?: number): Promise<GhostDepositRecord[]>;
export declare function addGhostDeposit(record: GhostDepositRecord): Promise<boolean>;
export declare function getEffectiveOffsets(cfg: AdminConfig): EffectiveOffsets;