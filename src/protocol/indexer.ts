/**
 * What the indexer derives from program events: price history, volume, traders, cost basis,
 * PnL and the leaderboard. On mainnet this runs server-side over Anchor events; in the preview it
 * runs over the ledger's event log. Pure functions, no React.
 */
import { BPS, UNIT, lpClaim, redeemValue, type Outcome, type Side } from './math.ts';
import type { Ledger, LedgerEvent, MarketAcct } from './ledger.ts';

const HOUR = 3_600;
export const toUsdc = (v: bigint) => Number(v) / Number(UNIT);

/** Yes price now (0–1), or the starting price before graduation. */
export function yesPrice(m: MarketAcct): number {
  if (m.yesReserve + m.noReserve === 0n) return Number(m.yesPriceBps) / 10_000;
  return Number(m.noReserve) / Number(m.yesReserve + m.noReserve);
}

/** Hourly Yes prices ending at `end`, oldest first (step function over trade events). */
export function priceHistory(events: LedgerEvent[], m: MarketAcct, end: number, hours = 720): number[] {
  const priced = events.filter((e) => e.market === m.id && e.yesBps != null);
  if (!priced.length) return [];
  const start = end - (hours - 1) * HOUR;
  const out: number[] = [];
  let i = 0;
  let last = priced[0].yesBps! / 10_000;
  const firstTs = priced[0].ts;
  // A market younger than the window starts its line at the opening price, so even one hour of
  // trading draws a line (opening price → now) instead of a single point.
  if (firstTs > start) out.push(last);
  for (let h = 0; h < hours; h++) {
    const t = start + h * HOUR;
    if (t < firstTs) continue;
    while (i < priced.length && priced[i].ts <= t) last = priced[i++].yesBps! / 10_000;
    out.push(last);
  }
  if (out.length) out[out.length - 1] = yesPrice(m);
  return out;
}

const isTrade = (e: LedgerEvent) => e.kind === 'buy' || e.kind === 'sell';
const tradeUsdc = (e: LedgerEvent) => (e.kind === 'sell' ? (e.usdc ?? 0n) + (e.fee ?? 0n) : e.usdc ?? 0n);

export function volumeSince(events: LedgerEvent[], id: number, since: number): number {
  let v = 0n;
  for (const e of events) if (e.market === id && e.ts >= since && isTrade(e)) v += tradeUsdc(e);
  return toUsdc(v);
}

export function traderCount(events: LedgerEvent[], id: number): number {
  return new Set(events.filter((e) => e.market === id && (isTrade(e) || e.kind === 'mint')).map((e) => e.who)).size;
}

/** Value of one share of `side` now: pool price while open, settlement value once settled. */
export function shareValue(m: MarketAcct, side: Side): number {
  if (m.state === 'settled') return Number(redeemValue(m.outcome as Outcome, side, UNIT)) / Number(UNIT);
  const p = yesPrice(m);
  return side === 'yes' ? p : 1 - p;
}

interface Basis {
  qty: bigint;
  cost: number; // USDC paid for the shares still held (average cost)
}

/** Average-cost basis per (market, side) for one owner, plus realised proceeds and total paid. */
export function costBasis(events: LedgerEvent[], owner: string) {
  const basis = new Map<string, Basis>();
  let paid = 0;
  let received = 0;
  const get = (id: number, side: Side) => {
    const k = `${id}:${side}`;
    let b = basis.get(k);
    if (!b) basis.set(k, (b = { qty: 0n, cost: 0 }));
    return b;
  };
  const reduce = (b: Basis, qty: bigint) => {
    if (b.qty === 0n) return;
    const q = qty > b.qty ? b.qty : qty;
    b.cost -= (b.cost * Number(q)) / Number(b.qty);
    b.qty -= q;
  };
  for (const e of events) {
    if (e.who !== owner) continue;
    const usdc = toUsdc(e.usdc ?? 0n);
    if (e.kind === 'buy' && e.side) {
      const b = get(e.market, e.side);
      b.qty += e.shares ?? 0n;
      b.cost += usdc;
      paid += usdc;
    } else if (e.kind === 'sell' && e.side) {
      reduce(get(e.market, e.side), e.shares ?? 0n);
      received += usdc;
    } else if (e.kind === 'mint') {
      const p = (e.yesBps ?? 5_000) / 10_000;
      const y = get(e.market, 'yes');
      const n = get(e.market, 'no');
      y.qty += e.shares ?? 0n;
      n.qty += e.shares ?? 0n;
      y.cost += usdc * p;
      n.cost += usdc * (1 - p);
      paid += usdc;
    } else if (e.kind === 'merge') {
      reduce(get(e.market, 'yes'), e.shares ?? 0n);
      reduce(get(e.market, 'no'), e.shares ?? 0n);
      received += usdc;
    } else if (e.kind === 'redeem') {
      for (const side of ['yes', 'no'] as Side[]) {
        const b = get(e.market, side);
        b.qty = 0n;
        b.cost = 0;
      }
      received += usdc;
    }
  }
  return { basis, paid, received };
}

export interface PositionRow {
  market: MarketAcct;
  side: Side;
  shares: number;
  avgPrice: number;
  price: number;
  value: number;
  pnl: number;
}

export function positions(ledger: Ledger, owner: string): PositionRow[] {
  const { basis } = costBasis(ledger.data.events, owner);
  const rows: PositionRow[] = [];
  for (const m of ledger.data.markets) {
    const held = ledger.shares(m.id, owner);
    for (const side of ['yes', 'no'] as Side[]) {
      const qty = held[side];
      if (qty <= 0n) continue;
      const b = basis.get(`${m.id}:${side}`);
      const shares = toUsdc(qty);
      const cost = b && b.qty > 0n ? (b.cost * Number(qty)) / Number(b.qty) : 0;
      const price = shareValue(m, side);
      rows.push({ market: m, side, shares, avgPrice: shares ? cost / shares : 0, price, value: shares * price, pnl: shares * price - cost });
    }
  }
  return rows;
}

export interface LpRow {
  market: MarketAcct;
  deposited: number;
  shares: number;
  shareOfVault: number;
  value: number;
}

export function lpPositions(ledger: Ledger, owner: string): LpRow[] {
  const rows: LpRow[] = [];
  for (const m of ledger.data.markets) {
    const p = ledger.lp(m.id, owner);
    if (!p) continue;
    const share = Number(p.shares) / Number(m.supplyAtTarget);
    const value =
      m.state === 'cancelled' || m.state === 'funding' ? toUsdc(p.deposited)
      : m.state === 'settled' ? toUsdc(lpClaim(m.lpTotal, p.shares, m.lpSupply))
      : (toUsdc(ledger.lpMarkValue(m)) * Number(p.shares)) / Number(m.lpSupply);
    rows.push({ market: m, deposited: toUsdc(p.deposited), shares: toUsdc(p.shares), shareOfVault: share, value });
  }
  return rows;
}

export interface LeaderRow {
  address: string;
  volume: number;
  trades: number;
  funded: number;
  pnl: number;
}

/** Everyone who traded or funded: volume, trade count, USDC funded, and trading PnL (realised + open). */
export function leaderboard(ledger: Ledger, exclude: string[] = []): LeaderRow[] {
  const by = new Map<string, LeaderRow>();
  const row = (a: string) => {
    let r = by.get(a);
    if (!r) by.set(a, (r = { address: a, volume: 0, trades: 0, funded: 0, pnl: 0 }));
    return r;
  };
  for (const e of ledger.data.events) {
    if (exclude.includes(e.who)) continue;
    if (isTrade(e)) {
      const r = row(e.who);
      r.volume += toUsdc(tradeUsdc(e));
      r.trades += 1;
    } else if (e.kind === 'fund') row(e.who).funded += toUsdc(e.usdc ?? 0n);
    // A refund returns a deposit from a vault that never reached its target: it backed nothing.
    else if (e.kind === 'refund') row(e.who).funded -= toUsdc(e.usdc ?? 0n);
  }
  for (const r of by.values()) {
    const { paid, received } = costBasis(ledger.data.events, r.address);
    let open = 0;
    for (const m of ledger.data.markets) {
      const s = ledger.shares(m.id, r.address);
      open += toUsdc(s.yes) * shareValue(m, 'yes') + toUsdc(s.no) * shareValue(m, 'no');
    }
    r.pnl = received + open - paid;
  }
  return [...by.values()];
}

/** USDC deposited into a market's vault since `since` (funding activity, for "Trending"). */
export function fundedSince(events: LedgerEvent[], id: number, since: number): number {
  let v = 0n;
  for (const e of events) if (e.market === id && e.ts >= since && e.kind === 'fund') v += e.usdc ?? 0n;
  return toUsdc(v);
}

export interface WalletStats {
  address: string;
  /** Within the period: USDC value of buys and sells (fees included), their count, and USDC funded less refunds. */
  volume: number;
  trades: number;
  funded: number;
  /** P/L realized within the period: from shares sold, merged or redeemed, and shares held when their market settled. */
  realized: number;
  /** Every realized P/L, whenever it happened (equals `realized` for the all-time view). */
  realizedAllTime: number;
  /** Now: shares in markets that haven't settled, at today's price, minus their average cost. */
  unrealized: number;
  /** All time: USDC spent on buys and pair mints. */
  paid: number;
  /** All time: settled markets the wallet bought into, and those where it got back more than it paid. */
  settled: number;
  won: number;
  /** All time, per market traded: USDC paid and received, P/L realized and still unrealized. */
  markets: MarketResult[];
}

export interface MarketResult {
  id: number;
  paid: number;
  received: number;
  realized: number;
  unrealized: number;
}

interface Holding {
  qty: bigint;
  /** Average cost of the shares still held; set to their payout when the market settles. */
  cost: number;
}

/**
 * Every wallet's trading results, replayed from the event log in order with average cost.
 *
 * A position's P/L is realized when its shares are sold, merged or redeemed, or when its market settles:
 * the payout is final then, collected or not. Everything else is unrealized, at today's price. For every
 * wallet, realized + unrealized equals what `leaderboard` calls P/L (received + held at today's value −
 * paid); tests/protocol/indexer.test.ts checks that. Shares moved between wallets outside the program
 * aren't in the log, so they aren't followed.
 *
 * `since` limits volume, trades, funded and `realized` to events from then on; everything else is all-time.
 */
export function walletStats(events: LedgerEvent[], markets: MarketAcct[], opts: { since?: number; exclude?: string[]; only?: string } = {}): WalletStats[] {
  const since = opts.since ?? -Infinity;
  const exclude = new Set(opts.exclude ?? []);
  const byId = new Map(markets.map((m) => [m.id, m]));
  const wallets = new Map<string, { s: WalletStats; pos: Map<string, Holding>; perMarket: Map<number, MarketResult> }>();
  /** market id → wallets that ever held shares in it (to settle them). */
  const holders = new Map<number, Set<string>>();
  const settledSeen = new Set<number>();

  const walletOf = (a: string) => {
    let w = wallets.get(a);
    if (!w) {
      w = {
        s: { address: a, volume: 0, trades: 0, funded: 0, realized: 0, realizedAllTime: 0, unrealized: 0, paid: 0, settled: 0, won: 0, markets: [] },
        pos: new Map(),
        perMarket: new Map(),
      };
      wallets.set(a, w);
    }
    return w;
  };
  const holding = (w: ReturnType<typeof walletOf>, id: number, side: Side) => {
    const k = `${id}:${side}`;
    let h = w.pos.get(k);
    if (!h) {
      w.pos.set(k, (h = { qty: 0n, cost: 0 }));
      let set = holders.get(id);
      if (!set) holders.set(id, (set = new Set()));
      set.add(w.s.address);
    }
    return h;
  };
  const flows = (w: ReturnType<typeof walletOf>, id: number) => {
    let f = w.perMarket.get(id);
    if (!f) w.perMarket.set(id, (f = { id, paid: 0, received: 0, realized: 0, unrealized: 0 }));
    return f;
  };
  /** Removes `qty` shares at average cost; returns the cost removed. */
  const reduce = (h: Holding, qty: bigint) => {
    if (h.qty === 0n || qty === 0n) return 0;
    const take = qty > h.qty ? h.qty : qty;
    const cost = (h.cost * Number(take)) / Number(h.qty);
    h.cost -= cost;
    h.qty -= take;
    return cost;
  };
  const realize = (w: ReturnType<typeof walletOf>, id: number, ts: number, amount: number) => {
    w.s.realizedAllTime += amount;
    flows(w, id).realized += amount;
    if (ts >= since) w.s.realized += amount;
  };
  /** One share's payout once the market has settled with `outcome`. */
  const payout = (outcome: string, side: Side) => Number(redeemValue(outcome as Outcome, side, UNIT)) / Number(UNIT);

  // Stable sort: events of one transaction keep their order.
  for (const e of [...events].sort((a, b) => a.ts - b.ts)) {
    if (e.kind === 'settle') {
      // Everyone still holding shares realizes their payout now; a later redemption then nets zero.
      if (!e.outcome) continue;
      settledSeen.add(e.market);
      for (const a of holders.get(e.market) ?? []) {
        const w = walletOf(a);
        for (const side of ['yes', 'no'] as Side[]) {
          const h = w.pos.get(`${e.market}:${side}`);
          if (!h || h.qty === 0n) continue;
          const value = toUsdc(h.qty) * payout(e.outcome, side);
          realize(w, e.market, e.ts, value - h.cost);
          h.cost = value;
        }
      }
      continue;
    }
    if (exclude.has(e.who) || (opts.only && e.who !== opts.only)) continue;
    const usdc = toUsdc(e.usdc ?? 0n);
    const inPeriod = e.ts >= since;
    switch (e.kind) {
      case 'buy':
      case 'sell': {
        if (!e.side) break;
        const w = walletOf(e.who);
        if (inPeriod) {
          w.s.volume += toUsdc(tradeUsdc(e));
          w.s.trades += 1;
        }
        const h = holding(w, e.market, e.side);
        if (e.kind === 'buy') {
          h.qty += e.shares ?? 0n;
          h.cost += usdc;
          w.s.paid += usdc;
          flows(w, e.market).paid += usdc;
        } else {
          realize(w, e.market, e.ts, usdc - reduce(h, e.shares ?? 0n));
          flows(w, e.market).received += usdc;
        }
        break;
      }
      case 'mint': {
        // A pair costs 1 USDC; its cost is split between the sides at the price when it was minted.
        const w = walletOf(e.who);
        const p = (e.yesBps ?? 5_000) / 10_000;
        const y = holding(w, e.market, 'yes');
        const n = holding(w, e.market, 'no');
        y.qty += e.shares ?? 0n;
        n.qty += e.shares ?? 0n;
        y.cost += usdc * p;
        n.cost += usdc * (1 - p);
        w.s.paid += usdc;
        flows(w, e.market).paid += usdc;
        break;
      }
      case 'merge': {
        const w = walletOf(e.who);
        const q = e.shares ?? 0n;
        const cost = reduce(holding(w, e.market, 'yes'), q) + reduce(holding(w, e.market, 'no'), q);
        realize(w, e.market, e.ts, usdc - cost);
        flows(w, e.market).received += usdc;
        break;
      }
      case 'redeem': {
        const w = walletOf(e.who);
        let cost = 0;
        for (const side of ['yes', 'no'] as Side[]) {
          const h = holding(w, e.market, side);
          cost += h.cost;
          h.qty = 0n;
          h.cost = 0;
        }
        realize(w, e.market, e.ts, usdc - cost);
        flows(w, e.market).received += usdc;
        break;
      }
      case 'fund':
        if (inPeriod) walletOf(e.who).s.funded += usdc;
        break;
      case 'refund':
        // A refund returns a deposit from a vault that never reached its target: it backed nothing.
        if (inPeriod) walletOf(e.who).s.funded -= usdc;
        break;
    }
  }

  for (const w of wallets.values()) {
    for (const [k, h] of w.pos) {
      if (h.qty === 0n) continue;
      const [id, side] = k.split(':') as [string, Side];
      const m = byId.get(Number(id));
      if (!m) continue;
      const value = toUsdc(h.qty) * shareValue(m, side);
      if (m.state !== 'settled') {
        w.s.unrealized += value - h.cost;
        flows(w, m.id).unrealized += value - h.cost;
      } else if (!settledSeen.has(m.id)) {
        // Settled, but its settlement isn't in the history read so far: final all the same, time unknown.
        w.s.realizedAllTime += value - h.cost;
        flows(w, m.id).realized += value - h.cost;
      }
    }
    w.s.markets = [...w.perMarket.values()];
    if (since === -Infinity) w.s.realized = w.s.realizedAllTime;
    for (const [id, f] of w.perMarket) {
      const m = byId.get(id);
      if (!m || m.state !== 'settled' || f.paid <= 0) continue;
      let held = 0;
      for (const side of ['yes', 'no'] as Side[]) {
        const h = w.pos.get(`${id}:${side}`);
        if (h && h.qty > 0n) held += toUsdc(h.qty) * shareValue(m, side);
      }
      w.s.settled += 1;
      if (f.received + held - f.paid > 0.005) w.s.won += 1;
    }
  }
  return [...wallets.values()].map((w) => w.s);
}

export function fundingPrice(m: MarketAcct): number {
  // p(s) = 1 + 2·D·s / S_T²
  const d = Number(m.target - m.supplyAtTarget);
  const st = Number(m.supplyAtTarget);
  return 1 + (2 * d * Number(m.lpSupply)) / (st * st);
}

export const bpsToFraction = (b: bigint) => Number(b) / Number(BPS);
