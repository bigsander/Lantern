/**
 * Preview ledger: the Lantern program's instructions, run in the browser.
 *
 * Same accounts, same state machine, same checks, same error codes and the same integer math as
 * programs/lantern (Rust). Each instruction is atomic: if any check fails, nothing changes, like a
 * failed transaction. When the program is deployed, the app swaps this for real transactions and
 * nothing above src/data and src/lib/tx changes.
 */
import {
  BPS, MathError, UNIT, buy as poolBuy, curveBuy, initialPool, lpClaim, lpInventoryValue, makeCurve, redeemValue,
  sell as poolSell, splitFee, type Outcome, type Pool, type Side,
} from './math.ts';

export const DAY = 86_400;

/** Protocol parameters (Config.params on-chain). */
export const PARAMS = {
  feeBps: 150n,
  lpFeeShareBps: 8_000n,
  curveEndPriceBps: 20_000n,
  proposalBond: 25n * UNIT,
  challengeBond: 100n * UNIT,
  minTarget: 1_000n * UNIT,
  maxTarget: 1_000_000n * UNIT,
  maxFundingPeriod: 14 * DAY,
  minTradingPeriod: DAY,
  resolutionPeriod: 7 * DAY,
  challengePeriod: 2 * DAY,
  arbitrationPeriod: 7 * DAY,
} as const;

/**
 * Devnet's Config.params: the same as PARAMS but with short windows, so a test market can run its
 * whole life (fund, trade, close, resolve, challenge, settle) in a few minutes. Markets copy these
 * when they're proposed, so changing them never affects a market that already exists.
 * scripts/devnet-smoke.ts sets them on devnet with update_config.
 */
export const DEVNET_PARAMS = {
  ...PARAMS,
  /** Trading can close 30 s after funding ends (mainnet: a day). */
  minTradingPeriod: 30,
  /** 1 minute to challenge a proposed outcome (mainnet: 48 hours). */
  challengePeriod: 60,
  /** 5 minutes for the arbitrator to rule on a challenge (mainnet: 7 days). */
  arbitrationPeriod: 5 * 60,
} as const;

/** Arbitrator multisig and the default resolver council (sample keys in the preview). */
export const ARBITRATOR = 'ArbtrQ7mU6g8k5qWcZJ4cY2HxQ3n1sVd7sLe5TpKw9';
export const RESOLVER_COUNCIL = 'RsvrCnc4gT7mQ2wXz8kB6nH3pY5vD9sFa1KqLm7uWe';

export type MarketState = 'funding' | 'trading' | 'resolving' | 'disputed' | 'settled' | 'cancelled';
export type OutcomeName = 'unresolved' | Outcome;

/** One market account (Market PDA) plus its vault balance and off-chain metadata. */
export interface MarketAcct {
  id: number;
  slug: string;
  /** On-chain Market account address (chain snapshots only; the preview ledger has none). */
  address?: string;
  proposer: string;
  resolver: string;
  question: string;
  rules: string;
  source: string;
  category: string;
  state: MarketState;
  createdTs: number;
  fundingDeadline: number;
  closeTs: number;
  resolveBy: number;
  feeBps: bigint;
  lpFeeShareBps: bigint;
  yesPriceBps: bigint;
  challengePeriod: number;
  arbitrationPeriod: number;
  challengeBond: bigint;
  target: bigint;
  supplyAtTarget: bigint;
  lpSupply: bigint;
  raised: bigint;
  backers: number;
  yesReserve: bigint;
  noReserve: bigint;
  residualYes: bigint;
  residualNo: bigint;
  pairs: bigint;
  lpFees: bigint;
  volume: bigint;
  proposalBondHeld: bigint;
  challengeBondHeld: bigint;
  challenger: string | null;
  forfeited: bigint;
  proposedOutcome: OutcomeName;
  proposedTs: number;
  outcome: OutcomeName;
  settledTs: number;
  usersRemaining: bigint;
  lpTotal: bigint;
  lpClaimed: bigint;
  /** USDC in the market's vault token account. */
  vault: bigint;
}

export type EventKind =
  | 'propose' | 'fund' | 'graduate' | 'cancel' | 'refund' | 'buy' | 'sell' | 'mint' | 'merge'
  | 'propose_resolution' | 'challenge' | 'settle' | 'redeem' | 'claim_lp' | 'claim_bond';

/** What Anchor's emit! gives the indexer. */
export interface LedgerEvent {
  ts: number;
  market: number;
  kind: EventKind;
  who: string;
  side?: Side;
  usdc?: bigint;
  shares?: bigint;
  fee?: bigint;
  /** Yes price after the event, in bps of 1 USDC (trades and graduation). */
  yesBps?: number;
  outcome?: OutcomeName;
  /** The transaction's signature, for an explorer link. On-chain history only: the preview ledger has none. */
  sig?: string;
}

export interface LedgerData {
  version: 1;
  seededAt: number;
  clockOffset: number;
  markets: MarketAcct[];
  usdc: Record<string, bigint>;
  shares: Record<string, { yes: bigint; no: bigint }>;
  lp: Record<string, { deposited: bigint; shares: bigint }>;
  treasury: bigint;
  granted: Record<string, true>;
  events: LedgerEvent[];
}

/** Error names match programs/lantern/src/errors.rs, plus the token program's insufficient funds. */
export type LedgerErrorCode =
  | 'InvalidQuestion' | 'InvalidTarget' | 'InvalidPrice' | 'InvalidTimes' | 'InvalidParams' | 'WrongState'
  | 'FundingClosed' | 'FundingStillOpen' | 'TradingClosed' | 'TradingStillOpen' | 'ResolutionWindowOver'
  | 'ChallengeWindowOver' | 'NotFinalizable' | 'ArbitrationWindowOver' | 'NotResolver' | 'NotArbitrator'
  | 'InvalidOutcome' | 'ZeroAmount' | 'SlippageExceeded' | 'InsufficientLiquidity' | 'TargetReached'
  | 'NothingToClaim' | 'Overflow' | 'Insolvent' | 'InsufficientFunds' | 'NotFound';

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  constructor(code: LedgerErrorCode) {
    super(code);
    this.code = code;
  }
}

/** The instruction a call maps to, for the "what gets signed" view in the UI. */
export interface IxInfo {
  name: string;
  accounts: string[];
  args: [string, string][];
}

export const IX_ACCOUNTS: Record<string, string[]> = {
  propose_market: ['proposer', 'config', 'usdc_mint', 'market', 'vault', 'yes_mint', 'no_mint', 'proposer_usdc', 'token_program', 'system_program'],
  fund: ['backer', 'market', 'position', 'vault', 'usdc_mint', 'backer_usdc', 'token_program', 'system_program'],
  cancel_unfunded: ['market'],
  refund: ['backer', 'market', 'position', 'vault', 'usdc_mint', 'backer_usdc', 'token_program'],
  buy: ['trader', 'config', 'market', 'vault', 'yes_mint', 'no_mint', 'usdc_mint', 'trader_usdc', 'trader_yes', 'trader_no', 'treasury', 'token_program', 'associated_token_program', 'system_program'],
  propose_resolution: ['resolver', 'market'],
  challenge: ['challenger', 'market', 'vault', 'usdc_mint', 'challenger_usdc', 'token_program'],
  arbitrate: ['arbitrator', 'config', 'market'],
  finalize: ['market'],
  redeem: ['owner', 'market', 'vault', 'yes_mint', 'no_mint', 'usdc_mint', 'owner_usdc', 'owner_yes', 'owner_no', 'token_program'],
  claim_lp: ['owner', 'market', 'position', 'vault', 'usdc_mint', 'owner_usdc', 'token_program'],
  claim_bond: ['claimant', 'market', 'vault', 'usdc_mint', 'claimant_usdc', 'token_program'],
};
IX_ACCOUNTS.sell = IX_ACCOUNTS.buy;
IX_ACCOUNTS.mint_pair = IX_ACCOUNTS.buy;
IX_ACCOUNTS.merge_pair = IX_ACCOUNTS.buy;

const ix = (name: string, args: [string, string][] = []): IxInfo => ({ name, accounts: IX_ACCOUNTS[name], args });

function fail(code: LedgerErrorCode): never {
  throw new LedgerError(code);
}
function req(cond: unknown, code: LedgerErrorCode): asserts cond {
  if (!cond) fail(code);
}
function math<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof MathError) fail(e.code);
    throw e;
  }
}
const bytes = (s: string) => new TextEncoder().encode(s).length;
export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);

export function emptyLedger(): LedgerData {
  return { version: 1, seededAt: 0, clockOffset: 0, markets: [], usdc: {}, shares: {}, lp: {}, treasury: 0n, granted: {}, events: [] };
}

export interface ProposeArgs {
  question: string;
  rules: string;
  source: string;
  category: string;
  resolver: string;
  fundingDeadline: number;
  closeTs: number;
  target: bigint;
  yesPriceBps: bigint;
  slug?: string;
}

export class Ledger {
  data: LedgerData;
  /** Fixed clock for seeding and tests; null = real time + clockOffset. */
  fixedNow: number | null = null;
  /** Seeding only: skip rollback snapshots (every seeded instruction is known to succeed). */
  skipSnapshots = false;

  constructor(data?: LedgerData) {
    this.data = data ?? emptyLedger();
  }

  now(): number {
    return this.fixedNow ?? Math.floor(Date.now() / 1000) + this.data.clockOffset;
  }

  /* ─────────── reads ─────────── */

  market(id: number): MarketAcct {
    const m = this.data.markets[id];
    if (!m) fail('NotFound');
    return m;
  }
  bySlug(slug: string): MarketAcct | undefined {
    return this.data.markets.find((m) => m.slug === slug);
  }
  usdc(owner: string): bigint {
    return this.data.usdc[owner] ?? 0n;
  }
  shares(id: number, owner: string): { yes: bigint; no: bigint } {
    return this.data.shares[`${id}:${owner}`] ?? { yes: 0n, no: 0n };
  }
  lp(id: number, owner: string): { deposited: bigint; shares: bigint } | null {
    return this.data.lp[`${id}:${owner}`] ?? null;
  }
  pool(m: MarketAcct): Pool {
    return { yes: m.yesReserve, no: m.noReserve };
  }
  /** Outcome shares held by traders (outside the vault). */
  held(m: MarketAcct): { yes: bigint; no: bigint } {
    return { yes: m.pairs - m.yesReserve - m.residualYes, no: m.pairs - m.noReserve - m.residualNo };
  }
  /** Same as Market::liability() on-chain. */
  liability(m: MarketAcct): bigint {
    const bonds = m.proposalBondHeld + m.challengeBondHeld;
    switch (m.state) {
      case 'funding':
      case 'cancelled':
        return m.raised + bonds;
      case 'trading':
      case 'resolving':
      case 'disputed':
        return m.pairs + m.lpFees + bonds;
      case 'settled':
        return m.usersRemaining + (m.lpTotal - m.lpClaimed) + bonds;
    }
  }

  /** Test USDC for a wallet's first visit to the preview (no real money involved). */
  grantTestUsdc(owner: string, amount: bigint): boolean {
    if (this.data.granted[owner]) return false;
    this.data.granted[owner] = true;
    this.data.usdc[owner] = this.usdc(owner) + amount;
    return true;
  }

  /** Several instructions in one transaction: all of them land, or none do. */
  transaction<T>(fn: () => T): T {
    return this.atomic(fn);
  }

  /* ─────────── internals ─────────── */

  /** Run an instruction; on any error restore the previous state, like a failed transaction. */
  private atomic<T>(fn: () => T): T {
    if (this.skipSnapshots) return fn();
    const { events, ...rest } = this.data;
    const snap = structuredClone(rest);
    const len = events.length;
    try {
      return fn();
    } catch (e) {
      // Restore in place so anyone holding a market object still sees the true state.
      const live = this.data.markets;
      live.length = snap.markets.length;
      snap.markets.forEach((m, i) => (live[i] ? Object.assign(live[i], m) : (live[i] = m)));
      const { markets: _restored, ...others } = snap;
      Object.assign(this.data, others);
      this.data.events.length = len;
      throw e;
    }
  }
  private debit(owner: string, amount: bigint) {
    req(this.usdc(owner) >= amount, 'InsufficientFunds');
    this.data.usdc[owner] = this.usdc(owner) - amount;
  }
  private credit(owner: string, amount: bigint) {
    this.data.usdc[owner] = this.usdc(owner) + amount;
  }
  private payOut(m: MarketAcct, to: string, amount: bigint) {
    req(m.vault >= amount, 'Insolvent');
    m.vault -= amount;
    this.credit(to, amount);
  }
  private moveShares(m: MarketAcct, owner: string, side: Side, delta: bigint) {
    const key = `${m.id}:${owner}`;
    const cur = this.data.shares[key] ?? { yes: 0n, no: 0n };
    const next = cur[side] + delta;
    req(next >= 0n, 'InsufficientFunds');
    this.data.shares[key] = { ...cur, [side]: next };
  }
  private solvent(m: MarketAcct) {
    req(m.vault >= this.liability(m), 'Insolvent');
  }
  private log(e: Omit<LedgerEvent, 'ts'>) {
    this.data.events.push({ ts: this.now(), ...e });
  }
  private yesBps(m: MarketAcct): number {
    return Number((m.noReserve * BPS) / (m.yesReserve + m.noReserve));
  }

  /* ─────────── instructions ─────────── */

  proposeMarket(proposer: string, a: ProposeArgs): { id: number; slug: string; ix: IxInfo } {
    return this.atomic(() => {
      const now = this.now();
      const question = a.question.trim();
      req(bytes(question) >= 10 && bytes(question) <= 160, 'InvalidQuestion');
      req(a.target >= PARAMS.minTarget && a.target <= PARAMS.maxTarget, 'InvalidTarget');
      req(a.yesPriceBps >= 500n && a.yesPriceBps <= 9_500n, 'InvalidPrice');
      req(a.fundingDeadline > now && a.fundingDeadline <= now + PARAMS.maxFundingPeriod, 'InvalidTimes');
      req(a.closeTs >= a.fundingDeadline + PARAMS.minTradingPeriod, 'InvalidTimes');
      req(a.closeTs <= now + 5 * 365 * DAY, 'InvalidTimes');
      const curve = math(() => makeCurve(a.target, PARAMS.curveEndPriceBps));
      this.debit(proposer, PARAMS.proposalBond);

      const id = this.data.markets.length;
      let slug = a.slug ?? `${slugify(question)}-${id}`;
      if (this.bySlug(slug)) slug = `${slug}-${id}`;
      const m: MarketAcct = {
        id, slug, proposer, resolver: a.resolver, question, rules: a.rules.trim(), source: a.source.trim(), category: a.category,
        state: 'funding', createdTs: now, fundingDeadline: a.fundingDeadline, closeTs: a.closeTs, resolveBy: a.closeTs + PARAMS.resolutionPeriod,
        feeBps: PARAMS.feeBps, lpFeeShareBps: PARAMS.lpFeeShareBps, yesPriceBps: a.yesPriceBps,
        challengePeriod: PARAMS.challengePeriod, arbitrationPeriod: PARAMS.arbitrationPeriod, challengeBond: PARAMS.challengeBond,
        target: curve.target, supplyAtTarget: curve.supplyAtTarget, lpSupply: 0n, raised: 0n, backers: 0,
        yesReserve: 0n, noReserve: 0n, residualYes: 0n, residualNo: 0n, pairs: 0n, lpFees: 0n, volume: 0n,
        proposalBondHeld: PARAMS.proposalBond, challengeBondHeld: 0n, challenger: null, forfeited: 0n,
        proposedOutcome: 'unresolved', proposedTs: 0, outcome: 'unresolved', settledTs: 0,
        usersRemaining: 0n, lpTotal: 0n, lpClaimed: 0n, vault: PARAMS.proposalBond,
      };
      this.data.markets.push(m);
      this.solvent(m);
      this.log({ market: id, kind: 'propose', who: proposer, usdc: PARAMS.proposalBond });
      return { id, slug, ix: ix('propose_market', [['question', question], ['target', a.target.toString()], ['yes_price_bps', a.yesPriceBps.toString()]]) };
    });
  }

  fund(id: number, backer: string, amount: bigint, minLpOut: bigint): { shares: bigint; cost: bigint; graduated: boolean; ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(m.state === 'funding', 'WrongState');
      req(this.now() < m.fundingDeadline, 'FundingClosed');
      const b = math(() => curveBuy(m, m.lpSupply, amount));
      req(b.shares > 0n, 'ZeroAmount');
      req(b.shares >= minLpOut, 'SlippageExceeded');
      this.debit(backer, b.cost);
      m.vault += b.cost;

      const key = `${id}:${backer}`;
      const pos = this.data.lp[key];
      if (!pos) m.backers += 1;
      this.data.lp[key] = { deposited: (pos?.deposited ?? 0n) + b.cost, shares: (pos?.shares ?? 0n) + b.shares };
      m.raised += b.cost;
      m.lpSupply += b.shares;
      this.log({ market: id, kind: 'fund', who: backer, usdc: b.cost, shares: b.shares });

      let graduated = false;
      if (m.lpSupply === m.supplyAtTarget) {
        const ip = math(() => initialPool(m.target, m.yesPriceBps));
        m.yesReserve = ip.yes;
        m.noReserve = ip.no;
        m.residualYes = ip.residualYes;
        m.residualNo = ip.residualNo;
        m.pairs = m.target;
        m.state = 'trading';
        graduated = true;
        this.log({ market: id, kind: 'graduate', who: backer, yesBps: this.yesBps(m) });
      }
      this.solvent(m);
      return { shares: b.shares, cost: b.cost, graduated, ix: ix('fund', [['amount', amount.toString()], ['min_lp_out', minLpOut.toString()]]) };
    });
  }

  cancelUnfunded(id: number, caller: string): { ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(m.state === 'funding', 'WrongState');
      req(this.now() >= m.fundingDeadline, 'FundingStillOpen');
      m.state = 'cancelled';
      this.log({ market: id, kind: 'cancel', who: caller, usdc: m.raised });
      return { ix: ix('cancel_unfunded') };
    });
  }

  refund(id: number, backer: string): { amount: bigint; ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(m.state === 'cancelled', 'WrongState');
      const pos = this.lp(id, backer);
      req(pos && pos.deposited > 0n, 'NothingToClaim');
      this.payOut(m, backer, pos.deposited);
      m.raised -= pos.deposited;
      delete this.data.lp[`${id}:${backer}`];
      this.solvent(m);
      this.log({ market: id, kind: 'refund', who: backer, usdc: pos.deposited });
      return { amount: pos.deposited, ix: ix('refund') };
    });
  }

  buy(id: number, trader: string, side: Side, amountIn: bigint, minSharesOut: bigint): { shares: bigint; fee: bigint; ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(m.state === 'trading' && this.now() < m.closeTs, 'TradingClosed');
      const r = math(() => poolBuy(this.pool(m), side, amountIn, m.feeBps));
      req(r.shares >= minSharesOut, 'SlippageExceeded');
      const f = splitFee(r.fee, m.lpFeeShareBps);
      this.debit(trader, amountIn);
      m.vault += amountIn - f.protocol;
      this.data.treasury += f.protocol;
      this.moveShares(m, trader, side, r.shares);
      m.yesReserve = r.pool.yes;
      m.noReserve = r.pool.no;
      m.pairs += r.netIn;
      m.lpFees += f.lp;
      m.volume += amountIn;
      this.solvent(m);
      this.log({ market: id, kind: 'buy', who: trader, side, usdc: amountIn, shares: r.shares, fee: r.fee, yesBps: this.yesBps(m) });
      return { shares: r.shares, fee: r.fee, ix: ix('buy', [['side', side], ['amount_in', amountIn.toString()], ['min_shares_out', minSharesOut.toString()]]) };
    });
  }

  sell(id: number, trader: string, side: Side, sharesIn: bigint, minAmountOut: bigint): { amountOut: bigint; fee: bigint; ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(m.state === 'trading' && this.now() < m.closeTs, 'TradingClosed');
      const r = math(() => poolSell(this.pool(m), side, sharesIn, m.feeBps));
      req(r.amountOut >= minAmountOut, 'SlippageExceeded');
      const f = splitFee(r.fee, m.lpFeeShareBps);
      this.moveShares(m, trader, side, -sharesIn);
      this.payOut(m, trader, r.amountOut);
      m.vault -= f.protocol;
      this.data.treasury += f.protocol;
      m.yesReserve = r.pool.yes;
      m.noReserve = r.pool.no;
      m.pairs -= r.gross;
      m.lpFees += f.lp;
      m.volume += r.gross;
      this.solvent(m);
      this.log({ market: id, kind: 'sell', who: trader, side, usdc: r.amountOut, shares: sharesIn, fee: r.fee, yesBps: this.yesBps(m) });
      return { amountOut: r.amountOut, fee: r.fee, ix: ix('sell', [['side', side], ['shares_in', sharesIn.toString()], ['min_amount_out', minAmountOut.toString()]]) };
    });
  }

  mintPair(id: number, trader: string, amount: bigint): { ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(amount > 0n, 'ZeroAmount');
      req(m.state === 'trading' && this.now() < m.closeTs, 'TradingClosed');
      this.debit(trader, amount);
      m.vault += amount;
      this.moveShares(m, trader, 'yes', amount);
      this.moveShares(m, trader, 'no', amount);
      m.pairs += amount;
      this.solvent(m);
      this.log({ market: id, kind: 'mint', who: trader, usdc: amount, shares: amount, yesBps: this.yesBps(m) });
      return { ix: ix('mint_pair', [['amount', amount.toString()]]) };
    });
  }

  mergePair(id: number, trader: string, amount: bigint): { ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(amount > 0n, 'ZeroAmount');
      req(m.state === 'trading' || m.state === 'resolving' || m.state === 'disputed', 'WrongState');
      this.moveShares(m, trader, 'yes', -amount);
      this.moveShares(m, trader, 'no', -amount);
      this.payOut(m, trader, amount);
      m.pairs -= amount;
      this.solvent(m);
      this.log({ market: id, kind: 'merge', who: trader, usdc: amount, shares: amount });
      return { ix: ix('merge_pair', [['amount', amount.toString()]]) };
    });
  }

  proposeResolution(id: number, resolver: string, outcome: Outcome): { ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(m.resolver === resolver, 'NotResolver');
      req(m.state === 'trading', 'WrongState');
      const now = this.now();
      req(now >= m.closeTs, 'TradingStillOpen');
      req(now <= m.resolveBy, 'ResolutionWindowOver');
      m.proposedOutcome = outcome;
      m.proposedTs = now;
      m.state = 'resolving';
      this.log({ market: id, kind: 'propose_resolution', who: resolver, outcome });
      return { ix: ix('propose_resolution', [['outcome', outcome]]) };
    });
  }

  challenge(id: number, challenger: string): { ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(m.state === 'resolving', 'WrongState');
      req(this.now() < m.proposedTs + m.challengePeriod, 'ChallengeWindowOver');
      this.debit(challenger, m.challengeBond);
      m.vault += m.challengeBond;
      m.challengeBondHeld = m.challengeBond;
      m.challenger = challenger;
      m.state = 'disputed';
      this.solvent(m);
      this.log({ market: id, kind: 'challenge', who: challenger, usdc: m.challengeBond });
      return { ix: ix('challenge') };
    });
  }

  arbitrate(id: number, arbitrator: string, outcome: Outcome): { ix: IxInfo } {
    return this.atomic(() => {
      req(arbitrator === ARBITRATOR, 'NotArbitrator');
      const m = this.market(id);
      req(m.state === 'disputed', 'WrongState');
      req(this.now() < m.proposedTs + m.challengePeriod + m.arbitrationPeriod, 'ArbitrationWindowOver');
      this.settle(m, outcome, outcome !== m.proposedOutcome, arbitrator);
      return { ix: ix('arbitrate', [['outcome', outcome]]) };
    });
  }

  /** Permissionless: settles any market whose clock has run out. */
  finalize(id: number, caller: string): { outcome: Outcome; ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      const now = this.now();
      if (m.state === 'resolving' && now >= m.proposedTs + m.challengePeriod) this.settle(m, m.proposedOutcome as Outcome, false, caller);
      else if (m.state === 'disputed' && now >= m.proposedTs + m.challengePeriod + m.arbitrationPeriod) this.settle(m, 'invalid', true, caller);
      else if (m.state === 'trading' && now > m.resolveBy) this.settle(m, 'invalid', false, caller);
      else fail('NotFinalizable');
      return { outcome: m.outcome as Outcome, ix: ix('finalize') };
    });
  }

  private settle(m: MarketAcct, outcome: Outcome, challengeUpheld: boolean, who: string) {
    if (outcome === 'invalid') {
      m.forfeited += m.proposalBondHeld;
      m.proposalBondHeld = 0n;
    }
    if (m.challengeBondHeld > 0n && !challengeUpheld) {
      m.forfeited += m.challengeBondHeld;
      m.challengeBondHeld = 0n;
    }
    const h = this.held(m);
    m.usersRemaining = outcome === 'yes' ? h.yes : outcome === 'no' ? h.no : h.yes / 2n + h.no / 2n;
    m.lpTotal = lpInventoryValue(outcome, this.pool(m), m.residualYes, m.residualNo) + m.lpFees + m.forfeited;
    m.outcome = outcome;
    m.state = 'settled';
    m.settledTs = this.now();
    this.solvent(m);
    this.log({ market: m.id, kind: 'settle', who, outcome });
  }

  redeem(id: number, owner: string): { amount: bigint; ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(m.state === 'settled', 'WrongState');
      const s = this.shares(id, owner);
      req(s.yes > 0n || s.no > 0n, 'NothingToClaim');
      const o = m.outcome as Outcome;
      const amount = redeemValue(o, 'yes', s.yes) + redeemValue(o, 'no', s.no);
      this.moveShares(m, owner, 'yes', -s.yes);
      this.moveShares(m, owner, 'no', -s.no);
      this.payOut(m, owner, amount);
      m.usersRemaining = m.usersRemaining > amount ? m.usersRemaining - amount : 0n;
      this.solvent(m);
      this.log({ market: id, kind: 'redeem', who: owner, usdc: amount, shares: s.yes + s.no });
      return { amount, ix: ix('redeem') };
    });
  }

  claimLp(id: number, owner: string): { amount: bigint; ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      req(m.state === 'settled', 'WrongState');
      const pos = this.lp(id, owner);
      req(pos && pos.shares > 0n, 'NothingToClaim');
      const amount = lpClaim(m.lpTotal, pos.shares, m.lpSupply);
      this.payOut(m, owner, amount);
      m.lpClaimed += amount;
      delete this.data.lp[`${id}:${owner}`];
      this.solvent(m);
      this.log({ market: id, kind: 'claim_lp', who: owner, usdc: amount, shares: pos.shares });
      return { amount, ix: ix('claim_lp') };
    });
  }

  claimBond(id: number, claimant: string): { amount: bigint; ix: IxInfo } {
    return this.atomic(() => {
      const m = this.market(id);
      const proposerOk = claimant === m.proposer && m.proposalBondHeld > 0n
        && (m.state === 'cancelled' || (m.state === 'settled' && m.outcome !== 'invalid'));
      const challengerOk = claimant === m.challenger && m.challengeBondHeld > 0n && m.state === 'settled';
      const amount = (proposerOk ? m.proposalBondHeld : 0n) + (challengerOk ? m.challengeBondHeld : 0n);
      req(amount > 0n, 'NothingToClaim');
      this.payOut(m, claimant, amount);
      if (proposerOk) m.proposalBondHeld = 0n;
      if (challengerOk) m.challengeBondHeld = 0n;
      this.solvent(m);
      this.log({ market: id, kind: 'claim_bond', who: claimant, usdc: amount });
      return { amount, ix: ix('claim_bond') };
    });
  }

  /* ─────────── quotes (read-only, same math) ─────────── */

  /** What the LPs' stake is worth now if the market settled at today's prices (estimate). */
  lpMarkValue(m: MarketAcct): bigint {
    if (m.state === 'funding' || m.state === 'cancelled') return m.raised;
    if (m.state === 'settled') return m.lpTotal - m.lpClaimed;
    const pYes = (m.noReserve * BPS) / (m.yesReserve + m.noReserve);
    const yes = m.yesReserve + m.residualYes;
    const no = m.noReserve + m.residualNo;
    return (yes * pYes + no * (BPS - pYes)) / BPS + m.lpFees;
  }
}

/* ─────────── persistence (bigints as strings) ─────────── */

export function serialize(d: LedgerData): string {
  return JSON.stringify(d, (_k, v) => (typeof v === 'bigint' ? { $n: v.toString() } : v));
}

export function deserialize(s: string): LedgerData {
  return JSON.parse(s, (_k, v) => (v && typeof v === 'object' && typeof v.$n === 'string' && Object.keys(v).length === 1 ? BigInt(v.$n) : v));
}
