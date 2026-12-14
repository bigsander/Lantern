/**
 * One-time mainnet setup, after `solana program deploy` (docs/mainnet-deploy.md): creates the
 * protocol Config (collateral = Circle's USDC, mainnet time windows from src/protocol/ledger.ts
 * PARAMS) and the treasury's USDC account, then writes the public addresses the app and server read
 * to deployments/mainnet.json.
 *
 *   node --use-system-ca scripts/mainnet-init.ts --keypair <file> --treasury-owner <address>
 *        dry run: checks everything and simulates; sends nothing (asks for the RPC URL)
 *   … --send     sends the transaction (costs ~0.002 SOL)
 * (--use-system-ca lets Node trust the certificates Windows trusts, e.g. an antivirus's HTTPS scanner.)
 *
 * Options:
 *   --rpc <url>                  mainnet RPC (or LANTERN_RPC / RPC_URL; otherwise it asks). Never written to any file.
 *   --keypair <file>             the program's upgrade authority, which also becomes the Config
 *                                authority (or LANTERN_DEPLOYER_KEYPAIR; default ~/.config/solana/id.json)
 * The rest default to the deployer:
 *   --treasury-owner <address>   owns the USDC account that receives the protocol's fees. FIXED
 *                                FOREVER: no instruction can change it. A multisig is a good choice.
 *   --arbitrator <address>       rules on disputed outcomes (update_config can change it later)
 *   --council <address>          resolver for markets proposed with "Lantern resolver council"
 *                                (default: the arbitrator)
 *   --priority <microlamports>   priority fee per compute unit (default 50000; the fee stays tiny)
 *   --out <file>                 where to write the addresses (default deployments/mainnet.json)
 *   --allow-non-mainnet          for a local test validator only
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import * as anchor from '@coral-xyz/anchor';
import {
  ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, VersionedTransaction, type TransactionInstruction,
} from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PARAMS } from '../src/protocol/ledger.ts';

const { AnchorProvider, BN, Program, Wallet } = anchor;

const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const MAINNET_USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const UPGRADEABLE_LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
/** Shortest window the mainnet build accepts (programs/lantern/src/state.rs MIN_WINDOW). */
const MIN_WINDOW = 3_600;

/* ── arguments ── */

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
function option(name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  if (!v || v.startsWith('--')) die(`${name} needs a value`);
  return v;
}
function die(msg: string): never {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}
function pubkey(name: string, v: string | undefined, fallback: PublicKey): PublicKey {
  if (!v) return fallback;
  try {
    return new PublicKey(v);
  } catch {
    die(`${name}: not a valid address: ${v}`);
  }
}

const SEND = flag('--send');
const ALLOW_NON_MAINNET = flag('--allow-non-mainnet');
async function askRpc(): Promise<string> {
  if (!process.stdin.isTTY) return '';
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('Mainnet RPC URL (Helius, QuickNode…): ');
  rl.close();
  return answer.trim();
}
const RPC = option('--rpc') || process.env.LANTERN_RPC || process.env.RPC_URL || (await askRpc()) || die('Give your mainnet RPC URL: --rpc <url> (Helius, QuickNode…).');
const DEPLOYER = option('--keypair') ?? process.env.LANTERN_DEPLOYER_KEYPAIR ?? path.join(os.homedir(), '.config', 'solana', 'id.json');
const OUT = path.resolve(option('--out') ?? fileURLToPath(new URL('../deployments/mainnet.json', import.meta.url)));
const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
const PRIORITY = Number(option('--priority') ?? 50_000);
if (!Number.isInteger(PRIORITY) || PRIORITY < 0 || PRIORITY > 10_000_000) die('--priority: whole microlamports per compute unit, 0 to 10,000,000');

if (!fs.existsSync(DEPLOYER)) die(`No keypair at ${DEPLOYER}. Pass --keypair <the upgrade authority's keypair file>.`);
const deployer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(DEPLOYER, 'utf8'))));
const treasuryOwner = pubkey('--treasury-owner', option('--treasury-owner'), deployer.publicKey);
const arbitrator = pubkey('--arbitrator', option('--arbitrator'), deployer.publicKey);
const council = pubkey('--council', option('--council'), arbitrator);

const IDL = JSON.parse(fs.readFileSync(new URL('../idl/lantern.json', import.meta.url), 'utf8'));
const PROGRAM_ID = new PublicKey(IDL.address);
const conn = new Connection(RPC, 'confirmed');
const program = new Program(IDL, new AnchorProvider(conn, new Wallet(deployer), { commitment: 'confirmed' })) as any;
const sol = (lamports: number) => `${(lamports / LAMPORTS_PER_SOL).toFixed(9).replace(/0+$/, '').replace(/\.$/, '')} SOL`;

/* ── checks ── */

console.log(`Lantern mainnet setup${SEND ? '' : ' (dry run: nothing is sent)'}\n`);
const genesis = await conn.getGenesisHash();
if (genesis !== MAINNET_GENESIS && !ALLOW_NON_MAINNET) die(`This RPC isn't Solana mainnet (genesis ${genesis}). Check LANTERN_RPC.`);
console.log(`  cluster      ${genesis === MAINNET_GENESIS ? 'mainnet-beta' : `NOT mainnet (${genesis}), allowed by --allow-non-mainnet`}`);

const programInfo = await conn.getAccountInfo(PROGRAM_ID);
if (!programInfo?.executable) die(`Program ${PROGRAM_ID} isn't deployed on this cluster yet. Deploy it first (docs/mainnet-deploy.md).`);
const programData = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], UPGRADEABLE_LOADER)[0];
const pd = await conn.getAccountInfo(programData);
if (!pd) die(`No ProgramData account ${programData}: was the program deployed with the upgradeable loader?`);
const upgradeAuthority = pd.data[12] === 1 ? new PublicKey(pd.data.subarray(13, 45)) : null;
if (!upgradeAuthority) die('The program has no upgrade authority (deployed with --final), so the Config can never be created.');
if (!upgradeAuthority.equals(deployer.publicKey)) {
  die(`The upgrade authority is ${upgradeAuthority}, not this keypair (${deployer.publicKey}). Pass --keypair <the upgrade authority's keypair file>.`);
}
console.log(`  program      ${PROGRAM_ID}  (${sol(programInfo.lamports + pd.lamports)} rent, ${pd.data.length - 45} bytes)`);
console.log(`  authority    ${deployer.publicKey}  (upgrade + config authority)`);

const usdcInfo = await conn.getAccountInfo(MAINNET_USDC);
if (!usdcInfo?.owner.equals(TOKEN_PROGRAM)) die(`USDC mint ${MAINNET_USDC} isn't on this cluster.`);

for (const [name, value] of Object.entries(PARAMS)) {
  if (/Period$/.test(name) && Number(value) < MIN_WINDOW) die(`PARAMS.${name} is under an hour: the mainnet program would refuse it.`);
}

/* ── what to send ── */

const config = PublicKey.findProgramAddressSync([Buffer.from('config')], PROGRAM_ID)[0];
const treasury = getAssociatedTokenAddressSync(MAINNET_USDC, treasuryOwner, true);
const existing = await program.account.config.fetchNullable(config);
const ixs: TransactionInstruction[] = [];
let rentNeeded = 0;

if (existing) {
  console.log(`\n  Config already exists at ${config}:`);
  console.log(`    usdc mint ${existing.usdcMint}\n    treasury  ${existing.treasury}\n    arbitrator ${existing.arbitrator}\n    authority ${existing.authority}`);
  if (!existing.usdcMint.equals(MAINNET_USDC)) die('Config holds another mint. This isn\'t a mainnet build of the program.');
} else {
  if (!(await conn.getAccountInfo(treasury))) {
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, treasury, treasuryOwner, MAINNET_USDC));
    rentNeeded += await conn.getMinimumBalanceForRentExemption(165);
  }
  const bn = (v: bigint | number) => new BN(v.toString());
  const params = {
    feeBps: Number(PARAMS.feeBps), lpFeeShareBps: Number(PARAMS.lpFeeShareBps), curveEndPriceBps: Number(PARAMS.curveEndPriceBps),
    proposalBond: bn(PARAMS.proposalBond), challengeBond: bn(PARAMS.challengeBond), minTarget: bn(PARAMS.minTarget), maxTarget: bn(PARAMS.maxTarget),
    maxFundingPeriod: bn(PARAMS.maxFundingPeriod), minTradingPeriod: bn(PARAMS.minTradingPeriod), resolutionPeriod: bn(PARAMS.resolutionPeriod),
    challengePeriod: bn(PARAMS.challengePeriod), arbitrationPeriod: bn(PARAMS.arbitrationPeriod),
  };
  ixs.push(await program.methods.initializeConfig(arbitrator, params).accountsPartial({
    authority: deployer.publicKey, config, usdcMint: MAINNET_USDC, treasury, programData, systemProgram: SystemProgram.programId,
  }).instruction());
  rentNeeded += await conn.getMinimumBalanceForRentExemption(8 + 215);

  console.log(`\n  Creates`);
  console.log(`    config      ${config}`);
  console.log(`    treasury    ${treasury}  (USDC account of ${treasuryOwner}${ixs.length > 1 ? '' : ', exists already'})`);
  console.log(`    arbitrator  ${arbitrator}`);
  console.log(`    council     ${council}  (default resolver; app setting, not on-chain)`);
  const days = (s: number) => (s % 86_400 === 0 ? `${s / 86_400} d` : `${s / 3_600} h`);
  console.log(`    fees        ${Number(PARAMS.feeBps) / 100}% per trade, ${Number(PARAMS.lpFeeShareBps) / 100}% of it to LPs`);
  console.log(`    windows     funding ≤ ${days(PARAMS.maxFundingPeriod)}, trading ≥ ${days(PARAMS.minTradingPeriod)} after funding, resolve ${days(PARAMS.resolutionPeriod)}, challenge ${days(PARAMS.challengePeriod)}, arbitrate ${days(PARAMS.arbitrationPeriod)}`);
  console.log(`    rent        ${sol(rentNeeded)} (config${ixs.length > 1 ? ' + treasury account' : ''}), plus the network fee`);
}

/* ── dry run, then send ── */

if (ixs.length) {
  const balance = await conn.getBalance(deployer.publicKey);
  if (balance < rentNeeded + 100_000) die(`The deployer holds ${sol(balance)}; it needs about ${sol(rentNeeded + 100_000)}.`);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const build = (units: number) => new Transaction({ feePayer: deployer.publicKey, blockhash, lastValidBlockHeight }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY }), ...ixs,
  );
  const sim = await conn.simulateTransaction(new VersionedTransaction(build(400_000).compileMessage()), { sigVerify: false, replaceRecentBlockhash: true });
  if (sim.value.err) die(`Dry run failed: ${JSON.stringify(sim.value.err)}\n${(sim.value.logs ?? []).join('\n')}`);
  const units = Math.ceil((sim.value.unitsConsumed ?? 100_000) * 1.2);
  console.log(`\n  ✓ dry run passed (${sim.value.unitsConsumed} compute units)`);
  if (!SEND) {
    console.log('\nNothing sent. Run again with --send to create the config.');
    process.exit(0);
  }
  const tx = build(units);
  tx.sign(deployer);
  const signature = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 10 });
  const res = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
  if (res.value.err) die(`Transaction failed: ${JSON.stringify(res.value.err)} (${signature})`);
  console.log(`  ✓ sent: https://solscan.io/tx/${signature}`);
}

/* ── addresses for the app and server ── */

const cfg = await program.account.config.fetch(config);
const out = {
  note: 'Public addresses only. Written by scripts/mainnet-init.ts.',
  cluster: genesis === MAINNET_GENESIS ? 'mainnet-beta' : 'localnet',
  rpc: 'https://api.mainnet-beta.solana.com',
  programId: PROGRAM_ID.toBase58(),
  programData: programData.toBase58(),
  upgradeAuthority: upgradeAuthority.toBase58(),
  config: config.toBase58(),
  usdcMint: cfg.usdcMint.toBase58(),
  treasury: cfg.treasury.toBase58(),
  arbitrator: cfg.arbitrator.toBase58(),
  // Re-runs keep the council already written unless --council names a new one.
  resolverCouncil: option('--council') || !existing ? council.toBase58() : prev.resolverCouncil || cfg.arbitrator.toBase58(),
  updatedAt: new Date().toISOString(),
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`\nWrote ${path.relative(process.cwd(), OUT) || OUT}. Commit it; the app and share cards read it.`);
