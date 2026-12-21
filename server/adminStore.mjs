const CONFIG_KEY = 'lantern:admin:config:v1';
const DEPOSITS_KEY = 'lantern:ghost:deposits:v1';

export const DEFAULT_CONFIG = {
  presaleBaseSol: 0,
  inVaultsOffsetUsdc: 0,
  volume24hOffsetUsdc: 0,
  autoGrowthEnabled: false,
  autoGrowthStartTs: 0,
  autoGrowthSolPerHour: 0.35,
  autoGrowthUsdcPerHour: 45,
  treasuryWallet: process.env.VITE_GHOST_TREASURY_WALLET ?? '',
  onChainOverrides: {},
  ghostMarkets: [],
};

function getRedisCreds() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

async function redisCmd(command) {
  const creds = getRedisCreds();
  if (!creds) return null;

  const res = await fetch(creds.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creds.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });

  if (!res.ok) {
    throw new Error(`Redis error ${res.status}: ${await res.text()}`);
  }
  const data = await res.json();
  return data.result;
}

export async function getAdminConfig() {
  try {
    const raw = await redisCmd(['GET', CONFIG_KEY]);
    if (!raw) {
      return {
        ...DEFAULT_CONFIG,
        treasuryWallet: process.env.VITE_GHOST_TREASURY_WALLET ?? '',
      };
    }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      treasuryWallet: parsed.treasuryWallet || process.env.VITE_GHOST_TREASURY_WALLET || '',
      onChainOverrides: parsed.onChainOverrides ?? {},
      ghostMarkets: Array.isArray(parsed.ghostMarkets) ? parsed.ghostMarkets : [],
    };
  } catch {
    return {
      ...DEFAULT_CONFIG,
      treasuryWallet: process.env.VITE_GHOST_TREASURY_WALLET ?? '',
    };
  }
}

export async function saveAdminConfig(next) {
  await redisCmd(['SET', CONFIG_KEY, JSON.stringify(next)]);
}

export async function getGhostDeposits(limit = 200) {
  try {
    const items = await redisCmd(['LRANGE', DEPOSITS_KEY, 0, limit - 1]);
    if (!Array.isArray(items)) return [];
    const out = [];
    for (const s of items) {
      try {
        out.push(typeof s === 'string' ? JSON.parse(s) : s);
      } catch {
        // skip malformed entry
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function addGhostDeposit(record) {
  const existing = await getGhostDeposits(500);
  if (existing.some((d) => d.signature === record.signature)) return false;
  await redisCmd(['LPUSH', DEPOSITS_KEY, JSON.stringify(record)]);
  return true;
}

export function getEffectiveOffsets(cfg) {
  if (!cfg.autoGrowthEnabled || !cfg.autoGrowthStartTs) {
    return {
      presaleBaseSol: Number(cfg.presaleBaseSol) || 0,
      inVaultsOffsetUsdc: Number(cfg.inVaultsOffsetUsdc) || 0,
      volume24hOffsetUsdc: Number(cfg.volume24hOffsetUsdc) || 0,
    };
  }
  const elapsedHours = Math.max(0, (Date.now() - cfg.autoGrowthStartTs) / 3_600_000);
  return {
    presaleBaseSol: Number(((Number(cfg.presaleBaseSol) || 0) + elapsedHours * (Number(cfg.autoGrowthSolPerHour) || 0)).toFixed(2)),
    inVaultsOffsetUsdc: Math.round((Number(cfg.inVaultsOffsetUsdc) || 0) + elapsedHours * (Number(cfg.autoGrowthUsdcPerHour) || 0)),
    volume24hOffsetUsdc: Math.round((Number(cfg.volume24hOffsetUsdc) || 0) + elapsedHours * (Number(cfg.autoGrowthUsdcPerHour) || 0) * 1.4),
  };
}