// Fixtures for the admin panel tests: parsed transactions shaped like getParsedTransaction's result.
import type { HistoryEntry, HistoryTx } from '../../src/lib/presaleReport.ts';
import type { PresaleRules } from '../../src/lib/presale.ts';

export const SOL = 1_000_000_000n;
export const VAULT = '33YZP94x5pmKTTqSUgrJDVp2QnXsnUsaP1rDGaLF9Rpe';
export const MULTISIG = 'DwLQuxzsXXo79T64EL8VDvvwq7jZLmPCwFazEPEYaD17';
export const CS63 = 'CS63BkfZLqbn9VYiVdQJsLGcEgj1fMxrdc4QJ6qdxWMv';
export const A = 'AAAA1111111111111111111111111111111111111111';
export const B = 'BBBB1111111111111111111111111111111111111111';
export const C = 'CCCC1111111111111111111111111111111111111111';
export const T0 = Date.parse('2027-01-01T00:00:00Z') / 1000;

/** min 0.1, max 0.5 per wallet, hard cap 1 SOL, no start, end one day after T0. */
export const RULES: PresaleRules = {
  startMs: NaN, endMs: (T0 + 86_400) * 1000, minLamports: SOL / 10n, maxLamports: SOL / 2n, hardCapLamports: SOL,
};

export const sys = (source: string, destination: string, lamports: bigint) =>
  ({ program: 'system', parsed: { type: 'transfer', info: { source, destination, lamports: Number(lamports) } } });

let slot = 1000;
/**
 * A transaction `from` paying `to` (System transfers), with balances consistent with it: the payer
 * (account 0) pays a 5000-lamport fee. `vaultBalance` is the vault's balance before the transaction.
 */
export function transferTx(from: string, to: string, lamports: bigint, vaultBalance: bigint, at = T0 + 60): HistoryTx {
  const keys = [from, to];
  const pre = [10n * SOL, from === VAULT ? vaultBalance : to === VAULT ? vaultBalance : 0n];
  const post = [pre[0] - lamports - 5000n, pre[1] + lamports];
  if (from === VAULT) {
    // The vault sends: a member's wallet pays the fee as account 0.
    keys.splice(0, 2, A, VAULT, to);
    return parsedTx([sys(VAULT, to, lamports)], keys, [SOL, vaultBalance, 0n], [SOL - 5000n, vaultBalance - lamports, lamports], at);
  }
  return parsedTx([sys(from, to, lamports)], keys, pre, post, at);
}

export function parsedTx(instructions: object[], keys: string[], pre: bigint[], post: bigint[], at = T0 + 60, err: unknown = null): HistoryTx {
  return {
    slot: slot++, blockTime: at,
    meta: { err, fee: 5000, innerInstructions: [], preBalances: pre.map(Number), postBalances: post.map(Number) },
    transaction: { message: { instructions: instructions as never, accountKeys: keys.map((pubkey) => ({ pubkey })) } },
  } as HistoryTx;
}

/** History entries, oldest first, from transactions (null = unreadable, 'failed' = a failed transaction). */
export function history(txs: (HistoryTx | null | 'failed')[]): HistoryEntry[] {
  return txs.map((tx, i) => ({
    signature: `sig${String(i).padStart(3, '0')}`,
    slot: tx && tx !== 'failed' ? tx.slot : slot++,
    err: tx === 'failed' ? { InstructionError: [0, 'Custom'] } : null,
    tx: tx === 'failed' ? null : tx,
  }));
}
