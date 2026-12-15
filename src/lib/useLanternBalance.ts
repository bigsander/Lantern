/**
 * The connected wallet's $LANTERN balance, read from mainnet (config: LANTERN_TOKEN_RPC) with one
 * plain JSON-RPC call, so web3.js stays out of the first page load. Every component that asks shares
 * one cached read per wallet (a minute).
 *
 * Preview tools only: ?lantern=250000 pretends the connected wallet holds that much and that the token
 * is live, to check every tier without a launch.
 */
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { LANTERN_MINT } from '../config/lanternToken';
import { LANTERN_TOKEN_RPC, PREVIEW_TOOLS } from '../config';
import { useLanternWallet } from '../wallet/WalletContext';
import { rpcFetch } from './rpcFetch';

export type LanternBalance =
  /** No mint configured yet: show "Token launching soon". */
  | { status: 'unlaunched' }
  /** A devnet or preview build: balances are only read by the mainnet app. */
  | { status: 'mainnet-only' }
  | { status: 'no-wallet' }
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'ready'; balance: number };

const TTL_MS = 60_000;
const send = rpcFetch(2);
const cache = new Map<string, { at: number; value: Promise<number> }>();

/** Whole tokens the owner holds of `mint`, across all its token accounts (Token and Token-2022). */
export async function fetchLanternBalance(owner: string, mint = LANTERN_MINT): Promise<number> {
  const res = await send(LANTERN_TOKEN_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner', params: [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }] }),
  });
  if (!res.ok) throw new Error(`The RPC answered ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message ?? 'RPC error');
  let total = 0;
  for (const a of body.result?.value ?? []) {
    const t = a.account?.data?.parsed?.info?.tokenAmount;
    if (t) total += Number(t.amount) / 10 ** Number(t.decimals);
  }
  return total;
}

function cachedBalance(owner: string, fresh: boolean): Promise<number> {
  const hit = cache.get(owner);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = fetchLanternBalance(owner);
  cache.set(owner, { at: Date.now(), value });
  value.catch(() => cache.delete(owner));
  return value;
}

function previewBalance(search: string): number | null {
  if (!PREVIEW_TOOLS) return null;
  const raw = new URLSearchParams(search).get('lantern');
  const n = raw == null ? NaN : Number(raw.replace(/[_,]/g, ''));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function useLanternBalance(): LanternBalance {
  const w = useLanternWallet();
  const { search } = useLocation();
  const preview = previewBalance(search);
  const owner = w.status === 'connected' ? w.address : null;
  const [read, setRead] = useState<{ owner: string; balance?: number; failed?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (preview != null || !LANTERN_MINT || !LANTERN_TOKEN_RPC || !owner) return;
    let live = true;
    setRead({ owner });
    cachedBalance(owner, attempt > 0).then(
      (balance) => live && setRead({ owner, balance }),
      () => live && setRead({ owner, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [owner, attempt, preview]);

  if (preview != null) return { status: 'ready', balance: preview };
  if (!LANTERN_MINT) return { status: 'unlaunched' };
  if (!LANTERN_TOKEN_RPC) return { status: 'mainnet-only' };
  if (!owner) return { status: 'no-wallet' };
  if (read?.owner !== owner || (read.balance == null && !read.failed)) return { status: 'loading' };
  if (read.failed) return { status: 'error', retry: () => setAttempt((n) => n + 1) };
  return { status: 'ready', balance: read.balance! };
}
