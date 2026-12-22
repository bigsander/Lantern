const REF_KEY = 'lantern:referrals:v1';
const SOL_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const FEE_SHARE_PCT = 20;
const MIN_CLAIM_USDC = 100;
const MIN_QUALIFIED_REFERRALS = 5;
const MIN_PRESALE_SOL = 0.1;
const MIN_REFEREE_VOLUME_USDC = 50;

const DEFAULT_GHOST_REFERRERS = [
  { address: '7xKp9vR4mN2qT8wB5cF6hJ3yD1sL9aE4uG7zM2nP8kV3', invited: 34, qualifiedReferrals: 19, volume: 18420.5, earnedUsdc: 368.41, points: 21450, simulated: true },
  { address: '4mW8eQ2nX6tY9rC3vB7kH5jP1dS4fA8gZ2uL6pN9xR5m', invited: 27, qualifiedReferrals: 14, volume: 13850.0, earnedUsdc: 277.0, points: 16200, simulated: true },
  { address: '9bT3jN7kP5wM2vX8qR4cL6hD1fY9sG3eU7aZ5nK2mW8p', invited: 21, qualifiedReferrals: 11, volume: 9640.25, earnedUsdc: 192.81, points: 11850, simulated: true },
  { address: '6dF2hK9mP4xQ7wL3nB8vR5tC1yJ6sE9uA2gZ4pM7kX3v', invited: 18, qualifiedReferrals: 9, volume: 7910.0, earnedUsdc: 158.2, points: 9400, simulated: true },
  { address: '3nV7pR2kM9wT5xL8qC4bH6jF1dY3sG7eU9aZ2nK5mW4c', invited: 15, qualifiedReferrals: 8, volume: 6125.4, earnedUsdc: 122.51, points: 7650, simulated: true },
  { address: '8qC5mN3vX9kP2wT7rB4hL6jD1fS8gE3uA5yZ9pM2kV7n', invited: 12, qualifiedReferrals: 6, volume: 4890.8, earnedUsdc: 97.82, points: 5900, simulated: true },
  { address: '5tY9rL4nX2kM8wP6qC3vH7jF1dS5gA9eU2bZ6pN4mR8x', invited: 9, qualifiedReferrals: 5, volume: 3740.0, earnedUsdc: 74.8, points: 4350, simulated: true },
  { address: '2pM6wT8kR4nX9vC3qL7hB5jD1fY2sE6uG8aZ4mK9nW3q', invited: 7, qualifiedReferrals: 4, volume: 2915.5, earnedUsdc: 58.31, points: 3400, simulated: true },
  { address: 'A4fK8mP2wN6xT9vR3qL7cH5jD1eS4gB8uY2zM6pV9kX5', invited: 6, qualifiedReferrals: 3, volume: 2180.0, earnedUsdc: 43.6, points: 2650, simulated: true },
  { address: 'C7hM3pR9wK5xN2vT8qL4bF6jD1sY7gE3uA9zP5mW2kV6', invited: 5, qualifiedReferrals: 2, volume: 1640.0, earnedUsdc: 32.8, points: 1950, simulated: true },
];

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

async function loadStore() {
  const raw = await redisCmd(['GET', REF_KEY]);
  if (!raw) {
    const initial = {
      referrers: {},
      referredBy: {},
      ghostReferrers: DEFAULT_GHOST_REFERRERS,
    };
    await redisCmd(['SET', REF_KEY, JSON.stringify(initial)]);
    return initial;
  }
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return {
    referrers: parsed.referrers || {},
    referredBy: parsed.referredBy || {},
    ghostReferrers: Array.isArray(parsed.ghostReferrers) && parsed.ghostReferrers.length > 0
      ? parsed.ghostReferrers
      : DEFAULT_GHOST_REFERRERS,
  };
}

function emptyEntry(address) {
  return {
    address,
    invited: 0,
    qualifiedReferrals: 0,
    volume: 0,
    earnedUsdc: 0,
    points: 0,
    claimStatus: null,
    claimRequestedAt: null,
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  try {
    if (req.method === 'GET') {
      const store = await loadStore();
      const wallet = String(req.query?.wallet || '').trim();
      const me = SOL_ADDR.test(wallet)
        ? { ...emptyEntry(wallet), ...(store.referrers[wallet] || {}), address: wallet }
        : null;

      const realList = Object.entries(store.referrers)
        .map(([addr, data]) => ({ ...emptyEntry(addr), ...data, address: addr }))
        .filter((r) => r.invited > 0 || r.volume > 0);

      const realSet = new Set(realList.map((r) => r.address));
      const ghosts = store.ghostReferrers.filter((g) => !realSet.has(g.address));

      const topReferrers = [...realList, ...ghosts]
        .sort((a, b) => b.earnedUsdc - a.earnedUsdc || b.invited - a.invited)
        .slice(0, 20)
        .map((r, i) => ({
          rank: i + 1,
          address: r.address,
          invited: Number(r.invited || 0),
          qualifiedReferrals: Number(r.qualifiedReferrals ?? r.activeTraders ?? 0),
          volume: Number(r.volume || 0),
          earnedUsdc: Number(r.earnedUsdc || 0),
          points: Number(r.points || 0),
        }));

      return res.status(200).json({
        ok: true,
        config: {
          feeSharePct: FEE_SHARE_PCT,
          minClaimUsdc: MIN_CLAIM_USDC,
          minQualifiedReferrals: MIN_QUALIFIED_REFERRALS,
          minPresaleSol: MIN_PRESALE_SOL,
          minRefereeVolumeUsdc: MIN_REFEREE_VOLUME_USDC,
        },
        me,
        topReferrers,
      });
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const action = String(body.action || '').trim();
      const store = await loadStore();

      if (action === 'track') {
        const referrer = String(body.referrer || '').trim();
        const referee = String(body.referee || '').trim();

        if (!SOL_ADDR.test(referrer) || !SOL_ADDR.test(referee)) {
          return res.status(400).json({ error: 'Invalid Solana wallet address' });
        }
        if (referrer === referee) {
          return res.status(200).json({ ok: true, skipped: 'Self-referral ignored' });
        }
        if (store.referredBy[referee]) {
          return res.status(200).json({ ok: true, skipped: 'Wallet already attributed' });
        }

        store.referredBy[referee] = referrer;
        const cur = store.referrers[referrer] || emptyEntry(referrer);
        cur.invited = Number(cur.invited || 0) + 1;
        cur.points = Number(cur.points || 0) + 250;
        store.referrers[referrer] = cur;

        await redisCmd(['SET', REF_KEY, JSON.stringify(store)]);
        return res.status(200).json({ ok: true, attributed: true, referrer });
      }

      if (action === 'claim') {
        const wallet = String(body.wallet || '').trim();
        if (!SOL_ADDR.test(wallet)) {
          return res.status(400).json({ error: 'Invalid wallet address' });
        }

        const cur = store.referrers[wallet] || emptyEntry(wallet);
        if (cur.claimStatus === 'pending_review') {
          return res.status(200).json({
            ok: true,
            status: 'pending_review',
            message: 'Your payout request is already under Anti-Sybil verification (up to 14 days).',
          });
        }

        const qualified = Number(cur.qualifiedReferrals ?? cur.activeTraders ?? 0);
        if (Number(cur.earnedUsdc || 0) < MIN_CLAIM_USDC || qualified < MIN_QUALIFIED_REFERRALS) {
          return res.status(400).json({
            error: `Requires at least $${MIN_CLAIM_USDC} USDC earned and ${MIN_QUALIFIED_REFERRALS} qualified referrals (each with >= ${MIN_PRESALE_SOL} SOL presale buy and >= $${MIN_REFEREE_VOLUME_USDC} USDC volume).`,
          });
        }

        cur.claimStatus = 'pending_review';
        cur.claimRequestedAt = Date.now();
        store.referrers[wallet] = cur;

        await redisCmd(['SET', REF_KEY, JSON.stringify(store)]);
        return res.status(200).json({
          ok: true,
          status: 'pending_review',
          message: 'Claim submitted. Under Anti-Sybil verification (up to 14 days).',
        });
      }

      return res.status(400).json({ error: 'Unknown action' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}