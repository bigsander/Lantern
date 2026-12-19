import { useSyncExternalStore } from 'react';

/**
 * Whether a transaction is in flight anywhere in the app (set by useTx in lib/tx.ts), so the header's
 * wallet button can show it. Display only: it doesn't take part in building, signing or sending.
 */
let pending = 0;
let label: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function txStarted(what?: string) {
  pending++;
  label = what ?? null;
  emit();
}

export function txEnded() {
  pending = Math.max(0, pending - 1);
  if (!pending) label = null;
  emit();
}

/** What the transaction in flight is for ("Buy Yes"…), for wallets that finish it on another page. */
export const currentTxLabel = () => label;

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useTxPending = () => useSyncExternalStore(subscribe, () => pending > 0);
