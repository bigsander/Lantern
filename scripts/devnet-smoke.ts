/**
 * Devnet smoke test for the deployed Lantern program, through the app's own client
 * (src/protocol/devnet/lantern.ts): the same instruction builders, signing path, event parser and
 * snapshot reader the app uses.
 *
 * Sets up devnet once (test USDC mint handed to the faucet program, treasury, Config), then runs a
 * fresh market through propose (with its rules memo and a seed) → fund → graduate → trade. Every
 * fill is checked against src/protocol/math.ts, the market's collateral is checked after trading,
 * and the snapshot reader is checked against the chain. Negative checks run as simulations.
 *
 *   node scripts/devnet-smoke.ts
 *
 * Env:
 *   LANTERN_DEPLOYER_KEYPAIR  the program's upgrade authority (default ~/.config/solana/id.json)
 *   LANTERN_DEVNET_KEYS       folder for the two throwaway test wallets (default: lantern-devnet/
 *                             next to the deployer keypair)
 *   LANTERN_RPC               devnet RPC URL (default https://api.devnet.solana.com)
 *
 * Writes public addresses only to deployments/devnet.json. No secret key is written to this repo.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as anchor from '@coral-xyz/anchor';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, type TransactionInstruction } from '@solana/web3.js';
import { AuthorityType, createMint, getAccount, getMint, getOrCreateAssociatedTokenAccount, setAuthority } from '@solana/spl-token';
import { UNIT, buy as quoteBuy, curveBuy, initialPool, makeCurve, sell as quoteSell, splitFee } from '../src/protocol/math.ts';
import { DAY, DEVNET_PARAMS, Ledger, PARAMS } from '../src/protocol/ledger.ts';
import { positions } from '../src/protocol/indexer.ts';
import { FAUCET_MAX, LanternClient, ata, classifyError, decodeRulesUri, type ChainSigner } from '../src/protocol/devnet/lantern.ts';

const { AnchorProvider, BN, Program, Wallet } = anchor;

const RPC = process.env.LANTERN_RPC ?? 'https://api.devnet.solana.com';
const DEPLOYER = process.env.LANTERN_DEPLOYER_KEYPAIR ?? path.join(os.homedir(), '.config', 'solana', 'id.json');
const KEYS = process.env.LANTERN_DEVNET_KEYS ?? path.join(path.dirname(DEPLOYER), 'lantern-devnet');
const IDL = JSON.parse(fs.readFileSync(new URL('../idl/lantern.json', import.meta.url), 'utf8'));
const OUT = new URL('../deployments/devnet.json', import.meta.url);
const PROGRAM_ID = new PublicKey(IDL.address);
const UPGRADEABLE_LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
const FAUCET_PROGRAM = new PublicKey(prev.faucetProgram ?? 'Hm6YRMzofuk9WNmTT1mtFsXo1UR1KJ7ENaYNz7R5awFd');

/* ── helpers ── */

const readKeypair = (file: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, 'utf8'))));
function keypairAt(file: string): Keypair {
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  }
  return readKeypair(file);
}
const bn = (v: bigint | number) => new BN(v.toString());
const usdc = (v: bigint) => (Number(v) / Number(UNIT)).toLocaleString('en-US', { maximumFractionDigits: 6 });
const explorer = (kind: 'address' | 'tx', id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
const signerOf = (k: Keypair): ChainSigner => ({ publicKey: k.publicKey, signTransaction: async (tx) => (tx.partialSign(k), tx) });

function check(ok: boolean, what: string) {
  if (!ok) throw new Error(`CHECK FAILED: ${what}`);
  console.log(`  ✓ ${what}`);
}

const conn = new Connection(RPC, 'confirmed');
const deployer = readKeypair(DEPLOYER);
const program = new Program(IDL, new AnchorProvider(conn, new Wallet(deployer), { commitment: 'confirmed' })) as any;
let sent = 0;

async function send(name: string, client: LanternClient, ixs: TransactionInstruction[], who: Keypair) {
  const r = await client.send(ixs, signerOf(who));
  sent++;
  console.log(`  → ${name}  ${explorer('tx', r.signature)}`);
  return r;
}
const event = (r: { events: { name: string; data: any }[] }, name: string) => r.events.find((e) => e.name === name)?.data;

/** Simulates and expects the program to reject the transaction with `code`. Costs no SOL. */
async function expectReject(code: string, ixs: TransactionInstruction[], payer: Keypair) {
  const tx = new Transaction({ feePayer: payer.publicKey, ...(await conn.getLatestBlockhash('confirmed')) }).add(...ixs);
  tx.sign(payer);
  const sim = await conn.simulateTransaction(tx);
  const got = sim.value.err ? classifyError(new Error(JSON.stringify(sim.value.err)), sim.value.logs ?? []).code : null;
  check(sim.value.err != null && (got === code || (sim.value.logs ?? []).join('\n').includes(code)), `rejected with ${code}`);
}

const balance = async (addr: PublicKey) => (await getAccount(conn, addr, 'confirmed')).amount;
const supply = async (mint: PublicKey) => (await getMint(conn, mint, 'confirmed')).supply;
async function chainNow(): Promise<number> {
  const t = await conn.getBlockTime(await conn.getSlot('confirmed'));
  return t ?? Math.floor(Date.now() / 1000);
}

/* ── 1. program ── */

console.log(`Lantern devnet smoke test\n  RPC ${RPC}\n  deployer ${deployer.publicKey}`);
const solBefore = await conn.getBalance(deployer.publicKey);
check(!!(await conn.getAccountInfo(PROGRAM_ID))?.executable, `program ${PROGRAM_ID} is deployed`);
check(!!(await conn.getAccountInfo(FAUCET_PROGRAM))?.executable, `faucet ${FAUCET_PROGRAM} is deployed`);
const programData = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], UPGRADEABLE_LOADER)[0];
const pdInfo = await conn.getAccountInfo(programData);
const upgradeAuthority = pdInfo && pdInfo.data[12] === 1 ? new PublicKey(pdInfo.data.subarray(13, 45)) : null;
check(!!upgradeAuthority?.equals(deployer.publicKey), 'the deployer is the upgrade authority');

/* ── 2. test USDC, faucet, treasury, config ── */

console.log('\nSetup');
const config = PublicKey.findProgramAddressSync([Buffer.from('config')], PROGRAM_ID)[0];
let cfg = await program.account.config.fetchNullable(config);
let usdcMint: PublicKey;
if (cfg) usdcMint = cfg.usdcMint;
else if (prev.usdcMint && (await conn.getAccountInfo(new PublicKey(prev.usdcMint)))) usdcMint = new PublicKey(prev.usdcMint);
else {
  usdcMint = await createMint(conn, deployer, deployer.publicKey, null, 6, undefined, { commitment: 'confirmed' });
  console.log(`  → created test USDC mint ${usdcMint}`);
}
const treasury = cfg ? (cfg.treasury as PublicKey)
  : (await getOrCreateAssociatedTokenAccount(conn, deployer, usdcMint, deployer.publicKey, false, 'confirmed')).address;

// Devnet runs short windows (DEVNET_PARAMS) so a market's whole life fits in a few minutes.
const P = DEVNET_PARAMS;
const params = {
  feeBps: Number(P.feeBps), lpFeeShareBps: Number(P.lpFeeShareBps), curveEndPriceBps: Number(P.curveEndPriceBps),
  proposalBond: bn(P.proposalBond), challengeBond: bn(P.challengeBond), minTarget: bn(P.minTarget),
  maxTarget: bn(P.maxTarget), maxFundingPeriod: bn(P.maxFundingPeriod), minTradingPeriod: bn(P.minTradingPeriod),
  resolutionPeriod: bn(P.resolutionPeriod), challengePeriod: bn(P.challengePeriod), arbitrationPeriod: bn(P.arbitrationPeriod),
};
const paramsMatch = (c: any) => Object.entries(params).every(([k, v]) => c.params[k].toString() === v.toString());
if (!cfg) {
  const sig = await program.methods.initializeConfig(deployer.publicKey, params).accountsPartial({
    authority: deployer.publicKey, config, usdcMint, treasury, programData, systemProgram: SystemProgram.programId,
  }).rpc({ commitment: 'confirmed' });
  console.log(`  → initialize_config  ${explorer('tx', sig)}`);
  cfg = await program.account.config.fetch(config);
}
check(cfg.authority.equals(deployer.publicKey) && cfg.usdcMint.equals(usdcMint), 'config authority and USDC mint are set');
if (!paramsMatch(cfg)) {
  // Applies to markets proposed from now on; existing markets keep the params they were created with.
  const sig = await program.methods.updateConfig(null, null, params).accountsPartial({ authority: deployer.publicKey, config }).rpc({ commitment: 'confirmed' });
  console.log(`  → update_config (devnet windows)  ${explorer('tx', sig)}`);
  cfg = await program.account.config.fetch(config);
}
check(paramsMatch(cfg), 'config params match devnet\'s (src/protocol/ledger.ts DEVNET_PARAMS)');

const client = new LanternClient(conn, IDL, {
  programId: PROGRAM_ID.toBase58(), config: config.toBase58(), usdcMint: usdcMint.toBase58(), treasury: treasury.toBase58(),
  arbitrator: cfg.arbitrator.toBase58(), faucetProgram: FAUCET_PROGRAM.toBase58(),
});
if ((await getMint(conn, usdcMint, 'confirmed')).mintAuthority?.equals(deployer.publicKey)) {
  await setAuthority(conn, deployer, usdcMint, deployer, AuthorityType.MintTokens, client.faucetAuthority!, [], { commitment: 'confirmed' });
  console.log(`  → handed the test USDC mint authority to the faucet (${client.faucetAuthority})`);
}
check(!!(await getMint(conn, usdcMint, 'confirmed')).mintAuthority?.equals(client.faucetAuthority!), 'only the faucet can mint test USDC');

/* ── 3. test wallets, through the faucet ── */

console.log('\nWallets');
const alice = keypairAt(path.join(KEYS, 'alice.json'));
const bob = keypairAt(path.join(KEYS, 'bob.json'));
for (const k of [alice, bob]) {
  if ((await conn.getBalance(k.publicKey)) < 0.03 * LAMPORTS_PER_SOL) {
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: k.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL }));
    await sendAndConfirmTransaction(conn, tx, [deployer], { commitment: 'confirmed' });
  }
}
console.log(`  alice ${alice.publicKey}\n  bob   ${bob.publicKey}`);
for (const k of [deployer, alice, bob]) {
  const have = await getAccount(conn, ata(usdcMint, k.publicKey), 'confirmed').then((a) => a.amount, () => 0n);
  if (have < 5_000n * UNIT) await send(`faucet → ${k.publicKey.toBase58().slice(0, 4)}…`, client, client.faucetIxs(k.publicKey, FAUCET_MAX), k);
}
const fresh = Keypair.generate();
await send('faucet → a brand-new wallet (deployer pays the fee)', client, client.faucetIxs(fresh.publicKey, 1_000n * UNIT, deployer.publicKey), deployer);
check((await balance(ata(usdcMint, fresh.publicKey))) === 1_000n * UNIT, 'the faucet minted 1,000 test USDC to a brand-new wallet');
await expectReject('invalid program argument', client.faucetIxs(alice.publicKey, FAUCET_MAX + 1n), alice);
await expectReject('NotAuthority', [await program.methods.updateConfig(alice.publicKey, null, null).accountsPartial({ authority: alice.publicKey, config }).instruction()], alice);

/* ── 4. propose with rules memo + seed, in one transaction ── */

const id = await client.nextMarketId();
const market = client.market(id);
const vault = client.vault(market);
const yesMint = client.yesMint(market);
const noMint = client.noMint(market);
console.log(`\nMarket #${id}  ${explorer('address', market.toBase58())}`);

const now = await chainNow();
// 1,000 test USDC: the funding and trade amounts below are sized for it (any target ≥ the minimum works on-chain).
const target = 1_000n * UNIT;
const question = `Devnet smoke test #${id}: does the Lantern program run a market end to end?`;
const rules = 'Resolves Yes if every check in scripts/devnet-smoke.ts passed for this market on devnet, as shown by the transactions linked from its run. Otherwise No.';
const source = 'https://github.com/anza-xyz/agave';
const seed = 300n * UNIT;
const proposeIxs = await client.proposeIxs(deployer.publicKey, {
  id, question, rules, source, category: 'Lantern', resolver: deployer.publicKey, fundingDeadline: now + 2 * DAY,
  closeTs: now + 3 * DAY + 3_600, target, yesPriceBps: 6_000, seed,
});
console.log(`  propose tx: ${client.txSize(proposeIxs, deployer.publicKey)} of 1232 bytes`);
const deployerUsdc = await balance(ata(usdcMint, deployer.publicKey));
await send('memo + propose_market + fund (seed 300)', client, proposeIxs, deployer);
let m = await program.account.market.fetch(market);
check(Object.keys(m.state)[0] === 'funding' && m.question === question, 'market is open for funding');
check(deployerUsdc - (await balance(ata(usdcMint, deployer.publicKey))) === PARAMS.proposalBond + seed, 'proposer paid the 25 USDC bond plus the 300 USDC seed');
check(decodeRulesUri(m.rulesUri).category === 'Lantern' && decodeRulesUri(m.rulesUri).source === source, 'category and source are on the market account');

/* ── 5. fund and graduate ── */

await expectReject('TradingClosed', [await client.buyIx(id, alice.publicKey, 'yes', 10n * UNIT, 0n)], alice);
const curve = makeCurve(target, PARAMS.curveEndPriceBps);
const seedBuy = curveBuy(curve, 0n, seed);
const f1 = await send('fund (alice, 600)', client, [await client.fundIx(id, alice.publicKey, 600n * UNIT, 0n)], alice);
check(BigInt(event(f1, 'Funded').shares.toString()) === curveBuy(curve, seedBuy.shares, 600n * UNIT).shares, 'LP shares match the curve math (from the Funded event)');
const bobBefore = await balance(ata(usdcMint, bob.publicKey));
const f2 = await send('fund (bob, offers 600)', client, [await client.fundIx(id, bob.publicKey, 600n * UNIT, 0n)], bob);
check(bobBefore - (await balance(ata(usdcMint, bob.publicKey))) === target - seed - 600n * UNIT, 'the last backer pays only what was left (100)');
check(!!event(f2, 'Graduated'), 'the Graduated event fired in the same transaction');
m = await program.account.market.fetch(market);
const pool0 = initialPool(target, 6_000n);
check(Object.keys(m.state)[0] === 'trading' && BigInt(m.raised.toString()) === target, 'market graduated to trading');
check(BigInt(m.yesReserve.toString()) === pool0.yes && BigInt(m.noReserve.toString()) === pool0.no, 'trading opens at the proposer\'s 60% Yes price');
await expectReject('WrongState', [await client.fundIx(id, alice.publicKey, UNIT, 0n)], alice);

/* ── 6. trade ── */

const big = (v: { toString(): string }) => BigInt(v.toString());
const pool = () => ({ yes: big(m.yesReserve), no: big(m.noReserve) });
const fee = BigInt(m.feeBps);
const q1 = quoteBuy(pool(), 'yes', 50n * UNIT, fee);
await expectReject('SlippageExceeded', [await client.buyIx(id, alice.publicKey, 'yes', 50n * UNIT, q1.shares + 1n)], alice);
const treasuryBefore = await balance(treasury);
const b1 = await send('buy Yes (alice, 50)', client, [await client.buyIx(id, alice.publicKey, 'yes', 50n * UNIT, q1.shares)], alice);
check(big(event(b1, 'Traded').shares) === q1.shares && (await balance(ata(yesMint, alice.publicKey))) === q1.shares, `fills exactly the app's quote (${usdc(q1.shares)} Yes)`);
check((await balance(treasury)) - treasuryBefore === splitFee(q1.fee, PARAMS.lpFeeShareBps).protocol, 'treasury gets the protocol share of the fee');

m = await program.account.market.fetch(market);
const q2 = quoteBuy(pool(), 'no', 80n * UNIT, fee);
await send('buy No (bob, 80)', client, [await client.buyIx(id, bob.publicKey, 'no', 80n * UNIT, q2.shares)], bob);
check((await balance(ata(noMint, bob.publicKey))) === q2.shares, `fills exactly the app's quote (${usdc(q2.shares)} No)`);

await send('mint_pair (alice, 20)', client, [await client.mintPairIx(id, alice.publicKey, 20n * UNIT)], alice);
await send('merge_pair (alice, 10)', client, [await client.mergePairIx(id, alice.publicKey, 10n * UNIT)], alice);
check((await balance(ata(noMint, alice.publicKey))) === 10n * UNIT, 'pairs mint and merge 1:1');

m = await program.account.market.fetch(market);
const sellShares = (await balance(ata(yesMint, alice.publicKey))) / 3n;
const q3 = quoteSell(pool(), 'yes', sellShares, fee);
const aliceUsdc = await balance(ata(usdcMint, alice.publicKey));
await send('sell Yes (alice)', client, [await client.sellIx(id, alice.publicKey, 'yes', sellShares, q3.amountOut)], alice);
check((await balance(ata(usdcMint, alice.publicKey))) - aliceUsdc === q3.amountOut, `sell pays exactly the app's quote (${usdc(q3.amountOut)} USDC)`);

/* ── 7. collateral ── */

m = await program.account.market.fetch(market);
const pairs = big(m.pairs);
check((await balance(vault)) === pairs + big(m.lpFees) + big(m.proposalBondHeld) + big(m.challengeBondHeld), 'vault = pairs + LP fees + bonds');
check((await supply(yesMint)) + big(m.yesReserve) + big(m.residualYes) === pairs, 'Yes side adds up to pairs');
check((await supply(noMint)) + big(m.noReserve) + big(m.residualNo) === pairs, 'No side adds up to pairs');

/* ── 8. what the app reads ── */

console.log('\nSnapshot (what the app reads)');
const snap = await client.snapshot({ wallet: alice.publicKey, maxTx: Infinity, retries: 5 });
const sm = snap.data.markets.find((x) => x.id === id)!;
check(!!sm && sm.state === 'trading' && sm.pairs === pairs && sm.vault === (await balance(vault)), 'market account and vault balance read correctly');
check(sm.rules === rules && sm.source === source && sm.category === 'Lantern', 'rules text recovered from the memo and verified against rules_hash');
const evs = snap.data.events.filter((e) => e.market === id);
check(['propose', 'fund', 'fund', 'fund', 'graduate', 'buy', 'buy', 'mint', 'merge', 'sell'].every((k, i) => evs[i]?.kind === k), 'every event read back in order');
const held = snap.data.shares[`${id}:${alice.publicKey}`];
check(held?.yes === (await balance(ata(yesMint, alice.publicKey))) && held?.no === 10n * UNIT, 'wallet shares read from its token accounts');
check(snap.data.usdc[alice.publicKey.toBase58()] === (await balance(ata(usdcMint, alice.publicKey))) && (snap.lamports ?? 0) > 0, 'wallet USDC and SOL balances read');
check(!!snap.data.lp[`${id}:${alice.publicKey}`], 'LP positions read');
const rows = positions(new Ledger(snap.data), alice.publicKey.toBase58()).filter((p) => p.market.id === id);
check(rows.length === 2 && rows.every((r) => Number.isFinite(r.pnl)), 'the indexer builds portfolio rows from the snapshot');
const again = await client.snapshot({ cache: snap.cache, maxTx: Infinity, retries: 5 });
check(again.data.events.length === snap.data.events.length, 'a second read with the cache only fetches new transactions');

/* ── 9. record ── */

const markets = (prev.markets ?? []).filter((x: any) => x.id !== id);
markets.push({ id, address: market.toBase58(), question, fundingDeadline: Number(m.fundingDeadline), closeTs: Number(m.closeTs), resolveBy: Number(m.resolveBy) });
const out = {
  cluster: 'devnet', rpc: RPC, programId: PROGRAM_ID.toBase58(), programData: programData.toBase58(),
  upgradeAuthority: deployer.publicKey.toBase58(), config: config.toBase58(), usdcMint: usdcMint.toBase58(), treasury: treasury.toBase58(),
  arbitrator: cfg.arbitrator.toBase58(), faucetProgram: FAUCET_PROGRAM.toBase58(), faucetMintAuthority: client.faucetAuthority!.toBase58(),
  markets: markets.sort((a: any, b: any) => a.id - b.id), updatedAt: new Date().toISOString(),
};
fs.mkdirSync(new URL('.', OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

const yesPrice = Number(m.noReserve) / (Number(m.yesReserve) + Number(m.noReserve));
const spent = (solBefore - (await conn.getBalance(deployer.publicKey))) / LAMPORTS_PER_SOL;
console.log(`\nAll checks passed. ${sent} transactions. Yes now trades at ${(yesPrice * 100).toFixed(1)}%.`);
console.log(`Deployer spent ${spent.toFixed(4)} SOL. Wrote deployments/devnet.json.`);
