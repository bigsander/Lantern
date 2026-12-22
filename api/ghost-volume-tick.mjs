const CONFIG_KEY = 'lantern:admin:config:v1';

async function redisCmd(command) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('Missing Upstash Redis env vars');

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });

  if (!res.ok) throw new Error(`Redis error ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.result;
}

const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

function pickRealisticAmount() {
  const r = Math.random();
  if (r < 0.65) return randInt(15, 85);
  if (r < 0.90) return randInt(90, 220);
  return randInt(230, 480);
}

function randomBase58(len = 44) {
  const chars = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const expectedSecret = process.env.CRON_SECRET || process.env.ADMIN_SECRET;
  const authHeader = req.headers.authorization || '';
  const querySecret = req.query?.secret || '';
  const provided = authHeader.replace(/^Bearer\s+/i, '') || querySecret;

  if (!expectedSecret || provided !== expectedSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const raw = await redisCmd(['GET', CONFIG_KEY]);
    if (!raw) return res.status(404).json({ error: 'Admin config not found in Redis' });

    const config = typeof raw === 'string' ? JSON.parse(raw) : raw;

    if (config.ghostBotEnabled === false) {
      return res.status(200).json({ ok: true, skipped: 'Bot disabled in config' });
    }

    // 35 % moznosti pavze, da casovni razmiki delujejo naravno (razen ob ?force=1)
    if (Math.random() < 0.35 && req.query?.force !== '1') {
      return res.status(200).json({ ok: true, skipped: 'Random jitter pause' });
    }

    const markets = Array.isArray(config.ghostMarkets) ? config.ghostMarkets : [];
    const active = markets.filter(
      (m) => m.visible !== false && (m.status === 'Funding' || m.status === 'Trading')
    );

    if (active.length === 0) {
      return res.status(200).json({ ok: true, skipped: 'No active ghost markets' });
    }

    const market = active[randInt(0, active.length - 1)];
    const amount = pickRealisticAmount();

    market.volume24h = Number(market.volume24h || 0) + amount;
    if ('volume24hOffset' in config) {
      config.volume24hOffset = Number(config.volume24hOffset || 0) + amount;
    }

    if (market.status === 'Funding') {
      const currentTvl = Number(market.tvl ?? market.funded ?? 0);
      const target = Number(market.target || 0);
      if (target > 0 && currentTvl < target) {
        const tvlBump = Math.min(Math.round(amount * 0.4), target - currentTvl);
        if ('tvl' in market) market.tvl = currentTvl + tvlBump;
        else market.funded = currentTvl + tvlBump;
        if ('inVaultsOffset' in config) {
          config.inVaultsOffset = Number(config.inVaultsOffset || 0) + tvlBump;
        }
      }
    }

    if (typeof market.yesPct === 'number') {
      const drift = randInt(-2, 2);
      market.yesPct = Math.max(15, Math.min(85, market.yesPct + drift));
    }

    if (Array.isArray(config.ghostDeposits)) {
      config.ghostDeposits.unshift({
        id: `bot_${Date.now()}`,
        marketId: market.id || market.slug,
        amount,
        asset: market.asset || 'USDC',
        wallet: randomBase58(44),
        tx: `sim_${randomBase58(16)}`,
        timestamp: new Date().toISOString(),
        simulated: true,
      });
      config.ghostDeposits = config.ghostDeposits.slice(0, 50);
    }

    await redisCmd(['SET', CONFIG_KEY, JSON.stringify(config)]);

    return res.status(200).json({
      ok: true,
      marketId: market.id || market.slug,
      addedVolume: amount,
      newVolume24h: market.volume24h,
      newYesPct: market.yesPct,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}