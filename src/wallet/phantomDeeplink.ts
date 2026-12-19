/**
 * Phantom from Safari or Chrome on iPhone and iPad, where no wallet can live inside the browser: Phantom's
 * encrypted deep links (docs.phantom.com/phantom-deeplinks). Connecting and signing each open the Phantom
 * app to approve; Phantom then sends the person back to Lantern in their browser.
 *
 * - Connect: https://phantom.com/ul/v1/connect, answered with Phantom's public key and an opaque session.
 * - Sign: https://phantom.com/ul/v1/signTransaction (signAndSendTransaction is deprecated). The signed
 *   transaction comes back, is checked against what Lantern asked to sign, and Lantern sends it through
 *   its own RPC, as it does for every wallet.
 * - Every request and answer is a NaCl box (x25519 + xsalsa20-poly1305) under a key this browser makes
 *   per connection; ids, keys, nonces and payloads are base58.
 *
 * Phantom's answer usually opens in a new tab, so the tab that asked can't simply await it: the answer
 * is finished by whichever tab it lands in (processCapturedReturn), and the asking tab follows the
 * result through localStorage. Nothing here touches the UI: the wallet runtime passes callbacks in.
 */
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { Message, PublicKey, Transaction, type Connection, type TransactionVersion, type VersionedTransaction } from '@solana/web3.js';
import {
  BaseSignerWalletAdapter, WalletConnectionError, WalletNotConnectedError, WalletReadyState, WalletSignTransactionError,
  isVersionedTransaction, type WalletName,
} from '@solana/wallet-adapter-base';
import { PHANTOM_STORE, type CapturedReturn } from './phantomReturn.ts';

export const PHANTOM_UL = 'https://phantom.com/ul/v1';
export const PhantomDeeplinkWalletName = 'Phantom' as WalletName<'Phantom'>;
export type PhantomCluster = 'mainnet-beta' | 'devnet';

/** A neutral wallet glyph (Phantom's own mark isn't shipped with the site). */
const ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><rect width="28" height="28" rx="8" fill="#2a2f3a"/><path d="M8 10.5a2 2 0 0 1 2-2h9v3M8 10.5v8a2 2 0 0 0 2 2h10v-9H10a2 2 0 0 1-2-1" fill="none" stroke="#e6e8ee" stroke-width="1.6" stroke-linejoin="round"/><circle cx="17.5" cy="16" r="1.2" fill="#e6e8ee"/></svg>',
)}`;

/* ---------- Encryption ---------- */

/** The box key shared with Phantom: x25519 between their public key and our secret key. */
export const sharedSecret = (theirPublicKey: string, mySecretKey: Uint8Array) => nacl.box.before(bs58.decode(theirPublicKey), mySecretKey);

export function encryptJson(value: unknown, shared: Uint8Array): { nonce: string; payload: string } {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const box = nacl.box.after(new TextEncoder().encode(JSON.stringify(value)), nonce, shared);
  return { nonce: bs58.encode(nonce), payload: bs58.encode(box) };
}

export function decryptJson<T>(data: string, nonce: string, shared: Uint8Array): T {
  const opened = nacl.box.open.after(bs58.decode(data), bs58.decode(nonce), shared);
  if (!opened) throw new Error('Phantom’s answer couldn’t be read (it wasn’t made for this browser).');
  return JSON.parse(new TextDecoder().decode(opened)) as T;
}

/* ---------- Links ---------- */

export function connectUrl(o: { appUrl: string; dappPublicKey: string; redirectLink: string; cluster: PhantomCluster }): string {
  const q = new URLSearchParams({ app_url: o.appUrl, dapp_encryption_public_key: o.dappPublicKey, redirect_link: o.redirectLink, cluster: o.cluster });
  return `${PHANTOM_UL}/connect?${q}`;
}

export function signTransactionUrl(o: { dappPublicKey: string; nonce: string; redirectLink: string; payload: string }): string {
  const q = new URLSearchParams({ dapp_encryption_public_key: o.dappPublicKey, nonce: o.nonce, redirect_link: o.redirectLink, payload: o.payload });
  return `${PHANTOM_UL}/signTransaction?${q}`;
}

/* ---------- What's kept in the browser ---------- */

export interface ConnectRequest { id: string; dappSecret: string; returnPath: string; cluster: PhantomCluster; createdAt: number }
export interface PhantomSession {
  publicKey: string; session: string; dappSecret: string; dappPublicKey: string; phantomPublicKey: string; cluster: PhantomCluster; at: number;
}
export interface SignRequest {
  id: string; message: string; feePayer: string; blockhash: string; lastValidBlockHeight?: number; label?: string; returnPath: string; createdAt: number;
}
export type RequestStatus = 'connected' | 'sending' | 'sent' | 'confirmed' | 'failed' | 'declined' | 'error';
export interface RequestResult { id: string; status: RequestStatus; signature?: string; message?: string; at: number }

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode with storage off: the request can't survive the trip to Phantom; it fails visibly later.
  }
}
function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // nothing to clean up
  }
}

export const loadSession = () => read<PhantomSession>(PHANTOM_STORE.session);
export const readResult = (id: string) => read<RequestResult>(PHANTOM_STORE.resultPrefix + id);
const setResult = (r: Omit<RequestResult, 'at'>) => write(PHANTOM_STORE.resultPrefix + r.id, { ...r, at: Date.now() });

/** Results older than a day and requests nobody answered are cleared, so storage stays small. */
function prune(now = Date.now()) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || !(k.startsWith(PHANTOM_STORE.resultPrefix) || k.startsWith(PHANTOM_STORE.signRequestPrefix))) continue;
      const v = read<{ at?: number; createdAt?: number }>(k);
      if (!v || now - (v.at ?? v.createdAt ?? 0) > 86_400_000) localStorage.removeItem(k);
    }
  } catch {
    // best effort
  }
}

const newId = () => bs58.encode(nacl.randomBytes(12));
const here = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;
const returnLink = (origin: string, kind: 'connect' | 'sign', id: string) => `${origin}/phantom-return/${kind}/${id}`;

/** A declined request, shaped like a wallet rejection so the app's usual wording applies. */
function declined(kind: 'connect' | 'sign', message?: string) {
  const e = kind === 'connect' ? new WalletConnectionError(message || 'Cancelled in Phantom') : new WalletSignTransactionError(message || 'Cancelled in Phantom');
  (e as unknown as { code: number }).code = 4001;
  return e;
}

/* ---------- Checking what comes back ---------- */

/** Programs Phantom may add to a transaction it signs (compute budget, its Lighthouse guard). */
const ALLOWED_EXTRA_PROGRAMS = new Set(['ComputeBudget111111111111111111111111111111', 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95']);

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

const sameIx = (a: Transaction['instructions'][number], b: Transaction['instructions'][number]) =>
  a.programId.equals(b.programId) && sameBytes(a.data, b.data) && a.keys.length === b.keys.length &&
  a.keys.every((k, i) => k.pubkey.equals(b.keys[i].pubkey) && k.isSigner === b.keys[i].isSigner && k.isWritable === b.keys[i].isWritable);

/**
 * The signed transaction Phantom returned, if it's the one Lantern asked for: same fee payer and
 * blockhash, a valid signature from the fee payer, and every instruction Lantern built, in order
 * (Phantom may only add compute-budget or Lighthouse instructions). Throws otherwise.
 */
export function checkSignedTransaction(signedBase58: string, req: Pick<SignRequest, 'message' | 'feePayer' | 'blockhash'>): Transaction {
  const signed = Transaction.from(bs58.decode(signedBase58));
  const message = signed.serializeMessage();
  if (signed.feePayer?.toBase58() !== req.feePayer) throw new Error('Phantom returned a transaction for a different wallet.');
  if (signed.recentBlockhash !== req.blockhash) throw new Error('Phantom returned a transaction with a different blockhash.');
  const sig = signed.signatures.find((s) => s.publicKey.toBase58() === req.feePayer)?.signature;
  if (!sig || !nacl.sign.detached.verify(message, sig, bs58.decode(req.feePayer))) throw new Error('Phantom’s signature doesn’t match the transaction.');
  const asked = bs58.decode(req.message);
  if (sameBytes(message, asked)) return signed;
  const original = Transaction.populate(Message.from(asked)).instructions;
  let next = 0;
  for (const ix of signed.instructions) {
    if (next < original.length && sameIx(ix, original[next])) next++;
    else if (!ALLOWED_EXTRA_PROGRAMS.has(ix.programId.toBase58())) throw new Error('Phantom returned a transaction with instructions Lantern didn’t ask for.');
  }
  if (next !== original.length) throw new Error('Phantom returned a transaction missing part of what Lantern asked for.');
  return signed;
}

/* ---------- Finishing an answer, in the tab it lands in ---------- */

export interface ReturnNotifier {
  success(title: string, description: string, signature?: string): void;
  error(title: string, description: string, signature?: string): void;
}

const isExpired = (e: unknown) => /blockhash not found|block height exceeded|expired/i.test(String((e as Error)?.message ?? e));
const declinedCode = (p: Record<string, string>) => p.errorCode === '4001' || /reject|declin|cancel/i.test(p.errorMessage ?? '');

/**
 * A connect answer: saves the session (synchronously, so auto-connect finds it on this page load).
 * Returns the connected address, or null.
 */
export function finishConnect(cb: CapturedReturn, notify: ReturnNotifier): string | null {
  const req = read<ConnectRequest>(PHANTOM_STORE.connectRequest);
  if (!req || req.id !== cb.id) {
    notify.error('Phantom answered an old request', 'Nothing changed. If you started in another browser, connect again from this one.');
    return null;
  }
  remove(PHANTOM_STORE.connectRequest);
  const p = cb.params;
  if (p.errorCode || !p.data || !p.nonce || !p.phantom_encryption_public_key) {
    const no = declinedCode(p);
    setResult({ id: req.id, status: no ? 'declined' : 'error', message: p.errorMessage });
    notify.error(no ? 'Connection declined' : 'Phantom didn’t connect', no ? 'You declined in Phantom. Press Connect wallet again when you’re ready.' : (p.errorMessage || 'Phantom returned an error. Try again.'));
    return null;
  }
  try {
    const dappSecret = bs58.decode(req.dappSecret);
    const data = decryptJson<{ public_key: string; session: string }>(p.data, p.nonce, sharedSecret(p.phantom_encryption_public_key, dappSecret));
    const address = new PublicKey(data.public_key).toBase58();
    if (!data.session) throw new Error('Phantom didn’t return a session.');
    write(PHANTOM_STORE.session, {
      publicKey: address, session: data.session, dappSecret: req.dappSecret,
      dappPublicKey: bs58.encode(nacl.box.keyPair.fromSecretKey(dappSecret).publicKey),
      phantomPublicKey: p.phantom_encryption_public_key, cluster: req.cluster, at: Date.now(),
    } satisfies PhantomSession);
    write('walletName', PhantomDeeplinkWalletName); // what the wallet adapter reconnects to on load
    setResult({ id: req.id, status: 'connected' });
    return address;
  } catch (e) {
    setResult({ id: req.id, status: 'error', message: (e as Error).message });
    notify.error('Phantom didn’t connect', (e as Error).message);
    return null;
  }
}

/** A signing answer: checks the signed transaction, sends it through Lantern's RPC and confirms it. */
export async function finishSign(cb: CapturedReturn, deps: { connection: Connection; notify: ReturnNotifier; onConfirmed?: () => void }): Promise<void> {
  const { notify } = deps;
  const key = PHANTOM_STORE.signRequestPrefix + cb.id;
  const req = read<SignRequest>(key);
  const session = loadSession();
  if (!req || !session) {
    notify.error('This approval can’t be finished here', 'Phantom came back to a different browser than the one you started in. Nothing was sent: try again from this browser.');
    return;
  }
  remove(key);
  const label = req.label || 'Transaction';
  const p = cb.params;
  if (p.errorCode || !p.data || !p.nonce) {
    const no = declinedCode(p);
    setResult({ id: req.id, status: no ? 'declined' : 'error', message: p.errorMessage });
    notify.error(no ? 'Transaction declined' : 'Phantom didn’t sign', no ? 'You declined it in Phantom, so nothing was sent.' : (p.errorMessage || 'Phantom returned an error, so nothing was sent.'));
    return;
  }
  let signed: Transaction;
  try {
    const data = decryptJson<{ transaction: string }>(p.data, p.nonce, sharedSecret(session.phantomPublicKey, bs58.decode(session.dappSecret)));
    signed = checkSignedTransaction(data.transaction, req);
  } catch (e) {
    setResult({ id: req.id, status: 'error', message: (e as Error).message });
    notify.error('Nothing was sent', (e as Error).message);
    return;
  }
  setResult({ id: req.id, status: 'sending' });
  let signature: string;
  try {
    signature = await deps.connection.sendRawTransaction(signed.serialize(), { preflightCommitment: 'confirmed', maxRetries: 5 });
  } catch (e) {
    setResult({ id: req.id, status: 'failed', message: (e as Error).message });
    if (isExpired(e)) notify.error('Approval took too long', 'The transaction expired before it reached Solana, so nothing was sent. Try again.');
    else notify.error(`${label} didn’t go through`, String((e as Error)?.message ?? e).slice(0, 240));
    return;
  }
  setResult({ id: req.id, status: 'sent', signature });
  try {
    const res = req.lastValidBlockHeight
      ? await deps.connection.confirmTransaction({ signature, blockhash: req.blockhash, lastValidBlockHeight: req.lastValidBlockHeight }, 'confirmed')
      : await deps.connection.confirmTransaction(signature, 'confirmed');
    if (res.value.err) {
      setResult({ id: req.id, status: 'failed', signature });
      notify.error(`${label} failed`, 'It reached Solana but failed, so nothing changed (only the network fee was charged).', signature);
      return;
    }
  } catch {
    setResult({ id: req.id, status: 'sent', signature });
    notify.error('Still confirming', 'Solana hasn’t confirmed it yet. Check it on the explorer before trying again.', signature);
    return;
  }
  setResult({ id: req.id, status: 'confirmed', signature });
  notify.success(`${label} confirmed`, 'Approved in Phantom and confirmed on Solana.', signature);
  deps.onConfirmed?.();
}

/* ---------- The wallet adapter ---------- */

/** What the approval sheet shows. `opened`: the person already tapped through to Phantom (from the connect dialog). */
export interface PhantomApprovalRequest { id: string; kind: 'connect' | 'sign'; url: string; label?: string; opened?: boolean }

export class PhantomDeeplinkAdapter extends BaseSignerWalletAdapter<'Phantom'> {
  name = PhantomDeeplinkWalletName;
  url = 'https://phantom.com';
  icon = ICON;
  readonly supportedTransactionVersions: ReadonlySet<TransactionVersion> = new Set(['legacy']);

  private _publicKey: PublicKey | null = null;
  private _connecting = false;
  private approvalListeners = new Set<(r: PhantomApprovalRequest | null) => void>();
  private cancelWaiting: (() => void) | null = null;
  private readonly opts: { cluster: PhantomCluster; origin: string; label?: () => string | null };

  constructor(opts: { cluster: PhantomCluster; origin?: string; label?: () => string | null }) {
    super();
    this.opts = { cluster: opts.cluster, origin: opts.origin ?? window.location.origin, label: opts.label };
    prune();
  }

  get publicKey() { return this._publicKey; }
  get connecting() { return this._connecting; }
  get readyState() { return WalletReadyState.Loadable; }

  /** The approval sheet subscribes here; null means "nothing to approve". */
  onApproval(listener: (r: PhantomApprovalRequest | null) => void): () => void {
    this.approvalListeners.add(listener);
    return () => this.approvalListeners.delete(listener);
  }
  private show(r: PhantomApprovalRequest | null) {
    this.approvalListeners.forEach((l) => l(r));
  }

  /** Called by the approval sheet's Cancel. */
  cancelApproval() {
    this.cancelWaiting?.();
  }

  /** A fresh connect request and its Phantom link (the connect dialog links straight to it). */
  prepareConnect(): string {
    const keys = nacl.box.keyPair();
    const req: ConnectRequest = { id: newId(), dappSecret: bs58.encode(keys.secretKey), returnPath: here(), cluster: this.opts.cluster, createdAt: Date.now() };
    write(PHANTOM_STORE.connectRequest, req);
    return connectUrl({ appUrl: this.opts.origin, dappPublicKey: bs58.encode(keys.publicKey), redirectLink: returnLink(this.opts.origin, 'connect', req.id), cluster: this.opts.cluster });
  }

  private useSession(s: PhantomSession) {
    this._publicKey = new PublicKey(s.publicKey);
    this.emit('connect', this._publicKey);
  }
  private savedSession(): PhantomSession | null {
    const s = loadSession();
    return s && s.cluster === this.opts.cluster ? s : null;
  }

  /**
   * On page load: only a session Phantom already gave this browser. Never opens Phantom by itself.
   * Announces the session even if this adapter already holds it: the provider may have reset its own
   * state in between (React mounts effects twice in development).
   */
  async autoConnect() {
    const s = this.savedSession();
    if (s) this.useSession(s);
  }

  async connect() {
    if (this._connecting) return;
    const saved = this.savedSession();
    if (saved) return this.useSession(saved);
    this._connecting = true;
    try {
      let req = read<ConnectRequest>(PHANTOM_STORE.connectRequest);
      let url: string;
      const fromDialog = !!req && Date.now() - req.createdAt < 120_000;
      if (req && fromDialog) {
        // The dialog's Phantom link was just tapped: this is the request it opened.
        const keys = nacl.box.keyPair.fromSecretKey(bs58.decode(req.dappSecret));
        url = connectUrl({ appUrl: this.opts.origin, dappPublicKey: bs58.encode(keys.publicKey), redirectLink: returnLink(this.opts.origin, 'connect', req.id), cluster: this.opts.cluster });
      } else {
        url = this.prepareConnect();
        req = read<ConnectRequest>(PHANTOM_STORE.connectRequest)!;
      }
      this.show({ id: req.id, kind: 'connect', url, opened: fromDialog });
      await this.waitFor(req.id, 'connect');
      const s = this.savedSession();
      if (!s) throw new WalletConnectionError('Phantom didn’t connect.');
      this.useSession(s);
    } catch (e) {
      this.emit('error', e as WalletConnectionError);
      throw e;
    } finally {
      this._connecting = false;
      this.show(null);
    }
  }

  async disconnect() {
    remove(PHANTOM_STORE.session);
    if (this._publicKey) {
      this._publicKey = null;
      this.emit('disconnect');
    }
  }

  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    const s = this.savedSession();
    if (!s || !this._publicKey) throw new WalletNotConnectedError();
    if (isVersionedTransaction(tx)) throw new WalletSignTransactionError('This transaction type can’t be signed through Phantom’s link.');
    const t = tx as Transaction;
    if (!t.feePayer || !t.recentBlockhash) throw new WalletSignTransactionError('The transaction isn’t ready to sign.');
    const id = newId();
    const label = this.opts.label?.() ?? undefined;
    write(PHANTOM_STORE.signRequestPrefix + id, {
      id, message: bs58.encode(t.serializeMessage()), feePayer: t.feePayer.toBase58(), blockhash: t.recentBlockhash,
      lastValidBlockHeight: t.lastValidBlockHeight, label, returnPath: here(), createdAt: Date.now(),
    } satisfies SignRequest);
    const { nonce, payload } = encryptJson(
      { transaction: bs58.encode(t.serialize({ requireAllSignatures: false, verifySignatures: false })), session: s.session },
      sharedSecret(s.phantomPublicKey, bs58.decode(s.dappSecret)),
    );
    this.show({ id, kind: 'sign', label, url: signTransactionUrl({ dappPublicKey: s.dappPublicKey, nonce, payload, redirectLink: returnLink(this.opts.origin, 'sign', id) }) });
    try {
      await this.waitFor(id, 'sign');
    } finally {
      this.show(null);
    }
    // waitFor only returns for a signature after this page reloads; reaching here means it didn't.
    throw new WalletSignTransactionError('Phantom didn’t return a signature.');
  }

  async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> {
    if (txs.length === 1) return [await this.signTransaction(txs[0])];
    throw new WalletSignTransactionError('Signing several transactions at once isn’t supported through Phantom’s link.');
  }

  /**
   * Follows a request that Phantom answers in some tab (this one, after a reload, or a new one):
   * connect resolves once the session is saved; a declined request rejects; a signed transaction,
   * which the other tab sends, reloads this page so it shows the result.
   */
  private waitFor(id: string, kind: 'connect' | 'sign'): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const check = () => {
        const r = readResult(id);
        if (!r) return;
        if (r.status === 'declined') done(() => reject(declined(kind, r.message)));
        else if (r.status === 'error') done(() => reject(kind === 'connect' ? new WalletConnectionError(r.message || 'Phantom didn’t connect.') : new WalletSignTransactionError(r.message || 'Phantom didn’t sign.')));
        else if (kind === 'connect' && r.status === 'connected') done(resolve);
        else if (kind === 'sign' && (r.status === 'confirmed' || r.status === 'failed')) done(() => window.location.reload());
      };
      const onVisible = () => {
        if (document.visibilityState === 'visible') check();
      };
      const timer = window.setInterval(onVisible, 1500);
      const done = (then: () => void) => {
        window.clearInterval(timer);
        window.removeEventListener('storage', check);
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('pageshow', check);
        this.cancelWaiting = null;
        then();
      };
      this.cancelWaiting = () => done(() => reject(declined(kind, 'Cancelled')));
      window.addEventListener('storage', check);
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('pageshow', check);
    });
  }
}
