import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { EXPLORER_NAME, EXPLORER_TX_URL, SIMULATED_TX } from '../config';
import { takeSignature } from '../protocol/chain';
import { LedgerError } from '../protocol/ledger';
import { commit } from '../protocol/store';
import { currentDevStates } from './devState';
import { describeProgramError } from './programErrors';
import { describeWalletError } from './walletErrors';
import { track } from './analytics';
import { txEnded, txStarted } from './txActivity';

/**
 * Preview ledger: stand-in for the wallet's approval step.
 * Dev switch: ?state=tx-rejected or ?state=tx-failed exercises the error paths (on devnet too).
 */
function walletApproval(): Promise<void> {
  const dev = currentDevStates();
  return new Promise((resolve, reject) =>
    setTimeout(() => {
      if (dev.has('tx-rejected')) reject(Object.assign(new Error('User rejected the request.'), { code: 4001 }));
      else if (dev.has('tx-failed')) reject(new Error('Failed to fetch a recent blockhash from the RPC.'));
      else resolve();
    }, SIMULATED_TX ? 900 : 0),
  );
}

interface TxOptions {
  /** What the user is doing, e.g. "Buy 25 USDC of Yes". */
  label: string;
  /** For analytics only: the kind of transaction (buy, fund, propose…) and the market's link, if any. */
  action?: string;
  market?: string;
  /**
   * Runs the instruction and returns what to tell the user, e.g. "Bought 58.9 Yes shares".
   * Preview ledger: executes in the browser with the program's rules; a failed check throws and
   * nothing changes. Devnet: signs and sends a real transaction and waits for confirmation.
   */
  exec: () => string | Promise<string>;
}

/** A devnet failure the client classified (ChainError, matched by name so web3 stays out of this bundle). */
function chainCode(e: unknown): string | null {
  const err = e as { name?: string; code?: unknown };
  return err?.name === 'ChainError' && typeof err.code === 'string' ? err.code : null;
}

/**
 * Runs one transaction with feedback in a single toast (waiting → done / failed),
 * and blocks double presses while it's in flight. Resolves to the success text, or null.
 */
export function useTx() {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const run = useCallback(async ({ label, exec, action = 'other', market }: TxOptions): Promise<string | null> => {
    if (lock.current) return null;
    lock.current = true;
    setBusy(true);
    txStarted(label);
    const props: Record<string, string> = market ? { action, market } : { action };
    track('Transaction started', props);
    const id = toast.loading('Confirm in your wallet', { description: label });
    try {
      await walletApproval();
      takeSignature();
      const text = await exec();
      commit();
      const sig = takeSignature();
      toast.success(SIMULATED_TX ? 'Simulated transaction' : 'Transaction confirmed', {
        id,
        description: SIMULATED_TX ? `${text}. Preview only: nothing was sent on-chain.` : text,
        action: sig ? { label: `View on ${EXPLORER_NAME}`, onClick: () => window.open(EXPLORER_TX_URL(sig), '_blank', 'noopener,noreferrer') } : undefined,
      });
      track('Transaction confirmed', props);
      return text;
    } catch (e) {
      const code = e instanceof LedgerError ? e.code : chainCode(e);
      const f = code ? describeProgramError(code) : describeWalletError(e, 'transaction');
      toast.error(f.title, { id, description: f.description });
      track('Transaction failed', { ...props, reason: f.title });
      return null;
    } finally {
      lock.current = false;
      setBusy(false);
      txEnded();
    }
  }, []);

  return { busy, run };
}
