import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import type { WalletName } from '@solana/wallet-adapter-base';
import { toast } from 'sonner';
import { BURNER_WALLET, DEMO_ADDRESS, LEDGER_TOOLS, ON_CHAIN, SIMULATED_TX } from '../config';
import type { ChainSigner } from '../protocol/devnet/lantern';
import { toUsdc } from '../protocol/indexer';
import { ensureTestUsdc, getLedger, startActivity, startPolling, useLedgerVersion, walletBalances, watchWallet } from '../protocol/store';
import { setSigner } from './signer';
import { hasCapturedReturn } from './phantomReturn';
import { useDevStates } from '../lib/devState';
import { shortAddress } from '../lib/format';
import { Modal } from '../components/Modal';
import { track } from '../lib/analytics';

export type WalletStatus = 'disconnected' | 'connecting' | 'connected' | 'wrong-network';
export type ModalView = 'connect' | 'account';

export interface LanternWallet {
  status: WalletStatus;
  address: string | null;
  /** USDC balance; null while unknown or unreadable. */
  usdc: number | null;
  /** Devnet: SOL for network fees; null while unknown (and always on the preview ledger). */
  sol: number | null;
  /** True when the balance couldn't be read from Solana. */
  balanceError: boolean;
  walletName: string | null;
  isDemo: boolean;
  openModal: (view?: ModalView) => void;
  closeModal: () => void;
  connect: (name: WalletName) => void;
  connectDemo: () => void;
  disconnect: () => void;
  /** Starts loading the wallet code early (e.g. when a Connect button is hovered). */
  prefetch: () => void;
}

/** What the lazily loaded wallet runtime reports about a real wallet. */
export interface RuntimeInfo {
  status: 'disconnected' | 'connecting' | 'connected';
  address: string | null;
  usdc: number | null;
  balanceError: boolean;
  walletName: string | null;
  /** Signs devnet transactions for the connected wallet. */
  signer: ChainSigner | null;
  connect: (name: WalletName) => void;
  disconnect: () => void;
}

export interface RuntimeProps {
  modal: ModalView | null;
  closeModal: () => void;
  onInfo: (info: RuntimeInfo) => void;
}

const Ctx = createContext<LanternWallet | null>(null);
const BURNER_ON = 'lantern-devnet-burner-on';

export function useLanternWallet() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLanternWallet must be inside LanternWalletProvider');
  return v;
}

/**
 * The Solana wallet stack (web3.js + Wallet Adapter) is about half of the site's
 * JavaScript, so it loads only when it's needed: when someone reaches for Connect,
 * or on idle for returning visitors whose wallet should auto-connect.
 */
let runtimePromise: Promise<ComponentType<RuntimeProps>> | null = null;
const loadRuntime = () => (runtimePromise ??= import('./WalletRuntime').then((m) => m.default));

function LoadingWalletsModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Connect a Solana wallet" onClose={onClose}>
      <p className="modal-loading" role="status"><span className="spinner" aria-hidden /> Looking for wallets in this browser…</p>
    </Modal>
  );
}

export function LanternWalletProvider({ children }: { children: ReactNode }) {
  const dev = useDevStates();
  const [Runtime, setRuntime] = useState<ComponentType<RuntimeProps> | null>(null);
  const [info, setInfo] = useState<RuntimeInfo | null>(null);
  const [modal, setModal] = useState<ModalView | null>(null);
  const [demo, setDemo] = useState(false);
  const [burner, setBurner] = useState<{ address: string; signer: ChainSigner } | null>(null);
  const ledgerVersion = useLedgerVersion();

  // Preview tools on devnet: reconnect the burner wallet after a reload, until it's disconnected.
  useEffect(() => {
    if (!BURNER_WALLET || localStorage.getItem(BURNER_ON) !== '1') return;
    import('../protocol/devnet/backend').then((b) => setBurner(b.burner()), () => {});
  }, []);

  // Preview ledger: sample traders keep the markets moving. On-chain: read the chain every 20 s.
  useEffect(() => {
    if (SIMULATED_TX) startActivity();
    else startPolling();
  }, []);

  // On-chain: transactions go through the connected wallet (or, on devnet with preview tools, the burner).
  const realSigner = info?.status === 'connected' ? info.signer : null;
  const activeAddress = burner ? burner.address : info?.status === 'connected' ? info.address : null;
  useEffect(() => {
    setSigner(burner ? burner.signer : realSigner);
  }, [burner, realSigner]);
  useEffect(() => {
    watchWallet(activeAddress);
  }, [activeAddress]);

  const prefetch = useCallback(() => {
    loadRuntime().then((C) => setRuntime(() => C), () => {
      toast.error('Couldn’t load wallet support', { description: 'Check your internet connection, then press Connect wallet again.' });
      runtimePromise = null;
    });
  }, []);

  // Returning visitors with a remembered wallet: load when the browser is idle so auto-connect still works.
  // A tab that opened on Phantom's answer loads straight away, to finish it.
  useEffect(() => {
    if (hasCapturedReturn()) return prefetch();
    let remembered = false;
    try {
      remembered = !!localStorage.getItem('walletName');
    } catch {
      remembered = false;
    }
    if (!remembered) return;
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetch, { timeout: 3000 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(prefetch, 1500);
    return () => clearTimeout(t);
  }, [prefetch]);

  const value = useMemo<LanternWallet>(() => {
    let status: WalletStatus = 'disconnected';
    let address: string | null = null;
    let usdc: number | null = null;
    let sol: number | null = null;
    let walletName: string | null = null;
    let isDemo = false;
    let balanceError = false;

    if (dev.has('wrong-network')) {
      status = 'wrong-network'; address = DEMO_ADDRESS; walletName = 'Demo wallet'; isDemo = true;
    } else if (dev.has('connected')) {
      status = 'connected'; address = DEMO_ADDRESS; walletName = 'Demo wallet'; isDemo = true;
    } else if (dev.has('disconnected')) {
      status = 'disconnected';
    } else if (demo) {
      status = 'connected'; address = DEMO_ADDRESS; walletName = 'Demo wallet'; isDemo = true;
    } else if (burner) {
      status = 'connected'; address = burner.address; walletName = 'Burner wallet'; isDemo = true;
    } else if (info && info.status !== 'disconnected') {
      // Solana wallets don't report their cluster in a standard way; wrong-network
      // detection needs the program's own check (reachable via ?state=wrong-network for now).
      ({ status, address, usdc, walletName, balanceError } = info);
    }
    // Preview: balances live on the preview ledger (test USDC), not on mainnet.
    if (SIMULATED_TX && address && status !== 'connecting') {
      usdc = toUsdc(getLedger().usdc(address));
      balanceError = false;
    }
    // On-chain: balances come with each chain snapshot (null until one that includes this wallet lands).
    if (ON_CHAIN && address && status === 'connected') {
      const b = walletBalances(address);
      usdc = b ? toUsdc(b.usdc) : null;
      sol = b?.sol ?? null;
      balanceError = false;
    }

    return {
      status, address, usdc, sol, balanceError, walletName, isDemo,
      openModal: (view) => {
        prefetch();
        const next = view ?? (status === 'disconnected' ? 'connect' : 'account');
        if (next === 'connect') track('Wallet connect opened');
        setModal(next);
      },
      closeModal: () => setModal(null),
      connect: (name) => {
        info?.connect(name);
        setModal(null);
      },
      connectDemo: () => {
        if (LEDGER_TOOLS) {
          setDemo(true);
          setModal(null);
          toast.success('Wallet connected', { description: `Demo wallet · ${shortAddress(DEMO_ADDRESS)}` });
        } else if (BURNER_WALLET) {
          setModal(null);
          import('../protocol/devnet/backend').then((b) => {
            const w = b.burner();
            setBurner(w);
            localStorage.setItem(BURNER_ON, '1');
            toast.success('Burner wallet connected', { description: `${shortAddress(w.address)} · devnet only, kept in this browser` });
          }, () => toast.error('Couldn’t load wallet support', { description: 'Check your internet connection, then try again.' }));
        }
      },
      disconnect: () => {
        setModal(null);
        if (demo || isDemo) {
          setDemo(false);
          setBurner(null);
          localStorage.removeItem(BURNER_ON);
          toast('Wallet disconnected', { description: 'Connect again any time with the button at the top right.' });
        } else info?.disconnect();
      },
      prefetch,
    };
    // ledgerVersion: recompute balances after every transaction.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dev, demo, burner, info, prefetch, ledgerVersion]);

  // A real wallet's first visit to the preview: give it test USDC to try things with.
  const realAddress = info?.status === 'connected' ? info.address : null;
  useEffect(() => {
    if (SIMULATED_TX && realAddress) ensureTestUsdc(realAddress);
  }, [realAddress]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {Runtime ? <Runtime modal={modal} closeModal={() => setModal(null)} onInfo={setInfo} /> : modal && <LoadingWalletsModal onClose={() => setModal(null)} />}
    </Ctx.Provider>
  );
}
