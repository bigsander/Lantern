/**
 * Builds the preview's sample world by running real instructions through the ledger, backdated:
 * markets are proposed, funded on the curve, graduated, traded, resolved and settled. Every number
 * on screen is therefore an output of the protocol rules, not a hand-typed figure.
 *
 * SAMPLE DATA: the questions are illustrative and every address is a random key owned by no one.
 */
import { UNIT, buy as poolBuy, type Side } from './math.ts';
import { DAY, Ledger, RESOLVER_COUNCIL } from './ledger.ts';
import { yesPrice } from './indexer.ts';

const HOUR = 3_600;
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const usdc = (n: number) => BigInt(Math.round(n * 1e6));

/** Sample wallets. The first ones match addresses used elsewhere in the preview. */
function makeActors(n: number): string[] {
  const fixed = [
    '5nZSm7RjmXnJJVD6iM1abmDWRFFeq4XoM557DAiMDmpe', 'DbRsqSM4M86aGdrjjk1XEmLEMNfg6zj3E8NFQNSbNE8q',
    'GddAZKtSVrNx22YsoQyCrv5jrT1D7mtFTyezP5zqWqWz', '2Yo9gRmLrojhiiyX42pPpqHqmeAhpSPmHwjLbNLYQ4ZR',
    'G5ZLBuQzD8cnrn7odCRpkp6EQLqKcXuMz8RahwmUvsR8', 'DPehhH1kzxpdoV9RnW3QCkf43dbNrC9eQPpjusAGFsXR',
    '3Re65CgzEpyACahGegLkd3rdy6kbZqBEqJvqwkby853S', '7CLMaphVcB49vp9VPbjy91wiMWMwEDSD5Kdiq69U8xTf',
    'EtnbpTW94YoysvEjmQnNXiZxPgPVvg66tnAcFJ6fxHQW', 'J3h9GCAvagSemZiYnCTvdtJNAFQ66SXRUVuKR1FU6X9R',
  ];
  const r = rng(99);
  while (fixed.length < n) fixed.push(Array.from({ length: 44 }, () => B58[Math.floor(r() * 58)]).join(''));
  return fixed;
}

type Kind = 'trading' | 'funding' | 'awaiting' | 'challengeable' | 'settled' | 'cancelled';

interface Spec {
  slug: string;
  q: string;
  cat: string;
  kind: Kind;
  start: number; // proposer's starting Yes price
  end: number; // Yes price at "now" (or at close)
  target: number;
  createdAgo: number; // days
  closesIn: number; // days from now (negative = already closed)
  fundFrac?: number; // funding markets: share of target raised so far
  source: string;
  rules: string;
}

const SPECS: Spec[] = [
  {
    slug: 'sol-300-mar27', q: 'Will SOL close above $300 on 31 March 2027?', cat: 'Crypto', kind: 'trading', start: 0.35, end: 0.42,
    target: 20_000, createdAgo: 34, closesIn: 109, source: 'https://www.coingecko.com/en/coins/solana',
    rules: 'Resolves Yes if the SOL/USD daily close on CoinGecko for 31 March 2027 (00:00 UTC snapshot) is above $300.00. Otherwise No.',
  },
  {
    slug: 'firedancer-20', q: 'Will Firedancer validators hold more than 20% of stake by 30 June 2027?', cat: 'Solana', kind: 'trading', start: 0.4, end: 0.31,
    target: 15_000, createdAgo: 31, closesIn: 200, source: 'https://solanabeach.io/validators',
    rules: 'Resolves Yes if a public stake dashboard shows validators running Firedancer with more than 20% of active stake at any time before 30 June 2027, 23:59 UTC.',
  },
  {
    slug: 'ucl-final-et', q: 'Will the 2027 Champions League final go to extra time?', cat: 'Sports', kind: 'trading', start: 0.25, end: 0.22,
    target: 10_000, createdAgo: 29, closesIn: 168, source: 'https://www.uefa.com/uefachampionsleague/',
    rules: 'Resolves Yes if the 2027 UEFA Champions League final is level after 90 minutes plus stoppage time. Penalty shoot-outs count as extra time having been played.',
  },
  {
    slug: 'arc-agi-90', q: 'Will a publicly available AI model score 90% or more on ARC-AGI-2 before 2028?', cat: 'Tech', kind: 'trading', start: 0.2, end: 0.18,
    target: 12_000, createdAgo: 27, closesIn: 384, source: 'https://arcprize.org/leaderboard',
    rules: 'Resolves Yes if the official ARC Prize leaderboard lists a publicly available model at 90% or higher on ARC-AGI-2 before 1 January 2028, 00:00 UTC.',
  },
  {
    slug: 'oscars-short', q: 'Will the 2027 Best Picture winner run under two hours?', cat: 'Culture', kind: 'trading', start: 0.3, end: 0.37,
    target: 6_000, createdAgo: 24, closesIn: 92, source: 'https://www.oscars.org/',
    rules: 'Resolves Yes if the film that wins Best Picture at the 2027 Academy Awards has an official runtime under 120 minutes.',
  },
  {
    slug: 'eurovision-english', q: 'Will the 2027 Eurovision winner sing mostly in English?', cat: 'Culture', kind: 'funding', start: 0.55, end: 0.55,
    target: 10_000, createdAgo: 5, closesIn: 160, fundFrac: 0.62, source: 'https://eurovision.tv/',
    rules: 'Resolves Yes if more than half of the winning song’s lyrics at the 2027 Eurovision Song Contest final are in English.',
  },
  {
    slug: 'btc-150k-q1', q: 'Will BTC trade above $150,000 at any point in Q1 2027?', cat: 'Crypto', kind: 'funding', start: 0.24, end: 0.24,
    target: 8_000, createdAgo: 4, closesIn: 109, fundFrac: 0.42, source: 'https://www.coingecko.com/en/coins/bitcoin',
    rules: 'Resolves Yes if BTC/USD on CoinGecko prints above $150,000 at any time between 1 January and 31 March 2027, 23:59 UTC.',
  },
  {
    slug: 'sol-100m-tx', q: 'Will Solana process 100M non-vote transactions in one day during 2027?', cat: 'Solana', kind: 'funding', start: 0.4, end: 0.4,
    target: 5_000, createdAgo: 2, closesIn: 384, fundFrac: 0.23, source: 'https://solscan.io/analytics',
    rules: 'Resolves Yes if a public Solana analytics dashboard reports 100,000,000 or more non-vote transactions on any single UTC day in 2027.',
  },
  {
    slug: 'phone-10k', q: 'Will a major phone maker ship a 10,000 mAh battery as standard by the end of 2027?', cat: 'Tech', kind: 'funding', start: 0.33, end: 0.33,
    target: 6_000, createdAgo: 6, closesIn: 384, fundFrac: 0.68, source: 'https://www.gsmarena.com/',
    rules: 'Resolves Yes if a top-10 phone maker by shipments sells a phone whose standard battery is 10,000 mAh or more before 1 January 2028.',
  },
  {
    slug: 'tour-u25', q: 'Will the 2027 Tour de France winner be under 25 on the final day?', cat: 'Sports', kind: 'funding', start: 0.46, end: 0.46,
    target: 3_000, createdAgo: 1, closesIn: 228, fundFrac: 0.27, source: 'https://www.letour.fr/en/',
    rules: 'Resolves Yes if the overall winner of the 2027 Tour de France is younger than 25 on the day of the final stage.',
  },
  {
    slug: 'lantern-vault-250k', q: 'Will Lantern vaults hold more than 250,000 USDC in total by 10 December 2026?', cat: 'Lantern', kind: 'awaiting', start: 0.3, end: 0.12,
    target: 4_000, createdAgo: 26, closesIn: -2, source: 'Lantern program accounts, read on-chain',
    rules: 'Resolves Yes if the sum of all Lantern market vaults exceeds 250,000 USDC at 10 December 2026, 23:59 UTC, as read from the program accounts.',
  },
  {
    slug: 'lantern-100-backers', q: 'Will 100 different wallets back Lantern vaults by 8 December 2026?', cat: 'Lantern', kind: 'challengeable', start: 0.5, end: 0.81,
    target: 3_000, createdAgo: 25, closesIn: -3, source: 'Lantern program accounts, read on-chain',
    rules: 'Resolves Yes if 100 or more distinct wallets have funded at least one Lantern vault by 8 December 2026, 23:59 UTC, as read from LP position accounts.',
  },
  {
    slug: 'lantern-1000-proposals', q: 'Will Lantern reach 1,000 market proposals by 1 December 2026?', cat: 'Lantern', kind: 'settled', start: 0.15, end: 0.04,
    target: 3_000, createdAgo: 31, closesIn: -11, source: 'Lantern program accounts, read on-chain',
    rules: 'Resolves Yes if the Lantern program has recorded 1,000 or more market proposals by 1 December 2026, 23:59 UTC.',
  },
  {
    slug: 'lantern-100k-vault', q: 'Will one Lantern vault reach 100,000 USDC before 2027?', cat: 'Lantern', kind: 'cancelled', start: 0.3, end: 0.3,
    target: 100_000, createdAgo: 20, closesIn: 40, fundFrac: 0.18, source: 'Lantern program accounts, read on-chain',
    rules: 'Resolves Yes if any single Lantern market vault holds 100,000 USDC or more before 1 January 2027, 00:00 UTC.',
  },
];

/** Bisect the USDC amount that moves the price to `target` (pure math, nothing executed). */
function amountToReach(l: Ledger, id: number, target: number): { side: Side; amount: bigint } | null {
  const m = l.market(id);
  const p = yesPrice(m);
  if (Math.abs(p - target) < 0.004) return null;
  const side: Side = target > p ? 'yes' : 'no';
  let lo = 0n;
  let hi = m.target * 4n;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2n;
    if (mid === 0n) break;
    let np: number;
    try {
      const r = poolBuy({ yes: m.yesReserve, no: m.noReserve }, side, mid, m.feeBps);
      np = Number(r.pool.no) / Number(r.pool.yes + r.pool.no);
    } catch {
      lo = mid;
      continue;
    }
    if (side === 'yes' ? np < target : np > target) lo = mid;
    else hi = mid;
  }
  return lo > UNIT ? { side, amount: lo } : null;
}

export interface SeedOptions {
  now: number;
  demo: string;
  demoUsdc: number;
}

export function seedLedger(l: Ledger, { now, demo, demoUsdc }: SeedOptions): Ledger {
  const r = rng(7);
  l.skipSnapshots = true;
  const actors = makeActors(36);
  for (const a of [...actors, RESOLVER_COUNCIL, demo]) l.data.usdc[a] = usdc(500_000);
  const pick = () => actors[Math.floor(r() * actors.length)];
  const at = (ts: number) => (l.fixedNow = Math.floor(ts));

  for (const [i, s] of SPECS.entries()) {
    const created = now - s.createdAgo * DAY + Math.floor(r() * 6 * HOUR);
    const closeTs = now + s.closesIn * DAY;
    const isDemoMarket = s.slug === 'btc-150k-q1' || s.slug === 'lantern-vault-250k';
    const proposer = isDemoMarket ? demo : actors[i % 5];
    const resolver = s.slug === 'lantern-vault-250k' ? demo : RESOLVER_COUNCIL;
    const fundingWindow = s.kind === 'funding' ? Math.min(14, s.createdAgo + 4 + (i % 5)) : s.kind === 'cancelled' ? 14 : Math.min(9, s.createdAgo - Math.max(0, -s.closesIn) - 2);
    at(created);
    const { id } = l.proposeMarket(proposer, {
      question: s.q, rules: s.rules, source: s.source, category: s.cat, resolver, slug: s.slug,
      fundingDeadline: created + fundingWindow * DAY, closeTs, target: usdc(s.target), yesPriceBps: BigInt(Math.round(s.start * 10_000)),
    });
    const m = l.market(id);

    // ── Funding: backers arrive over hours to days; amounts grow as the vault fills.
    let t = created;
    const stopAt = s.fundFrac != null ? usdc(s.target * s.fundFrac) : m.target;
    const demoFund = s.slug === 'eurovision-english' ? 400 : s.slug === 'firedancer-20' ? 750 : s.slug === 'lantern-100k-vault' ? 300 : 0;
    let demoFunded = demoFund === 0;
    while (m.state === 'funding' && m.raised < stopAt) {
      t += (0.5 + r() * (s.kind === 'funding' ? 3 : 4)) * HOUR;
      at(Math.min(t, now - 60));
      let amount = usdc(s.target * (0.01 + r() * 0.06));
      let who = pick();
      if (!demoFunded && m.raised > stopAt / 3n) {
        who = demo;
        amount = usdc(demoFund);
        demoFunded = true;
      }
      if (s.fundFrac != null && m.raised + amount >= stopAt) amount = stopAt - m.raised;
      if (amount < UNIT) break;
      l.fund(id, who, amount, 0n);
    }
    if (s.kind === 'funding') continue;
    if (s.kind === 'cancelled') {
      at(m.fundingDeadline + 3 * HOUR);
      l.cancelUnfunded(id, pick());
      continue;
    }

    // ── Trading: traders push the price toward a drifting belief that ends at s.end.
    const tradeEnd = Math.min(closeTs, now) - 30 * 60;
    let belief = s.start;
    const demoBuy: Record<string, [Side, number, number]> = {
      'sol-300-mar27': ['yes', 40, 0.25], 'ucl-final-et': ['no', 45, 0.4], 'lantern-1000-proposals': ['no', 36, 0.5],
    };
    let demoDone = !demoBuy[s.slug];
    while (true) {
      t += (1 + r() * 6) * HOUR;
      if (t >= tradeEnd) break;
      at(t);
      const progress = (t - created) / (tradeEnd - created);
      belief += (s.end - belief) * (0.05 + progress * 0.1) + (r() - 0.5) * 0.04;
      belief = Math.min(0.96, Math.max(0.04, belief));
      if (!demoDone && progress >= demoBuy[s.slug][2]) {
        const [side, amt] = demoBuy[s.slug];
        l.buy(id, demo, side, usdc(amt), 0n);
        demoDone = true;
        continue;
      }
      const who = pick();
      const held = l.shares(id, who);
      if (r() < 0.12 && (held.yes > UNIT || held.no > UNIT)) {
        const side: Side = held.yes > held.no ? 'yes' : 'no';
        l.sell(id, who, side, held[side] / 2n, 0n);
        continue;
      }
      if (r() < 0.04) {
        l.mintPair(id, who, usdc(20 + r() * 200));
        continue;
      }
      const move = amountToReach(l, id, belief);
      const side: Side = move?.side ?? (r() < 0.5 ? 'yes' : 'no');
      const depth = s.target;
      const want = move ? Math.min(Number(move.amount) / 1e6, depth * 0.12) * (0.3 + r() * 0.6) : 5 + r() * 40;
      l.buy(id, who, side, usdc(Math.max(5, want)), 0n);
    }
    // Land on the intended price.
    at(tradeEnd);
    const last = amountToReach(l, id, s.end);
    if (last) l.buy(id, pick(), last.side, last.amount, 0n);

    // ── Resolution paths.
    if (s.kind === 'challengeable') {
      at(now - 20 * HOUR);
      l.proposeResolution(id, RESOLVER_COUNCIL, 'yes');
    } else if (s.kind === 'settled') {
      at(closeTs + 6 * HOUR);
      l.proposeResolution(id, RESOLVER_COUNCIL, 'no');
      at(closeTs + 6 * HOUR + 2 * DAY + 60);
      l.finalize(id, pick());
      for (const a of actors) {
        const sh = l.shares(id, a);
        if ((sh.yes > 0n || sh.no > 0n) && r() < 0.6) l.redeem(id, a);
      }
    }
  }

  l.fixedNow = null;
  l.skipSnapshots = false;
  l.data.events.sort((a, b) => a.ts - b.ts);
  l.data.usdc[demo] = usdc(demoUsdc);
  l.data.granted[demo] = true;
  l.data.seededAt = now;
  return l;
}

/** Wallets the live-activity simulator trades from. */
export const BOTS = makeActors(36);
