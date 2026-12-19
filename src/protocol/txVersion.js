/**
 * The newest Solana transaction version Lantern's history readers decode, and how to tell when the
 * RPC refused a transaction for being newer. Plain JavaScript, so the app (TypeScript, typed by
 * txVersion.d.ts), the share-page server and the rebate keeper (plain Node ESM) share this one copy.
 *
 * Version 1 transactions are on mainnet (the Agave CLI sends its program deploys as version 1). An
 * RPC request that allows at most version 0 gets an error for them instead of the transaction:
 * "Transaction version (1) is not supported by the requesting client" (JSON-RPC code -32015).
 * web3.js 1.99 decodes version 1 from getTransaction's JSON (a MessageV1: staticAccountKeys and
 * compiledInstructions like version 0, but no address lookup tables).
 *
 * Raise MAX_TX_VERSION only after checking web3.js decodes the new version.
 */
export const MAX_TX_VERSION = 1;

/** JSON-RPC error code for "transaction version not supported by the requesting client". */
const UNSUPPORTED_VERSION_CODE = -32015;

/** True when `e` is the RPC refusing a transaction newer than MAX_TX_VERSION: retrying can't help. */
export function isUnsupportedVersion(e) {
  if (e?.code === UNSUPPORTED_VERSION_CODE) return true;
  return /Transaction version \(\d+\) is not supported/i.test(String(e?.message ?? e ?? ''));
}
