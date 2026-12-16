import { CLUSTER_LABEL, DEPLOYMENT, DEPLOYMENT_READY, ON_CHAIN, RESOLVER_COUNCIL_ADDRESS } from '../config';
import { currentDevStates } from '../lib/devState';
import { ARBITRATOR, RESOLVER_COUNCIL, type Ledger, type MarketAcct } from '../protocol/ledger';
import { fundedSince, fundingPrice, lpPositions, positions, priceHistory, toUsdc, traderCount, volumeSince, walletStats, yesPrice } from '../protocol/indexer';
import { getLedger, ready, sampleLedger } from '../protocol/store';
import type { Category, Collateral, LeaderPeriod, LeaderRow, Market, MarketResult, OutcomeLabel, Portfolio, ResolutionStep, Stage, Stats, VaultRow } from './types';

/**
 * Data layer. Reads the ledger (a snapshot of the chain, or the preview ledger running the program's
 * rules in the browser) through the same derivations an indexer would run. The preview switch
 * (?state=loading|empty|error) is honoured here.
 */

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function simulate<T>(value: (empty: boolean) => T, ms = 300): Promise<T> {
  const s = currentDevStates();
  if (s.has('loading')) return new Promise<T>(() => {});
  if (ON_CHAIN) {
    // Only a dev server gets here before launch: a mainnet build stops until the deployment exists.
    if (!DEPLOYMENT_READY) throw new Error(`Lantern isn’t live on ${CLUSTER_LABEL} yet.`);
    // Wait for the first snapshot of the chain (later reads use the latest one).
    await ready().catch(() => {
      throw new Error(`Lantern couldn’t reach ${CLUSTER_LABEL}.`);
    });
  } else await delay(ms);
  if (s.has('error')) throw new Error('Lantern couldn’t reach the Solana network.');
  return value(s.has('empty'));
}

const iso = (ts: number) => new Date(ts * 1000).toISOString();
const outcomeLabel = (o: string): OutcomeLabel | undefined => (o === 'yes' || o === 'no' || o === 'invalid' ? o : undefined);

export function stageOf(m: MarketAcct, now: number): Stage {
  switch (m.state) {
    case 'funding':
      return 'funding';
    case 'trading':
      return now < m.closeTs ? 'trading' : 'resolving';
    case 'resolving':
    case 'disputed':
      return 'resolving';
    case 'settled':
      return 'resolved';
    case 'cancelled':
      return 'cancelled';
  }
}

function resolutionOf(m: MarketAcct, now: number): ResolutionStep | null {
  if (m.state === 'trading' && now >= m.closeTs) return 'awaiting';
  if (m.state === 'resolving') return 'proposed';
  if (m.state === 'disputed') return 'disputed';
  if (m.state === 'settled') return 'final';
  return null;
}

/** `l` is the ledger the account comes from: the app's, or the sample world for sample markets. */
export function toMarket(m: MarketAcct, l: Ledger = getLedger(), sample = false): Market {
  const now = l.now();
  const held = l.held(m);
  const graduated = m.yesReserve + m.noReserve > 0n;
  const collateral: Collateral = {
    vault: toUsdc(m.vault),
    pairs: toUsdc(m.pairs),
    poolYes: toUsdc(m.yesReserve),
    poolNo: toUsdc(m.noReserve),
    residualYes: toUsdc(m.residualYes),
    residualNo: toUsdc(m.residualNo),
    heldYes: graduated ? toUsdc(held.yes) : 0,
    heldNo: graduated ? toUsdc(held.no) : 0,
    lpFees: toUsdc(m.lpFees),
    bonds: toUsdc(m.proposalBondHeld + m.challengeBondHeld),
  };
  const end = m.state === 'trading' && now < m.closeTs ? now : Math.min(now, m.closeTs);
  return {
    id: m.slug,
    num: sample ? -1 - m.id : m.id,
    address: sample ? undefined : m.address,
    sample: sample || undefined,
    question: m.question,
    category: m.category as Category,
    stage: stageOf(m, now),
    resolution: resolutionOf(m, now),
    proposer: m.proposer,
    resolver: m.resolver,
    createdAt: iso(m.createdTs),
    closesAt: iso(m.closeTs),
    fundingEndsAt: iso(m.fundingDeadline),
    resolveBy: iso(m.resolveBy),
    resolutionSource: m.source,
    rules: m.rules,
    fundingTarget: toUsdc(m.target),
    fundingRaised: toUsdc(m.raised),
    backers: m.backers,
    sharePrice: fundingPrice(m),
    lpSupply: toUsdc(m.lpSupply),
    supplyAtTarget: toUsdc(m.supplyAtTarget),
    yesPrice: yesPrice(m),
    feeRate: Number(m.feeBps) / 10_000,
    history: graduated ? priceHistory(l.data.events, m, end) : [],
    volume: toUsdc(m.volume),
    volume24h: volumeSince(l.data.events, m.id, now - 86_400),
    funded24h: fundedSince(l.data.events, m.id, now - 86_400),
    traders: traderCount(l.data.events, m.id),
    collateral,
    outcome: outcomeLabel(m.outcome),
    proposedOutcome: outcomeLabel(m.proposedOutcome),
    proposedAt: m.proposedTs ? iso(m.proposedTs) : undefined,
    challengeEndsAt: m.proposedTs ? iso(m.proposedTs + m.challengePeriod) : undefined,
    arbitrationEndsAt: m.proposedTs ? iso(m.proposedTs + m.challengePeriod + m.arbitrationPeriod) : undefined,
    challenger: m.challenger ?? undefined,
    challengeBond: toUsdc(m.challengeBond),
    acct: m,
  };
}

/** Feed order: live trading first, then funding, then closed ones. */
const ORDER: Record<Stage, number> = { trading: 0, funding: 1, resolving: 2, resolved: 3, cancelled: 4 };
const feedOrder = (a: Market, b: Market) =>
  ORDER[a.stage] - ORDER[b.stage] || b.volume24h - a.volume24h || b.fundingRaised / b.fundingTarget - a.fundingRaised / a.fundingTarget;

const sameQuestion = (q: string) => q.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Sample market accounts to show next to the chain's (config: INCLUDE_SEED_MARKETS_ON_MAINNET), with
 * their ledger. A sample is left out when an on-chain market has its link (slug) or asks the same question,
 * so real markets always win and no two markets share a link. The samples about Lantern itself (category
 * Lantern: vault totals, backers, proposals) are never shown next to real markets: made-up figures about
 * Lantern's own traction would read as real.
 */
function sampleAccounts(): { l: Ledger; markets: MarketAcct[] } | null {
  const l = sampleLedger();
  if (!l) return null;
  const real = getLedger().data.markets;
  const slugs = new Set(real.map((m) => m.slug));
  const questions = new Set(real.map((m) => sameQuestion(m.question)));
  return { l, markets: l.data.markets.filter((m) => m.category !== 'Lantern' && !slugs.has(m.slug) && !questions.has(sameQuestion(m.question))) };
}

export type LeaderSort = 'volume' | 'pnl' | 'funded';
/** Protocol accounts left off the leaderboard: the arbitrator and the resolver council. */
const SYSTEM = ON_CHAIN ? [DEPLOYMENT.arbitrator, RESOLVER_COUNCIL_ADDRESS] : [RESOLVER_COUNCIL, ARBITRATOR];

export const api = {
  /** On-chain markets first, then any sample markets, each in feed order. */
  listMarkets: () =>
    simulate<Market[]>((empty) => {
      if (empty) return [];
      const real = getLedger().data.markets.map((m) => toMarket(m)).sort(feedOrder);
      const s = sampleAccounts();
      return s ? [...real, ...s.markets.map((m) => toMarket(m, s.l, true)).sort(feedOrder)] : real;
    }),

  getMarket: (id: string) =>
    simulate<Market | null>((empty) => {
      if (empty) return null;
      const m = getLedger().bySlug(id);
      if (m) return toMarket(m);
      const s = sampleAccounts();
      const sample = s?.markets.find((x) => x.slug === id);
      return s && sample ? toMarket(sample, s.l, true) : null;
    }),

  getStats: () =>
    simulate<Stats>((empty) => {
      if (empty) return { live: 0, funding: 0, vaultTotal: 0, volume24h: 0 };
      const l = getLedger();
      const now = l.now();
      const ms = l.data.markets;
      return {
        live: ms.filter((m) => m.state === 'trading' && now < m.closeTs).length,
        funding: ms.filter((m) => m.state === 'funding').length,
        vaultTotal: toUsdc(ms.filter((m) => m.state !== 'settled' && m.state !== 'cancelled').reduce((a, m) => a + m.vault, 0n)),
        volume24h: ms.reduce((a, m) => a + volumeSince(l.data.events, m.id, now - 86_400), 0),
      };
    }),

  /**
   * Every ranked wallet, best first, by one metric over a period (all time, 30 or 7 days): traders for
   * volume and P/L, backers for funded. The page shows the top 25 and finds a wallet's own rank in the rest.
   */
  getLeaderboard: (sort: LeaderSort, period: LeaderPeriod = 'all') =>
    simulate<LeaderRow[]>((empty) => {
      if (empty) return [];
      const l = getLedger();
      const since = period === 'all' ? undefined : l.now() - (period === '7d' ? 7 : 30) * 86_400;
      return walletStats(l.data.events, l.data.markets, { since, exclude: SYSTEM })
        .map((s) => {
          const total = s.realizedAllTime + s.unrealized;
          return {
            rank: 0, address: s.address, volume: s.volume, trades: s.trades, funded: s.funded,
            pnl: period === 'all' ? total : s.realized, realized: s.realized, unrealized: s.unrealized,
            roi: s.paid >= 1 ? total / s.paid : null, settled: s.settled, won: s.won,
          };
        })
        .filter((r) => (sort === 'funded' ? r.funded > 0.000_001 : r.trades > 0 || Math.abs(r.pnl) > 0.000_001))
        .sort((a, b) => b[sort] - a[sort])
        .map((r, i) => ({ ...r, rank: i + 1 }));
    }),

  getPortfolio: (address: string) =>
    simulate<Portfolio>((empty) => {
      if (empty || !address) return { positions: [], stakes: [], proposals: [], realized: 0, unrealized: 0, results: [], history: [] };
      const l = getLedger();
      const now = l.now();
      const byId = new Map(l.data.markets.map((m) => [m.id, m]));
      const mine = walletStats(l.data.events, l.data.markets, { only: address })[0];
      return {
        realized: mine?.realizedAllTime ?? 0,
        unrealized: mine?.unrealized ?? 0,
        results: (mine?.markets ?? []).flatMap((r): MarketResult[] => {
          const m = byId.get(r.id);
          return m ? [{ marketId: m.slug, question: m.question, stage: stageOf(m, now), outcome: outcomeLabel(m.outcome), paid: r.paid, received: r.received, realized: r.realized, unrealized: r.unrealized }] : [];
        }).sort((a, b) => Math.abs(b.realized + b.unrealized) - Math.abs(a.realized + a.unrealized)),
        history: l.data.events.filter((e) => e.who === address && byId.has(e.market)).slice(-200).reverse()
          .map((e) => ({ marketId: byId.get(e.market)!.slug, question: byId.get(e.market)!.question, event: e })),
        positions: positions(l, address).map((p) => ({
          marketId: p.market.slug, question: p.market.question, side: p.side, shares: p.shares, avgPrice: p.avgPrice,
          price: p.price, value: p.value, pnl: p.pnl, stage: stageOf(p.market, now), outcome: outcomeLabel(p.market.outcome),
        })),
        stakes: lpPositions(l, address).map((s) => ({
          marketId: s.market.slug, question: s.market.question, funded: s.deposited, shares: s.shares, shareOfVault: s.shareOfVault,
          value: s.value, stage: stageOf(s.market, now),
        })),
        proposals: l.data.markets.filter((m) => m.proposer === address).map((m) => {
          const claimable = m.proposalBondHeld > 0n && (m.state === 'cancelled' || (m.state === 'settled' && m.outcome !== 'invalid'));
          const returned = l.data.events.some((e) => e.market === m.id && e.kind === 'claim_bond' && e.who === address);
          return {
            marketId: m.slug, question: m.question, stage: stageOf(m, now), raised: toUsdc(m.raised), target: toUsdc(m.target), bond: 25,
            bondStatus: claimable ? 'claimable' : m.proposalBondHeld > 0n ? 'held' : returned ? 'returned' : 'forfeited',
          };
        }),
      };
    }),

  /** On-chain vaults first, then any sample markets' vaults. */
  listVaults: () =>
    simulate<VaultRow[]>((empty) => {
      if (empty) return [];
      const rows = (l: Ledger, markets: MarketAcct[], sample: boolean): VaultRow[] => {
        const now = l.now();
        return markets
          .filter((m) => m.state !== 'cancelled')
          .map((m) => ({
            marketId: m.slug, sample: sample || undefined, question: m.question, stage: stageOf(m, now), size: toUsdc(m.raised), lpFees: toUsdc(m.lpFees),
            value: toUsdc(l.lpMarkValue(m)), backers: m.backers, volume: toUsdc(m.volume),
          }))
          .sort((a, b) => ORDER[a.stage] - ORDER[b.stage] || b.size - a.size);
      };
      const s = sampleAccounts();
      return [...rows(getLedger(), getLedger().data.markets, false), ...(s ? rows(s.l, s.markets, true) : [])];
    }),
};
