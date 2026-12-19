/**
 * Changes one protocol setting on-chain: the smallest vault target a market can be proposed with
 * (Config.params.min_target). Every other parameter is copied from the Config as it is on-chain, so
 * nothing else changes. Uses the program's existing update_config instruction: no program upgrade, no
 * redeploy. Markets that already exist keep the target they were proposed with.
 *
 *   node --use-system-ca scripts/config-min-target.ts --rpc <url>
 *        dry run: reads the Config, shows the change and simulates it; no keypair needed, nothing is sent
 *   … --keypair <file> --send
 *        sends it, signed by the Config authority (mainnet: CS63…dxWMv; devnet: the devnet deployer)
 *
 * Options:
 *   --rpc <url>          mainnet or devnet RPC (or LANTERN_RPC / RPC_URL). Never written to any file.
 *   --min-target <usdc>  the new minimum, in whole USDC (default 100)
 *   --keypair <file>     the Config authority's keypair (only with --send)
 *   --priority <µlamports>  priority fee per compute unit (default 50000)
 * Order of operations: change the Config first, then deploy a site build whose MIN_FUNDING_TARGET
 * (src/config.ts) matches. A site that allows less than the Config does would see those proposals fail.
 */
import fs from 'node:fs';
import * as anchor from '@coral-xyz/anchor';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';

const { AnchorProvider, BN, Program, Wallet } = anchor;

const GENESIS: Record<string, string> = {
  '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d': 'mainnet-beta',
  EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG: 'devnet',
};
const UNIT = 1_000_000n;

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

const SEND = flag('--send');
const RPC = option('--rpc') || process.env.LANTERN_RPC || process.env.RPC_URL || die('Give an RPC URL: --rpc <url>.');
const NEW_MIN_USDC = Number(option('--min-target') ?? 100);
if (!Number.isInteger(NEW_MIN_USDC) || NEW_MIN_USDC < 1) die('--min-target: a whole number of USDC, at least 1.');
const NEW_MIN = BigInt(NEW_MIN_USDC) * UNIT;
const PRIORITY = Number(option('--priority') ?? 50_000);
if (!Number.isInteger(PRIORITY) || PRIORITY < 0 || PRIORITY > 10_000_000) die('--priority: whole microlamports per compute unit, 0 to 10,000,000');
const KEYPAIR = option('--keypair');
if (SEND && !KEYPAIR) die('--send needs --keypair <the Config authority\'s keypair file>.');
const signer = KEYPAIR ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(KEYPAIR, 'utf8')))) : null;

const IDL = JSON.parse(fs.readFileSync(new URL('../idl/lantern.json', import.meta.url), 'utf8'));
const PROGRAM_ID = new PublicKey(IDL.address);
const conn = new Connection(RPC, 'confirmed');
// The wallet only builds instructions here; a dry run never signs anything.
const program = new Program(IDL, new AnchorProvider(conn, new Wallet(signer ?? Keypair.generate()), { commitment: 'confirmed' })) as any;
const usdc = (v: bigint | { toString(): string }) => `${(BigInt(v.toString()) / UNIT).toLocaleString('en-US')}${BigInt(v.toString()) % UNIT ? `.${(BigInt(v.toString()) % UNIT).toString().padStart(6, '0').replace(/0+$/, '')}` : ''} USDC`;

const cluster = GENESIS[await conn.getGenesisHash()] ?? die('This RPC is neither Solana mainnet nor devnet.');
console.log(`Lantern: set the minimum vault target on ${cluster}${SEND ? '' : ' (dry run: nothing is sent)'}\n`);

const config = PublicKey.findProgramAddressSync([Buffer.from('config')], PROGRAM_ID)[0];
const cfg = await program.account.config.fetchNullable(config);
if (!cfg) die(`No Config at ${config} on ${cluster}.`);
const authority: PublicKey = cfg.authority;
const current = BigInt(cfg.params.minTarget.toString());
const max = BigInt(cfg.params.maxTarget.toString());
console.log(`  config      ${config}`);
console.log(`  authority   ${authority}`);
console.log(`  min target  ${usdc(current)} → ${usdc(NEW_MIN)}   (max ${usdc(max)}, unchanged)`);
if (NEW_MIN > max) die('The new minimum is above the maximum target: the program would refuse it.');
if (current === NEW_MIN) {
  console.log('\nAlready set. Nothing to do.');
  process.exit(0);
}
if (signer && !signer.publicKey.equals(authority)) die(`This keypair is ${signer.publicKey}, not the Config authority ${authority}.`);

// Every other parameter exactly as it is on-chain: update_config replaces the whole set.
const params = { ...cfg.params, minTarget: new BN(NEW_MIN.toString()) };
for (const [k, v] of Object.entries(cfg.params)) if (k !== 'minTarget' && params[k as keyof typeof params] !== v) die(`Internal: ${k} would change.`);
const ix = await program.methods.updateConfig(null, null, params).accountsPartial({ authority, config }).instruction();

const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
const build = (units: number) => new Transaction({ feePayer: authority, blockhash, lastValidBlockHeight }).add(
  ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY }), ix,
);
const sim = await conn.simulateTransaction(new VersionedTransaction(build(200_000).compileMessage()), {
  sigVerify: false, replaceRecentBlockhash: true, accounts: { addresses: [config.toBase58()], encoding: 'base64' },
});
if (sim.value.err) die(`Simulation failed: ${JSON.stringify(sim.value.err)}\n${(sim.value.logs ?? []).join('\n')}`);
// The Config as the simulation left it: only min_target may differ from what's on-chain now.
const data = sim.value.accounts?.[0]?.data?.[0];
if (!data) die('The simulation didn\'t return the Config account.');
const simulated = program.coder.accounts.decode('config', Buffer.from(data, 'base64'));
const changed = Object.keys(cfg.params).filter((k) => simulated.params[k].toString() !== cfg.params[k].toString());
const same = ['authority', 'arbitrator', 'usdcMint', 'treasury'].every((k) => simulated[k].equals(cfg[k])) && simulated.marketCount.toString() === cfg.marketCount.toString();
if (changed.join() !== 'minTarget' || !same || BigInt(simulated.params.minTarget.toString()) !== NEW_MIN) die(`Unexpected change in the simulation: ${changed.join(', ') || 'nothing'}`);
console.log(`\n  ✓ simulated: update_config succeeds (${sim.value.unitsConsumed} compute units); afterwards min target = ${usdc(simulated.params.minTarget)} and nothing else changes`);
if (!SEND) {
  console.log('\nNothing sent. To apply it, run again with --keypair <the authority\'s keypair file> --send.');
  process.exit(0);
}

const tx = build(Math.ceil((sim.value.unitsConsumed ?? 20_000) * 1.3));
tx.sign(signer!);
const signature = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 10 });
const res = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
if (res.value.err) die(`Transaction failed: ${JSON.stringify(res.value.err)} (${signature})`);
const after = await program.account.config.fetch(config);
console.log(`  ✓ sent: https://solscan.io/tx/${signature}${cluster === 'devnet' ? '?cluster=devnet' : ''}`);
console.log(`  min target is now ${usdc(after.params.minTarget)}`);
