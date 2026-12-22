import { sendTelegramAlert, formatAlert } from './_telegram.mjs';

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

// Naravni zneski (večinoma manjši, občasno večji)
function pickRealisticAmount() {
  const r = Math.random();
  if (r < 0.65) return randInt(18, 88);
  if (r < 0.90) return randInt(95, 225);
  return randInt(235, 465);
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

  const isForced = req.query?.force === '1';

  try {
    const raw = await redisCmd(['GET', CONFIG_KEY]);
    if (!raw) return res.status(404).json({ error: 'Admin config not found in Redis' });

    const config = typeof raw === 'string' ? JSON.parse(raw) : raw;

    if (config.ghostBotEnabled === false) {
      return res.status(200).json({ ok: true, skipped: 'Bot disabled in config' });
    }

    // 35 % možnosti pavze za naraven ritem (razen pri ?force=1)
    if (Math.random() < 0.35 && !isForced) {
      return res.status(200).json({ ok: true, skipped: 'Random jitter pause' });
    }

    const markets = Array.isArray(config.ghostMarkets) ? config.ghostMarkets : [];
    const active = markets.filter((m) => {
      const st = String(m.status || '').toLowerCase();
      return m.visible !== false && (st === 'funding' || st === 'trading');
    });

    if (active.length === 0) {
      return res.status(200).json({ ok: true, skipped: 'No active ghost markets' });
    }

    const market = active[randInt(0, active.length - 1)];
    const amount = pickRealisticAmount();
    const wallet = randomBase58(44);

    // Posodobi 24h volumen (usklajeno z baseVolume24h)
    const prevVol = Number(market.baseVolume24h ?? market.volume24h ?? 0);
    const nextVol = prevVol + amount;
    market.baseVolume24h = nextVol;
    if ('volume24h' in market) market.volume24h = nextVol;

    if ('volume24hOffset' in config) {
      config.volume24hOffset = Number(config.volume24hOffset || 0) + amount;
    }

    // e je trg v fazi funding, počasi polni tudi TVL do targetAmount
    const st = String(market.status || '').toLowerCase();
    const target = Number(market.targetAmount ?? market.target ?? 0);
    let currentTvl = Number(market.baseFundedAmount ?? market.tvl ?? market.funded ?? 0);

    if (st === 'funding' && target > 0 && currentTvl < target) {
      const tvlBump = Math.min(Math.round(amount * 0.4), target - currentTvl);
      currentTvl += tvlBump;
      market.baseFundedAmount = currentTvl;
      if ('tvl' in market) market.tvl = currentTvl;
      if ('funded' in market) market.funded = currentTvl;

      if ('inVaultsOffset' in config) {
        config.inVaultsOffset = Number(config.inVaultsOffset || 0) + tvlBump;
      }
    }

    // Rahlo premakni kvote YES (±1 do ±2 %, med 15 in 85 %)
    let newYes = null;
    if (typeof market.yesOdds === 'number') {
      market.yesOdds = Math.max(15, Math.min(85, market.yesOdds + randInt(-2, 2)));
      newYes = market.yesOdds;
    } else if (typeof market.yesPct === 'number') {
      market.yesPct = Math.max(15, Math.min(85, market.yesPct + randInt(-2, 2)));
      newYes = market.yesPct;
    }

    // Zapiši v dnevnik ghost depozitov (če obstaja v configu)
    if (Array.isArray(config.ghostDeposits)) {
      config.ghostDeposits.unshift({
        id: `bot_${Date.now()}`,
        marketId: market.id || market.slug,
        amount,
        asset: market.asset || 'USDC',
        wallet,
        tx: `sim_${randomBase58(16)}`,
        timestamp: new Date().toISOString(),
        simulated: true,
      });
      config.ghostDeposits = config.ghostDeposits.slice(0, 50);
    }

    await redisCmd(['SET', CONFIG_KEY, JSON.stringify(config)]);

    // 40 % možnosti za Telegram obvestilo (pri ?force=1 vedno pošlje)
    let telegram = { skipped: 'Random TG throttle' };
    if (isForced || Math.random() < 0.4) {
      const progressPct = target > 0 ? Math.min(100, Math.round((currentTvl / target) * 100)) : null;
      telegram = await sendTelegramAlert(
        formatAlert('funding', {
          marketTitle: market.title || market.question || market.id,
          amount,
          asset: market.asset || 'USDC',
          progressPct,
          wallet,
        })
      ).catch((err) => ({ ok: false, error: err.message }));
    }

    return res.status(200).json({
      ok: true,
      marketId: market.id || market.slug,
      addedVolume: amount,
      newVolume24h: nextVol,
      newYesOdds: newYes,
      telegram,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}