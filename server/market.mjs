/**
 * Reads one Lantern market from the chain for share pages and cards. Server side, plain Node ESM
 * (runs in Vercel Functions, the Vite dev/preview server, or any Node 18+ host). No wallet needed.
 */
import fs from 'node:fs';

const read = (rel) => JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
/** A setting as pasted into a host's dashboard: trimmed, without wrapping quotes. */
const setting = (name) => (process.env[name] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');
const isHttpUrl = (u) => {
  try {
    return /^https?:$/.test(new URL(u).protocol);
  } catch {
    return false;
  }
};

/*
 * Everything here is set up on first use, not at import: a bad setting or a library that won't load
 * then becomes an error response with the reason in the function's logs, instead of a function that
 * can't start at all (Vercel's FUNCTION_INVOCATION_FAILED).
 */

/**
 * The network the app was built for, chosen the same way as vite.config.ts: LANTERN_NETWORK or
 * VITE_NETWORK, else mainnet once deployments/mainnet.json is filled in, devnet until then (the
 * preview ledger has no chain, so it reads devnet). Its RPC, server-side first: LANTERN_MAINNET_RPC /
 * LANTERN_DEVNET_RPC, then the app's VITE_MAINNET_RPC_URL / VITE_DEVNET_RPC_URL, then the app build's
 * own choice (LANTERN_APP_RPC, set by vite.config.ts in dev and preview), then the generic LANTERN_RPC,
 * RPC_URL or VITE_RPC_URL (skipped if it looks like the other network's), then the public endpoint,
 * which rate-limits. A value that isn't an http(s) URL is skipped with a warning.
 */
let resolved = null;
function resolve() {
  if (resolved) return resolved;
  const mainnet = read('../deployments/mainnet.json');
  const mainnetReady = ['programId', 'config', 'usdcMint', 'treasury', 'arbitrator'].every((k) => mainnet[k]);
  const chosen = setting('LANTERN_NETWORK') || setting('VITE_NETWORK');
  const network = chosen === 'mainnet' || (!chosen && mainnetReady) ? 'mainnet' : 'devnet';
  const deployment = network === 'mainnet' ? mainnet : read('../deployments/devnet.json');
  const other = network === 'mainnet' ? /devnet|testnet/i : /mainnet/i;
  // HELIUS_RPC_URL: a server-side mainnet RPC (the Telegram alerts set it); it never reaches the browser.
  const specific = network === 'mainnet' ? ['LANTERN_MAINNET_RPC', 'HELIUS_RPC_URL', 'VITE_MAINNET_RPC_URL'] : ['LANTERN_DEVNET_RPC', 'VITE_DEVNET_RPC_URL'];
  const generic = ['LANTERN_RPC', 'RPC_URL', 'VITE_RPC_URL'];
  const names = [...specific, 'LANTERN_APP_RPC', ...generic].filter((n) => setting(n));
  const invalid = names.filter((n) => !isHttpUrl(setting(n)));
  if (invalid.length) console.warn(`[lantern] ignoring ${invalid.join(', ')}: not an http(s) URL`);
  const pick = names.find((n) => isHttpUrl(setting(n)) && !(generic.includes(n) && other.test(setting(n))));
  resolved = { network, deployment, rpc: pick ? setting(pick) : deployment.rpc };
  return resolved;
}

/** 'mainnet' or 'devnet': the network share pages and cards describe. */
export const network = () => resolve().network;

/**
 * Program id, account decoder, RPC connection and the transaction version cap shared with the app
 * (src/protocol/txVersion.js); the Solana libraries load on the first market read.
 */
let client = null;
async function chain() {
  if (client) return client;
  const { deployment, rpc } = resolve();
  const [anchor, web3, txVersion] = await Promise.all([
    import('@coral-xyz/anchor'), import('@solana/web3.js'), import('../src/protocol/txVersion.js'),
  ]);
  client = {
    PublicKey: web3.PublicKey,
    programId: new web3.PublicKey(deployment.programId),
    coder: new anchor.BorshAccountsCoder(read('../idl/lantern.json')),
    connection: new web3.Connection(rpc, 'confirmed'),
    txVersion,
  };
  return client;
}

/** Same as src/protocol/ledger.ts `slugify`; the app's market URLs are `${slugify(question)}-${id}`. */
export const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);

/** "12", "will-sol-trade-above-300-12" (any market URL slug) → 12. */
export function parseMarketId(s) {
  const m = /(?:^|-)(\d{1,12})$/.exec(String(s ?? '').trim());
  return m ? Number(m[1]) : null;
}

function marketAddress(c, id) {
  const seed = Buffer.alloc(8);
  seed.writeBigUInt64LE(BigInt(id));
  return c.PublicKey.findProgramAddressSync([Buffer.from('market'), seed], c.programId)[0];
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
  const c = await chain();
  const info = await c.connection.getAccountInfo(marketAddress(c, id), 'confirmed');
  const value = info ? toView(c.coder.decode('Market', info.data)) : null;
  cache.set(id, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}

/**
 * Every market's link and stage, for the sitemap: the Config account's market count, then the market
 * accounts at their addresses in batches of 100. Cached for 10 minutes.
 */
let listed = null;
export async function listMarkets() {
  if (listed && Date.now() - listed.at < 600_000) return listed.value;
  const c = await chain();
  const { deployment } = resolve();
  const cfg = await c.connection.getAccountInfo(new c.PublicKey(deployment.config), 'confirmed');
  if (!cfg) throw new Error('The Lantern Config account was not found.');
  const count = Number(c.coder.decode('Config', cfg.data).market_count.toString());
  const value = [];
  for (let start = 0; start < count; start += 100) {
    const ids = Array.from({ length: Math.min(100, count - start) }, (_, i) => start + i);
    const infos = await c.connection.getMultipleAccountsInfo(ids.map((id) => marketAddress(c, id)), 'confirmed');
    infos.forEach((info) => {
      if (!info) return;
      const m = toView(c.coder.decode('Market', info.data));
      value.push({ slug: m.slug, stage: m.stage });
    });
  }
  listed = { at: Date.now(), value };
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
  // Same encoding as src/protocol/devnet/lantern.ts decodeRulesUri: "lantern:<category>|<source>".
  const source = uri.startsWith('lantern:') ? uri.slice(8).split('|').slice(1).join('|') : uri;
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
    source,
    stage,
    yesPrice,
    outcome: state === 'settled' ? variant(a.outcome) : null,
    volume: USDC(a.volume),
    raised,
    target,
    closeTs,
    fundingDeadline: Number(a.funding_deadline.toString()),
    // Funding curve inputs (vault shares sold, shares at the target) and the opening Yes price.
    lpSupply: USDC(a.lp_supply),
    supplyAtTarget: USDC(a.supply_at_target),
    yesPriceBps: Number(a.yes_price_bps.toString()),
  };
}

/** One market by account address, read now (no cache), or null if there's no market there. */
export async function getMarketAt(address) {
  const c = await chain();
  const info = await c.connection.getAccountInfo(new c.PublicKey(address), 'confirmed');
  return info ? toView(c.coder.decode('Market', info.data)) : null;
}

/** An account's SOL balance in lamports (bigint), read now. */
export async function getLamports(address) {
  const c = await chain();
  return BigInt(await c.connection.getBalance(new c.PublicKey(address), 'confirmed'));
}

/** The program's id as a base58 string (for matching transactions). */
export const programIdString = () => resolve().deployment.programId;

/** A transaction newer than the version this server reads (MAX_TX_VERSION): its events can't be read here. */
export class UnreadableTransactionError extends Error {
  constructor(signature, maxVersion) {
    super(`transaction ${signature} is newer than version ${maxVersion}, which this server reads; its events can't be read`);
    this.name = 'UnreadableTransactionError';
    this.signature = signature;
  }
}

/**
 * The Lantern events a confirmed transaction emitted, from its logs (one getTransaction call, up to
 * version MAX_TX_VERSION, so version 1 is read too): [{ name: 'Funded', data: {...} }, ...] with the
 * IDL's field names; null if the RPC doesn't have it yet. Throws UnreadableTransactionError when the
 * RPC refuses it as a newer version (asking again won't help).
 */
export async function programEvents(signature) {
  const c = await chain();
  const { MAX_TX_VERSION, isUnsupportedVersion } = c.txVersion;
  let tx;
  try {
    tx = await c.connection.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: MAX_TX_VERSION });
  } catch (e) {
    if (isUnsupportedVersion(e)) throw new UnreadableTransactionError(signature, MAX_TX_VERSION);
    throw e;
  }
  if (!tx) return null;
  if (tx.meta?.err) return [];
  const anchor = await import('@coral-xyz/anchor');
  const parser = new anchor.EventParser(c.programId, new anchor.BorshCoder(read('../idl/lantern.json')));
  return [...parser.parseLogs(tx.meta?.logMessages ?? [])].map((e) => ({ name: e.name.charAt(0).toUpperCase() + e.name.slice(1), data: e.data }));
}
