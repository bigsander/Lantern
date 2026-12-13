/**
 * Checks the leaderboard's numbers against the chain itself, not against the app's own event replay.
 *
 * The app builds the leaderboard from program events (src/protocol/indexer.ts `leaderboard`, the same
 * call the page makes). This reads the whole devnet history through the app's client, then checks:
 *   1. Volume: per market, the events add up exactly to the `volume` counter on the market account.
 *   2. Shares: the Yes/No shares the app replays from events equal every wallet's real token balances.
 *   3. Profit / loss: per wallet, the app's figure equals the USDC that actually moved in and out of
 *      the wallet in its trading transactions (token balance changes recorded by the chain), plus its
 *      real token balances valued at today's price.
 *
 *   node scripts/devnet-leaderboard-check.ts
 *
 * Env: LANTERN_RPC (default https://api.devnet.solana.com). Reads only; signs nothing.
 */
import fs from 'node:fs';
import { Connection, PublicKey } from '@solana/web3.js';
import { LanternClient, ata } from '../src/protocol/devnet/lantern.ts';
import { Ledger, type MarketAcct } from '../src/protocol/ledger.ts';
import { leaderboard, shareValue, toUsdc } from '../src/protocol/indexer.ts';

const RPC = process.env.LANTERN_RPC ?? 'https://api.devnet.solana.com';
const IDL = JSON.parse(fs.readFileSync(new URL('../idl/lantern.json', import.meta.url), 'utf8'));
const D = JSON.parse(fs.readFileSync(new URL('../deployments/devnet.json', import.meta.url), 'utf8'));
const SYSTEM = [D.arbitrator]; // as in src/data/api.ts on devnet
const TRADING = new Set(['buy', 'sell', 'mintpair', 'mergepair', 'redeem']);

let failures = 0;
function check(ok: boolean, what: string) {
  if (!ok) failures++;
  console.log(`  ${ok ? '✓' : '✗'} ${what}`);
}
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const usd = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 6, maximumFractionDigits: 6 });

const conn = new Connection(RPC, 'confirmed');
const client = new LanternClient(conn, IDL, D);

// Keep every transaction the app's reader fetches, so the checks below use the same raw data.
const raw = new Map<string, any>();
const history = (client as any).history as Connection;
const getTx = history.getTransaction.bind(history);
(history as any).getTransaction = async (sig: string, opts: any) => {
  const t = await getTx(sig, opts);
  if (t) raw.set(sig, t);
  return t;
};

console.log(`Leaderboard check against devnet\n  RPC ${RPC}\n  program ${client.programId}\n\nReading the whole history (public RPCs rate-limit this; it can take a few minutes)…`);
const snap = await client.snapshot({ events: true, maxTx: Infinity, retries: 8 });
check(snap.historyPending === 0, `history fully read: ${raw.size} transactions, ${snap.data.events.length} events, ${snap.data.markets.length} markets`);
const ledger = new Ledger(snap.data);
const app = new Map(leaderboard(ledger, SYSTEM).map((r) => [r.address, r]));
const everyone = leaderboard(ledger, []);
const markets: MarketAcct[] = snap.data.markets;

/* 1. Volume per market = the on-chain counter */
console.log('\n1. Volume: events vs each market account’s volume counter');
let chainTotal = 0n;
for (const m of markets) {
  let fromEvents = 0n;
  for (const e of snap.data.events) {
    if (e.market !== m.id) continue;
    if (e.kind === 'buy') fromEvents += e.usdc ?? 0n;
    else if (e.kind === 'sell') fromEvents += (e.usdc ?? 0n) + (e.fee ?? 0n);
  }
  chainTotal += m.volume;
  if (m.volume || fromEvents) check(fromEvents === m.volume, `#${m.id}: ${usd(toUsdc(fromEvents))} from events = ${usd(toUsdc(m.volume))} on chain`);
}
const boardTotal = everyone.reduce((a, r) => a + r.volume, 0);
check(Math.abs(boardTotal - toUsdc(chainTotal)) < 1e-6, `leaderboard volume over every wallet ${usd(boardTotal)} = on-chain total ${usd(toUsdc(chainTotal))}`);

/* 2. Shares replayed from events = real token balances */
console.log('\n2. Shares: replayed from events vs token accounts');
const holders = everyone.map((r) => r.address);
const keys: PublicKey[] = [];
for (const w of holders) for (const m of markets) {
  const mk = client.market(m.id);
  keys.push(ata(client.yesMint(mk), new PublicKey(w)), ata(client.noMint(mk), new PublicKey(w)));
}
const infos: ({ data: Buffer } | null)[] = [];
for (let i = 0; i < keys.length; i += 100) infos.push(...(await conn.getMultipleAccountsInfo(keys.slice(i, i + 100), 'confirmed')));
const amount = (i: { data: Buffer } | null) => (i ? i.data.readBigUInt64LE(64) : 0n);
const real = new Map<string, { yes: bigint; no: bigint }>();
let k = 0;
let shareMismatches = 0;
for (const w of holders) for (const m of markets) {
  const r = { yes: amount(infos[k++]), no: amount(infos[k++]) };
  real.set(`${m.id}:${w}`, r);
  const replayed = ledger.shares(m.id, w);
  if (replayed.yes !== r.yes || replayed.no !== r.no) {
    shareMismatches++;
    console.log(`    ${short(w)} #${m.id}: replayed ${replayed.yes}/${replayed.no}, chain ${r.yes}/${r.no}`);
  }
}
check(shareMismatches === 0, `${holders.length} wallets × ${markets.length} markets: replayed Yes/No shares equal the token accounts`);

/* 3. Profit / loss = USDC that actually moved + real holdings at today's price */
console.log('\n3. Profit / loss: app vs USDC balance changes in trading transactions + token balances');
const flow = new Map<string, bigint>();
let mixed = 0;
for (const tx of raw.values()) {
  if (tx.meta?.err) continue;
  const msg = tx.transaction.message;
  const accountKeys: PublicKey[] = msg.staticAccountKeys;
  const names: string[] = [];
  for (const ix of msg.compiledInstructions) {
    if (!accountKeys[ix.programIdIndex]?.equals(client.programId)) continue;
    const d = client.program.coder.instruction.decode(Buffer.from(ix.data));
    if (d) names.push(d.name.replace(/_/g, '').toLowerCase());
  }
  if (!names.length || !names.some((n) => TRADING.has(n))) continue;
  if (!names.every((n) => TRADING.has(n))) {
    mixed++;
    continue;
  }
  const pre = new Map<number, any>((tx.meta.preTokenBalances ?? []).map((b: any) => [b.accountIndex, b]));
  for (const post of tx.meta.postTokenBalances ?? []) {
    if (post.mint !== D.usdcMint || !post.owner) continue;
    const before = BigInt(pre.get(post.accountIndex)?.uiTokenAmount.amount ?? '0');
    const delta = BigInt(post.uiTokenAmount.amount) - before;
    flow.set(post.owner, (flow.get(post.owner) ?? 0n) + delta);
  }
}
check(mixed === 0, 'no transaction mixes trading with other Lantern instructions (so its USDC change is all trading)');
let pnlChecked = 0;
for (const [w, row] of app) {
  if (row.trades === 0 && Math.abs(row.pnl) < 1e-9 && !flow.has(w)) continue;
  let open = 0;
  for (const m of markets) {
    const r = real.get(`${m.id}:${w}`)!;
    open += toUsdc(r.yes) * shareValue(m, 'yes') + toUsdc(r.no) * shareValue(m, 'no');
  }
  const independent = toUsdc(flow.get(w) ?? 0n) + open;
  pnlChecked++;
  check(Math.abs(independent - row.pnl) < 1e-6, `${short(w)}: app ${usd(row.pnl)} = chain ${usd(independent)}  (volume ${usd(row.volume)}, ${row.trades} trades)`);
}

console.log(failures ? `\n${failures} check(s) failed.` : `\nAll checks passed: volume for ${markets.length} markets, shares for ${holders.length} wallets, P/L for ${pnlChecked} wallets.`);
process.exit(failures ? 1 : 0);
