/**
 * The admin panel's settings from .env.local, split in two: what the browser may see (public
 * addresses, the RPC's host name) and what stays in the local server (the RPC URL with its key).
 * Nothing here accepts a private key: the panel only reads.
 */
import { PRESALE_SQUADS_MULTISIG, PRESALE_SQUADS_URL, PRESALE_WALLET_ADDRESS } from '../../src/config/presale.ts';
import { secretsOf } from './isolation.ts';
import { upstreamFor, type Upstream } from './rpcProxy.ts';

/** The existing protocol wallet (program upgrade authority, arbitrator, resolver council): watched, never used. */
export const LEGACY_PROTOCOL_WALLET = 'CS63BkfZLqbn9VYiVdQJsLGcEgj1fMxrdc4QJ6qdxWMv';

/** Settings the panel's page gets (compiled into the local page as __ADMIN_ENV__). No secrets. */
export interface AdminPublicEnv {
  presaleVault: string;
  presaleMultisig: string;
  presaleSquadsUrl: string;
  legacyWallet: string;
  treasuryVault: string | null;
  treasuryMultisig: string | null;
  treasuryUrl: string | null;
  /** The presale wallet in src/config/presale.ts (what the site uses), to flag a mismatch. */
  configVault: string;
  rpcHost: string;
  rpcConfigured: boolean;
  rpcProblem: string | null;
  /** Which settings came from .env.local (the rest are defaults). */
  fromEnvLocal: string[];
  problems: string[];
}

export const ADMIN_ENV_KEYS = [
  'VITE_ADMIN_RPC_URL', 'VITE_PRESALE_VAULT', 'VITE_PRESALE_SQUADS_MULTISIG', 'VITE_PRESALE_SQUADS_URL',
  'VITE_LEGACY_PROTOCOL_WALLET', 'VITE_TREASURY_SQUADS_VAULT', 'VITE_TREASURY_SQUADS_MULTISIG', 'VITE_TREASURY_SQUADS_URL',
] as const;

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Base58 private keys are 64 bytes (87–88 characters); seed phrases are 12 or 24 words. */
const looksSecret = (v: string) => /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(v) || /^\[\s*\d+(\s*,\s*\d+){31,}\s*\]$/.test(v) || v.trim().split(/\s+/).length >= 12;

export function adminEnv(env: Record<string, string | undefined>): { public: AdminPublicEnv; upstream: Upstream; secrets: string[] } {
  const problems: string[] = [];
  const val = (k: string) => (env[k] ?? '').trim();
  for (const k of ADMIN_ENV_KEYS) {
    if (k !== 'VITE_ADMIN_RPC_URL' && looksSecret(val(k))) problems.push(`${k} looks like a private key or seed phrase. Remove it from .env.local: the admin panel never needs one.`);
  }
  const address = (k: string, fallback: string | null) => {
    const v = val(k);
    if (!v || looksSecret(v)) return fallback;
    if (!BASE58.test(v)) {
      problems.push(`${k} isn’t a Solana address${fallback ? '; using the default' : ''}.`);
      return fallback;
    }
    return v;
  };
  const url = (k: string, fallback: string | null) => {
    const v = val(k);
    if (!v) return fallback;
    if (!/^https:\/\/app\.squads\.so\//.test(v)) {
      problems.push(`${k} must be an https://app.squads.so/ link${fallback ? '; using the default' : ''}.`);
      return fallback;
    }
    return v;
  };
  const upstream = upstreamFor(env.VITE_ADMIN_RPC_URL);
  const treasuryVault = address('VITE_TREASURY_SQUADS_VAULT', null);
  return {
    upstream,
    secrets: secretsOf(env.VITE_ADMIN_RPC_URL),
    public: {
      presaleVault: address('VITE_PRESALE_VAULT', PRESALE_WALLET_ADDRESS)!,
      presaleMultisig: address('VITE_PRESALE_SQUADS_MULTISIG', PRESALE_SQUADS_MULTISIG)!,
      presaleSquadsUrl: url('VITE_PRESALE_SQUADS_URL', PRESALE_SQUADS_URL)!,
      legacyWallet: address('VITE_LEGACY_PROTOCOL_WALLET', LEGACY_PROTOCOL_WALLET)!,
      treasuryVault,
      treasuryMultisig: address('VITE_TREASURY_SQUADS_MULTISIG', null),
      treasuryUrl: url('VITE_TREASURY_SQUADS_URL', null),
      configVault: PRESALE_WALLET_ADDRESS,
      rpcHost: upstream.host,
      rpcConfigured: upstream.configured,
      rpcProblem: upstream.problem,
      fromEnvLocal: ADMIN_ENV_KEYS.filter((k) => val(k)),
      problems,
    },
  };
}
