// Phantom deep links (iPhone/iPad browsers): the encrypted round trips, played from Phantom's side with
// real keys and transactions, and the checks on what comes back. Run: npm run test:wallet
import test from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram } from '@solana/web3.js';

/* A browser, as far as the wallet code needs one. */
class MemoryStorage {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
const g = globalThis as Record<string, unknown>;
g.localStorage = new MemoryStorage();
g.sessionStorage = new MemoryStorage();
let replaced = '';
g.window = {
  location: { origin: 'https://lanternmarkets.fun', pathname: '/markets/btc-1', search: '', hash: '', reload() {} },
  history: { replaceState: (_s: unknown, _t: string, url: string) => { replaced = url; } },
  addEventListener() {}, removeEventListener() {}, setInterval, clearInterval,
};
g.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };

const { PHANTOM_STORE, captureWalletReturn, hasCapturedReturn, takeCapturedReturn, isIOS } = await import('../../src/wallet/phantomReturn.ts');
const P = await import('../../src/wallet/phantomDeeplink.ts');
const storage = g.localStorage as MemoryStorage;

const WALLET = Keypair.generate();
const BLOCKHASH = bs58.encode(nacl.randomBytes(32));
const notes: { kind: 'success' | 'error'; title: string; description: string; signature?: string }[] = [];
const notify = {
  success: (title: string, description: string, signature?: string) => { notes.push({ kind: 'success', title, description, signature }); },
  error: (title: string, description: string, signature?: string) => { notes.push({ kind: 'error', title, description, signature }); },
};

/** Phantom's side: its own box keys, and what it does with a connect link. */
const phantomKeys = nacl.box.keyPair();
function phantomApprovesConnect(url: string) {
  const u = new URL(url);
  assert.equal(`${u.origin}${u.pathname}`, 'https://phantom.com/ul/v1/connect');
  const shared = nacl.box.before(bs58.decode(u.searchParams.get('dapp_encryption_public_key')!), phantomKeys.secretKey);
  const nonce = nacl.randomBytes(24);
  const data = nacl.box.after(new TextEncoder().encode(JSON.stringify({ public_key: WALLET.publicKey.toBase58(), session: 'opaque-session' })), nonce, shared);
  const redirect = new URL(u.searchParams.get('redirect_link')!);
  return { redirect, params: { phantom_encryption_public_key: bs58.encode(phantomKeys.publicKey), nonce: bs58.encode(nonce), data: bs58.encode(data) } };
}

const transfer = () => SystemProgram.transfer({ fromPubkey: WALLET.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1000 });
const unsignedTx = (...ixs: TransactionInstruction[]) => {
  const tx = new Transaction({ feePayer: WALLET.publicKey, blockhash: BLOCKHASH, lastValidBlockHeight: 1000 });
  tx.add(...(ixs.length ? ixs : [transfer()]));
  return tx;
};

test('encryption: what one side boxes, the other opens; another key can’t', () => {
  const dapp = nacl.box.keyPair();
  const mine = P.sharedSecret(bs58.encode(phantomKeys.publicKey), dapp.secretKey);
  const theirs = nacl.box.before(dapp.publicKey, phantomKeys.secretKey);
  const { nonce, payload } = P.encryptJson({ hello: 'phantom' }, mine);
  assert.deepEqual(P.decryptJson(payload, nonce, theirs), { hello: 'phantom' });
  assert.throws(() => P.decryptJson(payload, nonce, nacl.box.before(nacl.box.keyPair().publicKey, dapp.secretKey)), /couldn’t be read/);
});

test('connect: the link Phantom gets, its answer, and the session it leaves', async () => {
  const adapter = new P.PhantomDeeplinkAdapter({ cluster: 'mainnet-beta' });
  const url = adapter.prepareConnect();
  const u = new URL(url);
  assert.equal(u.searchParams.get('app_url'), 'https://lanternmarkets.fun');
  assert.equal(u.searchParams.get('cluster'), 'mainnet-beta');
  assert.match(u.searchParams.get('redirect_link')!, /^https:\/\/lanternmarkets\.fun\/phantom-return\/connect\/[A-Za-z0-9]+$/);

  // Phantom opens the return address (here: this tab); boot keeps the answer and restores the page.
  const { redirect, params } = phantomApprovesConnect(url);
  const search = '?' + new URLSearchParams({ ...params, injected: '<script>' });
  const captured = captureWalletReturn({ pathname: redirect.pathname, search });
  assert.ok(captured && captured.kind === 'connect');
  assert.equal(replaced, '/markets/btc-1', 'back to the page the request came from');
  assert.equal('injected' in captured.params, false, 'only Phantom’s own parameters are kept');
  assert.equal(hasCapturedReturn(), true);
  const answer = takeCapturedReturn()!;
  assert.equal(hasCapturedReturn(), false, 'handled once');

  assert.equal(P.finishConnect(answer, notify), WALLET.publicKey.toBase58());
  assert.equal(JSON.parse(storage.getItem('walletName')!), 'Phantom', 'reconnects to Phantom on load');
  assert.equal(P.readResult(answer.id)?.status, 'connected');
  await adapter.autoConnect();
  assert.equal(adapter.publicKey?.toBase58(), WALLET.publicKey.toBase58());

  // The same answer again (or a forged one) finds no request waiting: nothing changes.
  notes.length = 0;
  assert.equal(P.finishConnect(answer, notify), null);
  assert.equal(notes[0]?.title, 'Phantom answered an old request');
});

test('connect declined in Phantom: reported as declined, no session', () => {
  storage.removeItem(PHANTOM_STORE.session);
  const adapter = new P.PhantomDeeplinkAdapter({ cluster: 'mainnet-beta' });
  const redirect = new URL(new URL(adapter.prepareConnect()).searchParams.get('redirect_link')!);
  const id = redirect.pathname.split('/').pop()!;
  notes.length = 0;
  assert.equal(P.finishConnect({ kind: 'connect', id, params: { errorCode: '4001', errorMessage: 'User rejected the request.' }, at: Date.now() }, notify), null);
  assert.equal(notes[0].title, 'Connection declined');
  assert.equal(P.readResult(id)?.status, 'declined');
  assert.equal(P.loadSession(), null);
});

test('the signed transaction must be the one Lantern asked for', () => {
  const tx = unsignedTx();
  const req = { message: bs58.encode(tx.serializeMessage()), feePayer: WALLET.publicKey.toBase58(), blockhash: BLOCKHASH };
  const signedB58 = (t: Transaction, signer = WALLET) => { t.sign(signer); return bs58.encode(t.serialize({ requireAllSignatures: false })); };

  assert.ok(P.checkSignedTransaction(signedB58(unsignedTx(...tx.instructions)), req) instanceof Transaction);
  // Phantom may add a compute-budget instruction; the rest must match, in order.
  assert.ok(P.checkSignedTransaction(signedB58(unsignedTx(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 5 }), ...tx.instructions)), req));
  assert.throws(() => P.checkSignedTransaction(signedB58(unsignedTx(transfer())), req), /didn’t ask for/);
  assert.throws(() => P.checkSignedTransaction(signedB58(unsignedTx(...tx.instructions, transfer())), req), /didn’t ask for/);
  const other = Keypair.generate();
  const wrongPayer = new Transaction({ feePayer: other.publicKey, blockhash: BLOCKHASH, lastValidBlockHeight: 1 }).add(...tx.instructions);
  assert.throws(() => P.checkSignedTransaction(signedB58(wrongPayer, other), req), /different wallet/);
  const otherHash = new Transaction({ feePayer: WALLET.publicKey, blockhash: bs58.encode(nacl.randomBytes(32)), lastValidBlockHeight: 1 }).add(...tx.instructions);
  assert.throws(() => P.checkSignedTransaction(signedB58(otherHash), req), /different blockhash/);
  // Signed by someone else under the wallet's name: the signature doesn't verify.
  const forged = unsignedTx(...tx.instructions);
  forged.addSignature(WALLET.publicKey, Buffer.from(nacl.sign.detached(forged.serializeMessage(), other.secretKey)));
  assert.throws(() => P.checkSignedTransaction(bs58.encode(forged.serialize({ requireAllSignatures: false, verifySignatures: false })), req), /doesn’t match/);
});

/** Connected state for the signing tests: Phantom's session from the connect test above. */
function connectedAdapter() {
  storage.removeItem(PHANTOM_STORE.session);
  const adapter = new P.PhantomDeeplinkAdapter({ cluster: 'mainnet-beta', label: () => 'Buy Yes' });
  const { redirect, params } = phantomApprovesConnect(adapter.prepareConnect());
  P.finishConnect({ kind: 'connect', id: redirect.pathname.split('/').pop()!, params, at: Date.now() }, notify);
  return adapter;
}

/** Asks the adapter to sign, and returns the link it shows (the wait is cancelled afterwards). */
async function signLink(adapter: InstanceType<typeof P.PhantomDeeplinkAdapter>, tx: Transaction) {
  await adapter.autoConnect();
  let shown: { url: string; label?: string } | null = null;
  const off = adapter.onApproval((r) => { if (r) shown = r; });
  const pending = adapter.signTransaction(tx).catch((e: Error) => e);
  await new Promise((r) => setTimeout(r, 0));
  off();
  adapter.cancelApproval();
  const err = await pending;
  assert.ok(err instanceof Error && /Cancelled/.test(err.message), 'Cancel rejects like a declined request');
  assert.ok(shown, 'the approval sheet was asked to show');
  return shown as { url: string; label?: string };
}

/** Phantom's side of signTransaction: open the payload, sign, box the answer. */
function phantomSigns(url: string, sign = (t: Transaction) => t.sign(WALLET)) {
  const u = new URL(url);
  assert.equal(`${u.origin}${u.pathname}`, 'https://phantom.com/ul/v1/signTransaction');
  const shared = nacl.box.before(bs58.decode(u.searchParams.get('dapp_encryption_public_key')!), phantomKeys.secretKey);
  const body = JSON.parse(new TextDecoder().decode(nacl.box.open.after(bs58.decode(u.searchParams.get('payload')!), bs58.decode(u.searchParams.get('nonce')!), shared)!));
  assert.equal(body.session, 'opaque-session');
  const tx = Transaction.from(bs58.decode(body.transaction));
  sign(tx);
  const nonce = nacl.randomBytes(24);
  const data = nacl.box.after(new TextEncoder().encode(JSON.stringify({ transaction: bs58.encode(tx.serialize({ requireAllSignatures: false })) })), nonce, shared);
  const id = new URL(u.searchParams.get('redirect_link')!).pathname.split('/').pop()!;
  return { kind: 'sign' as const, id, params: { nonce: bs58.encode(nonce), data: bs58.encode(data) }, at: Date.now() };
}

test('signing: Phantom signs, the tab it returns to sends through Lantern’s RPC and confirms', async () => {
  const adapter = connectedAdapter();
  const shown = await signLink(adapter, unsignedTx());
  assert.equal(shown.label, 'Buy Yes');
  const answer = phantomSigns(shown.url);
  const sent: Uint8Array[] = [];
  const connection = {
    sendRawTransaction: async (raw: Uint8Array) => { sent.push(raw); return 'SIGNATURE1'; },
    confirmTransaction: async () => ({ value: { err: null } }),
  };
  let refreshed = false;
  notes.length = 0;
  await P.finishSign(answer, { connection: connection as never, notify, onConfirmed: () => { refreshed = true; } });
  assert.equal(sent.length, 1);
  assert.ok(Transaction.from(sent[0]).verifySignatures(), 'what went out is fully signed');
  assert.deepEqual(notes.map((n) => [n.kind, n.title, n.signature]), [['success', 'Buy Yes confirmed', 'SIGNATURE1']]);
  assert.equal(refreshed, true);
  assert.equal(P.readResult(answer.id)?.status, 'confirmed', 'the tab that asked sees it finished');
  assert.equal(storage.getItem(PHANTOM_STORE.signRequestPrefix + answer.id), null, 'request cleared');
});

test('signing: declined, tampered or expired answers send nothing and say why', async () => {
  const adapter = connectedAdapter();
  const connection = { sendRawTransaction: async () => { throw new Error('Blockhash not found'); }, confirmTransaction: async () => ({ value: { err: null } }) };

  let shown = await signLink(adapter, unsignedTx());
  let id = new URL(new URL(shown.url).searchParams.get('redirect_link')!).pathname.split('/').pop()!;
  notes.length = 0;
  await P.finishSign({ kind: 'sign', id, params: { errorCode: '4001', errorMessage: 'User rejected the request.' }, at: Date.now() }, { connection: connection as never, notify });
  assert.equal(notes[0].title, 'Transaction declined');
  assert.equal(P.readResult(id)?.status, 'declined');

  shown = await signLink(adapter, unsignedTx());
  let calls = 0;
  const counting = { ...connection, sendRawTransaction: async () => { calls++; return 'X'; } };
  const swapped = phantomSigns(shown.url, (t) => { t.instructions[0] = transfer(); t.sign(WALLET); });
  notes.length = 0;
  await P.finishSign(swapped, { connection: counting as never, notify });
  assert.equal(calls, 0, 'a different transaction is never sent');
  assert.equal(notes[0].title, 'Nothing was sent');

  shown = await signLink(adapter, unsignedTx());
  const late = phantomSigns(shown.url);
  id = late.id;
  notes.length = 0;
  await P.finishSign(late, { connection: connection as never, notify });
  assert.equal(notes[0].title, 'Approval took too long');
  assert.equal(P.readResult(id)?.status, 'failed');
});

test('the return address: only /phantom-return/<connect|sign>/<id> is captured', () => {
  assert.equal(captureWalletReturn({ pathname: '/markets', search: '?nonce=x' }), null);
  assert.equal(captureWalletReturn({ pathname: '/phantom-return/steal/abcdefgh', search: '' }), null);
  replaced = '';
  const c = captureWalletReturn({ pathname: '/phantom-return/sign/unknownRequest1', search: '?errorCode=4001' });
  assert.equal(c?.kind, 'sign');
  assert.equal(replaced, '/', 'an unknown request goes home');
  takeCapturedReturn();
});

test('iPhone and iPad (including iPadOS as a Mac with touch) get Phantom’s link; others don’t', () => {
  const nav = (userAgent: string, platform = '', maxTouchPoints = 0) => ({ userAgent, platform, maxTouchPoints });
  assert.equal(isIOS(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1')), true);
  assert.equal(isIOS(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 CriOS/131.0 Mobile/15E148 Safari/604.1')), true, 'Chrome on iPhone');
  assert.equal(isIOS(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15', 'MacIntel', 5)), true, 'iPad');
  assert.equal(isIOS(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15', 'MacIntel', 0)), false, 'a Mac');
  assert.equal(isIOS(nav('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', 'Linux armv8l', 5)), false, 'Android');
});

void PublicKey;
