/**
 * Devnet lifecycle test: runs three short markets through every instruction the program has, using
 * the app's own client (src/protocol/devnet/lantern.ts), the two throwaway test wallets (alice, bob)
 * and the deployer as arbitrator.
 *
 *   A  happy path   propose → fund ×2 → graduate → buy, sell, mint pair, merge pair → close →
 *                   propose Yes → challenge window → finalize → redeem → claim LP → claim bond
 *   B  no funding   propose → partial fund → funding deadline → cancel → refund → claim bond
 *   C  dispute      propose → fund → buy → close → propose No → challenge → arbitrate Yes →
 *                   redeem → claim LP → both bonds back
 *
 * Needs devnet's short windows (DEVNET_PARAMS in src/protocol/ledger.ts), which
 * `npm run devnet:smoke` sets. Takes about 4 minutes, mostly waiting for deadlines on the chain's clock.
 *
 *   node scripts/devnet-lifecycle.ts
 *
 * Env: LANTERN_DEPLOYER_KEYPAIR, LANTERN_DEVNET_KEYS, LANTERN_RPC (same as devnet-smoke.ts).
 * Every transaction is dry-run first (as in the app), so a failing step stops the run before it's sent.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SYSVAR_CLOCK_PUBKEY, SystemProgram, Transaction, sendAndConfirmTransaction, type TransactionInstruction } from '@solana/web3.js';
import { UNIT, lpClaim } from '../src/protocol/math.ts';
import { DEVNET_PARAMS } from '../src/protocol/ledger.ts';
import { FAUCET_MAX, LanternClient, ata, classifyError, type ChainSigner } from '../src/protocol/devnet/lantern.ts';

const RPC = process.env.LANTERN_RPC ?? 'https://api.devnet.solana.com';
const DEPLOYER = process.env.LANTERN_DEPLOYER_KEYPAIR ?? path.join(os.homedir(), '.config', 'solana', 'id.json');
const KEYS = process.env.LANTERN_DEVNET_KEYS ?? path.join(path.dirname(DEPLOYER), 'lantern-devnet');
const IDL = JSON.parse(fs.readFileSync(new URL('../idl/lantern.json', import.meta.url), 'utf8'));
const D = JSON.parse(fs.readFileSync(new URL('../deployments/devnet.json', import.meta.url), 'utf8'));

/* ── helpers ── */

const readKeypair = (file: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, 'utf8'))));
const signerOf = (k: Keypair): ChainSigner => ({ publicKey: k.publicKey, signTransaction: async (tx) => (tx.partialSign(k), tx) });
const explorer = (kind: 'address' | 'tx', id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
const usdc = (v: bigint) => (Number(v) / Number(UNIT)).toLocaleString('en-US', { maximumFractionDigits: 6 });
const big = (v: { toString(): string }) => BigInt(v.toString());
/** Each test market's vault target: 1,000 test USDC, which the funding amounts below are sized for (any target ≥ the minimum works). */
const TEST_TARGET = 1_000n * UNIT;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function check(ok: boolean, what: string) {
  if (!ok) throw new Error(`CHECK FAILED: ${what}`);
  console.log(`  ✓ ${what}`);
}

const conn = new Connection(RPC, 'confirmed');
const deployer = readKeypair(DEPLOYER);
const alice = readKeypair(path.join(KEYS, 'alice.json'));
const bob = readKeypair(path.join(KEYS, 'bob.json'));
const client = new LanternClient(conn, IDL, D);
const acct = client.program.account as any;
const names = new Map([[alice.publicKey.toBase58(), 'alice'], [bob.publicKey.toBase58(), 'bob'], [deployer.publicKey.toBase58(), 'deployer']]);
let sent = 0;

async function send(label: string, ixs: TransactionInstruction[], who: Keypair) {
  const r = await client.send(ixs, signerOf(who));
  sent++;
  console.log(`  → ${label}  ${explorer('tx', r.signature)}${r.estimated ? '  (events from the dry run)' : ''}`);
  return r;
}
const event = (r: { events: { name: string; data: any }[] }, name: string) => r.events.find((e) => e.name === name)?.data;

/** Dry-runs and expects the program to refuse with `code`. Costs nothing. */
async function expectReject(code: string, ixs: TransactionInstruction[], payer: Keypair) {
  const sim = await client.simulate(ixs, payer.publicKey);
  const got = sim.err ? classifyError(new Error(JSON.stringify(sim.err)), sim.logs).code : null;
  check(sim.err != null && got === code, `refused with ${code}${got && got !== code ? ` (got ${got})` : ''}`);
}

/** The chain's clock (Clock sysvar), which the program checks every deadline against. */
async function chainTime(): Promise<number> {
  const info = await conn.getAccountInfo(SYSVAR_CLOCK_PUBKEY, 'confirmed');
  return Number(info!.data.readBigInt64LE(32));
}
async function waitUntil(ts: number, what: string) {
  let t = await chainTime();
  if (t >= ts) return;
  console.log(`  … waiting ${ts - t}s (chain clock) for ${what}`);
  while (t < ts) {
    await sleep(Math.min(ts - t, 5) * 1000 + 500);
    t = await chainTime();
  }
}

const tokenBal = (addr: PublicKey) => conn.getTokenAccountBalance(addr, 'confirmed').then((r) => BigInt(r.value.amount), () => 0n);
const usdcOf = (k: Keypair) => tokenBal(ata(client.usdcMint, k.publicKey));
const sharesOf = (id: number, k: Keypair) => {
  const m = client.market(id);
  return Promise.all([tokenBal(ata(client.yesMint(m), k.publicKey)), tokenBal(ata(client.noMint(m), k.publicKey))]);
};
const fetchMarket = (id: number) => acct.market.fetch(client.market(id), 'confirmed');
const stateOf = (m: any) => Object.keys(m.state)[0];

async function propose(who: Keypair, label: string, closeIn: number, fundingEndsBeforeClose = DEVNET_PARAMS.minTradingPeriod) {
  const id = await client.nextMarketId();
  const now = await chainTime();
  const closeTs = now + closeIn;
  const ixs = await client.proposeIxs(who.publicKey, {
    id, question: `Devnet lifecycle test #${id}: ${label}`, rules: `scripts/devnet-lifecycle.ts, scenario: ${label}. The resolver picks the outcome the script expects.`,
    source: '', category: 'Lantern', resolver: who.publicKey, fundingDeadline: closeTs - fundingEndsBeforeClose, closeTs,
    target: TEST_TARGET, yesPriceBps: 5_000, seed: 0n,
  });
  await send(`propose #${id} by ${names.get(who.publicKey.toBase58())} (${label})`, ixs, who);
  return { id, closeTs, fundingDeadline: closeTs - fundingEndsBeforeClose };
}

/** Vault holds at least what it owes (the program's Market::liability), and after every claim only rounding dust is left. */
async function vaultCheck(id: number, finished: boolean) {
  const m = await fetchMarket(id);
  const vault = await tokenBal(client.vault(client.market(id)));
  const s = stateOf(m);
  const bonds = big(m.proposalBondHeld) + big(m.challengeBondHeld);
  const owed = bonds + (s === 'funding' || s === 'cancelled' ? big(m.raised)
    : s === 'settled' ? big(m.usersRemaining) + big(m.lpTotal) - big(m.lpClaimed)
    : big(m.pairs) + big(m.lpFees));
  check(vault >= owed, `#${id} vault ${usdc(vault)} covers what it owes (${usdc(owed)})`);
  if (finished) check(vault - owed < 100n && big(m.lpTotal) - big(m.lpClaimed) < 100n, `#${id} everything paid out (${vault} micro-USDC of rounding dust left)`);
}

/* ── setup ── */

console.log(`Lantern devnet lifecycle test\n  RPC ${RPC}\n  program ${client.programId}`);
const cfg = await acct.config.fetch(client.config);
const windows = { minTradingPeriod: DEVNET_PARAMS.minTradingPeriod, challengePeriod: DEVNET_PARAMS.challengePeriod, arbitrationPeriod: DEVNET_PARAMS.arbitrationPeriod };
if (!Object.entries(windows).every(([k, v]) => Number(cfg.params[k]) === v)) {
  console.error('Devnet config still has the long windows. Run `npm run devnet:smoke` first: it sets DEVNET_PARAMS.');
  process.exit(1);
}
check(true, `devnet windows: trading can close ${windows.minTradingPeriod}s after funding, ${windows.challengePeriod}s to challenge, ${windows.arbitrationPeriod}s to arbitrate`);
check(cfg.arbitrator.equals(deployer.publicKey), 'the deployer is the arbitrator');

for (const k of [alice, bob]) {
  if ((await conn.getBalance(k.publicKey)) < 0.05 * LAMPORTS_PER_SOL) {
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: k.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL }));
    await sendAndConfirmTransaction(conn, tx, [deployer], { commitment: 'confirmed' });
    console.log(`  → sent 0.1 SOL to ${names.get(k.publicKey.toBase58())}`);
  }
  if ((await usdcOf(k)) < 3_000n * UNIT) await send(`faucet → ${names.get(k.publicKey.toBase58())}`, client.faucetIxs(k.publicKey, FAUCET_MAX), k);
}
const solBefore = (await conn.getBalance(alice.publicKey)) + (await conn.getBalance(bob.publicKey)) + (await conn.getBalance(deployer.publicKey));
const target = TEST_TARGET;
const bond = DEVNET_PARAMS.proposalBond;

/* ── propose all three ── */

console.log('\nPropose');
const A = await propose(alice, 'happy path, resolves Yes', 120);
const B = await propose(bob, 'funding fails, refunds', 70, 30);
const C = await propose(alice, 'disputed, arbitrated Yes', 120);

/* ── B: partial funding, then cancel and refund ── */

console.log(`\nMarket B #${B.id}  ${explorer('address', client.market(B.id).toBase58())}`);
await send('alice funds 100 (of 1,000)', [await client.fundIx(B.id, alice.publicKey, 100n * UNIT, 0n)], alice);
await expectReject('FundingStillOpen', [await client.cancelUnfundedIx(B.id)], bob);

/* ── A: fund, graduate, trade ── */

console.log(`\nMarket A #${A.id}  ${explorer('address', client.market(A.id).toBase58())}`);
await send('bob funds 400', [await client.fundIx(A.id, bob.publicKey, 400n * UNIT, 0n)], bob);
await expectReject('TradingClosed', [await client.buyIx(A.id, alice.publicKey, 'yes', 10n * UNIT, 0n)], alice);
const fa = await send('alice funds the last 600', [await client.fundIx(A.id, alice.publicKey, target - 400n * UNIT, 0n)], alice);
check(!!event(fa, 'Graduated'), 'the vault reached its target and trading opened (Graduated)');
check(stateOf(await fetchMarket(A.id)) === 'trading', 'market A is trading');

const aliceUsdc0 = await usdcOf(alice);
const b1 = await send('alice buys 50 USDC of Yes', [await client.buyIx(A.id, alice.publicKey, 'yes', 50n * UNIT, 1n)], alice);
const aliceYes = big(event(b1, 'Traded').shares);
check(aliceUsdc0 - (await usdcOf(alice)) === 50n * UNIT && (await sharesOf(A.id, alice))[0] === aliceYes, `alice paid 50 and holds ${usdc(aliceYes)} Yes`);
await send('bob buys 30 USDC of No', [await client.buyIx(A.id, bob.publicKey, 'no', 30n * UNIT, 1n)], bob);
const half = aliceYes / 2n;
const s1 = await send(`alice sells ${usdc(half)} Yes`, [await client.sellIx(A.id, alice.publicKey, 'yes', half, 1n)], alice);
check(big(event(s1, 'Traded').usdc) > 0n && (await sharesOf(A.id, alice))[0] === aliceYes - half, `alice got ${usdc(big(event(s1, 'Traded').usdc))} USDC back and kept the other half`);
await send('bob mints 20 Yes+No pairs', [await client.mintPairIx(A.id, bob.publicKey, 20n * UNIT)], bob);
await send('bob merges 10 pairs back', [await client.mergePairIx(A.id, bob.publicKey, 10n * UNIT)], bob);
await expectReject('TradingStillOpen', [await client.proposeResolutionIx(A.id, alice.publicKey, 'yes')], alice);
await expectReject('NotResolver', [await client.proposeResolutionIx(A.id, bob.publicKey, 'yes')], bob);
await expectReject('SlippageExceeded', [await client.buyIx(A.id, bob.publicKey, 'yes', 10n * UNIT, 1_000n * UNIT)], bob);
await vaultCheck(A.id, false);

/* ── C: fund, trade ── */

console.log(`\nMarket C #${C.id}  ${explorer('address', client.market(C.id).toBase58())}`);
await send('bob funds all 1,000', [await client.fundIx(C.id, bob.publicKey, target, 0n)], bob);
await send('alice buys 20 USDC of Yes', [await client.buyIx(C.id, alice.publicKey, 'yes', 20n * UNIT, 1n)], alice);
await send('bob buys 20 USDC of No', [await client.buyIx(C.id, bob.publicKey, 'no', 20n * UNIT, 1n)], bob);

/* ── B: deadline passes → cancel, refund, bond ── */

console.log(`\nMarket B #${B.id}`);
await waitUntil(B.fundingDeadline, `B's funding deadline`);
await expectReject('FundingClosed', [await client.fundIx(B.id, alice.publicKey, 10n * UNIT, 0n)], alice);
await send('anyone cancels it (bob)', [await client.cancelUnfundedIx(B.id)], bob);
check(stateOf(await fetchMarket(B.id)) === 'cancelled', 'market B is cancelled');
const rf = await send('alice takes her refund', [await client.refundIx(B.id, alice.publicKey)], alice);
check(big(event(rf, 'Refunded').amount) === 100n * UNIT, 'alice got exactly her 100 back');
const bb = await send('bob collects his proposal bond', [await client.claimBondIx(B.id, bob.publicKey)], bob);
check(big(event(bb, 'BondClaimed').amount) === bond, 'bob got his 25 USDC bond back');
await vaultCheck(B.id, true);

/* ── A: close → propose Yes → challenge window → finalize → claims ── */

console.log(`\nMarket A #${A.id}`);
await waitUntil(A.closeTs, `A to close`);
await expectReject('TradingClosed', [await client.buyIx(A.id, bob.publicKey, 'yes', 10n * UNIT, 0n)], bob);
await send('alice (resolver) proposes Yes', [await client.proposeResolutionIx(A.id, alice.publicKey, 'yes')], alice);
await expectReject('NotFinalizable', [await client.finalizeIx(A.id)], bob);
const proposedA = Number((await fetchMarket(A.id)).proposedTs);

/* ── C: close → propose No → challenge → arbitrate Yes ── */

console.log(`\nMarket C #${C.id}`);
await waitUntil(C.closeTs, `C to close`);
await send('alice (resolver) proposes No', [await client.proposeResolutionIx(C.id, alice.publicKey, 'no')], alice);
await send('bob challenges with a 100 USDC bond', [await client.challengeIx(C.id, bob.publicKey)], bob);
check(stateOf(await fetchMarket(C.id)) === 'disputed', 'market C is disputed');
await expectReject('NotArbitrator', [await client.arbitrateIx(C.id, alice.publicKey, 'yes')], alice);
const arb = await send('the arbitrator (deployer) rules Yes', [await client.arbitrateIx(C.id, deployer.publicKey, 'yes')], deployer);
check(Object.keys(event(arb, 'Settled').outcome)[0] === 'yes', 'C settled Yes; the challenge was upheld');
const aliceYesC = (await sharesOf(C.id, alice))[0];
const rc = await send('alice redeems her Yes', await client.redeemIxs(C.id, alice.publicKey), alice);
check(big(event(rc, 'Redeemed').amount) === aliceYesC, `alice got 1 USDC per Yes share (${usdc(aliceYesC)})`);
const rcb = await send('bob clears his losing No shares', await client.redeemIxs(C.id, bob.publicKey), bob);
check(big(event(rcb, 'Redeemed').amount) === 0n && (await sharesOf(C.id, bob)).every((v) => v === 0n), 'bob’s No shares paid nothing and were burned');
await send('bob claims his vault share', [await client.claimLpIx(C.id, bob.publicKey)], bob);
const cb = await send('bob (challenger) collects his bond', [await client.claimBondIx(C.id, bob.publicKey)], bob);
check(big(event(cb, 'BondClaimed').amount) === DEVNET_PARAMS.challengeBond, 'the upheld challenger got the 100 USDC bond back');
const pb = await send('alice (proposer) collects her bond', [await client.claimBondIx(C.id, alice.publicKey)], alice);
check(big(event(pb, 'BondClaimed').amount) === bond, 'the proposal bond is returned on a Yes/No settlement');
await vaultCheck(C.id, true);

/* ── A: settle and pay out ── */

console.log(`\nMarket A #${A.id}`);
await waitUntil(proposedA + DEVNET_PARAMS.challengePeriod, `A's challenge window`);
await expectReject('ChallengeWindowOver', [await client.challengeIx(A.id, bob.publicKey)], bob);
const fin = await send('bob finalizes it (anyone can)', [await client.finalizeIx(A.id)], bob);
check(Object.keys(event(fin, 'Settled').outcome)[0] === 'yes', 'A settled Yes');
const mA = await fetchMarket(A.id);
for (const k of [alice, bob]) {
  const [yes, no] = await sharesOf(A.id, k);
  const r = await send(`${names.get(k.publicKey.toBase58())} redeems ${usdc(yes)} Yes + ${usdc(no)} No`, await client.redeemIxs(A.id, k.publicKey), k);
  check(big(event(r, 'Redeemed').amount) === yes, `paid ${usdc(yes)}: 1 USDC per winning share, 0 per losing one`);
}
for (const k of [alice, bob]) {
  const pos = await acct.lpPosition.fetch(client.position(client.market(A.id), k.publicKey), 'confirmed');
  const r = await send(`${names.get(k.publicKey.toBase58())} claims their vault share`, [await client.claimLpIx(A.id, k.publicKey)], k);
  const expected = lpClaim(big(mA.lpTotal), big(pos.shares), big(mA.lpSupply));
  check(big(event(r, 'LpClaimed').amount) === expected, `${usdc(expected)} USDC (deposited ${usdc(big(pos.deposited))}), as the math says`);
}
const ab = await send('alice (proposer) collects her bond', [await client.claimBondIx(A.id, alice.publicKey)], alice);
check(big(event(ab, 'BondClaimed').amount) === bond, 'alice got her 25 USDC bond back');
await expectReject('NothingToClaim', [await client.claimBondIx(A.id, alice.publicKey)], alice);
await vaultCheck(A.id, true);

/* ── what the app reads ── */

console.log('\nApp snapshot (accounts only)');
const snap = await client.snapshot({ wallet: alice.publicKey, events: false });
const st = (id: number) => snap.data.markets.find((m) => m.id === id);
check(st(A.id)?.state === 'settled' && st(A.id)?.outcome === 'yes', `the app reads #${A.id} as settled Yes`);
check(st(B.id)?.state === 'cancelled', `the app reads #${B.id} as cancelled`);
check(st(C.id)?.state === 'settled' && st(C.id)?.outcome === 'yes', `the app reads #${C.id} as settled Yes`);
check(Math.abs(snap.data.clockOffset) < 60, `the app's clock follows the chain's (offset ${snap.data.clockOffset}s)`);

const solAfter = (await conn.getBalance(alice.publicKey)) + (await conn.getBalance(bob.publicKey)) + (await conn.getBalance(deployer.publicKey));
console.log(`\nAll checks passed. ${sent} transactions; SOL spent across the three wallets: ${((solBefore - solAfter) / LAMPORTS_PER_SOL).toFixed(4)} (market accounts' rent stays locked)`);
