/**
 * The network a build's on-chain market data comes from, as the chip on cards and pages says it:
 * - live: Solana mainnet, real USDC;
 * - devnet: Solana devnet (the test network), test USDC with no value;
 * - preview: the in-browser preview ledger (dev builds only), simulated throughout; it shows no chip.
 * No imports, so tests use it directly.
 */
export type Network = 'mainnet' | 'devnet' | 'preview';
export type MarketSource = 'live' | 'devnet' | 'preview';

export const marketSource = (network: Network): MarketSource => (network === 'mainnet' ? 'live' : network);

export const SOURCE_LABEL: Record<MarketSource, string> = { live: 'Live', devnet: 'Devnet', preview: 'Preview' };
export const SOURCE_TITLE: Record<MarketSource, string> = {
  live: 'On Solana mainnet, in real USDC',
  devnet: 'On Solana devnet, the test network: test USDC with no value',
  preview: 'Preview build: simulated data',
};
