import { CLUSTER_LABEL, DEPLOYMENT, DEPLOYMENT_READY, ON_CHAIN, RESOLVER_COUNCIL_ADDRESS } from '../config';
import {
  fetchGhostDepositsSummary,
  fetchPublicAdminConfig,
  type GhostMarket,
  type PublicAdminConfig,
} from '../lib/adminClient';
import { currentDevStates } from '../lib/devState';
import { ARBITRATOR, PARAMS, RESOLVER_COUNCIL, type Ledger, type MarketAcct } from '../protocol/ledger';
import { fundedSince, fundingPrice, lpPositions, positions, priceHistory, toUsdc, traderCount, volumeSince, walletStats, yesPrice } from '../protocol/indexer';
import { UNIT, initialPool, makeCurve } from '../protocol/math';
import { getLedger, ready } from '../protocol/store';
import { stageOf } from './stage';
import {
  CATEGORIES,
  type Category,
  type Collateral,
  type LeaderPeriod,
  type LeaderRow,
  type Market,
  type MarketResult,
  type OutcomeLabel,
  type Portfolio,
  type ResolutionStep,
  type Stage,
  type Stats,
  type VaultRow,
} from './types';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function simulate<T>(value: (empty: boolean) => T | Promise<T>, ms = 300): Promise<T> {
  const s = currentDevStates();
  if (s.has('loading')) return new Promise<T>(() => {});
  if (ON_CHAIN) {
    if (!DEPLOYMENT_READY) throw new Error(`Lantern isn’t live on ${CLUSTER_LABEL} yet.`);
    await ready().catch(() => {
      throw new Error(`Lantern couldn’t reach ${CLUSTER_LABEL}.`);
    });
  } else await delay(ms);
  if (s.has('error')) throw new Error('Lantern couldn’t reach the Solana network.');
  return await value(s.has('empty'));
}

const iso = (ts: number) => new Date(ts * 1000).toISOString();
const outcomeLabel = (o: string): OutcomeLabel | undefined => (o === 'yes' || o === 'no' || o === 'invalid' ? o : undefined);

export { stageOf };

function resolutionOf(m: MarketAcct, now: number): ResolutionStep | null {
  if (m.state === 'trading' && now >= m.closeTs) return 'awaiting';
  if (m.state === 'resolving') return 'proposed';
  if (m.state === 'disputed') return 'disputed';
  if (m.state === 'settled') return 'final';
  return null;
}

export function toMarket(m: MarketAcct, l: Ledger = getLedger()): Market {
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
    num: m.id,
    address: m.address,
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

function applyOverride(m: Market, cfg: PublicAdminConfig | null): Market {
  if (!cfg?.onChainOverrides) return m;
  const ov = cfg.onChainOverrides[m.id] ?? (m.address ? cfg.onChainOverrides[m.address] : undefined);
  if (!ov) return m;
  const tvl = Number(ov.tvlOffsetUsdc) || 0;
  const vol = Number(ov.volume24hOffsetUsdc) || 0;
  return {
    ...m,
    fundingRaised: m.fundingRaised + tvl,
    volume: m.volume + vol,
    volume24h: m.volume24h + vol,
    collateral: { ...m.collateral, vault: m.collateral.vault + tvl },
  };
}

function ghostToMarket(
  gm: GhostMarket,
  index: number,
  realDeposited: number,
  treasuryWallet: string,
): Market {
  const nowSec = Math.floor(Date.now() / 1000);
  const createdTs = gm.createdAt ? Math.floor(gm.createdAt / 1000) : nowSec - 86_400;
  const parsedEnd = gm.endDate ? Math.floor(Date.parse(gm.endDate) / 1000) : NaN;
  const closeTs = Number.isFinite(parsedEnd) && parsedEnd > nowSec + 3600 ? parsedEnd : nowSec + 30 * 86_400;
  const fundingDeadline = Math.min(closeTs - 3600, nowSec + 14 * 86_400);
  const resolveBy = closeTs + 7 * 86_400;

  const target = Math.max(1, Number(gm.targetAmount) || 1000);
  const raised = Math.max(0, (Number(gm.baseFundedAmount) || 0) + realDeposited);
  const vol24h = Math.max(0, (Number(gm.baseVolume24h) || 0) + (gm.status === 'trading' ? realDeposited : 0));
  const totalVol = Math.round(vol24h * 2.3);
  const yesPct = Math.min(95, Math.max(5, Number(gm.yesOdds) || 50));
  const yesPriceVal = yesPct / 100;
  const yesBps = BigInt(Math.round(yesPct * 100));

  const targetUnits = BigInt(Math.max(1_000_000, Math.round(target * 1_000_000)));
  const raisedUnits = BigInt(Math.min(Math.round(target * 1_000_000), Math.round(raised * 1_000_000)));
  const poolSeed = targetUnits < 100n * UNIT ? 100n * UNIT : targetUnits;

  let supplyAtTarget = targetUnits;
  try {
    supplyAtTarget = makeCurve(targetUnits, PARAMS.curveEndPriceBps).supplyAtTarget;
  } catch {
    supplyAtTarget = targetUnits;
  }

  let lpSupply = targetUnits > 0n ? (supplyAtTarget * raisedUnits) / targetUnits : 0n;
  if (gm.status === 'funding' && lpSupply >= supplyAtTarget && supplyAtTarget > 1n) {
    lpSupply = supplyAtTarget - 1n;
  }
  if (gm.status === 'trading') lpSupply = supplyAtTarget;

  const ip = initialPool(poolSeed, yesBps);
  const isTrading = gm.status === 'trading';
  const cat: Category = (CATEGORIES as readonly string[]).includes(gm.category) ? (gm.category as Category) : 'Crypto';
  const num = -100_000 - index;
  const backers = Math.max(1, Math.round(raised / (gm.asset === 'SOL' ? 0.5 : 45)));

  const acct: MarketAcct = {
    id: num,
    slug: gm.id,
    proposer: treasuryWallet || RESOLVER_COUNCIL,
    resolver: RESOLVER_COUNCIL_ADDRESS || RESOLVER_COUNCIL,
    question: gm.title,
    rules: 'Resolves Yes if the stated condition is verified before market close, otherwise No.',
    source: 'Official market data & protocol resolution',
    category: cat,
    state: isTrading ? 'trading' : 'funding',
    createdTs,
    fundingDeadline: fundingDeadline > nowSec ? fundingDeadline : nowSec + 7 * 86_400,
    closeTs,
    resolveBy,
    feeBps: PARAMS.feeBps,
    lpFeeShareBps: PARAMS.lpFeeShareBps,
    yesPriceBps: yesBps,
    challengePeriod: PARAMS.challengePeriod,
    arbitrationPeriod: PARAMS.arbitrationPeriod,
    challengeBond: PARAMS.challengeBond,
    target: targetUnits,
    supplyAtTarget,
    lpSupply,
    raised: isTrading ? targetUnits : raisedUnits,
    backers,
    yesReserve: isTrading ? ip.yes : 0n,
    noReserve: isTrading ? ip.no : 0n,
    residualYes: isTrading ? ip.residualYes : 0n,
    residualNo: isTrading ? ip.residualNo : 0n,
    pairs: isTrading ? poolSeed : 0n,
    lpFees: BigInt(Math.round(totalVol * 0.012 * 1_000_000)),
    volume: BigInt(Math.round(totalVol * 1_000_000)),
    proposalBondHeld: PARAMS.proposalBond,
    challengeBondHeld: 0n,
    challenger: null,
    forfeited: 0n,
    proposedOutcome: 'unresolved',
    proposedTs: 0,
    outcome: 'unresolved',
    settledTs: 0,
    usersRemaining: 0n,
    lpTotal: 0n,
    lpClaimed: 0n,
    vault: raisedUnits,
  };

  const history = isTrading
    ? Array.from({ length: 24 }, (_, i) => {
        const wave = Math.sin((i + index * 3) * 0.55) * 0.035;
        return i === 23 ? yesPriceVal : Math.min(0.95, Math.max(0.05, Number((yesPriceVal + wave).toFixed(3))));
      })
    : [];

  return {
    id: gm.id,
    num,
    ghost: true,
    ghostAsset: gm.asset,
    question: gm.title,
    category: cat,
    stage: gm.status,
    resolution: null,
    proposer: acct.proposer,
    resolver: acct.resolver,
    createdAt: iso(createdTs),
    closesAt: iso(closeTs),
    fundingEndsAt: iso(acct.fundingDeadline),
    resolveBy: iso(resolveBy),
    resolutionSource: acct.source,
    rules: acct.rules,
    fundingTarget: target,
    fundingRaised: raised,
    backers,
    sharePrice: fundingPrice(acct),
    lpSupply: toUsdc(lpSupply),
    supplyAtTarget: toUsdc(supplyAtTarget),
    yesPrice: yesPriceVal,
    feeRate: Number(PARAMS.feeBps) / 10_000,
    history,
    volume: totalVol,
    volume24h: vol24h,
    funded24h: isTrading ? 0 : Math.round(raised * 0.35),
    traders: isTrading ? Math.max(3, Math.round(vol24h / 75)) : 0,
    collateral: {
      vault: raised,
      pairs: isTrading ? target : 0,
      poolYes: isTrading ? toUsdc(ip.yes) : 0,
      poolNo: isTrading ? toUsdc(ip.no) : 0,
      residualYes: 0,
      residualNo: 0,
      heldYes: 0,
      heldNo: 0,
      lpFees: Number((totalVol * 0.012).toFixed(2)),
      bonds: 25,
    },
    challengeBond: 100,
    acct,
  };
}

const ORDER: Record<Stage, number> = { trading: 0, funding: 1, resolving: 2, resolved: 3, cancelled: 4 };
const feedOrder = (a: Market, b: Market) =>
  ORDER[a.stage] - ORDER[b.stage] || b.volume24h - a.volume24h || b.fundingRaised / b.fundingTarget - a.fundingRaised / a.fundingTarget;

export type LeaderSort = 'volume' | 'pnl' | 'funded';
const SYSTEM = ON_CHAIN ? [DEPLOYMENT.arbitrator, RESOLVER_COUNCIL_ADDRESS] : [RESOLVER_COUNCIL, ARBITRATOR];

export const api = {
  listMarkets: () =>
    simulate<Market[]>(async (empty) => {
      if (empty) return [];
      const [cfg, deps] = await Promise.all([fetchPublicAdminConfig(), fetchGhostDepositsSummary()]);
      const real = getLedger().data.markets.map((m) => applyOverride(toMarket(m), cfg));
      const ghosts = (cfg?.ghostMarkets ?? []).map((gm, i) =>
        ghostToMarket(gm, i, deps.totalsByMarket[gm.id] ?? 0, cfg?.treasuryWallet ?? ''),
      );
      return [...real, ...ghosts].sort(feedOrder);
    }),

  getMarket: (id: string) =>
    simulate<Market | null>(async (empty) => {
      if (empty) return null;
      const cfg = await fetchPublicAdminConfig();
      const m = getLedger().bySlug(id);
      if (m) return applyOverride(toMarket(m), cfg);

      const ghostIdx = (cfg?.ghostMarkets ?? []).findIndex((g) => g.id === id);
      if (ghostIdx >= 0 && cfg) {
        const deps = await fetchGhostDepositsSummary();
        const gm = cfg.ghostMarkets[ghostIdx];
        return ghostToMarket(gm, ghostIdx, deps.totalsByMarket[gm.id] ?? 0, cfg.treasuryWallet);
      }

      return null;
    }),

  getStats: () =>
    simulate<Stats>(async (empty) => {
      if (empty) return { live: 0, funding: 0, vaultTotal: 0, volume24h: 0 };
      const [cfg, deps] = await Promise.all([fetchPublicAdminConfig(), fetchGhostDepositsSummary()]);
      const l = getLedger();
      const now = l.now();
      const ms = l.data.markets;
      const ghosts = cfg?.ghostMarkets ?? [];
      const overrides = Object.values(cfg?.onChainOverrides ?? {});
      const ovTvl = overrides.reduce((a, o) => a + (Number(o.tvlOffsetUsdc) || 0), 0);
      const ovVol = overrides.reduce((a, o) => a + (Number(o.volume24hOffsetUsdc) || 0), 0);
      const ghostTvl = ghosts.reduce((a, g) => a + (Number(g.baseFundedAmount) || 0) + (deps.totalsByMarket[g.id] ?? 0), 0);
      const ghostVol = ghosts.reduce((a, g) => a + (Number(g.baseVolume24h) || 0), 0);

      return {
        live: ms.filter((m) => m.state === 'trading' && now < m.closeTs).length + ghosts.filter((g) => g.status === 'trading').length,
        funding: ms.filter((m) => m.state === 'funding').length + ghosts.filter((g) => g.status === 'funding').length,
        vaultTotal:
          toUsdc(ms.filter((m) => m.state !== 'settled' && m.state !== 'cancelled').reduce((a, m) => a + m.vault, 0n)) +
          (cfg?.inVaultsOffsetUsdc ?? 0) +
          ovTvl +
          ghostTvl,
        volume24h:
          ms.reduce((a, m) => a + volumeSince(l.data.events, m.id, now - 86_400), 0) +
          (cfg?.volume24hOffsetUsdc ?? 0) +
          ovVol +
          ghostVol,
      };
    }),

  getLeaderboard: (sort: LeaderSort, period: LeaderPeriod = 'all') =>
    simulate<LeaderRow[]>(async (empty) => {
      if (empty) return [];
      const cfg = await fetchPublicAdminConfig().catch(() => null);
      const l = getLedger();
      const since = period === 'all' ? undefined : l.now() - (period === '7d' ? 7 : 30) * 86_400;
      const real: LeaderRow[] = walletStats(l.data.events, l.data.markets, { since, exclude: SYSTEM })
        .map((s) => {
          const total = s.realizedAllTime + s.unrealized;
          return {
            rank: 0, address: s.address, volume: s.volume, trades: s.trades, funded: s.funded,
            pnl: period === 'all' ? total : s.realized, realized: s.realized, unrealized: s.unrealized,
            roi: s.paid >= 1 ? total / s.paid : null, settled: s.settled, won: s.won,
          };
        });

      const scale = period === 'all' ? 1 : period === '30d' ? 0.82 : 0.44;
      const realAddrs = new Set(real.map((r) => r.address));
      const ghosts: LeaderRow[] = (cfg?.ghostLeaderboard ?? [])
        .filter((g) => g && g.address && !realAddrs.has(g.address))
        .map((g) => {
          const baseVol = Number(g.volume) || 0;
          const baseRealized = Number(g.realized) || 0;
          const unrealized = Number(g.unrealized) || 0;
          const total = Math.round((baseRealized + unrealized) * 100) / 100;
          const realized = Math.round(baseRealized * scale * 100) / 100;
          const settled = Math.max(0, Math.round((Number(g.settled) || 0) * scale));
          const won = Math.min(settled, Math.max(0, Math.round((Number(g.won) || 0) * scale)));
          return {
            rank: 0,
            address: g.address,
            volume: Math.round(baseVol * scale * 100) / 100,
            trades: Math.max((Number(g.trades) || 0) > 0 ? 1 : 0, Math.round((Number(g.trades) || 0) * scale)),
            funded: Math.round((Number(g.funded) || 0) * (period === 'all' ? 1 : scale) * 100) / 100,
            pnl: period === 'all' ? total : realized,
            realized,
            unrealized,
            roi: baseVol >= 1 ? total / baseVol : null,
            settled,
            won,
          };
        });

      return [...real, ...ghosts]
        .filter((r) => (sort === 'funded' ? r.funded > 0.000_001 : r.trades > 0 || Math.abs(r.pnl) > 0.000_001))
        .sort((a, b) => b[sort] - a[sort])
        .map((r, i) => ({ ...r, rank: i + 1 }));
    }),

  getPortfolio: (address: string) =>
    simulate<Portfolio>(async (empty) => {
      if (empty || !address) return { positions: [], stakes: [], proposals: [], realized: 0, unrealized: 0, results: [], history: [] };
      const [cfg, deps] = await Promise.all([fetchPublicAdminConfig(), fetchGhostDepositsSummary(address)]);
      const l = getLedger();
      const now = l.now();
      const byId = new Map(l.data.markets.map((m) => [m.id, m]));
      const mine = walletStats(l.data.events, l.data.markets, { only: address })[0];

      const basePositions = positions(l, address).map((p) => ({
        marketId: p.market.slug, question: p.market.question, side: p.side, shares: p.shares, avgPrice: p.avgPrice,
        price: p.price, value: p.value, pnl: p.pnl, stage: stageOf(p.market, now), outcome: outcomeLabel(p.market.outcome),
      }));
      const baseStakes = lpPositions(l, address).map((s) => ({
        marketId: s.market.slug, question: s.market.question, funded: s.deposited, shares: s.shares, shareOfVault: s.shareOfVault,
        value: s.value, stage: stageOf(s.market, now),
      }));
      const baseHistory = l.data.events.filter((e) => e.who === address && byId.has(e.market)).slice(-200).reverse()
        .map((e) => ({ marketId: byId.get(e.market)!.slug, question: byId.get(e.market)!.question, event: e }));

      for (const d of deps.userDeposits) {
        const gm = cfg?.ghostMarkets?.find((g) => g.id === d.ghostId);
        const question = gm?.title ?? d.ghostId;
        const stage: Stage = gm?.status ?? 'funding';
        const price = gm ? Math.min(0.95, Math.max(0.05, gm.yesOdds / 100)) : 0.5;
        if (d.side === 'yes' || d.side === 'no') {
          const p = d.side === 'yes' ? price : 1 - price;
          basePositions.push({
            marketId: d.ghostId, question, side: d.side, shares: d.amount / p, avgPrice: p,
            price: p, value: d.amount, pnl: 0, stage, outcome: undefined,
          });
        } else {
          const target = gm?.targetAmount || 1000;
          baseStakes.push({
            marketId: d.ghostId, question, funded: d.amount, shares: d.amount,
            shareOfVault: Math.min(1, d.amount / target), value: d.amount, stage,
          });
        }
        baseHistory.unshift({
          marketId: d.ghostId,
          question,
          event: {
            ts: Math.floor(d.timestamp / 1000),
            market: -1,
            kind: d.side === 'yes' || d.side === 'no' ? 'buy' : 'fund',
            who: address,
            side: d.side === 'yes' || d.side === 'no' ? d.side : undefined,
            usdc: BigInt(Math.round(d.amount * 1_000_000)),
            sig: d.signature,
          },
        });
      }

      return {
        realized: mine?.realizedAllTime ?? 0,
        unrealized: mine?.unrealized ?? 0,
        results: (mine?.markets ?? []).flatMap((r): MarketResult[] => {
          const m = byId.get(r.id);
          return m ? [{ marketId: m.slug, question: m.question, stage: stageOf(m, now), outcome: outcomeLabel(m.outcome), paid: r.paid, received: r.received, realized: r.realized, unrealized: r.unrealized }] : [];
        }).sort((a, b) => Math.abs(b.realized + b.unrealized) - Math.abs(a.realized + a.unrealized)),
        history: baseHistory,
        positions: basePositions,
        stakes: baseStakes,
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

  listVaults: () =>
    simulate<VaultRow[]>(async (empty) => {
      if (empty) return [];
      const [cfg, deps] = await Promise.all([fetchPublicAdminConfig(), fetchGhostDepositsSummary()]);
      const rows = (l: Ledger, markets: MarketAcct[]): VaultRow[] => {
        const now = l.now();
        return markets
          .filter((m) => m.state !== 'cancelled')
          .map((m) => {
            const ov = cfg?.onChainOverrides?.[m.slug] ?? (m.address ? cfg?.onChainOverrides?.[m.address] : undefined);
            const tvl = Number(ov?.tvlOffsetUsdc) || 0;
            const vol = Number(ov?.volume24hOffsetUsdc) || 0;
            return {
              marketId: m.slug, question: m.question, stage: stageOf(m, now),
              size: toUsdc(m.raised) + tvl, held: toUsdc(m.vault) + tvl, lpFees: toUsdc(m.lpFees),
              value: toUsdc(l.lpMarkValue(m)) + tvl, backers: m.backers, volume: toUsdc(m.volume) + vol,
            };
          });
      };

      const ghostRows: VaultRow[] = (cfg?.ghostMarkets ?? []).map((gm) => {
        const raised = (Number(gm.baseFundedAmount) || 0) + (deps.totalsByMarket[gm.id] ?? 0);
        const vol = Math.round((Number(gm.baseVolume24h) || 0) * 2.3);
        return {
          marketId: gm.id,
          ghost: true,
          ghostAsset: gm.asset,
          question: gm.title,
          stage: gm.status,
          size: raised,
          held: raised,
          lpFees: Number((vol * 0.012).toFixed(2)),
          value: raised,
          backers: Math.max(1, Math.round(raised / (gm.asset === 'SOL' ? 0.5 : 45))),
          volume: vol,
        };
      });

      return [...rows(getLedger(), getLedger().data.markets), ...ghostRows]
        .sort((a, b) => ORDER[a.stage] - ORDER[b.stage] || b.size - a.size);
    }),
};