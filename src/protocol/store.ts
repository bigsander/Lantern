/**
 * The ledger the app reads.
 *
 * Preview ledger: loaded from (and saved to) localStorage, seeded on first visit, shared across tabs,
 * with a small live-activity simulator so prices move like a real market.
 *
 * On-chain (mainnet or devnet): a snapshot of the chain (markets, vaults, LP positions, every program event, and the
 * connected wallet's balances) in the same LedgerData shape, refreshed every 20 seconds while the
 * tab is visible and right after each transaction. The web3 code loads on demand.
 */
import { useSyncExternalStore } from 'react';
import { DEMO_ADDRESS, DEMO_USDC, ON_CHAIN, SHOW_SAMPLE_MARKETS } from '../config';
import { setClockOffset } from '../lib/format';
import { UNIT } from './math.ts';
import { DAY, Ledger, deserialize, serialize, type MarketAcct } from './ledger.ts';
import { BOTS, seedLedger } from './seed.ts';
import { yesPrice } from './indexer.ts';

const KEY = 'lantern-ledger-v1';
/** A fresh sample world every week, so dates in it stay believable. */
const MAX_AGE = 7 * DAY;
export const TEST_USDC_GRANT = 1_250;

let ledger: Ledger | null = null;
let version = 0;
const listeners = new Set<() => void>();

function persist(l: Ledger) {
  if (ON_CHAIN) return;
  try {
    localStorage.setItem(KEY, serialize(l.data));
  } catch {
    // Storage full or blocked: the ledger keeps working in memory for this visit.
  }
}

function load(): Ledger {
  if (ON_CHAIN) return new Ledger();
  const now = Math.floor(Date.now() / 1000);
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const d = deserialize(raw);
      if (d.version === 1 && now - d.seededAt < MAX_AGE) return new Ledger(d);
    }
  } catch {
    // Corrupt or unreadable: reseed below.
  }
  const l = seedLedger(new Ledger(), { now, demo: DEMO_ADDRESS, demoUsdc: DEMO_USDC });
  persist(l);
  return l;
}

export function getLedger(): Ledger {
  if (!ledger) {
    ledger = load();
    setClockOffset(ledger.data.clockOffset);
  }
  return ledger;
}

function notify() {
  version++;
  listeners.forEach((f) => f());
}

/** Call after every successful instruction: saves, and re-renders anything reading the ledger. */
export function commit() {
  if (ledger) setClockOffset(ledger.data.clockOffset);
  if (ledger) persist(ledger);
  notify();
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** Re-render when the ledger changes. Returns a counter to use as an effect/memo dependency. */
export function useLedgerVersion() {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

if (typeof window !== 'undefined' && !ON_CHAIN) {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try {
      ledger = new Ledger(deserialize(e.newValue));
      notify();
    } catch {
      // Ignore a half-written value from another tab.
    }
  });
}

/** Gives a wallet its preview balance the first time it connects. */
export function ensureTestUsdc(owner: string) {
  if (getLedger().grantTestUsdc(owner, BigInt(TEST_USDC_GRANT) * UNIT)) commit();
}

/** Preview tools: move the ledger clock forward to reach deadlines without waiting. */
export function advanceClock(seconds: number) {
  getLedger().data.clockOffset += seconds;
  commit();
}

/** Preview tools: throw away local changes and rebuild the sample world. */
export function resetLedger() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to remove.
  }
  ledger = null;
  getLedger();
  commit();
}

/* ── Sample markets shown next to the on-chain ones (config: INCLUDE_SEED_MARKETS_ON_MAINNET) ── */

/** Holds the sample world's own example positions: a random key owned by no one, like every sample address. */
const SAMPLE_HOLDER = 'JjPHNJTBKXPoQEpUacQSXiYPxp5PjECJAyVx5N5LqBuQ';
let samples: Ledger | null = null;

/**
 * On-chain builds with SHOW_SAMPLE_MARKETS: the preview's sample world, built in memory once per visit
 * and dated from then, so deadlines and countdowns are always current. Read-only: nothing runs on it,
 * nothing is saved, and nothing about it is ever sent to the chain.
 */
export function sampleLedger(): Ledger | null {
  if (!SHOW_SAMPLE_MARKETS) return null;
  return (samples ??= seedLedger(new Ledger(), { now: Math.floor(Date.now() / 1000), demo: SAMPLE_HOLDER, demoUsdc: 0 }));
}

/** The ledger a market's data lives in: the sample world for sample markets, the app's ledger otherwise. */
export function ledgerOf(m: { sample?: boolean }): Ledger {
  return (m.sample && sampleLedger()) || getLedger();
}

/* ── On-chain: snapshot of the chain ── */

let loaded = false;
let inflight: Promise<void> | null = null;
let queued: Promise<void> | null = null;
let watched: string | null = null;
/** The address whose balances the current snapshot includes (lags `watched` until a refresh lands). */
let snapshotWallet: string | null = null;
let lamports: number | null = null;
/** Settles when the first snapshot lands (or fails), for ready(). */
let first: { promise: Promise<void>; resolve: () => void; reject: (e: unknown) => void } | null = null;

const backend = () => import('./devnet/backend');

/** Reads are numbered when they start; an older read that lands late never overwrites a newer one. */
let started = 0;
let appliedSeq = 0;

async function read(events: boolean): Promise<void> {
  const seq = ++started;
  const wallet = watched;
  const s = await (await backend()).readSnapshot(wallet, events);
  if (seq < appliedSeq) return;
  appliedSeq = seq;
  getLedger().data = s.data;
  // Relative times ("closes in 45s") follow the chain's clock, like the deadlines they describe.
  setClockOffset(s.data.clockOffset);
  snapshotWallet = wallet;
  lamports = s.lamports;
  if (s.historyPending != null) historyPending = s.historyPending;
  loaded = true;
  first?.resolve();
  notify();
}

/**
 * On-chain: program transactions not yet read into history (volume, charts, P/L and the leaderboard
 * come from it). null until the first history read finishes; 0 once it's caught up.
 */
let historyPending: number | null = null;
export const historyBacklog = () => (ON_CHAIN ? historyPending : 0);

/**
 * Full read: accounts, balances and new history. One at a time; a call during a read queues one
 * more after it. On a first visit, a quick accounts-only read lands first so markets show at once.
 */
export function refresh(): Promise<void> {
  if (!ON_CHAIN) return Promise.resolve();
  if (inflight) {
    return (queued ??= inflight.catch(() => {}).then(() => {
      queued = null;
      return refresh();
    }));
  }
  const quickFirst = !loaded;
  // The first read retries twice (public RPCs rate-limit in bursts) before the page shows an error.
  const firstRead = async () => {
    for (let i = 0; ; i++) {
      try {
        return await read(false);
      } catch (e) {
        if (i >= 2) throw e;
        await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
      }
    }
  };
  const before = historyPending;
  let ok = false;
  inflight = (quickFirst ? firstRead() : Promise.resolve())
    .then(() => read(true))
    .then(() => {
      ok = true;
    })
    .catch((e) => {
      if (!loaded && first) {
        first.reject(e);
        first = null;
      }
      throw e;
    })
    .finally(() => {
      inflight = null;
      // History is behind (first visit, or after a rate limit): read the next chunk soon instead of
      // at the next 20 s poll, while the tab is visible. No progress (rate-limited) backs off.
      if (!ok || !historyPending || queued || typeof document === 'undefined' || document.visibilityState !== 'visible') return;
      catchUpDelay = before == null || historyPending < before ? 1_500 : Math.min(catchUpDelay * 2, 20_000);
      setTimeout(() => refresh().catch(() => {}), catchUpDelay);
    });
  return inflight;
}
let catchUpDelay = 1_500;

/**
 * Quick read: accounts and balances only, right away (not queued behind a history read). Used after
 * a transaction and when the wallet changes; history catches up on the next full read.
 */
export function refreshNow(): Promise<void> {
  if (!ON_CHAIN) return Promise.resolve();
  return read(false);
}

/** Resolves once the first chain snapshot has loaded (immediately on the preview ledger). */
export function ready(): Promise<void> {
  if (!ON_CHAIN || loaded) return Promise.resolve();
  if (!first) {
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)));
    first = { promise, resolve, reject };
    if (!inflight) refresh().catch(() => {});
  }
  return first.promise;
}

/** On-chain: include this wallet's balances in every snapshot. */
export function watchWallet(address: string | null) {
  if (!ON_CHAIN || address === watched) return;
  watched = address;
  // Read right away, even during the first load: the newest read wins, so its balances show.
  refreshNow().catch(() => {});
}

/** On-chain: the watched wallet's balances, once a snapshot that includes them has loaded. */
export function walletBalances(address: string | null): { usdc: bigint; sol: number | null } | null {
  if (!ON_CHAIN || !address || snapshotWallet !== address) return null;
  return { usdc: getLedger().usdc(address), sol: lamports == null ? null : lamports / 1e9 };
}

/**
 * Re-reads the chain (on-chain) or re-renders (preview) just after the ledger clock passes `ts`, so a
 * market page switches stage at its deadline instead of at the next poll. Returns a cancel function.
 */
export function wakeAt(ts: number): () => void {
  const ms = (ts - getLedger().now() + 1) * 1000;
  if (ms > 2 ** 31 - 1) return () => {};
  const t = setTimeout(() => (ON_CHAIN ? refreshNow().catch(notify) : notify()), Math.max(0, ms));
  return () => clearTimeout(t);
}

let polling: ReturnType<typeof setInterval> | null = null;

/** On-chain: refresh every 20 s while the tab is visible, and when it becomes visible again. */
export function startPolling() {
  if (!ON_CHAIN || polling || typeof document === 'undefined') return;
  polling = setInterval(() => {
    if (document.visibilityState === 'visible') refresh().catch(() => {});
  }, 20_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && loaded) refresh().catch(() => {});
  });
}

/* ── Live activity: sample traders keep trading while the tab is open (preview ledger only) ── */

let activity: ReturnType<typeof setTimeout> | null = null;

function tick() {
  const l = getLedger();
  const now = l.now();
  const open = l.data.markets.filter((m: MarketAcct) => m.state === 'trading' && now < m.closeTs);
  const bot = BOTS[Math.floor(Math.random() * BOTS.length)];
  try {
    if (open.length && Math.random() < 0.85) {
      const m = open[Math.floor(Math.random() * open.length)];
      const p = yesPrice(m);
      // Mild mean reversion plus noise: buys lean towards the less likely side when it looks cheap.
      const side = Math.random() < 0.5 + (0.5 - p) * 0.4 ? 'yes' : 'no';
      l.buy(m.id, bot, side, BigInt(Math.round((5 + Math.random() * 60) * 1e6)), 0n);
    } else {
      const funding = l.data.markets.filter((m) => m.state === 'funding' && now < m.fundingDeadline && m.raised * 10n < m.target * 7n);
      if (funding.length) {
        const m = funding[Math.floor(Math.random() * funding.length)];
        l.fund(m.id, bot, BigInt(Math.round((10 + Math.random() * 90) * 1e6)), 0n);
      }
    }
    commit();
  } catch {
    // A sample trade that fails just doesn't happen.
  }
}

export function startActivity() {
  if (ON_CHAIN || activity || typeof document === 'undefined') return;
  const loop = () => {
    activity = setTimeout(() => {
      if (document.visibilityState === 'visible') tick();
      loop();
    }, 20_000 + Math.random() * 25_000);
  };
  loop();
}
