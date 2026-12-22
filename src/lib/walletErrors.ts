import { CLUSTER_LABEL, IS_DEVNET } from '../config';

export interface FriendlyError {
  title: string;
  description: string;
}

/**
 * Turns wallet / RPC errors into a message that says what happened and what to do next.
 * `action` is what the user was trying to do.
 */
export function describeWalletError(e: unknown, action: 'connect' | 'transaction'): FriendlyError {
  const err = e as { name?: string; message?: string; code?: number; error?: { code?: number } } | undefined;
  const name = err?.name ?? '';
  const msg = err?.message ?? '';
  const code = err?.code ?? err?.error?.code;

  if (/cluster|genesis|wrong network/i.test(msg))
    return {
      title: 'Wrong network',
      description: IS_DEVNET
        ? `Your wallet isn’t on ${CLUSTER_LABEL}. In Phantom: Settings → Developer Settings → Testnet Mode on → Solana Devnet. Then try again.`
        : `Your wallet isn’t on ${CLUSTER_LABEL}. Switch the network in your wallet’s settings, then try again.`,
    };

  if (code === 4001 || /reject|denied|declined|cancel/i.test(msg) || (name === 'WalletSignTransactionError' && /user/i.test(msg)))
    return action === 'connect'
      ? { title: 'Connection declined', description: 'You declined the request in your wallet. Press Connect wallet again when you’re ready.' }
      : { title: 'Transaction declined', description: 'You declined it in your wallet, so nothing was sent. Press the button again to retry.' };

  if (name === 'WalletNotReadyError')
    return { title: 'Wallet not found', description: 'That wallet isn’t installed or is still loading. Install or unlock it, then press Connect wallet again.' };

  if (name === 'WalletTimeoutError' || /timed? ?out/i.test(msg))
    return { title: 'Your wallet didn’t respond', description: 'Open your wallet, make sure it’s unlocked, then try again.' };

  if (/insufficient|not enough|0x1\b|lamports/i.test(msg))
    return { title: 'Not enough funds', description: 'Your wallet doesn’t have enough USDC, or enough SOL for the network fee. Add funds or lower the amount, then try again.' };

  if (name === 'OffChainMarketError') return { title: 'Not an on-chain market', description: msg };

  if (name === 'WalletDisconnectedError' || name === 'WalletNotConnectedError')
    return { title: 'Wallet disconnected', description: 'Your wallet disconnected. Press Connect wallet, then try again.' };

  if (/fetch|network|429|503|blockhash|rpc/i.test(msg))
    return { title: 'Solana didn’t respond', description: 'The network request failed, so nothing was sent. Check your connection and try again in a minute.' };

  return action === 'connect'
    ? { title: 'Couldn’t connect your wallet', description: `${msg || 'Your wallet returned an error.'} Unlock your wallet and press Connect wallet again.` }
    : { title: 'Transaction failed', description: `${msg || 'Your wallet returned an error.'} Nothing was sent. Try again, or reconnect your wallet if it keeps happening.` };
}
