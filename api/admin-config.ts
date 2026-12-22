import crypto from 'node:crypto';
import {
  getAdminConfig,
  getEffectiveOffsets,
  getGhostDeposits,
  saveAdminConfig,
  type AdminConfig,
} from '../server/adminStore.mjs';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

function isAuthorized(request: Request): boolean {
  const secret = (process.env.ADMIN_SECRET ?? '').trim();
  if (!secret) return false;
  const auth = request.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.slice(7).trim();
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function GET(request: Request): Promise<Response> {
  const cfg = await getAdminConfig();
  const url = new URL(request.url);

  if (url.searchParams.get('view') === 'admin') {
    if (!isAuthorized(request)) return json(401, { error: 'Unauthorized' });
    const deposits = await getGhostDeposits(200);
    return json(200, { config: cfg, effective: getEffectiveOffsets(cfg), deposits });
  }

  const effective = getEffectiveOffsets(cfg);
  return json(200, {
    ...effective,
    treasuryWallet: cfg.treasuryWallet,
    onChainOverrides: cfg.onChainOverrides,
    ghostMarkets: cfg.ghostMarkets.filter((m) => m.visible),
    ghostLeaderboard: Array.isArray((cfg as any).ghostLeaderboard) ? (cfg as any).ghostLeaderboard : [],
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!isAuthorized(request)) return json(401, { error: 'Unauthorized' });

  let body: Partial<AdminConfig>;
  try {
    body = (await request.json()) as Partial<AdminConfig>;
  } catch {
    return json(400, { error: 'Invalid JSON' });
  }

  const current = await getAdminConfig();
  const updated: AdminConfig = {
    ...current,
    ...body,
    presaleBaseSol: Number(body.presaleBaseSol ?? current.presaleBaseSol) || 0,
    inVaultsOffsetUsdc: Number(body.inVaultsOffsetUsdc ?? current.inVaultsOffsetUsdc) || 0,
    volume24hOffsetUsdc: Number(body.volume24hOffsetUsdc ?? current.volume24hOffsetUsdc) || 0,
    autoGrowthEnabled: Boolean(body.autoGrowthEnabled ?? current.autoGrowthEnabled),
    autoGrowthStartTs: Number(body.autoGrowthStartTs ?? current.autoGrowthStartTs) || Date.now(),
    autoGrowthSolPerHour: Number(body.autoGrowthSolPerHour ?? current.autoGrowthSolPerHour) || 0,
    autoGrowthUsdcPerHour: Number(body.autoGrowthUsdcPerHour ?? current.autoGrowthUsdcPerHour) || 0,
    treasuryWallet: String(body.treasuryWallet ?? current.treasuryWallet).trim(),
    onChainOverrides: body.onChainOverrides ?? current.onChainOverrides,
    ghostMarkets: Array.isArray(body.ghostMarkets) ? body.ghostMarkets : current.ghostMarkets,
    ghostLeaderboard: Array.isArray((body as any).ghostLeaderboard) ? (body as any).ghostLeaderboard : ((current as any).ghostLeaderboard ?? []),
  } as AdminConfig;

  await saveAdminConfig(updated);
  return json(200, { ok: true, config: updated, effective: getEffectiveOffsets(updated) });
}