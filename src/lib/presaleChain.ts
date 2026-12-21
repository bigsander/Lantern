/**
 * The presale's on-chain side: read-only lookups of the presale wallet, and one plain SOL transfer
 * (SystemProgram.transfer) from the connected wallet to it. Nothing here touches the Lantern program.
 * Loaded only by the /presale page (it carries web3.js), through the app's own RPC and its
 * rate-limit-aware fetch.
 */
import { PublicKey, SystemProgram, Transaction, VersionedTransaction, type Connection } from '@solana/web3.js';
import { RPC_ENDPOINT } from '../config';
import { connect } from '../protocol/devnet/rpc';
import { getSigner } from '../wallet/signer';
import { fetchPublicAdminConfig } from './adminClient';
import { MAX_TX_VERSION, PRESALE_WALLET_ADDRESS, shownPresaleStatus, transfersTo, type ParsedTxLike } from './presale';

let conn: Connection | null = null;
const connection = () => (conn ??= connect(RPC_ENDPOINT));
const presaleKey = () => new PublicKey(PRESALE_WALLET_ADDRESS);

/* ── The presale wallet ── */

export interface PresaleAccount {
  /** SOL the presale wallet holds now, in lamports (0 if it doesn't exist yet). */
  lamports: bigint;
  /** A plain wallet (or not created yet), so SOL sent to it can be moved on. False for program-owned accounts. */
  isWallet: boolean;
  at: number;
}

let accountCache: PresaleAccount | null = null;
let accountInFlight: Promise<PresaleAccount> | null = null;

/** One getAccountInfo, cached 30 s (`force`: re-read unless the last read is under 5 s old). */
export function readPresaleAccount(force = false): Promise<PresaleAccount> {
  const age = accountCache ? Date.now() - accountCache.at : Infinity;
  if (accountCache && age < (force ? 5_000 : 30_000)) return Promise.resolve(accountCache);
  accountInFlight ??= Promise.all([
    connection().getAccountInfo(presaleKey(), 'confirmed'),
    fetchPublicAdminConfig(),
  ])
    .then(([info, cfg]) => {
      const isWallet = !info || (info.owner.equals(SystemProgram.programId) && info.data.length === 0 && !info.executable);
      const offsetLamports = BigInt(Math.round((cfg?.presaleBaseSol ?? 0) * 1_000_000_000));
      accountCache = { lamports: BigInt(info?.lamports ?? 0) + offsetLamports, isWallet, at: Date.now() };
      return accountCache;
    })
    .finally(() => {
      accountInFlight = null;
    });
  return accountInFlight;
}

/* ── One wallet's contributions ── */

export interface Contribution {
  lamports: bigint;
  txs: { signature: string; lamports: bigint; time: number | null }[];
  /** False if the wallet's history was too long to read in full: the total may be low. */
  complete: boolean;
}

const PAGE = 1000;
const MAX_PRESALE_PAGES = 30;
const MAX_WALLET_PAGES = 5;
let presaleSigs: { at: number; sigs: Set<string>; oldest: number | null } | null = null;
const contributionCache = new Map<string, { at: number; value: Contribution }>();

/** Every successful transaction touching the presale wallet (signatures only), cached 60 s. */
async function presaleSignatures(force: boolean) {
  if (presaleSigs && Date.now() - presaleSigs.at < (force ? 5_000 : 60_000)) return presaleSigs;
  const sigs = new Set<string>();
  let oldest: number | null = null;
  let before: string | undefined;
  for (let page = 0; page < MAX_PRESALE_PAGES; page++) {
    const batch = await connection().getSignaturesForAddress(presaleKey(), { before, limit: PAGE }, 'confirmed');
    for (const s of batch) {
      if (s.err) continue;
      sigs.add(s.signature);
      if (s.blockTime != null) oldest = oldest == null ? s.blockTime : Math.min(oldest, s.blockTime);
    }
    if (batch.length < PAGE) break;
    before = batch[batch.length - 1].signature;
  }
  presaleSigs = { at: Date.now(), sigs, oldest };
  return presaleSigs;
}

/**
 * How much SOL `wallet` has sent to the presale wallet. Instead of reading every presale
 * transaction, it lists both addresses' signatures (cheap, 1,000 per call), keeps the ones they
 * share, and reads only those transactions. Cached 60 s per wallet.
 */
export async function contributionOf(wallet: string, force = false): Promise<Contribution> {
  const hit = contributionCache.get(wallet);
  if (hit && Date.now() - hit.at < (force ? 5_000 : 60_000)) return hit.value;
  const who = new PublicKey(wallet);
  const presale = await presaleSignatures(force);
  const shared: string[] = [];
  let complete = true;
  if (presale.sigs.size) {
    let before: string | undefined;
    for (let page = 0; ; page++) {
      if (page >= MAX_WALLET_PAGES) {
        complete = false;
        break;
      }
      const batch = await connection().getSignaturesForAddress(who, { before, limit: PAGE }, 'confirmed');
      for (const s of batch) if (!s.err && presale.sigs.has(s.signature)) shared.push(s.signature);
      // Stop once this wallet's history goes back past the presale wallet's first transaction.
      const last = batch[batch.length - 1];
      if (batch.length < PAGE || (presale.oldest != null && last.blockTime != null && last.blockTime < presale.oldest)) break;
      before = last.signature;
    }
  }
  const txs: Contribution['txs'] = [];
  for (const signature of shared) {
    const tx = await connection().getParsedTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: MAX_TX_VERSION });
    const lamports = tx ? transfersTo(tx as unknown as ParsedTxLike, PRESALE_WALLET_ADDRESS).get(wallet) ?? 0n : 0n;
    if (lamports > 0n) txs.push({ signature, lamports, time: tx?.blockTime ?? null });
  }
  const value: Contribution = { lamports: txs.reduce((a, t) => a + t.lamports, 0n), txs, complete };
  contributionCache.set(wallet, { at: Date.now(), value });
  return value;
}

/** Drops cached reads after a contribution, so the next read shows it. */
export function forgetPresaleReads(wallet?: string) {
  accountCache = null;
  presaleSigs = null;
  if (wallet) contributionCache.delete(wallet);
}

/** A Solana address (32 bytes, written the standard way). */
export function isValidAddress(s: string): boolean {
  try {
    return new PublicKey(s).toBase58() === s;
  } catch {
    return false;
  }
}

/* ── Sending ── */

export type SendStage = 'checking' | 'signing' | 'sending' | 'confirming';

/**
 * Why a contribution didn't go through, and whether SOL may have moved:
 * - 'refused': stopped before the wallet signed (nothing sent);
 * - 'rejected' / 'wallet': the wallet declined or errored (nothing sent);
 * - 'failed': the network refused it, or it landed and failed (no SOL moved but the fee);
 * - 'expired': not confirmed before its blockhash expired, so it can no longer land (nothing sent);
 * - 'unknown': sent, but confirmation couldn't be read: check the explorer before trying again.
 */
export class PresaleSendError extends Error {
  kind: 'refused' | 'rejected' | 'wallet' | 'failed' | 'expired' | 'unknown';
  signature: string | null;
  constructor(kind: PresaleSendError['kind'], message: string, signature: string | null = null, cause?: unknown) {
    super(message, { cause });
    this.name = 'PresaleSendError';
    this.kind = kind;
    this.signature = signature;
  }
}

const isRejection = (e: unknown) => (e as { code?: number })?.code === 4001 || /reject|denied|declined|cancel/i.test((e as Error)?.message ?? '');

async function statusOf(signature: string): Promise<'confirmed' | 'failed' | 'none'> {
  const r = await connection().getSignatureStatuses([signature], { searchTransactionHistory: true });
  const s = r.value[0];
  if (!s) return 'none';
  if (s.err) return 'failed';
  return s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized' ? 'confirmed' : 'none';
}

/**
 * Sends `lamports` of SOL from the connected wallet to the presale wallet: one SystemProgram.transfer,
 * dry-run first (so a transfer that would fail never reaches the wallet), signed by the wallet, sent
 * through the app's RPC and confirmed. Resolves to the signature.
 */
export async function sendContribution(lamports: bigint, onStage: (s: SendStage) => void = () => {}): Promise<string> {
  // The page's buttons are already off unless the presale is live; this makes sure no other path can send.
  const status = shownPresaleStatus();
  if (status !== 'live') {
    throw new PresaleSendError('refused', status === 'paused'
      ? 'The presale is temporarily paused, so nothing was sent.'
      : 'The presale isn’t open for contributions right now, so nothing was sent.');
  }
  const signer = getSigner();
  if (!signer) throw Object.assign(new Error('Your wallet isn’t connected.'), { name: 'WalletNotConnectedError' });
  const to = presaleKey();
  if (signer.publicKey.equals(to)) throw new PresaleSendError('refused', 'This wallet is the presale wallet itself.');
  const c = connection();

  onStage('checking');
  const account = await readPresaleAccount(true).catch((e) => {
    throw new PresaleSendError('refused', 'Couldn’t check the presale wallet. Nothing was sent; try again in a minute.', null, e);
  });
  if (!account.isWallet) throw new PresaleSendError('refused', 'The configured presale address belongs to a program, not a wallet, so nothing was sent.');

  const ix = SystemProgram.transfer({ fromPubkey: signer.publicKey, toPubkey: to, lamports });
  const dry = await c
    .simulateTransaction(new VersionedTransaction(new Transaction({ feePayer: signer.publicKey, recentBlockhash: PublicKey.default.toBase58() }).add(ix).compileMessage()),
      { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' })
    .catch((e) => {
      throw new PresaleSendError('refused', 'Couldn’t reach Solana to check the transfer. Nothing was sent; try again in a minute.', null, e);
    });
  if (dry.value.err) {
    const insufficient = /insufficient|0x1\b/i.test(JSON.stringify(dry.value.err) + (dry.value.logs ?? []).join(' '));
    throw new PresaleSendError('refused', insufficient
      ? 'Your wallet doesn’t have enough SOL for this amount plus the network fee. Nothing was sent.'
      : `Solana would reject this transfer (${JSON.stringify(dry.value.err)}). Nothing was sent.`);
  }

  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash('confirmed');
  const tx = new Transaction({ feePayer: signer.publicKey, blockhash, lastValidBlockHeight }).add(ix);
  let signature: string;
  onStage('signing');
  try {
    if (signer.signTransaction) {
      const signed = await signer.signTransaction(tx);
      onStage('sending');
      signature = await c.sendRawTransaction(signed.serialize(), { preflightCommitment: 'confirmed', maxRetries: 5 });
    } else if (signer.sendTransaction) {
      signature = await signer.sendTransaction(tx, c);
    } else throw new Error('This wallet can’t sign transactions.');
  } catch (e) {
    if (isRejection(e)) throw new PresaleSendError('rejected', 'You declined it in your wallet, so nothing was sent.', null, e);
    throw new PresaleSendError('wallet', (e as Error)?.message || 'Your wallet returned an error, so nothing was sent.', null, e);
  }

  onStage('confirming');
  try {
    const res = await c.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
    if (res.value.err) throw new PresaleSendError('failed', 'The transfer landed but failed, so no SOL was sent (only the network fee was charged).', signature);
    return signature;
  } catch (e) {
    if (e instanceof PresaleSendError) throw e;
    // The confirmation wait ended without an answer (expired blockhash or a dropped connection):
    // ask the network directly before saying anything.
    const status = await statusOf(signature).catch(() => 'none' as const);
    if (status === 'confirmed') return signature;
    if (status === 'failed') throw new PresaleSendError('failed', 'The transfer landed but failed, so no SOL was sent (only the network fee was charged).', signature);
    const expired = (e as Error)?.name === 'TransactionExpiredBlockheightExceededError';
    if (expired) throw new PresaleSendError('expired', 'The network didn’t include the transfer in time, so nothing was sent. You can try again.', signature, e);
    throw new PresaleSendError('unknown', 'Sent, but its confirmation couldn’t be read. Check it on the explorer before sending again.', signature, e);
  }
}
