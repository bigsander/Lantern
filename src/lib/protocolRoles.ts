/**
 * Who holds Lantern's powers right now, read from the chain for "Who controls what" (How it works):
 * the program's upgrade authority, from its ProgramData account, and the settings authority,
 * arbitrator and treasury, from the Config account.
 *
 * One getMultipleAccounts call with a 136-byte slice, made only on the page that shows it and kept
 * for the visit. Only fixed offsets are read: ProgramData is the upgradeable loader's own layout
 * (u32 variant 3, u64 slot, Option<Pubkey> authority), and Config begins with four public keys after
 * Anchor's 8-byte discriminator (authority, arbitrator, usdc_mint, treasury). Both accounts' owners
 * and the Config discriminator are checked before anything is shown.
 */
import { DEPLOYMENT, ON_CHAIN, RPC_ENDPOINT } from '../config';
import { base58 } from './base58';
import { rpcFetch } from './rpcFetch';

const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';
/** Anchor's account discriminator for Config (idl/lantern.json). */
const CONFIG_DISCRIMINATOR = [155, 12, 170, 224, 30, 250, 204, 130];

export interface ProtocolRoles {
  /** null: the program can no longer be upgraded. */
  upgradeAuthority: string | null;
  settingsAuthority: string;
  arbitrator: string;
  treasury: string;
}

const send = rpcFetch(2);
let cached: Promise<ProtocolRoles> | null = null;

const bytesOf = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const keyAt = (b: Uint8Array, at: number) => base58(b.subarray(at, at + 32));

async function read(): Promise<ProtocolRoles> {
  if (!DEPLOYMENT.programData) throw new Error('No ProgramData address in the deployment file.');
  const res = await send(RPC_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts',
      params: [[DEPLOYMENT.programData, DEPLOYMENT.config], { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 136 } }],
    }),
  });
  if (!res.ok) throw new Error(`The RPC answered ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message ?? 'RPC error');
  const [pd, cfg] = body.result?.value ?? [];
  if (!pd || pd.owner !== LOADER || !cfg || cfg.owner !== DEPLOYMENT.programId) throw new Error('Unexpected program accounts.');
  const p = bytesOf(pd.data[0]);
  const c = bytesOf(cfg.data[0]);
  if (p.length < 45 || p[0] !== 3 || p[1] || p[2] || p[3]) throw new Error('Not a ProgramData account.');
  if (c.length < 136 || CONFIG_DISCRIMINATOR.some((v, i) => c[i] !== v)) throw new Error('Not the Lantern Config account.');
  return {
    upgradeAuthority: p[12] === 1 ? keyAt(p, 13) : null,
    settingsAuthority: keyAt(c, 8),
    arbitrator: keyAt(c, 40),
    treasury: keyAt(c, 104),
  };
}

/** The roles as they are on-chain now (once per visit; a failed read is tried again next time). */
export function readProtocolRoles(): Promise<ProtocolRoles> {
  if (!ON_CHAIN) return Promise.reject(new Error('The preview ledger has no chain to read.'));
  return (cached ??= read().catch((e) => {
    cached = null;
    throw e;
  }));
}
