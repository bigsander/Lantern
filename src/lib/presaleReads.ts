/**
 * Small presale reads for pages that shouldn't load web3.js (the home page): the vault's SOL balance
 * and the Squads multisig's threshold, by plain JSON-RPC through the shared rate-limit-aware fetch.
 * The /presale page keeps its own fuller reads (src/lib/presaleChain.ts).
 */
import { ON_CHAIN, RPC_ENDPOINT } from '../config';
import { PRESALE_SQUADS_MULTISIG, PRESALE_WALLET_ADDRESS } from '../config/presale';
import { isPresaleAddressSet } from './presale';
import { rpcFetch } from './rpcFetch';
import { fetchPublicAdminConfig } from './adminClient';
import { decodeMultisigFacts, SQUADS_V4_PROGRAM, type MultisigFacts } from './squadsFacts';

export type { MultisigFacts };

const send = rpcFetch(2);
const TTL = 30_000;

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await send(RPC_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`The RPC answered ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message ?? 'RPC error');
  return body.result as T;
}

let balance: { at: number; value: Promise<bigint> } | null = null;

/** The presale vault's balance in lamports (what the site shows as raised), cached 30 s. */
export function readVaultLamports(): Promise<bigint> {
  if (!ON_CHAIN || !isPresaleAddressSet()) return Promise.reject(new Error('Not read in this build.'));
  if (!balance || Date.now() - balance.at > TTL) {
    const value = Promise.all([rpc<{ value: number }>('getBalance', [PRESALE_WALLET_ADDRESS, { commitment: 'confirmed' }]), fetchPublicAdminConfig()]).then(([r, cfg]) => BigInt(r.value) + BigInt(Math.round((cfg?.presaleBaseSol ?? 0) * 1_000_000_000)));
    balance = { at: Date.now(), value };
    value.catch(() => (balance = null));
  }
  return balance.value;
}

let multisig: Promise<MultisigFacts> | null = null;

/** The presale multisig's live threshold and members (read once per page load). */
export function readPresaleMultisig(): Promise<MultisigFacts> {
  if (!ON_CHAIN) return Promise.reject(new Error('Not read in this build.'));
  return (multisig ??= rpc<{ value: { owner: string; data: [string, string] } | null }>('getAccountInfo', [
    PRESALE_SQUADS_MULTISIG, { encoding: 'base64', commitment: 'confirmed' },
  ]).then((r) => {
    if (!r.value || r.value.owner !== SQUADS_V4_PROGRAM) throw new Error('Not a Squads v4 account.');
    return decodeMultisigFacts(Uint8Array.from(atob(r.value.data[0]), (c) => c.charCodeAt(0)));
  }).catch((e) => {
    multisig = null;
    throw e;
  }));
}
