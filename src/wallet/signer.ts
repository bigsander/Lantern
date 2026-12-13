import type { ChainSigner } from '../protocol/devnet/lantern';

/**
 * The signer devnet transactions go through: the connected wallet, or the burner wallet in preview
 * tools. Set by the wallet layer, read by src/protocol/chain.ts. (Type-only import: no web3.js here.)
 */
let current: ChainSigner | null = null;

export function setSigner(s: ChainSigner | null) {
  current = s;
}

export function getSigner(): ChainSigner | null {
  return current;
}
