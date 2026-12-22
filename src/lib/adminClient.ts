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

export interface GhostLeaderEntry {
  address: string;
  volume: number;
  trades: number;
  funded: number;
  realized: number;
  unrealized: number;
  settled: number;
  won: number;
  simulated?: boolean;
}
export interface AdminConfig {
  ghostBotEnabled?: boolean;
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
  ghostLeaderboard?: GhostLeaderEntry[];
}

export interface EffectiveOffsets {
  presaleBaseSol: number;
  inVaultsOffsetUsdc: number;
  volume24hOffsetUsdc: number;
}

export interface PublicAdminConfig extends EffectiveOffsets {
  treasuryWallet: string;
  onChainOverrides: Record<string, OnChainOverride>;
  ghostMarkets: GhostMarket[];
  ghostLeaderboard?: GhostLeaderEntry[];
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

export interface AdminStateResponse {
  config: AdminConfig;
  effective: EffectiveOffsets;
  deposits: GhostDepositRecord[];
}

export interface GhostDepositsSummary {
  totalsByMarket: Record<string, number>;
  userDeposits: GhostDepositRecord[];
}

let cachedPublic: { at: number; promise: Promise<PublicAdminConfig | null> } | null = null;

export function invalidateAdminCache(): void {
  cachedPublic = null;
}

export function fetchPublicAdminConfig(): Promise<PublicAdminConfig | null> {
  if (!cachedPublic || Date.now() - cachedPublic.at > 15_000) {
    const promise = fetch('/api/admin-config', { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<PublicAdminConfig>) : null))
      .catch(() => null);
    cachedPublic = { at: Date.now(), promise };
  }
  return cachedPublic.promise;
}

export async function fetchAdminState(secret: string): Promise<AdminStateResponse> {
  const res = await fetch('/api/admin-config?view=admin', {
    headers: { Authorization: `Bearer ${secret}` },
    cache: 'no-store',
  });
  if (res.status === 401) throw new Error('Napačno geslo (ADMIN_SECRET).');
  if (!res.ok) throw new Error(`Napaka strežnika (${res.status}).`);
  return (await res.json()) as AdminStateResponse;
}

export async function saveAdminState(
  secret: string,
  config: AdminConfig
): Promise<{ ok: boolean; config: AdminConfig; effective: EffectiveOffsets }> {
  const res = await fetch('/api/admin-config', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(config),
  });
  if (res.status === 401) throw new Error('Seja je potekla ali je geslo napačno.');
  if (!res.ok) throw new Error(`Shranjevanje ni uspelo (${res.status}).`);
  invalidateAdminCache();
  return (await res.json()) as { ok: boolean; config: AdminConfig; effective: EffectiveOffsets };
}

export async function fetchGhostDepositsSummary(wallet?: string): Promise<GhostDepositsSummary> {
  try {
    const query = wallet ? `?wallet=${encodeURIComponent(wallet)}` : '';
    const res = await fetch(`/api/ghost-deposit${query}`, { cache: 'no-store' });
    if (!res.ok) return { totalsByMarket: {}, userDeposits: [] };
    return (await res.json()) as GhostDepositsSummary;
  } catch {
    return { totalsByMarket: {}, userDeposits: [] };
  }
}

export async function recordGhostDeposit(payload: {
  signature: string;
  wallet: string;
  ghostId: string;
  amount: number;
  asset: 'SOL' | 'USDC';
  side?: 'yes' | 'no' | 'fund';
}): Promise<boolean> {
  const res = await fetch('/api/ghost-deposit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  invalidateAdminCache();
  return res.ok;
}