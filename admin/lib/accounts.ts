/**
 * Read-only account checks for the admin panel: is the presale vault a safe Squads vault, and what
 * has a wallet received or sent lately (SOL and USDC). Pure parts are exported for the tests.
 */
import { PublicKey, SystemProgram, type Connection, type ParsedTransactionWithMeta } from '@solana/web3.js';
import { MAX_TX_VERSION } from '../../src/lib/presaleReport.ts';
import { vaultPda } from './squads.ts';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const MAINNET_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export const isAddress = (a: string | null | undefined): a is string => {
  if (!a) return false;
  try {
    return new PublicKey(a).toBase58() === a;
  } catch {
    return false;
  }
};

/** On the ed25519 curve = an ordinary keypair wallet; off it = a PDA (program-derived, like a Squads vault). */
export const onCurve = (a: string) => PublicKey.isOnCurve(new PublicKey(a).toBytes());

export interface AccountFacts { owner: string; executable: boolean; dataLength: number; lamports: bigint }

export interface VaultSafety {
  exists: boolean;
  systemOwned: boolean;
  noData: boolean;
  notExecutable: boolean;
  onCurve: boolean;
  /** The address is vault #0 of the configured Squads multisig (null when no multisig is configured). */
  derivedFromMultisig: boolean | null;
  /** squads_vault: everything checks out. wallet: an ordinary keypair wallet (one key controls it).
   * unsafe: owned by a program, has data or is executable. missing: no account yet (never funded). */
  verdict: 'squads_vault' | 'wallet' | 'unsafe' | 'missing';
}

/**
 * A Squads vault is a System-owned account with no data, not executable, off the curve (no private key
 * exists for it), and derives from its multisig. SOL sent to anything else isn't held by the multisig.
 */
export function vaultSafety(address: string, facts: AccountFacts | null, multisig: string | null): VaultSafety {
  const curve = onCurve(address);
  let derived: boolean | null = null;
  if (multisig && isAddress(multisig)) {
    try {
      derived = vaultPda(multisig, 0) === address;
    } catch {
      derived = false;
    }
  }
  if (!facts) {
    return { exists: false, systemOwned: false, noData: true, notExecutable: true, onCurve: curve, derivedFromMultisig: derived, verdict: 'missing' };
  }
  const systemOwned = facts.owner === SystemProgram.programId.toBase58();
  const noData = facts.dataLength === 0;
  const notExecutable = !facts.executable;
  const verdict = !systemOwned || !noData || !notExecutable ? 'unsafe' : curve || derived === false ? 'wallet' : 'squads_vault';
  return { exists: true, systemOwned, noData, notExecutable, onCurve: curve, derivedFromMultisig: derived, verdict };
}

export async function accountFacts(conn: Connection, address: string): Promise<AccountFacts | null> {
  const info = await conn.getAccountInfo(new PublicKey(address), 'confirmed');
  return info && { owner: info.owner.toBase58(), executable: info.executable, dataLength: info.data.length, lamports: BigInt(info.lamports) };
}

/* ── Wallet activity ── */

/** The parts of a parsed transaction a wallet's activity is read from. */
export interface ActivityTx {
  blockTime?: number | null;
  meta: {
    err?: unknown;
    fee?: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances?: TokenBal[] | null;
    postTokenBalances?: TokenBal[] | null;
  } | null;
  transaction: { message: { accountKeys: (string | { pubkey: string | { toString(): string } })[] } };
}
interface TokenBal { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } }

export interface Activity {
  /** Change in the wallet's SOL (lamports), network fee included when it paid; null if it isn't in the transaction. */
  sol: bigint | null;
  /** Change in USDC held by the wallet or its token accounts (micro-USDC). */
  usdc: bigint;
  failed: boolean;
}

const keyOf = (k: string | { pubkey: string | { toString(): string } }) => (typeof k === 'string' ? k : String(k.pubkey));

/** What one transaction changed for `wallet`: its SOL balance and the USDC in its token accounts. */
export function walletActivity(tx: ActivityTx, wallet: string, tokenAccounts: Set<string>, mint = MAINNET_USDC): Activity {
  const keys = tx.transaction.message.accountKeys.map(keyOf);
  const i = keys.indexOf(wallet);
  const m = tx.meta;
  const sol = m && i >= 0 && m.preBalances[i] != null && m.postBalances[i] != null ? BigInt(m.postBalances[i]) - BigInt(m.preBalances[i]) : null;
  const mine = (b: TokenBal) => b.mint === mint && (b.owner === wallet || tokenAccounts.has(keys[b.accountIndex]) || keys[b.accountIndex] === wallet);
  const sum = (list: TokenBal[] | null | undefined) => (list ?? []).filter(mine).reduce((a, b) => a + BigInt(b.uiTokenAmount.amount), 0n);
  return { sol, usdc: sum(m?.postTokenBalances) - sum(m?.preTokenBalances), failed: !!m?.err };
}

export interface ActivityRow extends Activity { signature: string; blockTime: number | null }

export interface WalletReport {
  address: string;
  exists: boolean;
  /** System wallet, a token account itself, or something else (a program-owned account). */
  kind: 'wallet' | 'token_account' | 'other' | 'missing';
  owner: string | null;
  /** For a token account: the wallet that controls it. */
  tokenAuthority: string | null;
  lamports: bigint;
  usdc: bigint;
  tokenAccounts: string[];
  activity: ActivityRow[];
}

const tokenAmount = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset + 64, 8).getBigUint64(0, true);
const tokenMint = (data: Uint8Array) => new PublicKey(data.subarray(0, 32)).toBase58();

/**
 * SOL, USDC and the latest transactions of a wallet. USDC paid to a wallet lands in its token account,
 * and those transfers often don't list the wallet itself, so the token accounts' histories are read too.
 */
export async function readWallet(conn: Connection, address: string, mint = MAINNET_USDC, limit = 15): Promise<WalletReport> {
  const key = new PublicKey(address);
  const info = await conn.getAccountInfo(key, 'confirmed');
  const base = { address, owner: info?.owner.toBase58() ?? null, lamports: BigInt(info?.lamports ?? 0) };
  let kind: WalletReport['kind'] = !info ? 'missing' : info.owner.equals(SystemProgram.programId) ? 'wallet' : info.owner.toBase58() === TOKEN_PROGRAM && info.data.length === 165 ? 'token_account' : 'other';
  let usdc = 0n;
  let tokenAccounts: string[] = [];
  let tokenAuthority: string | null = null;
  if (kind === 'token_account' && info) {
    tokenAuthority = new PublicKey(info.data.subarray(32, 64)).toBase58();
    if (tokenMint(info.data) === mint) usdc = tokenAmount(info.data);
    else kind = 'other';
  } else if (kind !== 'missing') {
    const res = await conn.getTokenAccountsByOwner(key, { mint: new PublicKey(mint) }, 'confirmed');
    tokenAccounts = res.value.map((a) => a.pubkey.toBase58());
    usdc = res.value.reduce((a, b) => a + tokenAmount(b.account.data), 0n);
  }
  const watched = [address, ...tokenAccounts];
  const lists = await Promise.all(watched.map((a) => conn.getSignaturesForAddress(new PublicKey(a), { limit }, 'confirmed')));
  const sigs = [...new Map(lists.flat().map((s) => [s.signature, s])).values()]
    .sort((a, b) => (b.blockTime ?? 0) - (a.blockTime ?? 0) || b.slot - a.slot)
    .slice(0, limit);
  const txs: (ParsedTransactionWithMeta | null)[] = [];
  for (const s of sigs) txs.push(await conn.getParsedTransaction(s.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: MAX_TX_VERSION }));
  const set = new Set(tokenAccounts);
  const activity = sigs.flatMap((s, i) => {
    const tx = txs[i];
    if (!tx) return [];
    return [{ signature: s.signature, blockTime: s.blockTime ?? null, ...walletActivity(tx as unknown as ActivityTx, address, set, mint) }];
  });
  return { ...base, exists: !!info, kind, tokenAuthority, usdc, tokenAccounts, activity };
}
