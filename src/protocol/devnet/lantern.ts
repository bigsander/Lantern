/**
 * Lantern on Solana (mainnet or devnet): addresses, PDAs, instruction builders, sending, and the
 * reader that turns chain accounts + Anchor events into the same LedgerData the preview ledger uses,
 * so the indexer and the UI read the chain exactly like the preview.
 *
 * Shared by the app's chain backend and the scripts (devnet-smoke, mainnet-init): no Vite or DOM APIs here.
 *
 * Market metadata that has no account field:
 *   rules_uri  = "lantern:<category>|<source URL>"
 *   rules text = a Memo instruction in the propose transaction, verified against rules_hash.
 */
import * as anchor from '@coral-xyz/anchor';
import { Buffer } from 'buffer';
import { ComputeBudgetProgram, Connection, PublicKey, SYSVAR_CLOCK_PUBKEY, SystemProgram, Transaction, TransactionInstruction, VersionedTransaction } from '@solana/web3.js';
import { slugify, type LedgerData, type LedgerEvent, type MarketAcct, type MarketState, type OutcomeName } from '../ledger.ts';
import type { Outcome, Side } from '../math.ts';
import { connect } from './rpc.ts';
import { MAX_TX_VERSION, isUnsupportedVersion } from '../txVersion.js';

const { AnchorProvider, BN, EventParser, Program } = anchor;

export const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
/** Most test USDC one faucet call mints (10,000 USDC). */
export const FAUCET_MAX = 10_000_000_000n;
/** Solana's packet limit for one serialized transaction. */
export const TX_MAX_BYTES = 1232;
/**
 * Priority fee bounds, in microlamports per compute unit. The floor lands reliably when mainnet is
 * busy for about 0.00001 SOL on a typical Lantern transaction (~100k compute units); the cap keeps a
 * fee spike under ~0.0003 SOL.
 */
export const PRIORITY_FEE_FLOOR = 100_000;
export const PRIORITY_FEE_CAP = 2_000_000;
/** Compute units for the dry run's measurement: +20 % and +5k, so a slightly different path still fits. */
const unitsFor = (consumed: number) => Math.min(1_400_000, Math.ceil(consumed * 1.2) + 5_000);
/** set_compute_unit_limit + set_compute_unit_price, prepended to every transaction (52 bytes). */
export const budgetIxs = (units: number, microLamports: number): TransactionInstruction[] => [
  ComputeBudgetProgram.setComputeUnitLimit({ units }),
  ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
];
const RULES_URI_PREFIX = 'lantern:';
const CATEGORIES = ['Crypto', 'Solana', 'Sports', 'Culture', 'Tech', 'Lantern'];

/** Public addresses of one deployment (deployments/<cluster>.json). */
export interface Deployment {
  programId: string;
  config: string;
  usdcMint: string;
  treasury: string;
  arbitrator: string;
  /** Devnet only: the test-USDC faucet program. */
  faucetProgram?: string;
}

/** What a wallet (or a local keypair) must provide to sign. */
export interface ChainSigner {
  publicKey: PublicKey;
  signTransaction?: (tx: Transaction) => Promise<Transaction>;
  sendTransaction?: (tx: Transaction, connection: Connection) => Promise<string>;
}

/** A failed transaction, classified for the UI. `code` is a program error name when there is one. */
export class ChainError extends Error {
  code: string | null;
  logs: string[];
  constructor(message: string, code: string | null, logs: string[] = []) {
    super(message);
    this.name = 'ChainError';
    this.code = code;
    this.logs = logs;
  }
}

export interface RawEvent {
  name: string;
  data: any;
}

/** Events, verified rules texts and the newest signature already read: kept between refreshes. */
export interface EventCache {
  newest: string | null;
  events: LedgerEvent[];
  rules: Record<number, string>;
  /**
   * Program transactions the RPC won't serve to this client (a version newer than MAX_TX_VERSION):
   * passed over, so whatever they did is missing from history. Kept so the gap stays visible.
   */
  unreadable: string[];
}

export interface Snapshot {
  data: LedgerData;
  cache: EventCache;
  /** The watched wallet's SOL balance in lamports, if a wallet was given. */
  lamports: number | null;
  /** Program transactions still to read into history (0: history is complete); null when this read skipped history. */
  historyPending: number | null;
  /** Program transactions passed over as unreadable (`cache.unreadable`); 0 when history has no gaps. */
  historyUnreadable: number;
}

export const emptyCache = (): EventCache => ({ newest: null, events: [], rules: {}, unreadable: [] });

/* ── helpers ── */

const u64le = (n: bigint) => {
  const b = Buffer.alloc(8);
  new DataView(b.buffer, b.byteOffset, 8).setBigUint64(0, n, true);
  return b;
};
const big = (v: { toString(): string }) => BigInt(v.toString());
const num = (v: { toString(): string }) => Number(v.toString());
const bn = (v: bigint | number) => new BN(v.toString());
const variant = (e: object) => Object.keys(e)[0];
const side = (s: Side) => (s === 'yes' ? { yes: {} } : { no: {} });
const outcome = (o: Outcome) => ({ [o]: {} });
/** SPL token account amount (u64 at byte 64). */
const tokenAmount = (data: Uint8Array | undefined): bigint =>
  data && data.length >= 72 ? new DataView(data.buffer, data.byteOffset + 64, 8).getBigUint64(0, true) : 0n;
const yesBps = (yes: bigint, no: bigint) => (yes + no > 0n ? Number((no * 10_000n) / (yes + no)) : undefined);

export async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}
const sameBytes = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((x, i) => x === b[i]);

export function ata(mint: PublicKey, owner: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];
}

export function createAtaIdempotentIx(payer: PublicKey, owner: PublicKey, mint: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: ATA_PROGRAM,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata(mint, owner), isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  });
}

export const encodeRulesUri = (category: string, source: string) => `${RULES_URI_PREFIX}${category}|${source}`;
export function decodeRulesUri(uri: string): { category: string; source: string } {
  if (!uri.startsWith(RULES_URI_PREFIX)) return { category: 'Lantern', source: uri };
  const [category, ...rest] = uri.slice(RULES_URI_PREFIX.length).split('|');
  return { category: CATEGORIES.includes(category) ? category : 'Lantern', source: rest.join('|') };
}

/** Program error name from a failed transaction's logs or error, if it has one. */
export function classifyError(e: unknown, logs: string[] = []): ChainError {
  const err = e as { message?: string; logs?: string[]; transactionLogs?: string[] };
  const all = [...logs, ...(err?.logs ?? []), ...(err?.transactionLogs ?? [])];
  const text = [err?.message ?? String(e), ...all].join('\n');
  const anchorCode = /Error Code: (\w+)/.exec(text)?.[1] ?? null;
  let code = anchorCode;
  if (!code && /insufficient funds|custom program error: 0x1\b/i.test(text) && /Tokenkeg|token/i.test(text)) code = 'InsufficientFunds';
  // AccountNotFound: the fee payer has never held SOL (a new wallet), seen in dry runs.
  if (!code && /no record of a prior credit|AccountNotFound|insufficient lamports|insufficient funds for rent|InsufficientFundsForRent|InsufficientFundsForFee/i.test(text)) code = 'NoSol';
  if (!code && /Blockhash not found|block height exceeded/i.test(text)) code = 'Expired';
  return new ChainError(err?.message ?? String(e), code, all);
}

/** The person declined in their wallet. Kept as is, so the UI can say nothing was sent. */
export const isRejection = (e: unknown) => (e as { code?: number })?.code === 4001 || /reject/i.test((e as Error)?.message ?? '');

/**
 * An error the wallet threw while signing. A wallet set to another network can't find this
 * transaction's blockhash or accounts when it checks the transaction, which shows up as a blockhash,
 * simulation or network error: reported as WalletNetwork, so the UI can say which network to pick.
 */
function walletSignError(e: unknown): unknown {
  if (isRejection(e)) return e;
  const text = `${(e as Error)?.message ?? ''} ${(e as { error?: { message?: string } })?.error?.message ?? ''}`;
  return /blockhash|simulat|cluster|network|chain|genesis/i.test(text) ? new ChainError(text.trim(), 'WalletNetwork') : e;
}

/* ── client ── */

export class LanternClient {
  readonly connection: Connection;
  /** For history reads: no automatic rate-limit retries, so a 429 ends the read instead of piling up. */
  private readonly history: Connection;
  readonly d: Deployment;
  readonly program: anchor.Program;
  readonly programId: PublicKey;
  readonly config: PublicKey;
  readonly usdcMint: PublicKey;
  readonly treasury: PublicKey;
  readonly faucetProgram: PublicKey | null;
  readonly faucetAuthority: PublicKey | null;

  constructor(connection: Connection, idl: any, d: Deployment) {
    this.connection = connection;
    this.history = connect(connection.rpcEndpoint, 'confirmed', 0);
    this.d = d;
    // Read-only provider: instructions are built here and signed by the caller's wallet.
    const readOnly = {
      publicKey: PublicKey.default,
      signTransaction: () => Promise.reject(new Error('read-only')),
      signAllTransactions: () => Promise.reject(new Error('read-only')),
    };
    this.program = new Program({ ...idl, address: d.programId }, new AnchorProvider(connection, readOnly as any, { commitment: 'confirmed' }));
    this.programId = new PublicKey(d.programId);
    this.config = new PublicKey(d.config);
    this.usdcMint = new PublicKey(d.usdcMint);
    this.treasury = new PublicKey(d.treasury);
    this.faucetProgram = d.faucetProgram ? new PublicKey(d.faucetProgram) : null;
    this.faucetAuthority = this.faucetProgram && PublicKey.findProgramAddressSync([Buffer.from('mint-authority')], this.faucetProgram)[0];
  }

  /* PDAs */
  private pda(...seeds: Buffer[]) {
    return PublicKey.findProgramAddressSync(seeds, this.programId)[0];
  }
  market(id: number | bigint) {
    return this.pda(Buffer.from('market'), u64le(BigInt(id)));
  }
  vault(market: PublicKey) {
    return this.pda(Buffer.from('vault'), market.toBuffer());
  }
  yesMint(market: PublicKey) {
    return this.pda(Buffer.from('yes'), market.toBuffer());
  }
  noMint(market: PublicKey) {
    return this.pda(Buffer.from('no'), market.toBuffer());
  }
  position(market: PublicKey, owner: PublicKey) {
    return this.pda(Buffer.from('lp'), market.toBuffer(), owner.toBuffer());
  }

  /* Instructions */
  private m = () => this.program.methods as any;

  /** Devnet only: test USDC from the faucet program. */
  faucetIxs(owner: PublicKey, amount: bigint, payer: PublicKey = owner): TransactionInstruction[] {
    if (!this.faucetProgram || !this.faucetAuthority) throw new ChainError('This network has no test-USDC faucet.', null);
    return [
      createAtaIdempotentIx(payer, owner, this.usdcMint),
      new TransactionInstruction({
        programId: this.faucetProgram,
        keys: [
          { pubkey: this.usdcMint, isSigner: false, isWritable: true },
          { pubkey: ata(this.usdcMint, owner), isSigner: false, isWritable: true },
          { pubkey: this.faucetAuthority, isSigner: false, isWritable: false },
          { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
        ],
        data: u64le(amount),
      }),
    ];
  }

  /** memo(rules) + propose_market (+ fund for a seed), so it all lands in one transaction or none of it does. */
  async proposeIxs(proposer: PublicKey, a: {
    id: number; question: string; rules: string; source: string; category: string; resolver: PublicKey;
    fundingDeadline: number; closeTs: number; target: bigint; yesPriceBps: number; seed: bigint;
  }): Promise<TransactionInstruction[]> {
    const market = this.market(a.id);
    const ixs = [new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(a.rules, 'utf8') })];
    ixs.push(await this.m().proposeMarket({
      question: a.question, rulesHash: Array.from(await sha256(a.rules)), rulesUri: encodeRulesUri(a.category, a.source),
      resolver: a.resolver, fundingDeadline: bn(a.fundingDeadline), closeTs: bn(a.closeTs), target: bn(a.target), yesPriceBps: a.yesPriceBps,
    }).accountsPartial({
      proposer, config: this.config, usdcMint: this.usdcMint, market, vault: this.vault(market), yesMint: this.yesMint(market),
      noMint: this.noMint(market), proposerUsdc: ata(this.usdcMint, proposer), tokenProgram: TOKEN_PROGRAM, systemProgram: SystemProgram.programId,
    }).instruction());
    if (a.seed > 0n) ixs.push(await this.fundIx(a.id, proposer, a.seed, 0n));
    return ixs;
  }

  fundIx(id: number, backer: PublicKey, amount: bigint, minLpOut: bigint) {
    const market = this.market(id);
    return this.m().fund(bn(amount), bn(minLpOut)).accountsPartial({
      backer, market, position: this.position(market, backer), vault: this.vault(market), usdcMint: this.usdcMint,
      backerUsdc: ata(this.usdcMint, backer), tokenProgram: TOKEN_PROGRAM, systemProgram: SystemProgram.programId,
    }).instruction() as Promise<TransactionInstruction>;
  }

  private tradeAccounts(id: number, trader: PublicKey) {
    const market = this.market(id);
    const yesMint = this.yesMint(market);
    const noMint = this.noMint(market);
    return {
      trader, config: this.config, market, vault: this.vault(market), yesMint, noMint, usdcMint: this.usdcMint,
      traderUsdc: ata(this.usdcMint, trader), traderYes: ata(yesMint, trader), traderNo: ata(noMint, trader), treasury: this.treasury,
      tokenProgram: TOKEN_PROGRAM, associatedTokenProgram: ATA_PROGRAM, systemProgram: SystemProgram.programId,
    };
  }
  buyIx(id: number, trader: PublicKey, s: Side, amountIn: bigint, minSharesOut: bigint): Promise<TransactionInstruction> {
    return this.m().buy(side(s), bn(amountIn), bn(minSharesOut)).accountsPartial(this.tradeAccounts(id, trader)).instruction();
  }
  sellIx(id: number, trader: PublicKey, s: Side, sharesIn: bigint, minAmountOut: bigint): Promise<TransactionInstruction> {
    return this.m().sell(side(s), bn(sharesIn), bn(minAmountOut)).accountsPartial(this.tradeAccounts(id, trader)).instruction();
  }
  mintPairIx(id: number, trader: PublicKey, amount: bigint): Promise<TransactionInstruction> {
    return this.m().mintPair(bn(amount)).accountsPartial(this.tradeAccounts(id, trader)).instruction();
  }
  mergePairIx(id: number, trader: PublicKey, amount: bigint): Promise<TransactionInstruction> {
    return this.m().mergePair(bn(amount)).accountsPartial(this.tradeAccounts(id, trader)).instruction();
  }
  cancelUnfundedIx(id: number): Promise<TransactionInstruction> {
    return this.m().cancelUnfunded().accountsPartial({ market: this.market(id) }).instruction();
  }
  refundIx(id: number, backer: PublicKey): Promise<TransactionInstruction> {
    const market = this.market(id);
    return this.m().refund().accountsPartial({
      backer, market, position: this.position(market, backer), vault: this.vault(market), usdcMint: this.usdcMint,
      backerUsdc: ata(this.usdcMint, backer), tokenProgram: TOKEN_PROGRAM,
    }).instruction();
  }
  proposeResolutionIx(id: number, resolver: PublicKey, o: Outcome): Promise<TransactionInstruction> {
    return this.m().proposeResolution(outcome(o)).accountsPartial({ resolver, market: this.market(id) }).instruction();
  }
  challengeIx(id: number, challenger: PublicKey): Promise<TransactionInstruction> {
    const market = this.market(id);
    return this.m().challenge().accountsPartial({
      challenger, market, vault: this.vault(market), usdcMint: this.usdcMint, challengerUsdc: ata(this.usdcMint, challenger), tokenProgram: TOKEN_PROGRAM,
    }).instruction();
  }
  arbitrateIx(id: number, arbitrator: PublicKey, o: Outcome): Promise<TransactionInstruction> {
    return this.m().arbitrate(outcome(o)).accountsPartial({ arbitrator, config: this.config, market: this.market(id) }).instruction();
  }
  finalizeIx(id: number): Promise<TransactionInstruction> {
    return this.m().finalize().accountsPartial({ market: this.market(id) }).instruction();
  }
  /** Redeem needs both outcome token accounts, so create any that are missing first. */
  async redeemIxs(id: number, owner: PublicKey): Promise<TransactionInstruction[]> {
    const market = this.market(id);
    const yesMint = this.yesMint(market);
    const noMint = this.noMint(market);
    return [
      createAtaIdempotentIx(owner, owner, yesMint),
      createAtaIdempotentIx(owner, owner, noMint),
      await this.m().redeem().accountsPartial({
        owner, market, vault: this.vault(market), yesMint, noMint, usdcMint: this.usdcMint, ownerUsdc: ata(this.usdcMint, owner),
        ownerYes: ata(yesMint, owner), ownerNo: ata(noMint, owner), tokenProgram: TOKEN_PROGRAM,
      }).instruction(),
    ];
  }
  claimLpIx(id: number, owner: PublicKey): Promise<TransactionInstruction> {
    const market = this.market(id);
    return this.m().claimLp().accountsPartial({
      owner, market, position: this.position(market, owner), vault: this.vault(market), usdcMint: this.usdcMint,
      ownerUsdc: ata(this.usdcMint, owner), tokenProgram: TOKEN_PROGRAM,
    }).instruction();
  }
  claimBondIx(id: number, claimant: PublicKey): Promise<TransactionInstruction> {
    const market = this.market(id);
    return this.m().claimBond().accountsPartial({
      claimant, market, vault: this.vault(market), usdcMint: this.usdcMint, claimantUsdc: ata(this.usdcMint, claimant), tokenProgram: TOKEN_PROGRAM,
    }).instruction();
  }

  async nextMarketId(): Promise<number> {
    const cfg = await (this.program.account as any).config.fetch(this.config);
    return num(cfg.marketCount);
  }

  /* Sending */

  /** Serialized size of a transaction with these instructions (for "fits in one transaction" checks). */
  txSize(ixs: TransactionInstruction[], payer: PublicKey): number {
    const tx = new Transaction({ feePayer: payer, recentBlockhash: PublicKey.default.toBase58() }).add(...ixs);
    const message = tx.serializeMessage();
    const signers = new Set(tx.instructions.flatMap((ix) => ix.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58())).concat(payer.toBase58()));
    return message.length + 1 + 64 * signers.size;
  }

  /**
   * Dry run: what the program would do with these instructions right now, and the compute units it
   * takes. Needs no signature, so it runs before the wallet is asked to sign.
   */
  async simulate(ixs: TransactionInstruction[], feePayer: PublicKey): Promise<{ err: unknown; logs: string[]; unitsConsumed: number | null }> {
    const message = new Transaction({ feePayer, recentBlockhash: PublicKey.default.toBase58() }).add(...ixs).compileMessage();
    const r = await this.connection.simulateTransaction(new VersionedTransaction(message), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
    return { err: r.value.err, logs: r.value.logs ?? [], unitsConsumed: r.value.unitsConsumed ?? null };
  }

  private feeCache: { key: string; at: number; price: number } | null = null;

  /**
   * Priority fee for these instructions, in microlamports per compute unit: the 75th percentile of
   * what recent transactions writing the same accounts paid (getRecentPrioritizationFees, any RPC),
   * kept between PRIORITY_FEE_FLOOR and PRIORITY_FEE_CAP. Cached for 20 s; the floor if the RPC can't say.
   */
  async priorityFee(ixs: TransactionInstruction[]): Promise<number> {
    const writable = [...new Set(ixs.flatMap((ix) => ix.keys.filter((k) => k.isWritable).map((k) => k.pubkey.toBase58())))].slice(0, 128);
    const key = writable.join(',');
    if (this.feeCache?.key === key && Date.now() - this.feeCache.at < 20_000) return this.feeCache.price;
    let price = PRIORITY_FEE_FLOOR;
    try {
      const recent = await this.connection.getRecentPrioritizationFees({ lockedWritableAccounts: writable.map((k) => new PublicKey(k)) });
      const fees = recent.map((f) => f.prioritizationFee).sort((a, b) => a - b);
      if (fees.length) price = Math.min(PRIORITY_FEE_CAP, Math.max(PRIORITY_FEE_FLOOR, fees[Math.floor(fees.length * 0.75)]));
    } catch {
      // No answer (rate limit, or an RPC without the method): the floor still lands.
    }
    this.feeCache = { key, at: Date.now(), price };
    return price;
  }

  /**
   * Dry-runs the transaction, has the wallet sign it, sends it, waits for confirmation and returns the
   * program events it emitted.
   * - The dry run comes first, so a transaction that would fail (no SOL for fees, a closed market,
   *   a moved price…) is refused with the program's reason and the wallet never opens.
   * - Every transaction carries a compute-unit limit sized from the dry run and a priority fee
   *   (priorityFee), so it lands when mainnet is congested and pays only for what it uses.
   * - The app sends through its own RPC, so the wallet's network setting doesn't decide where it goes.
   * - Events come from the confirmed transaction's logs; if the RPC won't serve those (public RPCs
   *   rate-limit getTransaction), the dry run's events stand in (`estimated`), so a transaction that
   *   landed is never reported as failed.
   */
  async send(ixs: TransactionInstruction[], signer: ChainSigner): Promise<{ signature: string; events: RawEvent[]; estimated: boolean }> {
    const size = this.txSize([...budgetIxs(0, 0), ...ixs], signer.publicKey);
    if (size > TX_MAX_BYTES) throw new ChainError(`Transaction is ${size - TX_MAX_BYTES} bytes too large`, 'TooLarge');

    let dryRunLogs: string[];
    let budget: TransactionInstruction[];
    try {
      const [sim, price] = await Promise.all([this.simulate(ixs, signer.publicKey), this.priorityFee(ixs)]);
      if (sim.err) {
        const e = classifyError(new Error(`Dry run failed: ${JSON.stringify(sim.err)}`), sim.logs);
        throw e.code ? e : new ChainError(e.message, 'DryRunFailed', e.logs);
      }
      dryRunLogs = sim.logs;
      // An RPC that doesn't report compute units: no limit, so the runtime default applies, and no fee on it.
      budget = sim.unitsConsumed ? budgetIxs(unitsFor(sim.unitsConsumed), price) : [];
    } catch (e) {
      throw e instanceof ChainError ? e : classifyError(e);
    }

    let signature: string;
    let blockhash: string;
    let lastValidBlockHeight: number;
    try {
      ({ blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed'));
      const tx = new Transaction({ feePayer: signer.publicKey, blockhash, lastValidBlockHeight }).add(...budget, ...ixs);
      if (signer.signTransaction) {
        const signed = await signer.signTransaction(tx).catch((e) => {
          throw walletSignError(e);
        });
        signature = await this.connection.sendRawTransaction(signed.serialize(), { preflightCommitment: 'confirmed', maxRetries: 5 });
      } else if (signer.sendTransaction) {
        signature = await signer.sendTransaction(tx, this.connection);
      } else throw new Error('This wallet can’t sign transactions.');
    } catch (e) {
      // Wallet rejections keep their original shape so the UI can say "you rejected it".
      if (isRejection(e) || e instanceof ChainError) throw e;
      const logs = typeof (e as any)?.getLogs === 'function' ? await (e as any).getLogs(this.connection).catch(() => []) : [];
      throw classifyError(e, logs);
    }
    const res = await this.connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed').catch((e) => {
      throw classifyError(e);
    });

    // The confirmed transaction's logs, else the dry run's.
    const logs = await this.confirmedLogs(signature);
    if (res.value.err) throw classifyError(new Error(`Transaction failed: ${JSON.stringify(res.value.err)}`), logs ?? []);
    return { signature, events: this.parseEvents(logs ?? dryRunLogs), estimated: !logs };
  }

  /**
   * A confirmed transaction's log lines (up to version MAX_TX_VERSION): a few quick tries, with no long
   * rate-limit backoff. null if the RPC won't serve them, at once for a version this client can't decode.
   */
  private async confirmedLogs(signature: string): Promise<string[] | null> {
    for (let i = 0; i < 4; i++) {
      if (i) await new Promise((r) => setTimeout(r, 400 * 2 ** i));
      try {
        const t = await this.history.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: MAX_TX_VERSION });
        if (t?.meta) return t.meta.logMessages ?? [];
      } catch (e) {
        // A newer version won't become readable by asking again.
        if (isUnsupportedVersion(e)) return null;
      }
    }
    return null;
  }

  parseEvents(logs: string[]): RawEvent[] {
    const parser = new EventParser(this.programId, this.program.coder);
    const out: RawEvent[] = [];
    for (const e of parser.parseLogs(logs)) out.push({ name: e.name.charAt(0).toUpperCase() + e.name.slice(1), data: e.data });
    return out;
  }

  /* Reading */

  /**
   * Everything the app reads, as LedgerData: markets (with vault balances and metadata), LP positions,
   * program events since `cache.newest`, and the watched wallet's balances.
   *
   * History costs one getTransaction per transaction, which public RPCs rate-limit hard, so each read
   * takes at most `maxTx` (oldest first) and stops at the first one it can't get; the next read
   * resumes from there. `events: false` skips history entirely (fast: accounts and balances only).
   */
  async snapshot(opts: { wallet?: PublicKey | null; cache?: EventCache; events?: boolean; maxTx?: number; retries?: number } = {}): Promise<Snapshot> {
    const acct = this.program.account as any;
    const [cfg, marketAccs, lpAccs, clock] = await Promise.all([
      acct.config.fetch(this.config),
      acct.market.all(),
      acct.lpPosition.all(),
      this.connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, 'confirmed'),
    ]);
    // Deadlines are checked against the chain's clock, which can differ from this computer's by a few
    // seconds. The app runs on chain time; the extra second leans late, so the app never shows a
    // deadline as passed before the program agrees.
    const chainTs = clock ? Number(new DataView(clock.data.buffer, clock.data.byteOffset, clock.data.byteLength).getBigInt64(32, true)) : null;
    const clockOffset = chainTs == null ? 0 : chainTs - Math.floor(Date.now() / 1000) - 1;
    const raw = (marketAccs as { publicKey: PublicKey; account: any }[]).sort((a, b) => num(a.account.id) - num(b.account.id));
    const idByKey = new Map(raw.map((m) => [m.publicKey.toBase58(), num(m.account.id)]));
    const byId = new Map(raw.map((m) => [num(m.account.id), m.account]));

    // Vault balances.
    const vaults = raw.map((m) => this.vault(m.publicKey));
    const vaultInfos = await this.multiple(vaults);

    // New events since the last read, oldest first.
    const cache: EventCache = opts.cache
      ? { newest: opts.cache.newest, events: [...opts.cache.events], rules: { ...opts.cache.rules }, unreadable: [...(opts.cache.unreadable ?? [])] }
      : emptyCache();
    const historyPending = opts.events === false ? null
      : await this.readEvents(cache, idByKey, byId, big(cfg.params.proposalBond), opts.maxTx ?? 25, opts.retries ?? 0);

    // Outcome shares per owner, replayed from events (the watched wallet is then read from chain).
    const shares: LedgerData['shares'] = {};
    for (const e of cache.events) {
      const key = `${e.market}:${e.who}`;
      const cur = shares[key] ?? { yes: 0n, no: 0n };
      const q = e.shares ?? 0n;
      if (e.kind === 'buy' && e.side) cur[e.side] += q;
      else if (e.kind === 'sell' && e.side) cur[e.side] = cur[e.side] > q ? cur[e.side] - q : 0n;
      else if (e.kind === 'mint') (cur.yes += q), (cur.no += q);
      else if (e.kind === 'merge') (cur.yes = cur.yes > q ? cur.yes - q : 0n), (cur.no = cur.no > q ? cur.no - q : 0n);
      else if (e.kind === 'redeem') (cur.yes = 0n), (cur.no = 0n);
      else continue;
      shares[key] = cur;
    }

    const lp: LedgerData['lp'] = {};
    for (const { account: p } of lpAccs as { account: any }[]) {
      const id = idByKey.get(p.market.toBase58());
      if (id != null) lp[`${id}:${p.owner.toBase58()}`] = { deposited: big(p.deposited), shares: big(p.shares) };
    }

    const markets: MarketAcct[] = raw.map((m, i) => this.toMarketAcct(m.account, tokenAmount(vaultInfos[i]?.data), cache.rules[num(m.account.id)], m.publicKey));

    const usdc: LedgerData['usdc'] = {};
    let lamports: number | null = null;
    if (opts.wallet) {
      const w = opts.wallet;
      const owner = w.toBase58();
      const atas = [ata(this.usdcMint, w), ...raw.flatMap((m) => [ata(this.yesMint(m.publicKey), w), ata(this.noMint(m.publicKey), w)])];
      const [bal, infos] = await Promise.all([this.connection.getBalance(w, 'confirmed'), this.multiple(atas)]);
      lamports = bal;
      usdc[owner] = tokenAmount(infos[0]?.data);
      raw.forEach((m, i) => {
        const yes = tokenAmount(infos[1 + 2 * i]?.data);
        const no = tokenAmount(infos[2 + 2 * i]?.data);
        const key = `${num(m.account.id)}:${owner}`;
        if (yes || no) shares[key] = { yes, no };
        else delete shares[key];
      });
    }

    const data: LedgerData = {
      version: 1, seededAt: Math.floor(Date.now() / 1000), clockOffset, markets, usdc, shares, lp, treasury: 0n, granted: {}, events: cache.events,
    };
    return { data, cache, lamports, historyPending, historyUnreadable: cache.unreadable.length };
  }

  private async multiple(keys: PublicKey[]) {
    const out: ({ data: Buffer } | null)[] = [];
    for (let i = 0; i < keys.length; i += 100) out.push(...(await this.connection.getMultipleAccountsInfo(keys.slice(i, i + 100), 'confirmed')));
    return out;
  }

  /** Reads new program transactions into `cache`; returns how many are still unread (0 when caught up). */
  private async readEvents(
    cache: EventCache, idByKey: Map<string, number>, byId: Map<number, any>, proposalBond: bigint, maxTx: number, retries: number,
  ): Promise<number> {
    const sigs: { signature: string; err: unknown }[] = [];
    let before: string | undefined;
    for (;;) {
      const page = await this.connection.getSignaturesForAddress(this.programId, { until: cache.newest ?? undefined, before, limit: 1000 }, 'confirmed');
      sigs.push(...page);
      if (page.length < 1000) break;
      before = page[page.length - 1].signature;
    }
    if (!sigs.length) return 0;
    const fresh = sigs.filter((s) => !s.err).reverse();

    // The Yes price carried forward per market, for events that don't carry reserves (pair mints).
    const lastBps = new Map<number, number>();
    for (const e of cache.events) if (e.yesBps != null) lastBps.set(e.market, e.yesBps);

    // Oldest first, one at a time. Stop at the first transaction that can't be read (or at maxTx), and
    // only move the cursor past what was read, so the next read picks up from there and nothing is lost.
    let processed: string | null = null;
    let fetched = 0;
    let read = 0;
    let complete = true;
    for (const sig of fresh) {
      if (fetched >= maxTx) {
        complete = false;
        break;
      }
      fetched++;
      const tx = await this.fetchTx(sig.signature, retries);
      if (tx === 'fail') {
        complete = false;
        break;
      }
      if (tx === 'unreadable') {
        // Counted, not dropped silently: `historyUnreadable` reports the gap.
        if (!cache.unreadable.includes(sig.signature)) cache.unreadable.push(sig.signature);
        console.warn(`[lantern] transaction ${sig.signature} is newer than version ${MAX_TX_VERSION}, which this client reads; it's left out of history.`);
      } else await this.applyTx(tx, cache, idByKey, byId, proposalBond, lastBps);
      processed = sig.signature;
      read++;
    }
    cache.newest = complete ? sigs[0].signature : processed ?? cache.newest;
    return complete ? 0 : fresh.length - read;
  }

  /**
   * One transaction, up to version MAX_TX_VERSION (version 1 included: the Agave CLI's deploys, and
   * any wallet or bot that sends version 1); 'unreadable' when the RPC refuses it as a newer version
   * (asking again can't help), 'fail' to stop for now.
   */
  private async fetchTx(signature: string, retries: number) {
    for (let attempt = 0; ; attempt++) {
      try {
        const tx = await this.history.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: MAX_TX_VERSION });
        if (tx) return tx;
      } catch (e) {
        if (isUnsupportedVersion(e)) return 'unreadable' as const;
      }
      if (attempt >= retries) return 'fail' as const;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
    }
  }

  private async applyTx(
    tx: NonNullable<Awaited<ReturnType<Connection['getTransaction']>>>, cache: EventCache, idByKey: Map<string, number>,
    byId: Map<number, any>, proposalBond: bigint, lastBps: Map<number, number>,
  ) {
    if (tx.meta?.err) return;
    const msg = tx.transaction.message;
    const keys = msg.staticAccountKeys;
    const payer = keys[0].toBase58();
    const ts = tx.blockTime ?? Math.floor(Date.now() / 1000);
    // A transaction's first signature is its id: kept with each event for an explorer link (read-only).
    const sig = tx.transaction.signatures[0];
    const memo = msg.compiledInstructions.find((ix) => keys[ix.programIdIndex]?.equals(MEMO_PROGRAM));
    for (const { name, data: d } of this.parseEvents(tx.meta?.logMessages ?? [])) {
      const id = name === 'MarketProposed' ? num(d.id) : idByKey.get(d.market.toBase58());
      if (id == null) continue;
      const who = (k?: PublicKey) => k?.toBase58() ?? payer;
      const ev = ((): Omit<LedgerEvent, 'ts' | 'market'> | null => {
        switch (name) {
          case 'MarketProposed': return { kind: 'propose', who: who(d.proposer), usdc: proposalBond };
          case 'Funded': return { kind: 'fund', who: who(d.backer), usdc: big(d.cost), shares: big(d.shares) };
          case 'Graduated': return { kind: 'graduate', who: payer, yesBps: yesBps(big(d.yesReserve), big(d.noReserve)) };
          case 'Cancelled': return { kind: 'cancel', who: payer, usdc: big(d.raised) };
          case 'Refunded': return { kind: 'refund', who: who(d.backer), usdc: big(d.amount) };
          case 'Traded': return {
            kind: d.isBuy ? 'buy' : 'sell', who: who(d.trader), side: variant(d.side) as Side, usdc: big(d.usdc), shares: big(d.shares),
            fee: big(d.fee), yesBps: yesBps(big(d.yesReserve), big(d.noReserve)),
          };
          case 'PairsChanged': return d.minted
            ? { kind: 'mint', who: who(d.owner), usdc: big(d.amount), shares: big(d.amount), yesBps: lastBps.get(id) }
            : { kind: 'merge', who: who(d.owner), usdc: big(d.amount), shares: big(d.amount) };
          case 'ResolutionProposed': return { kind: 'propose_resolution', who: payer, outcome: variant(d.outcome) as OutcomeName };
          case 'Challenged': return { kind: 'challenge', who: who(d.challenger), usdc: byId.get(id) ? big(byId.get(id).challengeBond) : undefined };
          case 'Settled': return { kind: 'settle', who: payer, outcome: variant(d.outcome) as OutcomeName };
          case 'Redeemed': return { kind: 'redeem', who: who(d.owner), usdc: big(d.amount) };
          case 'LpClaimed': return { kind: 'claim_lp', who: who(d.owner), usdc: big(d.amount) };
          case 'BondClaimed': return { kind: 'claim_bond', who: who(d.owner), usdc: big(d.amount) };
          default: return null;
        }
      })();
      if (!ev) continue;
      // Mint events record the price at the time; trades update it.
      if (ev.kind !== 'mint' && ev.yesBps != null) lastBps.set(id, ev.yesBps);
      cache.events.push({ ts, market: id, ...ev, sig });
      if (name === 'MarketProposed' && memo) {
        const text = new TextDecoder().decode(memo.data);
        const m = byId.get(id);
        if (m && sameBytes(await sha256(text), m.rulesHash)) cache.rules[id] = text;
      }
    }
  }

  private toMarketAcct(a: any, vault: bigint, rules: string | undefined, address: PublicKey): MarketAcct {
    const id = num(a.id);
    const { category, source } = decodeRulesUri(a.rulesUri);
    const challenger: PublicKey = a.challenger;
    return {
      id, slug: `${slugify(a.question)}-${id}`, address: address.toBase58(), proposer: a.proposer.toBase58(), resolver: a.resolver.toBase58(), question: a.question,
      rules: rules ?? '', source, category, state: variant(a.state) as MarketState,
      createdTs: num(a.createdTs), fundingDeadline: num(a.fundingDeadline), closeTs: num(a.closeTs), resolveBy: num(a.resolveBy),
      feeBps: BigInt(a.feeBps), lpFeeShareBps: BigInt(a.lpFeeShareBps), yesPriceBps: BigInt(a.yesPriceBps),
      challengePeriod: num(a.challengePeriod), arbitrationPeriod: num(a.arbitrationPeriod), challengeBond: big(a.challengeBond),
      target: big(a.target), supplyAtTarget: big(a.supplyAtTarget), lpSupply: big(a.lpSupply), raised: big(a.raised), backers: num(a.backers),
      yesReserve: big(a.yesReserve), noReserve: big(a.noReserve), residualYes: big(a.residualYes), residualNo: big(a.residualNo),
      pairs: big(a.pairs), lpFees: big(a.lpFees), volume: big(a.volume), proposalBondHeld: big(a.proposalBondHeld),
      challengeBondHeld: big(a.challengeBondHeld), challenger: challenger.equals(PublicKey.default) ? null : challenger.toBase58(),
      forfeited: big(a.forfeited), proposedOutcome: variant(a.proposedOutcome) as OutcomeName, proposedTs: num(a.proposedTs),
      outcome: variant(a.outcome) as OutcomeName, settledTs: num(a.settledTs), usersRemaining: big(a.usersRemaining),
      lpTotal: big(a.lpTotal), lpClaimed: big(a.lpClaimed), vault,
    };
  }
}
