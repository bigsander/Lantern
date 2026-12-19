/**
 * One program transaction as the rebate keeper (keeper/rebate.mjs) reads and caches it. Its own
 * module so tests can run it against a stub RPC (rebate.mjs runs as soon as it's imported).
 *
 * Reads up to version MAX_TX_VERSION (src/protocol/txVersion.js, shared with the app), so version 1
 * transactions count: a trade the keeper can't read is a rebate it doesn't pay.
 */
import { MAX_TX_VERSION, isUnsupportedVersion } from '../src/protocol/txVersion.js';

/**
 * `{ err, logs, treasuryDelta }`: whether the transaction failed, its log lines (the program's events)
 * and the treasury token account's USDC change in raw units, as a string (for the fee cross-check).
 * `{ unreadable: true }` when the RPC refuses it as newer than MAX_TX_VERSION (asking again won't help).
 * Throws when the RPC doesn't have it yet or fails, for the caller to retry.
 */
export async function readProgramTx(conn, signature, treasury) {
  let tx;
  try {
    tx = await conn.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: MAX_TX_VERSION });
  } catch (e) {
    if (isUnsupportedVersion(e)) return { unreadable: true };
    throw e;
  }
  if (!tx) throw new Error('not found yet');
  const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses }).keySegments().flat().map((k) => k.toBase58());
  const idx = keys.indexOf(treasury);
  const amountAt = (list) => BigInt(list?.find((b) => b.accountIndex === idx)?.uiTokenAmount.amount ?? '0');
  const delta = idx < 0 ? 0n : amountAt(tx.meta?.postTokenBalances) - amountAt(tx.meta?.preTokenBalances);
  return { err: !!tx.meta?.err, logs: tx.meta?.logMessages ?? [], treasuryDelta: delta.toString() };
}
