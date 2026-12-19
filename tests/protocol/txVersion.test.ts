// Version 1 transactions in every history reader: the app's LanternClient (history and the logs after
// a send), the server's programEvents (share pages, Telegram alerts) and the rebate keeper. A stub RPC
// serves a version 1 Lantern buy (tests/fixtures/tx-v1-traded.json) to the real web3.js clients and,
// like mainnet, refuses it to a request that allows only version 0. Run: npm run test:protocol
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Connection } from '@solana/web3.js';
import { MAX_TX_VERSION, isUnsupportedVersion } from '../../src/protocol/txVersion.js';
import { LanternClient, emptyCache, type EventCache } from '../../src/protocol/devnet/lantern.ts';
import { connect } from '../../src/protocol/devnet/rpc.ts';
import { readProgramTx } from '../../keeper/readTx.mjs';
import { stubRpc } from '../fixtures/stubRpc.mjs';

const json = (rel: string) => JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
const fixture = json('../fixtures/tx-v1-traded.json');
const idl = json('../../idl/lantern.json');
const deployment = json('../../deployments/mainnet.json');
const want = fixture.expect;

/** LanternClient's private readers, reached here to test them without a wallet or a full snapshot. */
interface Readers {
  readEvents(cache: EventCache, idByKey: Map<string, number>, byId: Map<number, unknown>, bond: bigint, maxTx: number, retries: number): Promise<number>;
  confirmedLogs(signature: string): Promise<string[] | null>;
}
const readers = (c: LanternClient) => c as unknown as Readers;

/** A transaction the stub refuses as version 2 (newer than MAX_TX_VERSION), and one it doesn't have. */
const V2_SIG = 'AKAh9LUoWFG2sxAMotzmLNpKwPTCiG6Q4YTwAinZMnkvYKPAKVPwYSfoQDp8XLKWzpbCNx66XB1BrcD1ZUPqU39';
const MISSING_SIG = 'BUguQsv2ZuHus54HAFzjdJHzZBkygAjKhEeYwSG19tUfUyvvz3worsdQCdAXDNjakJHioSiyxhFiDJrm8XpSXRA';

/** The RPC's refusal of a transaction newer than the request allows, as mainnet words it. */
const tooNew = (v: number) => ({
  error: {
    code: -32015,
    message: `Transaction version (${v}) is not supported by the requesting client. Please try the request again with the following configuration parameter: "maxSupportedTransactionVersion": ${v}`,
  },
});

const rpc = await stubRpc((method: string, params: unknown[]) => {
  if (method === 'getSignaturesForAddress') {
    // Newest first, as the RPC lists them.
    const sig = (signature: string, slot: number) => ({ signature, slot, err: null, memo: null, blockTime: want.blockTime + slot, confirmationStatus: 'confirmed' });
    return { result: [sig(V2_SIG, 2), sig(want.signature, 1)] };
  }
  if (method === 'getTransaction') {
    const [signature, config] = params as [string, { maxSupportedTransactionVersion?: number } | undefined];
    const allowed = config?.maxSupportedTransactionVersion ?? -1; // left out: legacy only
    if (signature === want.signature) return allowed >= 1 ? { result: fixture.result } : tooNew(1);
    if (signature === V2_SIG) return tooNew(2);
    return { result: null };
  }
  return undefined;
});
after(() => rpc.close());
beforeEach(() => {
  rpc.calls.length = 0;
});

/** The maxSupportedTransactionVersion each getTransaction call asked for. */
const askedVersions = () => rpc.calls.filter((c) => c.method === 'getTransaction').map((c) => c.params[1]?.maxSupportedTransactionVersion);

test('the version cap is 1, and only the RPC refusing a newer version counts as unsupported', () => {
  assert.equal(MAX_TX_VERSION, 1);
  // web3.js wraps the RPC error: "failed to get transaction: Transaction version (1) is not supported…"
  assert.ok(isUnsupportedVersion(new Error(`failed to get transaction: ${tooNew(1).error.message}`)));
  assert.ok(isUnsupportedVersion({ code: -32015, message: 'anything' }));
  assert.ok(!isUnsupportedVersion(new Error('429 Too Many Requests')));
  assert.ok(!isUnsupportedVersion(new Error('not found yet')));
  assert.ok(!isUnsupportedVersion(undefined));
});

test('app history: a version 1 trade is read into events; a newer version is counted as unreadable, not dropped', async (t) => {
  const client = new LanternClient(connect(rpc.url), idl, deployment);
  const warn = t.mock.method(console, 'warn', () => {});
  const cache = emptyCache();
  const pending = await readers(client).readEvents(cache, new Map([[want.market, want.marketId]]), new Map(), 0n, 25, 0);

  assert.equal(pending, 0, 'history caught up');
  assert.equal(cache.newest, V2_SIG, 'the cursor moves past both');
  assert.deepEqual(cache.unreadable, [V2_SIG]);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(cache.events.length, 1);
  const e = cache.events[0];
  assert.equal(e.kind, 'buy');
  assert.equal(e.market, want.marketId);
  assert.equal(e.who, want.trader);
  assert.equal(e.side, want.side);
  assert.equal(e.usdc, BigInt(want.usdc));
  assert.equal(e.shares, BigInt(want.shares));
  assert.equal(e.fee, BigInt(want.fee));
  assert.equal(e.ts, want.blockTime);
  assert.equal(e.sig, want.signature);
  assert.deepEqual(askedVersions(), [MAX_TX_VERSION, MAX_TX_VERSION]);
});

test('app send: the confirmed logs of a version 1 transaction are read; a newer version gives up at once', async () => {
  const client = new LanternClient(connect(rpc.url), idl, deployment);
  assert.deepEqual(await readers(client).confirmedLogs(want.signature), fixture.result.meta.logMessages);
  assert.equal(await readers(client).confirmedLogs(V2_SIG), null);
  assert.deepEqual(askedVersions(), [MAX_TX_VERSION, MAX_TX_VERSION], 'one call each: no retries for a version it can’t read');
});

test('server programEvents (share pages, Telegram alerts): reads a version 1 transaction; a newer one throws UnreadableTransactionError', async () => {
  // server/market.mjs reads its settings on first use.
  process.env.LANTERN_NETWORK = 'mainnet';
  process.env.LANTERN_MAINNET_RPC = rpc.url;
  const { programEvents, UnreadableTransactionError } = await import('../../server/market.mjs');

  const events = await programEvents(want.signature);
  assert.equal(events.length, 1);
  assert.equal(events[0].name, 'Traded');
  assert.equal(events[0].data.trader.toBase58(), want.trader);
  assert.equal(events[0].data.market.toBase58(), want.market);
  assert.equal(events[0].data.usdc.toString(), want.usdc);
  await assert.rejects(programEvents(V2_SIG), UnreadableTransactionError);
  assert.equal(await programEvents(MISSING_SIG), null, 'not on the RPC yet');
  assert.deepEqual(askedVersions(), [MAX_TX_VERSION, MAX_TX_VERSION, MAX_TX_VERSION]);
});

test('rebate keeper: a version 1 trade counts (logs and the treasury’s fee); a newer version is reported unreadable', async () => {
  const conn = new Connection(rpc.url, 'confirmed');
  const entry = await readProgramTx(conn, want.signature, want.treasury);
  assert.deepEqual(entry, { err: false, logs: fixture.result.meta.logMessages, treasuryDelta: want.treasuryDelta });
  assert.deepEqual(await readProgramTx(conn, V2_SIG, want.treasury), { unreadable: true });
  await assert.rejects(readProgramTx(conn, MISSING_SIG, want.treasury), /not found yet/);
  assert.deepEqual(askedVersions(), [MAX_TX_VERSION, MAX_TX_VERSION, MAX_TX_VERSION]);
});

test('the stub refuses version 1 to a version 0 request, like mainnet (so the tests above prove the cap is used)', async () => {
  const conn = new Connection(rpc.url, 'confirmed');
  await assert.rejects(
    conn.getTransaction(want.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }),
    (e) => isUnsupportedVersion(e),
  );
});
