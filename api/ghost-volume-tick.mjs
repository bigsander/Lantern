import { sendTelegramAlert, formatAlert } from './_telegram.mjs';

const CONFIG_KEY = 'lantern:admin:config:v1';
const REF_KEY = 'lantern:referrals:v1';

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

async function bumpGhostReferrer(preferredAddress, amount, isForced) {
  if (!isForced && Math.random() >= 0.45) {
    return { skipped: 'Random referral throttle' };
  }

  const rawRef = await redisCmd(['GET', REF_KEY]);
  if (!rawRef) {
    return { skipped: 'Referrals store not initialized yet (open /api/referrals once)' };
  }

  const refStore = typeof rawRef === 'string' ? JSON.parse(rawRef) : rawRef;
  const list = Array.isArray(refStore.ghostReferrers) ? refStore.ghostReferrers : [];
  if (list.length === 0) {
    return { skipped: 'No ghost referrers in Redis' };
  }

  let target = preferredAddress
    ? list.find((r) => r.address === preferredAddress)
    : null;
  if (!target) {
    target = list[randInt(0, list.length - 1)];
  }

  const earnedBump = Math.round(amount * 0.02 * 100) / 100;
  target.volume = Math.round((Number(target.volume || 0) + amount) * 100) / 100;
  target.earnedUsdc = Math.round((Number(target.earnedUsdc || 0) + earnedBump) * 100) / 100;
  target.points = Number(target.points || 0) + Math.round(amount * 1.1);

  let invitedBump = 0;
  let qualifiedBump = 0;

  if (Math.random() < 0.2) {
    target.invited = Number(target.invited || 0) + 1;
    target.points += 250;
    invitedBump = 1;
  }

  const currentQualified = Number(target.qualifiedReferrals ?? target.activeTraders ?? 0);
  if (Math.random() < 0.12 && currentQualified < Number(target.invited || 0)) {
    target.qualifiedReferrals = currentQualified + 1;
    qualifiedBump = 1;
  } else if (target.qualifiedReferrals == null) {
    target.qualifiedReferrals = currentQualified;
  }

  await redisCmd(['SET', REF_KEY, JSON.stringify(refStore)]);

  return {
    address: target.address,
    addedVolume: amount,
    addedEarnedUsdc: earnedBump,
    invitedBump,
    qualifiedBump,
  };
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
      return res.status(200).json({ ok: true, version: 'v3', skipped: 'Bot disabled in config' });
    }

    if (Math.random() < 0.35 && !isForced) {
      return res.status(200).json({ ok: true, version: 'v3', skipped: 'Random jitter pause' });
    }

    const markets = Array.isArray(config.ghostMarkets) ? config.ghostMarkets : [];
    const active = markets.filter((m) => {
      const st = String(m.status || '').toLowerCase();
      return m.visible !== false && (st === 'funding' || st === 'trading');
    });

    if (active.length === 0) {
      return res.status(200).json({ ok: true, version: 'v3', skipped: 'No active ghost markets' });
    }

    const market = active[randInt(0, active.length - 1)];
    const amount = pickRealisticAmount();

    const lb = Array.isArray(config.ghostLeaderboard) ? config.ghostLeaderboard : [];
    const leader = lb.length > 0 && Math.random() < 0.85 ? lb[randInt(0, lb.length - 1)] : null;
    const wallet = leader?.address || randomBase58(44);

    const nextVol = Number(market.baseVolume24h || 0) + amount;
    market.baseVolume24h = nextVol;
    config.volume24hOffsetUsdc = Number(config.volume24hOffsetUsdc || 0) + amount;

    const st = String(market.status || '').toLowerCase();
    const target = Number(market.targetAmount || 0);
    let currentFunded = Number(market.baseFundedAmount || 0);

    if (st === 'funding' && target > 0 && currentFunded < target) {
      const tvlBump = Math.min(Math.round(amount * 0.4), target - currentFunded);
      currentFunded += tvlBump;
      market.baseFundedAmount = currentFunded;
      config.inVaultsOffsetUsdc = Number(config.inVaultsOffsetUsdc || 0) + tvlBump;
    }

    if (typeof market.yesOdds === 'number') {
      market.yesOdds = Math.max(15, Math.min(85, market.yesOdds + randInt(-2, 2)));
    }

    if (leader) {
      leader.volume = Math.round((Number(leader.volume || 0) + amount) * 100) / 100;
      leader.trades = Number(leader.trades || 0) + 1;
      if (st === 'funding') {
        leader.funded = Math.round((Number(leader.funded || 0) + Math.round(amount * 0.4)) * 100) / 100;
      }
      const pnlDelta = Math.round((Math.random() - 0.38) * amount * 0.25 * 100) / 100;
      leader.unrealized = Math.round((Number(leader.unrealized || 0) + pnlDelta) * 100) / 100;
    }

    await redisCmd(['SET', CONFIG_KEY, JSON.stringify(config)]);

    const referralBump = await bumpGhostReferrer(leader?.address, amount, isForced).catch((err) => ({
      error: err.message,
    }));
let telegram = { skipped: 'Random TG throttle' };
    if (isForced || Math.random() < 0.4) {
      const progressPct = target > 0 ? Math.min(100, Math.round((currentFunded / target) * 100)) : null;
      telegram = await sendTelegramAlert(
        formatAlert('funding', {
          marketTitle: market.title || market.id,
          amount,
          asset: market.asset || 'USDC',
          progressPct,
          wallet,
        })
      ).catch((err) => ({ ok: false, error: err.message }));
    }

    return res.status(200).json({
      ok: true,
      version: 'v3',
      marketId: market.id,
      title: market.title,
      addedVolume: amount,
      newVolume24h: nextVol,
      newYesOdds: market.yesOdds,
      referralBump,
      telegram,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}