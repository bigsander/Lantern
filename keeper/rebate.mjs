#!/usr/bin/env node
/**
 * Weekly $LANTERN fee rebate keeper.
 *
 * Reads every Lantern trade of one week from the chain (the program's Traded events), works out the
 * protocol's part of the fee each wallet paid, and rebates it in USDC by the wallet's $LANTERN tier.
 * The tiers come from src/config/lanternToken.ts, the same file the app's $LANTERN panel reads, so
 * what people see is what gets paid. Each trade's protocol fee is cross-checked against what the
 * treasury actually received in that transaction.
 *
 * Dry run by default: prints the table and writes a report. --pay sends the USDC from the treasury.
 *
 *   node keeper/rebate.mjs                    last full week (Monday 00:00 → Monday 00:00 UTC), dry run
 *   node keeper/rebate.mjs --week 2026-W50    a given ISO week
 *   node keeper/rebate.mjs --week current     this week so far (paying it needs --allow-open-week)
 *   node keeper/rebate.mjs --pay              send the rebates
 *
 * Env:
 *   VITE_LANTERN_MINT   the token's mint address (required; TOKEN_CA works too)
 *   LANTERN_DEPLOYMENT  deployment file with the program, treasury and USDC mint (default deployments/devnet.json;
 *                       deployments/mainnet.json on mainnet)
 *   LANTERN_RPC         RPC URL (or RPC_URL; default: the deployment's). Use a dedicated RPC: the public ones rate-limit history reads.
 *   KEEPER_KEYPAIR      for --pay: keypair file of the treasury token account's owner
 *
 * Flags:
 *   --min-tokens N      replace the configured tiers with one (tests): hold N+ (default: the first tier's minimum)
 *   --share-bps N       ...and get N/10000 of the protocol fee back (default 10000, the whole fee)
 *   --min-payout USDC   skip smaller rebates (0.01)    --only a,b      limit to these wallets
 *   --out DIR           report folder (keeper/out)     --allow-open-week  pay a week that isn't over (tests)
 *   --force             pay despite rebate payments for the week on-chain that keeper/paid doesn't record
 *   --no-cache          read every transaction from the RPC again (normally kept in keeper/cache)
 *
 * Safety: every payment carries a memo "lantern-rebate:<week>", and paid wallets are recorded in
 * keeper/paid/<week>.json as each transaction confirms. A rerun skips wallets already paid, and a
 * week with rebate memos on-chain but no local record stops the run (paid from another machine?).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as anchor from '@coral-xyz/anchor';
import { LANTERN_MINT, LANTERN_TIERS } from '../src/config/lanternToken.ts';
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, SystemProgram, sendAndConfirmTransaction } from '@solana/web3.js';

const ROOT = new URL('..', import.meta.url);
const read = (rel) => JSON.parse(fs.readFileSync(new URL(rel, ROOT), 'utf8'));
const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const DAY = 86_400_000;
const USDC = 1_000_000n;
const PER_TX = 4; // recipients per payment transaction (ATA create + transfer each)

/* ── arguments ── */

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const deploymentFile = process.env.LANTERN_DEPLOYMENT ?? 'deployments/devnet.json';
const D = read(deploymentFile);
const IDL = read('idl/lantern.json');
const RPC = process.env.LANTERN_RPC || process.env.RPC_URL || D.rpc;
const PAY = flag('pay');
const FORCE = flag('force');
const OPEN_WEEK = flag('allow-open-week');
// The configured tiers, lowest first; --min-tokens/--share-bps replace them with one tier (devnet tests).
const TIERS = opt('min-tokens') != null || opt('share-bps') != null
  ? [{ name: 'Override', minBalance: Number(opt('min-tokens') ?? LANTERN_TIERS[0]?.minBalance ?? 0), rebateShareBps: Number(opt('share-bps') ?? 10_000) }]
  : [...LANTERN_TIERS];
const MIN_PAYOUT = BigInt(Math.round(Number(opt('min-payout') ?? '0.01') * 1e6));
const ONLY = opt('only') ? new Set(opt('only').split(',').map((s) => s.trim())) : null;
const OUT = path.resolve(opt('out') ?? fileOf('keeper/out'));
const TOKEN_CA = LANTERN_MINT; // VITE_LANTERN_MINT, or TOKEN_CA (src/config/lanternToken.ts reads both)

function fileOf(rel) {
  return fileURLToPath(new URL(rel, ROOT));
}
function die(msg) {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}
if (!TOKEN_CA) die('Set VITE_LANTERN_MINT to the token’s mint address (for a devnet test, any mint works, e.g. the test USDC mint with --min-tokens 1000 --share-bps 10000).');
if (!TIERS.length) die('No tiers: add some to LANTERN_TIERS in src/config/lanternToken.ts.');
for (const t of TIERS) {
  if (!(t.minBalance >= 0) || !Number.isInteger(t.rebateShareBps) || t.rebateShareBps < 0 || t.rebateShareBps > 10_000) die(`Tier ${t.name}: minBalance must be ≥ 0 and rebateShareBps 0 to 10000.`);
}

/* ── the week ── */

const isoWeekStart = (year, week) => {
  const jan4 = Date.UTC(year, 0, 4);
  const monday1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY;
  return monday1 + (week - 1) * 7 * DAY;
};
const weekStartOf = (ms) => {
  const d = new Date(ms);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return midnight - ((d.getUTCDay() + 6) % 7) * DAY;
};
const isoLabel = (startMs) => {
  const thursday = new Date(startMs + 3 * DAY);
  const year = thursday.getUTCFullYear();
  const week = Math.round((startMs - isoWeekStart(year, 1)) / (7 * DAY)) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
};
const now = Date.now();
const weekArg = opt('week');
let startMs;
if (!weekArg) startMs = weekStartOf(now) - 7 * DAY;
else if (weekArg === 'current') startMs = weekStartOf(now);
else {
  const m = /^(\d{4})-W(\d{1,2})$/.exec(weekArg);
  if (!m) die('--week takes an ISO week like 2026-W50, or "current".');
  startMs = isoWeekStart(Number(m[1]), Number(m[2]));
}
const endMs = startMs + 7 * DAY;
const LABEL = isoLabel(startMs);
const weekOver = endMs <= now;
const start = Math.floor(startMs / 1000);
const end = Math.floor(Math.min(endMs, now) / 1000);

/* ── helpers ── */

const conn = new Connection(RPC, 'confirmed');
const programId = new PublicKey(D.programId);
const usdcMint = new PublicKey(D.usdcMint);
const treasury = new PublicKey(D.treasury);
const tokenMint = new PublicKey(TOKEN_CA);
const coder = new anchor.BorshCoder(IDL);
const parser = new anchor.EventParser(programId, coder);
const big = (v) => BigInt(v.toString());
const fmt = (micro, dp = 2) => (Number(micro) / 1e6).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ata = (mint, owner) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];

/** Public RPCs answer 429 to bursts of history reads: back off and retry instead of failing the run. */
async function retry(what, f) {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= 8) throw new Error(`${what}: ${e.message}`);
      await sleep(Math.min(1000 * 2 ** i, 30_000));
    }
  }
}

/* ── 1. trades in the week ── */

console.log(`Lantern fee rebate keeper  ${PAY ? '(PAY)' : '(dry run)'}
  week      ${LABEL}  ${new Date(startMs).toISOString()} → ${new Date(endMs).toISOString()}${weekOver ? '' : '  (not over: counted up to now)'}
  program   ${programId.toBase58()}  (${deploymentFile})
  token     ${TOKEN_CA}
  tiers     ${TIERS.map((t) => `${t.name}: ${t.minBalance.toLocaleString('en-US')}+ → ${t.rebateShareBps / 100}%`).join(' · ')} of the protocol fee paid
  RPC       ${RPC}`);

const sigs = [];
let before;
for (let done = false; !done; ) {
  const page = await retry('getSignaturesForAddress', () => conn.getSignaturesForAddress(programId, { before, limit: 1000 }, 'confirmed'));
  for (const s of page) {
    if (s.blockTime == null) continue;
    if (s.blockTime < start) {
      done = true;
      break;
    }
    if (s.blockTime < end && !s.err) sigs.push({ signature: s.signature, blockTime: s.blockTime });
  }
  if (page.length < 1000) break;
  before = page[page.length - 1].signature;
}
sigs.reverse();
console.log(`\nReading ${sigs.length} program transactions…`);

const lpShare = new Map(); // market → lp_fee_share_bps
const readOnly = { publicKey: PublicKey.default, signTransaction: async (t) => t, signAllTransactions: async (t) => t };
for (const m of await retry('market accounts', () => new anchor.Program(IDL, new anchor.AnchorProvider(conn, readOnly, {})).account.market.all())) {
  lpShare.set(m.publicKey.toBase58(), BigInt(m.account.lpFeeShareBps));
}

// Transactions are read once: a dry run followed by --pay (or a rerun) uses this copy instead of the
// rate-limited RPC. Only settled ones are kept (older than 2 minutes); --no-cache reads everything again.
const cacheFile = path.join(fileOf('keeper/cache'), `${D.programId}-${treasury.toBase58()}.json`);
const txCache = !flag('no-cache') && fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
let fromCache = 0;

const treasuryInfo = await retry('treasury', () => conn.getParsedAccountInfo(treasury, 'confirmed'));
const treasuryOwner = treasuryInfo.value?.data?.parsed?.info?.owner;
const treasuryBalance = BigInt(treasuryInfo.value?.data?.parsed?.info?.tokenAmount?.amount ?? '0');

const wallets = new Map(); // owner → { trades, volume, fees, protocol }
let totalProtocol = 0n;
let mismatches = 0;
let checked = 0;
for (const [i, { signature: sig, blockTime }] of sigs.entries()) {
  let entry = txCache[sig];
  if (entry) fromCache++;
  else {
    const tx = await retry(`getTransaction ${sig}`, async () => {
      try {
        const t = await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
        if (!t) throw new Error('not found yet');
        return t;
      } catch (e) {
        // Newer transaction versions (e.g. a CLI program upgrade) carry no trades: skip them.
        if (/Transaction version/i.test(e.message)) return null;
        throw e;
      }
    });
    if (!tx) entry = { skip: true };
    else {
      // The treasury's USDC balance change in this transaction, for the cross-check below.
      const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses }).keySegments().flat().map((k) => k.toBase58());
      const idx = keys.indexOf(treasury.toBase58());
      const amountAt = (list) => BigInt(list?.find((b) => b.accountIndex === idx)?.uiTokenAmount.amount ?? '0');
      const delta = idx < 0 ? 0n : amountAt(tx.meta?.postTokenBalances) - amountAt(tx.meta?.preTokenBalances);
      entry = { err: !!tx.meta?.err, logs: tx.meta?.logMessages ?? [], treasuryDelta: delta.toString() };
    }
    if (blockTime < now / 1000 - 120) txCache[sig] = entry;
  }
  if (entry.skip || entry.err) continue;
  let txProtocol = 0n;
  let tradesInTx = 0;
  let ownerTraded = false;
  for (const e of parser.parseLogs(entry.logs)) {
    if (e.name.toLowerCase() !== 'traded') continue;
    const d = e.data;
    const fee = big(d.fee);
    const share = lpShare.get(d.market.toBase58());
    if (share == null) die(`Trade in unknown market ${d.market.toBase58()} (${sig}).`);
    const protocol = fee - (fee * share) / 10_000n; // the program's split_fee
    const owner = d.trader.toBase58();
    tradesInTx++;
    if (owner === treasuryOwner) ownerTraded = true;
    const w = wallets.get(owner) ?? { trades: 0, volume: 0n, fees: 0n, protocol: 0n };
    w.trades++;
    // The raw IDL coder keeps the IDL's snake_case field names (is_buy).
    w.volume += (d.is_buy ?? d.isBuy) ? big(d.usdc) : big(d.usdc) + fee;
    w.fees += fee;
    w.protocol += protocol;
    wallets.set(owner, w);
    txProtocol += protocol;
  }
  // In a trade transaction, what the treasury received must equal the protocol fees from the events.
  // (Skipped when the treasury's owner traded in it: their own USDC moves through the same account,
  // which happens on devnet, where the treasury is the deployer's USDC account.)
  if (tradesInTx && !ownerTraded) {
    const received = BigInt(entry.treasuryDelta);
    checked++;
    if (received !== txProtocol) {
      mismatches++;
      console.warn(`  ! ${sig}: protocol fee from events ${fmt(txProtocol, 6)} ≠ treasury received ${fmt(received, 6)}`);
    }
  }
  totalProtocol += txProtocol;
  if ((i + 1) % 25 === 0) console.log(`  ${i + 1}/${sigs.length}`);
}
fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
fs.writeFileSync(cacheFile, JSON.stringify(txCache));
if (fromCache) console.log(`  (${fromCache} of ${sigs.length} from keeper/cache)`);
if (mismatches) die(`${mismatches} transaction(s) where the fee from events doesn’t match the treasury. Nothing paid; check them before paying.`);
console.log(`  ✓ ${[...wallets.values()].reduce((a, w) => a + w.trades, 0)} trades by ${wallets.size} wallets; protocol fees ${fmt(totalProtocol, 6)} USDC. In all ${checked} trade transactions checked, the treasury received exactly the protocol fee`);

/* ── 2. who holds enough of the token ── */

const mintInfo = await retry('token mint', () => conn.getParsedAccountInfo(tokenMint, 'confirmed'));
const decimals = mintInfo.value?.data?.parsed?.info?.decimals;
if (decimals == null) die(`TOKEN_CA ${TOKEN_CA} isn’t a token mint on this cluster.`);
// Tier thresholds in raw units (whole tokens × 10^decimals; fractional minimums rounded up), highest first.
const rawOf = (whole) => (Number.isInteger(whole) ? BigInt(whole) * 10n ** BigInt(decimals) : BigInt(Math.ceil(whole * 10 ** decimals)));
const thresholds = TIERS.map((t) => ({ ...t, raw: rawOf(t.minBalance) })).sort((a, b) => (b.raw > a.raw ? 1 : b.raw < a.raw ? -1 : 0));
const rows = [];
for (const [owner, w] of wallets) {
  if (ONLY && !ONLY.has(owner)) continue;
  const accounts = await retry('token balance', () => conn.getParsedTokenAccountsByOwner(new PublicKey(owner), { mint: tokenMint }, 'confirmed'));
  const held = accounts.value.reduce((a, acc) => a + BigInt(acc.account.data.parsed.info.tokenAmount.amount), 0n);
  const tier = thresholds.find((t) => held >= t.raw) ?? null;
  const rebate = tier ? (w.protocol * BigInt(tier.rebateShareBps)) / 10_000n : 0n;
  let status = 'eligible';
  if (owner === treasuryOwner) status = 'treasury owner';
  else if (!tier) status = 'holds too few';
  else if (rebate < MIN_PAYOUT) status = 'below minimum payout';
  rows.push({ owner, ...w, held, tier: tier?.name ?? '', rebate: status === 'eligible' ? rebate : 0n, status });
}
rows.sort((a, b) => (b.rebate > a.rebate ? 1 : b.rebate < a.rebate ? -1 : 0) || (b.protocol > a.protocol ? 1 : -1));
const payable = rows.filter((r) => r.status === 'eligible');
const total = payable.reduce((a, r) => a + r.rebate, 0n);
// Wallets already paid for this week (keeper/paid/<week>.json), shown in the table and skipped by --pay.
const ledgerFile = path.join(fileOf('keeper/paid'), `${LABEL}.json`);
const ledger = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, 'utf8')) : { week: LABEL, paid: {} };
for (const r of payable) if (ledger.paid[r.owner]) r.status = `paid ${ledger.paid[r.owner].signature.slice(0, 8)}…`; // no comma: the status is a CSV column
const unpaid = payable.filter((r) => !ledger.paid[r.owner]);

const tokens = (raw) => (Number(raw) / 10 ** decimals).toLocaleString('en-US', { maximumFractionDigits: 0 });
console.log(`\n${'Wallet'.padEnd(12)} ${'Trades'.padStart(6)} ${'Volume'.padStart(12)} ${'Protocol fee'.padStart(13)} ${'Holds'.padStart(14)} ${'Tier'.padEnd(8)} ${'Rebate'.padStart(10)}  Status`);
for (const r of rows) {
  console.log(`${short(r.owner).padEnd(12)} ${String(r.trades).padStart(6)} ${fmt(r.volume).padStart(12)} ${fmt(r.protocol, 4).padStart(13)} ${tokens(r.held).padStart(14)} ${(r.tier || '–').padEnd(8)} ${fmt(r.rebate, 4).padStart(10)}  ${r.status}`);
}
console.log(`\nRebates: ${payable.length} wallet(s), ${fmt(total, 6)} USDC${unpaid.length < payable.length ? ` (${payable.length - unpaid.length} already paid; ${unpaid.length} to pay, ${fmt(unpaid.reduce((a, r) => a + r.rebate, 0n), 6)} USDC)` : ''}. Treasury holds ${fmt(treasuryBalance, 6)} USDC.`);

fs.mkdirSync(OUT, { recursive: true });
const report = {
  week: LABEL, from: new Date(startMs).toISOString(), to: new Date(endMs).toISOString(), complete: weekOver, generatedAt: new Date().toISOString(),
  deployment: deploymentFile, programId: D.programId, token: TOKEN_CA, tiers: TIERS,
  transactions: sigs.length, protocolFees: totalProtocol.toString(), totalRebate: total.toString(),
  rows: rows.map((r) => ({ wallet: r.owner, trades: r.trades, volume: r.volume.toString(), fees: r.fees.toString(), protocolFee: r.protocol.toString(), held: r.held.toString(), tier: r.tier, rebate: r.rebate.toString(), status: r.status })),
};
const base = path.join(OUT, `rebates-${LABEL}${weekOver ? '' : '-partial'}`);
fs.writeFileSync(`${base}.json`, JSON.stringify(report, null, 2));
const plain = (micro) => (Number(micro) / 1e6).toFixed(6);
fs.writeFileSync(`${base}.csv`, ['wallet,trades,volume_usdc,protocol_fee_usdc,token_balance_raw,tier,rebate_usdc,status',
  ...rows.map((r) => [r.owner, r.trades, plain(r.volume), plain(r.protocol), r.held.toString(), r.tier, plain(r.rebate), r.status].join(','))].join('\n') + '\n');
console.log(`Report: ${base}.json (+ .csv)`);

if (!PAY) {
  console.log('\nDry run: nothing sent. Add --pay to send these rebates.');
  process.exit(0);
}

/* ── 3. pay ── */

if (!weekOver && !OPEN_WEEK) die(`${LABEL} isn’t over yet. Pay it after ${new Date(endMs).toISOString()}, or add --allow-open-week.`);
if (!process.env.KEEPER_KEYPAIR) die('--pay needs KEEPER_KEYPAIR: the keypair file of the treasury token account’s owner.');
const keeper = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.KEEPER_KEYPAIR, 'utf8'))));
if (treasuryOwner !== keeper.publicKey.toBase58())
  die(`The treasury ${treasury.toBase58()} is owned by ${treasuryOwner}, not this keypair (${keeper.publicKey.toBase58()}). If it's a multisig, pay from the CSV report instead.`);

const memo = `lantern-rebate:${LABEL}`;
const known = new Set(Object.values(ledger.paid).map((p) => p.signature));
const onChain = (await retry('treasury history', () => conn.getSignaturesForAddress(treasury, { limit: 1000 }, 'confirmed')))
  .filter((s) => !s.err && s.memo?.includes(memo) && !known.has(s.signature));
if (onChain.length && !FORCE)
  die(`Found ${onChain.length} rebate payment(s) for ${LABEL} on-chain with no record in ${ledgerFile} (paid from another machine?):\n  ${onChain.map((s) => s.signature).join('\n  ')}\nReconcile first, or add --force.`);

const todo = unpaid;
const due = todo.reduce((a, r) => a + r.rebate, 0n);
if (!todo.length) {
  console.log(`\nEveryone eligible for ${LABEL} is already paid (${ledgerFile}).`);
  process.exit(0);
}
if (due > treasuryBalance) die(`The treasury holds ${fmt(treasuryBalance, 6)} USDC but ${fmt(due, 6)} is due.`);

const transferChecked = (source, dest, owner, amount) => {
  const data = Buffer.alloc(10);
  data.writeUInt8(12, 0);
  data.writeBigUInt64LE(amount, 1);
  data.writeUInt8(6, 9); // USDC decimals
  return new TransactionInstruction({
    programId: TOKEN_PROGRAM, data,
    keys: [{ pubkey: source, isSigner: false, isWritable: true }, { pubkey: usdcMint, isSigner: false, isWritable: false },
      { pubkey: dest, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: true, isWritable: false }],
  });
};
const createAta = (payer, owner) => new TransactionInstruction({
  programId: ATA_PROGRAM, data: Buffer.from([1]),
  keys: [{ pubkey: payer, isSigner: true, isWritable: true }, { pubkey: ata(usdcMint, owner), isSigner: false, isWritable: true },
    { pubkey: owner, isSigner: false, isWritable: false }, { pubkey: usdcMint, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false }],
});

console.log(`\nPaying ${todo.length} wallet(s), ${fmt(due, 6)} USDC, from ${treasury.toBase58()}…`);
fs.mkdirSync(path.dirname(ledgerFile), { recursive: true });
for (let i = 0; i < todo.length; i += PER_TX) {
  const batch = todo.slice(i, i + PER_TX);
  const tx = new Transaction().add(new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(memo, 'utf8') }));
  for (const r of batch) {
    const owner = new PublicKey(r.owner);
    tx.add(createAta(keeper.publicKey, owner), transferChecked(treasury, ata(usdcMint, owner), keeper.publicKey, r.rebate));
  }
  const signature = await sendAndConfirmTransaction(conn, tx, [keeper], { commitment: 'confirmed' });
  for (const r of batch) ledger.paid[r.owner] = { amount: r.rebate.toString(), signature, at: new Date().toISOString() };
  fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2));
  console.log(`  → ${batch.map((r) => `${short(r.owner)} ${fmt(r.rebate, 6)}`).join(', ')}  ${signature}`);
}
console.log(`\nPaid. Record: ${ledgerFile}`);
