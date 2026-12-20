/**
 * Where a market's data comes from, so a demo market can never pass for a real one:
 * - live: on Solana mainnet, real USDC;
 * - devnet: on Solana devnet (the test network), test USDC with no value;
 * - demo: a sample market (config: INCLUDE_SEED_MARKETS_ON_MAINNET), simulated, not on Solana;
 * - preview: the in-browser preview ledger (dev builds only), simulated throughout.
 * No imports beyond types, so tests use it directly.
 */
export type Network = 'mainnet' | 'devnet' | 'preview';
export type MarketSource = 'live' | 'devnet' | 'demo' | 'preview';

export function marketSource(m: { sample?: boolean }, network: Network): MarketSource {
  if (m.sample) return 'demo';
  return network === 'mainnet' ? 'live' : network === 'devnet' ? 'devnet' : 'preview';
}

export const SOURCE_LABEL: Record<MarketSource, string> = { live: 'Live', devnet: 'Devnet', demo: 'Demo', preview: 'Preview' };
export const SOURCE_TITLE: Record<MarketSource, string> = {
  live: 'On Solana mainnet, in real USDC',
  devnet: 'On Solana devnet, the test network: test USDC with no value',
  demo: 'Demo market: simulated data to show how Lantern works. Not on Solana, no real money, never counted in any figure',
  preview: 'Preview build: simulated data',
};

/** The markets one view shows: on-chain ones or demo ones, never mixed. */
export function marketsForView<T extends { sample?: boolean }>(all: T[], view: 'live' | 'demo'): T[] {
  return all.filter((m) => (view === 'demo' ? !!m.sample : !m.sample));
}
