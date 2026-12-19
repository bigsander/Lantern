// $LANTERN presale snapshot: after the presale closes, reads every transaction of the presale wallet
// from Solana (read-only: no keys, nothing is sent) and works out who gets how many $LANTERN and who is
// owed SOL back, with the same rules and maths as the /presale page (src/lib/presale.ts).
//
//   VITE_MAINNET_RPC_URL=https://… node scripts/presale-snapshot.mjs
//   node scripts/presale-snapshot.mjs --rpc https://… --out presale-snapshot-out --decimals 6
//
// Options (all optional; defaults come from src/config/presale.ts):
//   --address <vault>   presale wallet (default PRESALE_WALLET_ADDRESS)
//   --rpc <url>         RPC endpoint (default $VITE_MAINNET_RPC_URL, else $HELIUS_RPC_URL). Never commit a URL
//                       with an API key: pass it here or in the environment.
//   --out <dir>         where the files go (default presale-snapshot-out/, ignored by git)
//   --decimals <n>      $LANTERN mint decimals, for the raw token units (default 6)
//   --start <iso>       override PRESALE_START_ISO     --end <iso>   override PRESALE_END_ISO
//   --delay <ms>        pause between transaction reads, for rate limits (default 120)
//
// Same pipeline as the local admin panel (src/lib/presaleReport.ts). Writes, sorted by wallet so every run on the same history gives identical files:
//   allocations.csv  wallet,eligible_sol,lantern_tokens,lantern_raw_units,tx_count  (ready for a multisender)
//   refunds.csv      wallet,refund_sol,reasons,tx_signatures                         (SOL to send back)
//   summary.json     settings used, totals, the 60 / 30 / 10 mint, every transfer's classification, anomalies,
//                    reconciliation
// Once the presale has closed (the end time has passed, or PRESALE_STATUS is 'ended') the soft cap is
// judged: below it, every contribution is refundable and nothing is allocated or minted.
// It prints the mint (presale, liquidity and promotion tokens, the SOL for each, the launch price) and
// the reconciliation: the vault's live balance against its whole history, any SOL that moved
// without a plain System transfer, and any SOL sent out of the vault. Exit code 2 if anything doesn't add up.
import fs from 'node:fs';
import path from 'node:path';
import { Connection, PublicKey } from '@solana/web3.js';
import * as P from '../src/lib/presale.ts';
import * as C from '../src/config/presale.ts';
import * as R from '../src/lib/presaleReport.ts';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] != null ? argv[i + 1] : fallback;
};
const die = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};

const address = arg('address', C.PRESALE_WALLET_ADDRESS);
const rpc = arg('rpc', process.env.VITE_MAINNET_RPC_URL || process.env.HELIUS_RPC_URL || '');
const outDir = arg('out', 'presale-snapshot-out');
const decimals = Number(arg('decimals', '6'));
const delay = Number(arg('delay', '120'));
const startIso = arg('start', C.PRESALE_START_ISO);
const endIso = arg('end', C.PRESALE_END_ISO);

if (!P.isPresaleAddressSet(address)) die(`Not a presale address: ${address}`);
if (P.PROTECTED_ADDRESSES[address]) die(`${address} is ${P.PROTECTED_ADDRESSES[address]}, not the presale wallet.`);
if (!rpc) die('Set VITE_MAINNET_RPC_URL (or HELIUS_RPC_URL), or pass --rpc <url>.');
if (!Number.isInteger(decimals) || decimals < 0 || decimals > 12) die('--decimals must be a whole number from 0 to 12.');
const problems = P.configProblemsFor({ ...P.CURRENT_CONFIG, walletAddress: address, startIso, endIso });
if (problems.length) die(`The presale settings aren't sound:\n  - ${problems.join('\n  - ')}`);

const rules = { ...P.presaleRules(), startMs: startIso ? Date.parse(startIso) : NaN, endMs: Date.parse(endIso) };
const closed = Date.now() >= rules.endMs || C.PRESALE_STATUS === 'ended';

const conn = new Connection(rpc, 'finalized');
const vault = new PublicKey(address);
const shortRpc = rpc.replace(/([?&](api-)?key=)[^&]+/i, '$1…');

console.log(`Presale snapshot of ${address}\n  RPC ${shortRpc}\n  window ${startIso || '(no start)'} → ${endIso}`);

// 1. The vault's whole history, oldest first, and every successful transaction in it.
const history = await R.readVaultHistory(conn, vault, {
  delay,
  onProgress: (read, total) => {
    if (read % 50 === 0) console.log(`  read ${read}/${total}`);
  },
});
console.log(`  ${history.length} transactions in the vault's history`);

// 2. Classify every transfer in, allocate, reconcile against the live balance.
const live = BigInt(await R.retry('getBalance', () => conn.getBalance(vault, 'finalized')));
const report = R.presaleReport(history, address, live, rules, decimals, { closed });
const { snap, alloc, rec, anomalies, mint } = report;

// 3. Files (the admin panel exports the same ones, from the same functions).
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'allocations.csv'), R.allocationsCsv(report));
fs.writeFileSync(path.join(outDir, 'refunds.csv'), R.refundsCsv(report));
fs.writeFileSync(path.join(outDir, 'summary.json'), R.toJson(R.summaryObject(report, R.presaleSettings(startIso, endIso, decimals))));

// 4. Report.
const sol = (l) => P.formatSol(l, 9, false);
const tok = (u) => P.formatUnits(u, decimals);
const softCap = P.formatSol(rules.softCapLamports ?? 0n);
const softCapLine = snap.softCapMissed
  ? `✖ MISSED: under the ${softCap} SOL soft cap at the end. No launch: every contribution is in refunds.csv.`
  : snap.softCapReached ? `✓ reached (${softCap} SOL)`
  : `${sol(snap.totalEligible)} / ${softCap} SOL so far (judged when the presale closes)`;
console.log(`
Contributions
  ${snap.transfers.length} transfers in from ${snap.wallets.length} wallets: ${sol(snap.totalIncoming)} SOL
  eligible ${sol(snap.totalEligible)} SOL from ${alloc.rows.length} wallets${snap.hardCapReached ? ' (hard cap reached)' : ''} → ${tok(alloc.totalUnits)} $LANTERN
  refundable ${sol(snap.totalRefund)} SOL to ${snap.wallets.filter((w) => w.refund > 0n).length} wallets
  soft cap                 ${softCapLine}
Mint (60 / 30 / 10, supply = presale tokens ÷ 60%)${closed ? '' : ' if the presale closed now'}
  presale 60%              ${tok(mint.presaleUnits)} $LANTERN to contributors
  liquidity pool 30%       ${tok(mint.liquidityUnits)} $LANTERN + ${sol(mint.liquidityLamports)} SOL (60% of the raise)
  promotion & reserve 10%  ${tok(mint.promotionUnits)} $LANTERN + ${sol(mint.promotionLamports)} SOL (40% of the raise)
  total supply             ${tok(mint.supplyUnits)} $LANTERN (max ${C.MAX_TOTAL_SUPPLY.toLocaleString('en-US')})
  launch price             ${(mint.launchPriceLamports / 1e9).toFixed(9).replace(/0+$/, '')} SOL per $LANTERN (presale ${(P.PRESALE_PRICE_LAMPORTS / 1e9).toFixed(9).replace(/0+$/, '')}), launch FDV ${sol(mint.launchFdvLamports)} SOL
Reconciliation
  vault balance now        ${sol(rec.live)} SOL
  sum of its history       ${sol(rec.fromHistory)} SOL   ${rec.historyGap === 0n ? '✓ complete' : `✖ ${sol(rec.historyGap)} SOL unaccounted for: transactions missing`}
  not plain transfers      ${sol(rec.unexplained)} SOL   ${rec.unexplained === 0n ? '✓' : '✖ see summary.json anomalies'}
  sent out of the vault    ${sol(rec.outgoing)} SOL   ${rec.outgoing === 0n ? '✓' : '✖ see summary.json anomalies'}
  ${anomalies.length ? `${anomalies.length} anomal${anomalies.length === 1 ? 'y' : 'ies'} listed in summary.json` : 'no anomalies'}
Files in ${path.resolve(outDir)}: allocations.csv, refunds.csv, summary.json`);
if (!rec.ok || anomalies.length) process.exit(2);
