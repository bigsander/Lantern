/**
 * The instructions the UI runs, one async call each, on whichever network the app is on:
 * - preview ledger: the instruction runs in the browser (atomic; any failed check throws);
 * - mainnet or devnet: a real transaction signed by the connected wallet, then the chain is read again so the
 *   UI shows the result. The web3 code loads on first use.
 * Results have the same shape on both, taken from the program’s events on-chain.
 */
import { ON_CHAIN } from '../config';
import { getSigner } from '../wallet/signer';
import { slugify } from './ledger';
import type { Outcome, Side } from './math';
import { getLedger, refreshNow } from './store';

const backend = () => import('./devnet/backend');
type Backend = Awaited<ReturnType<typeof backend>>;

let lastSignature: string | null = null;

/** The signature of the last on-chain transaction, once (for the "View on explorer" link). */
export function takeSignature(): string | null {
  const s = lastSignature;
  lastSignature = null;
  return s;
}

function signerFor(who: string) {
  const s = getSigner();
  if (!s) throw Object.assign(new Error('Your wallet isn’t connected.'), { name: 'WalletNotConnectedError' });
  if (s.publicKey.toBase58() !== who) throw Object.assign(new Error('The connected wallet changed.'), { name: 'WalletDisconnectedError' });
  return s;
}

/**
 * Sample markets (config: INCLUDE_SEED_MARKETS_ON_MAINNET) carry negative numbers and have no account.
 * Their buttons are disabled; this is the backstop, before the wallet is even asked.
 */
function checkMarket(id: number) {
  if (!Number.isSafeInteger(id) || id < 0)
    throw Object.assign(new Error('This is a sample market. It isn’t on-chain, so it can’t be funded, traded or settled.'), { name: 'SampleMarketError' });
}

/** Runs one on-chain instruction as `who` (on market `id`, if any), then re-reads accounts and balances before returning. */
async function onChain<T extends { signature: string }>(who: string, f: (b: Backend, s: ReturnType<typeof signerFor>) => Promise<T>, id?: number): Promise<T> {
  if (id !== undefined) checkMarket(id);
  const s = signerFor(who);
  const r = await f(await backend(), s);
  lastSignature = r.signature;
  await refreshNow().catch(() => {
    // The transaction landed; the next poll will show it if this read failed.
  });
  return r;
}

export interface ProposeInput {
  question: string;
  rules: string;
  source: string;
  category: string;
  resolver: string;
  fundingDeadline: number;
  closeTs: number;
  target: bigint;
  yesPriceBps: bigint;
  /** USDC the proposer funds in the same transaction (0 for none). */
  seed: bigint;
}

export const chain = {
  /** propose_market (+ fund for the seed) in one transaction: both land or neither does. */
  async propose(who: string, a: ProposeInput): Promise<{ id: number; slug: string }> {
    const question = a.question.trim();
    if (ON_CHAIN) {
      const r = await onChain(who, (b, s) => b.ops.propose(s, { ...a, question, rules: a.rules.trim(), source: a.source.trim() }));
      return { id: r.id, slug: `${slugify(question)}-${r.id}` };
    }
    const l = getLedger();
    return l.transaction(() => {
      const r = l.proposeMarket(who, {
        question, rules: a.rules, source: a.source, category: a.category, resolver: a.resolver,
        fundingDeadline: a.fundingDeadline, closeTs: a.closeTs, target: a.target, yesPriceBps: a.yesPriceBps,
      });
      if (a.seed > 0n) l.fund(r.id, who, a.seed, 0n);
      return { id: r.id, slug: r.slug };
    });
  },

  async fund(id: number, who: string, amount: bigint, minLpOut: bigint) {
    if (ON_CHAIN) return onChain(who, (b, s) => b.ops.fund(s, id, amount, minLpOut), id);
    return getLedger().fund(id, who, amount, minLpOut);
  },

  async cancelUnfunded(id: number, who: string) {
    if (ON_CHAIN) return void (await onChain(who, (b, s) => b.ops.cancelUnfunded(s, id), id));
    getLedger().cancelUnfunded(id, who);
  },

  async refund(id: number, who: string) {
    if (ON_CHAIN) return onChain(who, (b, s) => b.ops.refund(s, id), id);
    return getLedger().refund(id, who);
  },

  async buy(id: number, who: string, side: Side, amountIn: bigint, minSharesOut: bigint) {
    if (ON_CHAIN) return onChain(who, (b, s) => b.ops.buy(s, id, side, amountIn, minSharesOut), id);
    return getLedger().buy(id, who, side, amountIn, minSharesOut);
  },

  async sell(id: number, who: string, side: Side, sharesIn: bigint, minAmountOut: bigint) {
    if (ON_CHAIN) return onChain(who, (b, s) => b.ops.sell(s, id, side, sharesIn, minAmountOut), id);
    return getLedger().sell(id, who, side, sharesIn, minAmountOut);
  },

  async mintPair(id: number, who: string, amount: bigint) {
    if (ON_CHAIN) return void (await onChain(who, (b, s) => b.ops.mintPair(s, id, amount), id));
    getLedger().mintPair(id, who, amount);
  },

  async mergePair(id: number, who: string, amount: bigint) {
    if (ON_CHAIN) return void (await onChain(who, (b, s) => b.ops.mergePair(s, id, amount), id));
    getLedger().mergePair(id, who, amount);
  },

  async proposeResolution(id: number, who: string, outcome: Outcome) {
    if (ON_CHAIN) return void (await onChain(who, (b, s) => b.ops.proposeResolution(s, id, outcome), id));
    getLedger().proposeResolution(id, who, outcome);
  },

  async challenge(id: number, who: string) {
    if (ON_CHAIN) return void (await onChain(who, (b, s) => b.ops.challenge(s, id), id));
    getLedger().challenge(id, who);
  },

  async finalize(id: number, who: string): Promise<{ outcome: Outcome }> {
    if (ON_CHAIN) return onChain(who, (b, s) => b.ops.finalize(s, id), id);
    return getLedger().finalize(id, who);
  },

  async redeem(id: number, who: string) {
    if (ON_CHAIN) return onChain(who, (b, s) => b.ops.redeem(s, id), id);
    return getLedger().redeem(id, who);
  },

  async claimLp(id: number, who: string) {
    if (ON_CHAIN) return onChain(who, (b, s) => b.ops.claimLp(s, id), id);
    return getLedger().claimLp(id, who);
  },

  async claimBond(id: number, who: string) {
    if (ON_CHAIN) return onChain(who, (b, s) => b.ops.claimBond(s, id), id);
    return getLedger().claimBond(id, who);
  },

  /** Devnet only: mint test USDC to the wallet through the faucet program. */
  async faucet(who: string, amount: bigint) {
    return onChain(who, (b, s) => b.ops.faucet(s, amount));
  },
};
