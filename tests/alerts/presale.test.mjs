// Presale-buy alerts: which transfers count, the message, and that nothing posts unless the presale
// is live with sound settings. Uses the page's own maths (src/lib/presale.ts). Run: npm run test:alerts
import test from 'node:test';
import assert from 'node:assert/strict';
import anchor from '@coral-xyz/anchor';
import { incomingTransfers, presaleAlerts } from '../../server/alerts/presale.mjs';
import { presaleSource } from '../../server/alerts/sources.mjs';
import { fmtNumber } from '../../server/alerts/format.mjs';
import * as lib from '../../src/lib/presale.ts';

const bs58 = anchor.utils.bytes.bs58;
const SYSTEM = '11111111111111111111111111111111';
const WALLET = 'PresaLe1111111111111111111111111111111111111';
const BUYER = 'Buyer11111111111111111111111111111111111111a';
const OTHER = 'Other11111111111111111111111111111111111111b';
const SOL = 1_000_000_000n;

const transfer = (from, to, lamports) => {
  const data = new Uint8Array(12);
  const v = new DataView(data.buffer);
  v.setUint32(0, 2, true);
  v.setBigUint64(4, lamports, true);
  return { programId: SYSTEM, accounts: [from, to], data: bs58.encode(data), innerInstructions: [] };
};

test('counts SOL sent into the presale wallet, per sender; not outgoing, self or other instructions', () => {
  const createAccount = { ...transfer(BUYER, WALLET, 5n * SOL), data: bs58.encode(new Uint8Array(52)) };
  const tx = {
    instructions: [
      transfer(BUYER, WALLET, 2n * SOL),
      { programId: 'SomeProgram11111111111111111111111111111111', accounts: [], data: '', innerInstructions: [transfer(BUYER, WALLET, SOL / 2n)] },
      transfer(WALLET, OTHER, 9n * SOL),
      transfer(WALLET, WALLET, 9n * SOL),
      createAccount,
    ],
  };
  assert.deepEqual([...incomingTransfers(tx, WALLET, bs58.decode)], [[BUYER, (5n * SOL) / 2n]]);
});

const deps = (over = {}) => ({
  wallet: WALLET,
  minLamports: lib.solToLamports(0.1),
  maxLamports: 10n * SOL,
  hardCapLamports: 200n * SOL,
  model: 'fixed_rate',
  tokensPerSol: 100_000,
  isLive: () => true,
  allocationTokens: (l, total) => lib.allocationTokens(l, total, 'fixed_rate'),
  formatSol: (l, d) => lib.formatSol(l, d),
  formatTokens: (n) => fmtNumber(Math.floor(n)),
  decodeBase58: bs58.decode,
  getBalance: async () => 50n * SOL,
  ...over,
});

test('a contribution: amount, estimated $LANTERN, short sender, progress to the hard cap, links', async () => {
  const [msg, ...rest] = await presaleAlerts({ signature: 'Sig123', timestamp: 1_800_000_000, instructions: [transfer(BUYER, WALLET, (5n * SOL) / 2n)] }, deps());
  assert.equal(rest.length, 0);
  assert.match(msg, /^<b>New presale contribution<\/b>/);
  assert.match(msg, /<b>2\.5 SOL<\/b> from Buye…111a/);
  assert.match(msg, /Estimated allocation: 250,000 \$LANTERN at 100,000 per SOL/);
  assert.match(msg, /▰▰▱▱▱▱▱▱▱▱ {2}50 \/ 200 SOL — 25%/);
  assert.doesNotMatch(msg, /Soft cap/, 'no soft cap given: no soft-cap line');
  assert.match(msg, /href="https:\/\/solscan\.io\/tx\/Sig123"/);
  assert.match(msg, /href="https:\/\/lanternmarkets\.fun\/presale"/);
});

test('with a soft cap: progress toward it, then that it was reached', async () => {
  const buy = { signature: 's', timestamp: 1_800_000_000, instructions: [transfer(BUYER, WALLET, SOL)] };
  const [under] = await presaleAlerts(buy, deps({ softCapLamports: 100n * SOL, hardCapLamports: 600n * SOL, getBalance: async () => 50n * SOL }));
  assert.match(under, /50 \/ 600 SOL — 8\.3%/);
  assert.match(under, /\nSoft cap: 50 \/ 100 SOL\n/);
  const [over] = await presaleAlerts(buy, deps({ softCapLamports: 100n * SOL, hardCapLamports: 600n * SOL, getBalance: async () => 100n * SOL }));
  assert.match(over, /\nSoft cap of 100 SOL reached\n/);
});

test('dust, outgoing transfers and SOL outside the presale window post nothing', async () => {
  const dust = { signature: 's', instructions: [transfer(BUYER, WALLET, SOL / 20n)] };
  assert.deepEqual(await presaleAlerts(dust, deps()), [], 'under MIN_CONTRIBUTION_SOL');
  const out = { signature: 's', instructions: [transfer(WALLET, BUYER, 5n * SOL)] };
  assert.deepEqual(await presaleAlerts(out, deps()), []);
  const closed = { signature: 's', instructions: [transfer(BUYER, WALLET, SOL)] };
  assert.deepEqual(await presaleAlerts(closed, deps({ isLive: () => false })), []);
});

test('if the balance read fails the alert still posts, without a progress line', async () => {
  const [msg] = await presaleAlerts({ signature: 's', instructions: [transfer(BUYER, WALLET, SOL)] }, deps({ getBalance: async () => { throw new Error('rpc down'); } }));
  assert.match(msg, /<b>1 SOL<\/b>/);
  assert.doesNotMatch(msg, /▰|▱/);
});

test('a transfer over the per-wallet maximum: the estimate stops at the maximum, the rest is refundable', async () => {
  const [msg] = await presaleAlerts({ signature: 's', timestamp: 1_800_000_000, instructions: [transfer(BUYER, WALLET, 25n * SOL)] }, deps());
  assert.match(msg, /<b>25 SOL<\/b>/);
  assert.match(msg, /Estimated allocation: 1,000,000 \$LANTERN at 100,000 per SOL/);
  assert.match(msg, /Up to 10 SOL per wallet counts; the rest is refundable\./);
  const [plain] = await presaleAlerts({ signature: 's', timestamp: 1_800_000_000, instructions: [transfer(BUYER, WALLET, 10n * SOL)] }, deps());
  assert.doesNotMatch(plain, /refundable/, 'exactly the maximum is fine');
});

test('the real settings: no alerts unless PRESALE_STATUS is live and the settings pass the checks', async () => {
  const source = await presaleSource({ decodeBase58: bs58.decode, getBalance: async () => 0n });
  if (!lib.isPresaleAddressSet()) return assert.equal(source, null, 'placeholder address: no source at all');
  const buy = { signature: 's', timestamp: Math.floor(Date.now() / 1000), instructions: [transfer(BUYER, lib.PRESALE_WALLET_ADDRESS, SOL)] };
  const live = lib.presaleStatus(Date.now()) === 'live' && lib.configProblems().length === 0;
  assert.equal((await source(buy)).length, live ? 1 : 0, `status ${lib.presaleStatus(Date.now())}: ${live ? 'posts' : 'posts nothing'}`);
  const dust = { ...buy, instructions: [transfer(BUYER, lib.PRESALE_WALLET_ADDRESS, lib.MIN_LAMPORTS - 1n)] };
  assert.deepEqual(await source(dust), [], 'one lamport under the minimum never posts');
});
