/**
 * The admin panel's RPC, as the local Vite server sees it. The browser never gets the RPC URL (with
 * its API key): it posts JSON-RPC to http://127.0.0.1:4173/__rpc and the server forwards the request,
 * but only read methods, only from the panel's own page, and only to mainnet. So the panel can't
 * send, sign or simulate anything, whatever its code does. Runs in Node (the Vite config), no Vite APIs.
 */

/** JSON-RPC methods the panel may call: reads only. Anything else is refused before it leaves this PC. */
export const READ_ONLY_METHODS = new Set([
  'getAccountInfo', 'getBalance', 'getBlockHeight', 'getBlockTime', 'getEpochInfo', 'getGenesisHash', 'getHealth',
  'getMultipleAccounts', 'getProgramAccounts', 'getSignaturesForAddress', 'getSlot', 'getTokenAccountBalance',
  'getTokenAccountsByOwner', 'getTokenSupply', 'getTransaction', 'getVersion',
]);

/** Public mainnet RPC: the fallback without VITE_ADMIN_RPC_URL (rate-limited, may refuse large reads). */
export const PUBLIC_MAINNET_RPC = 'https://api.mainnet-beta.solana.com';
/** Mainnet's genesis hash: the panel checks the RPC really is mainnet. */
export const MAINNET_GENESIS_HASH = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';

export interface Upstream {
  /** Where requests go (never sent to the browser). */
  url: string;
  /** Host only, safe to show. */
  host: string;
  /** True when VITE_ADMIN_RPC_URL is set and usable. */
  configured: boolean;
  /** Why VITE_ADMIN_RPC_URL wasn't used, if it was set but unusable. */
  problem: string | null;
}

/** The RPC to forward to: VITE_ADMIN_RPC_URL if it's a valid https mainnet URL, else the public mainnet RPC. */
export function upstreamFor(raw: string | undefined): Upstream {
  const fallback = (problem: string | null): Upstream => ({ url: PUBLIC_MAINNET_RPC, host: new URL(PUBLIC_MAINNET_RPC).host, configured: false, problem });
  const value = (raw ?? '').trim();
  if (!value) return fallback(null);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fallback('VITE_ADMIN_RPC_URL isn’t a valid URL.');
  }
  if (url.protocol !== 'https:') return fallback('VITE_ADMIN_RPC_URL must start with https://.');
  if (/devnet|testnet/i.test(url.host + url.pathname)) return fallback('VITE_ADMIN_RPC_URL points at a test network; the admin panel reads mainnet only.');
  if (/PASTE|YOUR_|<|>/i.test(value)) return fallback('VITE_ADMIN_RPC_URL still has the placeholder from .env.local.example.');
  return { url: url.href, host: url.host, configured: true, problem: null };
}

/** Removes an API key from a URL, for logs and messages. */
export const redactUrl = (u: string) => u.replace(/([?&](api[-_]?key|key|token)=)[^&]+/gi, '$1…');

type Check = { ok: true } | { ok: false; error: string };

/** A JSON-RPC request (or batch) is forwarded only if every call in it is a read. */
export function checkRpcRequest(body: unknown): Check {
  const calls = Array.isArray(body) ? body : [body];
  if (!calls.length) return { ok: false, error: 'Empty JSON-RPC batch.' };
  if (calls.length > 100) return { ok: false, error: 'JSON-RPC batch too large (over 100 calls).' };
  for (const c of calls) {
    const method = (c as { method?: unknown } | null)?.method;
    if (typeof method !== 'string') return { ok: false, error: 'Not a JSON-RPC request.' };
    if (!READ_ONLY_METHODS.has(method)) return { ok: false, error: `${method} isn’t allowed: the admin panel is read-only.` };
  }
  return { ok: true };
}

/**
 * Requests must come from the panel itself. A page on another site could otherwise post to
 * 127.0.0.1:4173 from the same browser and spend RPC credits (it couldn't read the answers).
 */
export function isLocalOrigin(origin: string | undefined, port: number): boolean {
  if (origin == null) return true; // same-origin GETs and non-browser clients send no Origin
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

/** A JSON-RPC error reply for a refused request. */
export const rpcRefusal = (body: unknown, message: string) => {
  const one = (c: unknown) => ({ jsonrpc: '2.0', id: (c as { id?: unknown } | null)?.id ?? null, error: { code: -32601, message } });
  return Array.isArray(body) ? body.map(one) : one(body);
};
