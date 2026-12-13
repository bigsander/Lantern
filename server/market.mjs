/**
 * Reads one Lantern market from the chain for share pages and cards. Server side, plain Node ESM
 * (runs in Vercel Functions, the Vite dev/preview server, or any Node 18+ host). No wallet needed.
 */
import fs from 'node:fs';
import * as anchor from '@coral-xyz/anchor';
import { Connection, PublicKey } from '@solana/web3.js';

const read = (rel) => JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
const IDL = read('../idl/lantern.json');
export const DEPLOYMENT = read('../deployments/devnet.json');
const RPC = process.env.LANTERN_RPC || process.env.VITE_RPC_URL || DEPLOYMENT.rpc;
const programId = new PublicKey(DEPLOYMENT.programId);
const coder = new anchor.BorshAccountsCoder(IDL);
const connection = new Connection(RPC, 'confirmed');

/** Same as src/protocol/ledger.ts `slugify`; the app's market URLs are `${slugify(question)}-${id}`. */
export const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);

/** "12", "will-sol-trade-above-300-12" (any market URL slug) → 12. */
export function parseMarketId(s) {
  const m = /(?:^|-)(\d{1,12})$/.exec(String(s ?? '').trim());
  return m ? Number(m[1]) : null;
}

function marketAddress(id) {
  const seed = Buffer.alloc(8);
  seed.writeBigUInt64LE(BigInt(id));
  return PublicKey.findProgramAddressSync([Buffer.from('market'), seed], programId)[0];
}

const USDC = (v) => Number(BigInt(v.toString())) / 1e6;
/** Enum variants decode as { Settled: {} } (IDL names): → "settled". */
const variant = (e) => Object.keys(e)[0].toLowerCase();
const CATEGORIES = ['Crypto', 'Solana', 'Sports', 'Culture', 'Tech', 'Lantern'];

/** The market as a share card needs it, or null if there's no market with this id. Cached for 30 s. */
const cache = new Map();
export async function getMarketView(id) {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < 30_000) return hit.value;
  const info = await connection.getAccountInfo(marketAddress(id), 'confirmed');
  const value = info ? toView(coder.decode('Market', info.data)) : null;
  cache.set(id, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}

/** `a` is the raw decoded account: field names as in the IDL (snake_case). */
function toView(a) {
  const id = Number(a.id.toString());
  const state = variant(a.state);
  const now = Date.now() / 1000;
  const closeTs = Number(a.close_ts.toString());
  const yes = USDC(a.yes_reserve);
  const no = USDC(a.no_reserve);
  const target = USDC(a.target);
  const raised = USDC(a.raised);
  // Price of Yes = the pool's No reserve share (same as src/protocol/indexer.ts yesPrice); before
  // graduation, the starting price the proposer set.
  const yesPrice = yes + no > 0 ? no / (yes + no) : Number(a.yes_price_bps) / 10_000;
  const uri = String(a.rules_uri ?? '');
  const category = uri.startsWith('lantern:') && CATEGORIES.includes(uri.slice(8).split('|')[0]) ? uri.slice(8).split('|')[0] : 'Lantern';
  const stage = state === 'funding' ? 'funding'
    : state === 'trading' ? (now < closeTs ? 'trading' : 'closed')
    : state === 'resolving' || state === 'disputed' ? 'resolving'
    : state === 'settled' ? 'resolved'
    : 'cancelled';
  return {
    id,
    slug: `${slugify(a.question)}-${id}`,
    question: a.question,
    category,
    stage,
    yesPrice,
    outcome: state === 'settled' ? variant(a.outcome) : null,
    volume: USDC(a.volume),
    raised,
    target,
    closeTs,
    fundingDeadline: Number(a.funding_deadline.toString()),
  };
}
