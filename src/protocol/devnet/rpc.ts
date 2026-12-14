/**
 * The fetch every Connection in the app uses, so RPC rate limits slow the app down instead of
 * breaking it (shared by the mainnet and devnet clients; no Vite or DOM APIs here):
 * - at most MAX_IN_FLIGHT requests at once: bursts are what trip rate limits;
 * - HTTP 429 (rate limited), 502/503/504 and network errors are retried after Retry-After when the
 *   RPC sends one, else after an exponential backoff with full jitter;
 * - a 429 starts a cool-down every request waits out, so parallel reads don't stampede the RPC.
 * Pair it with `disableRetryOnRateLimit: true`, so web3.js doesn't retry (and log) on top of this.
 */
import { Connection, type Commitment } from '@solana/web3.js';

const MAX_IN_FLIGHT = 4;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 8_000;
const RETRYABLE = new Set([429, 502, 503, 504]);

let inFlight = 0;
const queue: (() => void)[] = [];
let coolDownUntil = 0;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function acquire(): Promise<void> {
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight++;
    return Promise.resolve();
  }
  // The slot passes straight to the next waiter in release(), so inFlight stays the same.
  return new Promise((r) => queue.push(r));
}

function release() {
  const next = queue.shift();
  if (next) next();
  else inFlight--;
}

function delayFor(res: Response | null, attempt: number): number {
  const retryAfter = Number(res?.headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter * 1000, 4 * MAX_DELAY_MS);
  return BASE_DELAY_MS / 2 + Math.random() * Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt);
}

/** A fetch that retries rate-limited and failed requests up to `retries` times (0: only queue and cool down). */
export function rpcFetch(retries: number): typeof fetch {
  return async (input, init) => {
    for (let attempt = 0; ; attempt++) {
      const wait = coolDownUntil - Date.now();
      if (wait > 0) await sleep(wait);
      await acquire();
      let res: Response | null = null;
      let error: unknown = null;
      try {
        res = await fetch(input, init);
      } catch (e) {
        error = e;
      } finally {
        release();
      }
      if (res && !RETRYABLE.has(res.status)) return res;
      const delay = delayFor(res, attempt);
      if (res?.status === 429) coolDownUntil = Math.max(coolDownUntil, Date.now() + delay);
      if (attempt >= retries) {
        if (res) return res;
        throw error;
      }
      await sleep(delay);
    }
  };
}

/** A Connection that goes through rpcFetch. `retries: 0` suits reads that resume later on their own. */
export function connect(endpoint: string, commitment: Commitment = 'confirmed', retries = 4): Connection {
  return new Connection(endpoint, { commitment, fetch: rpcFetch(retries), disableRetryOnRateLimit: true });
}
