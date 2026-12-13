import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConnectionProvider, WalletProvider, useConnection, useWallet } from '@solana/wallet-adapter-react';
import type { WalletError } from '@solana/wallet-adapter-base';
import { PublicKey } from '@solana/web3.js';
import { toast } from 'sonner';
import { IS_DEVNET, RPC_ENDPOINT, USDC_MINT } from '../config';
import type { ChainSigner } from '../protocol/devnet/lantern';
import { shortAddress } from '../lib/format';
import { describeWalletError } from '../lib/walletErrors';
import { WalletModal } from './WalletModal';
import type { RuntimeInfo, RuntimeProps } from './WalletContext';

/** Set when the person presses a wallet in the dialog, so we only toast for connections they started. */
let connectIntent = false;

function Bridge({ onInfo }: { onInfo: (i: RuntimeInfo) => void }) {
  const adapter = useWallet();
  const { connection } = useConnection();
  const [usdc, setUsdc] = useState<number | null>(null);
  const [balanceError, setBalanceError] = useState(false);

  // Read the wallet's USDC balance once connected. (Devnet: balances come with each chain snapshot.)
  useEffect(() => {
    const pk = adapter.publicKey;
    setBalanceError(false);
    if (!pk || IS_DEVNET) {
      setUsdc(null);
      return;
    }
    let cancelled = false;
    connection
      .getParsedTokenAccountsByOwner(pk, { mint: new PublicKey(USDC_MINT) })
      .then((res) => {
        const sum = res.value.reduce((a, acc) => a + (acc.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0), 0);
        if (!cancelled) setUsdc(sum);
      })
      .catch(() => {
        if (cancelled) return;
        setUsdc(null);
        setBalanceError(true);
        toast.error('Couldn’t read your USDC balance', {
          description: 'Solana didn’t respond, so amounts can’t be checked against your balance. Reconnect your wallet or try again in a minute.',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [adapter.publicKey, connection]);

  const status: RuntimeInfo['status'] = adapter.connected && adapter.publicKey ? 'connected' : adapter.connecting ? 'connecting' : 'disconnected';
  const address = adapter.publicKey?.toBase58() ?? null;
  const walletName = adapter.wallet?.adapter.name ?? null;

  // "Wallet connected" toast, only for connections the person started.
  const prev = useRef(status);
  useEffect(() => {
    if (prev.current !== 'connected' && status === 'connected' && connectIntent) {
      toast.success('Wallet connected', { description: `${walletName ?? 'Wallet'} · ${shortAddress(address ?? '')}` });
      connectIntent = false;
    }
    prev.current = status;
  }, [status, walletName, address]);

  // What devnet transactions sign with. Prefer signTransaction, so the app sends through its own
  // devnet RPC whatever network the wallet is set to.
  const { select, disconnect, publicKey, signTransaction, sendTransaction } = adapter;
  const signer = useMemo<ChainSigner | null>(
    () => (status === 'connected' && publicKey ? {
      publicKey,
      signTransaction: signTransaction ? (tx) => signTransaction(tx) : undefined,
      sendTransaction: (tx, c) => sendTransaction(tx, c),
    } : null),
    [status, publicKey, signTransaction, sendTransaction],
  );
  useEffect(() => {
    onInfo({
      status, address, usdc, balanceError, walletName, signer,
      connect: (name) => {
        connectIntent = true;
        select(name);
      },
      disconnect: () => {
        disconnect().catch(() => {});
        toast('Wallet disconnected', { description: 'Connect again any time with the button at the top right.' });
      },
    });
  }, [status, address, usdc, balanceError, walletName, signer, select, disconnect, onInfo]);

  return null;
}

export default function WalletRuntime({ modal, closeModal, onInfo }: RuntimeProps) {
  const onError = useCallback((e: WalletError) => {
    if (connectIntent) {
      const f = describeWalletError(e, 'connect');
      toast.error(f.title, { description: f.description });
      connectIntent = false;
    } else {
      toast.error('Couldn’t reconnect your wallet', { description: 'Your wallet didn’t reconnect automatically. Unlock it, then press Connect wallet.' });
    }
  }, []);
  // Wallet Standard wallets (Phantom, Solflare, Backpack…) register themselves, so no adapters are listed here.
  const wallets = useMemo(() => [], []);
  return (
    <ConnectionProvider endpoint={RPC_ENDPOINT}>
      <WalletProvider wallets={wallets} autoConnect onError={onError}>
        <Bridge onInfo={onInfo} />
        {modal && <WalletModal view={modal} onClose={closeModal} />}
      </WalletProvider>
    </ConnectionProvider>
  );
}
