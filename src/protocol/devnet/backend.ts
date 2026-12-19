/**
 * Chain backend (mainnet or devnet), loaded on demand (it carries web3.js and Anchor): the Lantern
 * client bound to the app's deployment, the event cache kept in localStorage between visits, the
 * instruction calls the UI makes, and the burner wallet for devnet preview tools.
 */
import './polyfill';
import { Keypair, PublicKey } from '@solana/web3.js';
import idl from '../../../idl/lantern.json';
import { DEPLOYMENT, NETWORK, RPC_ENDPOINT } from '../../config';
import type { Outcome, Side } from '../math';
import { LanternClient, emptyCache, type ChainSigner, type EventCache, type RawEvent, type Snapshot } from './lantern';
import { connect } from './rpc';

const client = new LanternClient(connect(RPC_ENDPOINT), idl, DEPLOYMENT);

/* ── Snapshot, with the event cache persisted per network and program ── */

// Mainnet and devnet share the program address, so the network is part of the key. Each version
// reads history once more from the chain and drops the older entries:
// v2: events carry their transaction signature (explorer links).
// v3: history reads version 1 transactions, which v2 passed over (a v2 cache may lack their events),
//     and lists any it still can't read (`unreadable`).
const CACHE_KEY = `lantern-${NETWORK}-cache-v3:${DEPLOYMENT.programId}`;
try {
  for (const old of ['v1', 'v2']) localStorage.removeItem(`lantern-${NETWORK}-cache-${old}:${DEPLOYMENT.programId}`);
} catch {
  // No storage: nothing to clean up.
}
const replacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? { $n: v.toString() } : v);
const reviver = (_k: string, v: any) => (v && typeof v === 'object' && typeof v.$n === 'string' && Object.keys(v).length === 1 ? BigInt(v.$n) : v);

function loadCache(): EventCache {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) return JSON.parse(raw, reviver);
  } catch {
    // Unreadable: start over from the chain.
  }
  return emptyCache();
}

let cache = loadCache();

/** `events: false`: accounts and balances only, with the history already cached (a fast first paint). */
export async function readSnapshot(wallet: string | null, events = true): Promise<Snapshot> {
  const s = await client.snapshot({ wallet: wallet ? new PublicKey(wallet) : null, cache, events });
  // Only history reads move the cache forward (a quick read finishing late must not roll it back).
  if (!events) return s;
  cache = s.cache;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache, replacer));
  } catch {
    // Storage full or blocked: the next visit reads history from the chain again.
  }
  return s;
}

/* ── Instructions ── */

const big = (v: { toString(): string }) => BigInt(v.toString());
const ev = (events: RawEvent[], name: string) => events.find((e) => e.name === name)?.data;

/** Each call signs with `signer`, waits for confirmation and returns what the program reported. */
export const ops = {
  /** Devnet only: test USDC from the faucet program. */
  async faucet(signer: ChainSigner, amount: bigint) {
    const r = await client.send(client.faucetIxs(signer.publicKey, amount), signer);
    return { amount, signature: r.signature };
  },

  async propose(signer: ChainSigner, a: {
    question: string; rules: string; source: string; category: string; resolver: string;
    fundingDeadline: number; closeTs: number; target: bigint; yesPriceBps: bigint; seed: bigint;
  }) {
    const id = await client.nextMarketId();
    const ixs = await client.proposeIxs(signer.publicKey, { ...a, id, resolver: new PublicKey(a.resolver), yesPriceBps: Number(a.yesPriceBps) });
    const r = await client.send(ixs, signer);
    const marketId = Number(ev(r.events, 'MarketProposed')?.id ?? id);
    // We just sent these rules (their hash is on the market), so show them before history catches up.
    cache.rules[marketId] = a.rules;
    return { id: marketId, signature: r.signature };
  },

  async fund(signer: ChainSigner, id: number, amount: bigint, minLpOut: bigint) {
    const r = await client.send([await client.fundIx(id, signer.publicKey, amount, minLpOut)], signer);
    const f = ev(r.events, 'Funded');
    return { cost: big(f.cost), shares: big(f.shares), graduated: !!ev(r.events, 'Graduated'), signature: r.signature };
  },

  async cancelUnfunded(signer: ChainSigner, id: number) {
    const r = await client.send([await client.cancelUnfundedIx(id)], signer);
    return { signature: r.signature };
  },

  async refund(signer: ChainSigner, id: number) {
    const r = await client.send([await client.refundIx(id, signer.publicKey)], signer);
    return { amount: big(ev(r.events, 'Refunded').amount), signature: r.signature };
  },

  async buy(signer: ChainSigner, id: number, side: Side, amountIn: bigint, minSharesOut: bigint) {
    const r = await client.send([await client.buyIx(id, signer.publicKey, side, amountIn, minSharesOut)], signer);
    const t = ev(r.events, 'Traded');
    return { shares: big(t.shares), fee: big(t.fee), signature: r.signature };
  },

  async sell(signer: ChainSigner, id: number, side: Side, sharesIn: bigint, minAmountOut: bigint) {
    const r = await client.send([await client.sellIx(id, signer.publicKey, side, sharesIn, minAmountOut)], signer);
    const t = ev(r.events, 'Traded');
    return { amountOut: big(t.usdc), fee: big(t.fee), signature: r.signature };
  },

  async mintPair(signer: ChainSigner, id: number, amount: bigint) {
    const r = await client.send([await client.mintPairIx(id, signer.publicKey, amount)], signer);
    return { signature: r.signature };
  },

  async mergePair(signer: ChainSigner, id: number, amount: bigint) {
    const r = await client.send([await client.mergePairIx(id, signer.publicKey, amount)], signer);
    return { signature: r.signature };
  },

  async proposeResolution(signer: ChainSigner, id: number, outcome: Outcome) {
    const r = await client.send([await client.proposeResolutionIx(id, signer.publicKey, outcome)], signer);
    return { signature: r.signature };
  },

  async challenge(signer: ChainSigner, id: number) {
    const r = await client.send([await client.challengeIx(id, signer.publicKey)], signer);
    return { signature: r.signature };
  },

  async finalize(signer: ChainSigner, id: number) {
    const r = await client.send([await client.finalizeIx(id)], signer);
    return { outcome: Object.keys(ev(r.events, 'Settled').outcome)[0] as Outcome, signature: r.signature };
  },

  async redeem(signer: ChainSigner, id: number) {
    const r = await client.send(await client.redeemIxs(id, signer.publicKey), signer);
    return { amount: big(ev(r.events, 'Redeemed').amount), signature: r.signature };
  },

  async claimLp(signer: ChainSigner, id: number) {
    const r = await client.send([await client.claimLpIx(id, signer.publicKey)], signer);
    return { amount: big(ev(r.events, 'LpClaimed').amount), signature: r.signature };
  },

  async claimBond(signer: ChainSigner, id: number) {
    const r = await client.send([await client.claimBondIx(id, signer.publicKey)], signer);
    return { amount: big(ev(r.events, 'BondClaimed').amount), signature: r.signature };
  },
};

/* ── Burner wallet (preview tools on devnet only) ── */

const BURNER_KEY = 'lantern-devnet-burner';

/**
 * A throwaway devnet keypair kept in this browser's localStorage, for trying devnet without a wallet
 * extension. Only offered with preview tools on a devnet build (BURNER_WALLET); never on mainnet.
 */
export function burner(): { address: string; signer: ChainSigner } {
  if (NETWORK !== 'devnet') throw new Error('The burner wallet is devnet only.');
  let kp: Keypair | null = null;
  try {
    const raw = localStorage.getItem(BURNER_KEY);
    if (raw) kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  } catch {
    kp = null;
  }
  if (!kp) {
    kp = Keypair.generate();
    try {
      localStorage.setItem(BURNER_KEY, JSON.stringify(Array.from(kp.secretKey)));
    } catch {
      // Not saved: this burner lasts for this visit only.
    }
  }
  const key = kp;
  return {
    address: key.publicKey.toBase58(),
    signer: {
      publicKey: key.publicKey,
      signTransaction: async (tx) => {
        tx.partialSign(key);
        return tx;
      },
    },
  };
}
