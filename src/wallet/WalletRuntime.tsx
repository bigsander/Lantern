import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConnectionProvider, WalletProvider, useConnection, useWallet } from '@solana/wallet-adapter-react';
import type { WalletError } from '@solana/wallet-adapter-base';
import { Connection, PublicKey, type ConnectionConfig } from '@solana/web3.js';
import { toast } from 'sonner';
import { EXPLORER_NAME, EXPLORER_TX_URL, IS_DEVNET, ON_CHAIN, RPC_ENDPOINT, USDC_MINT } from '../config';
import type { ChainSigner } from '../protocol/devnet/lantern';
import { rpcFetch } from '../protocol/devnet/rpc';
import { shortAddress } from '../lib/format';
import { describeWalletError } from '../lib/walletErrors';
import { WalletModal } from './WalletModal';
import type { RuntimeInfo, RuntimeProps } from './WalletContext';
import { track } from '../lib/analytics';
import { currentTxLabel } from '../lib/txActivity';
import { refreshNow } from '../protocol/store';
import { finishConnect, finishSign, PhantomDeeplinkAdapter, type ReturnNotifier } from './phantomDeeplink';
import { isIOS, takeCapturedReturn } from './phantomReturn';
import { PhantomApproval } from './PhantomApproval';

/** The wallet adapter's own connection goes through the same rate-limit-aware fetch as the app's. */
const CONNECTION_CONFIG: ConnectionConfig = { commitment: 'confirmed', fetch: rpcFetch(4), disableRetryOnRateLimit: true };

/** Set when the person presses a wallet in the dialog, so we only toast for connections they started. */
let connectIntent = false;

/**
 * iPhone and iPad browsers have no wallet inside them: Phantom connects and signs through its app
 * (src/wallet/phantomDeeplink.ts). Inside a wallet's own browser the wallet registers itself as
 * "Phantom" and takes this one's place. Android browsers use the Mobile Wallet Adapter instead, which
 * the wallet adapter adds by itself.
 */
const phantomLink = typeof window !== 'undefined' && isIOS()
  ? new PhantomDeeplinkAdapter({ cluster: IS_DEVNET ? 'devnet' : 'mainnet-beta', label: currentTxLabel })
  : null;

const explorerAction = (signature?: string) =>
  signature ? { label: `View on ${EXPLORER_NAME}`, onClick: () => window.open(EXPLORER_TX_URL(signature), '_blank', 'noopener,noreferrer') } : undefined;
const notify: ReturnNotifier = {
  success: (title, description, signature) => { toast.success(title, { description, action: explorerAction(signature) }); },
  error: (title, description, signature) => { toast.error(title, { description, action: explorerAction(signature), duration: 12_000 }); },
};

// Phantom's answer, if this tab opened on one: a connection is saved before the wallet provider
// mounts (so it reconnects to it at once); a signed transaction is sent and confirmed from here.
const phantomAnswer = takeCapturedReturn();
if (phantomAnswer?.kind === 'connect') {
  const address = finishConnect(phantomAnswer, notify);
  if (address) {
    toast.success('Wallet connected', { description: `Phantom · ${shortAddress(address)}` });
    track('Wallet connected', { wallet: 'Phantom' });
  }
} else if (phantomAnswer?.kind === 'sign') {
  const connection = new Connection(RPC_ENDPOINT, CONNECTION_CONFIG);
  void finishSign(phantomAnswer, { connection, notify, onConfirmed: refreshNow });
}

function Bridge({ onInfo }: { onInfo: (i: RuntimeInfo) => void }) {
  const adapter = useWallet();
  const { connection } = useConnection();
  const [usdc, setUsdc] = useState<number | null>(null);
  const [balanceError, setBalanceError] = useState(false);

  // Read the wallet's USDC balance once connected. (On-chain: balances come with each chain snapshot.)
  useEffect(() => {
    const pk = adapter.publicKey;
    setBalanceError(false);
    if (!pk || ON_CHAIN) {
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
      // The wallet app's name only, never the address.
      track('Wallet connected', { wallet: walletName ?? 'unknown' });
      connectIntent = false;
    }
    prev.current = status;
  }, [status, walletName, address]);

  // What on-chain transactions sign with. Prefer signTransaction, so the app sends through its own
  // RPC whatever network the wallet is set to.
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
  // Wallet Standard wallets (Phantom, Solflare, Backpack…) register themselves; the only adapter listed
  // here is Phantom's link on iPhone and iPad.
  const wallets = useMemo(() => (phantomLink ? [phantomLink] : []), []);
  return (
    <ConnectionProvider endpoint={RPC_ENDPOINT} config={CONNECTION_CONFIG}>
      <WalletProvider wallets={wallets} autoConnect onError={onError}>
        <Bridge onInfo={onInfo} />
        {modal && <WalletModal view={modal} onClose={closeModal} />}
        {phantomLink && <PhantomApproval adapter={phantomLink} />}
      </WalletProvider>
    </ConnectionProvider>
  );
}
