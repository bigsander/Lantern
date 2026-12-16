import { useWallet } from '@solana/wallet-adapter-react';
import { WalletReadyState } from '@solana/wallet-adapter-base';
import { AlertTriangle, Droplets, ExternalLink, FlaskConical, Info, LogOut, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { Modal } from '../components/Modal';
import { Address } from '../components/Address';
import { BrandLogo, Icon } from '../components/Icon';
import { BURNER_WALLET, CLUSTER_LABEL, EXPLORER_ACCOUNT_URL, EXPLORER_NAME, FAUCET_USDC, IS_DEVNET, LEDGER_TOOLS, LOW_SOL, NO_SOL, ON_CHAIN, SOL_FAUCET_URL, USDC_LABEL } from '../config';
import { chain } from '../protocol/chain';
import { fmtUsdc } from '../lib/format';
import { useTx } from '../lib/tx';
import { useLanternWallet, type ModalView } from './WalletContext';

type KnownWallet = {
  name: string;
  url: string;
  mobileBrowseUrl?: (url: string, origin: string) => string;
};

/**
 * Install links for wallets that aren't detected (with mobile universal deep links
 * so Safari/Chrome users on iOS/Android can jump straight into the wallet's browser).
 */
const KNOWN_WALLETS: KnownWallet[] = [
  {
    name: 'Phantom',
    url: 'https://phantom.com/download',
    mobileBrowseUrl: (url, origin) =>
      `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(origin)}`,
  },
  {
    name: 'Solflare',
    url: 'https://solflare.com/download',
    mobileBrowseUrl: (url, origin) =>
      `https://solflare.com/ul/v1/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(origin)}`,
  },
  { name: 'Backpack', url: 'https://backpack.app/download' },
];

export function WalletModal({ view, onClose }: { view: ModalView; onClose: () => void }) {
  return view === 'connect' ? <ConnectView onClose={onClose} /> : <AccountView onClose={onClose} />;
}

function ConnectView({ onClose }: { onClose: () => void }) {
  const { wallets } = useWallet();
  const lw = useLanternWallet();
  const detected = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);
  const missing = KNOWN_WALLETS.filter((k) => !detected.some((d) => d.adapter.name === k.name));

  const isMobile = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <Modal title="Connect a Solana wallet" onClose={onClose}>
      {detected.length > 0 ? (
        <ul className="wallet-list" aria-label="Wallets found in this browser">
          {detected.map((w) => (
            <li key={w.adapter.name}>
              <button type="button" className="wallet-option" onClick={() => lw.connect(w.adapter.name)}>
                <img src={w.adapter.icon} alt="" width={28} height={28} />
                <span className="wallet-option-name">{w.adapter.name}</span>
                <span className="tag tag-ok">Detected</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="modal-text">
          {isMobile
            ? 'No wallet detected in this mobile browser. Tap Phantom or Solflare below to open Lantern inside your wallet app.'
            : 'No Solana wallet was found in this browser. Install one below, refresh this page, then press Connect wallet again.'}
        </p>
      )}

      {missing.length > 0 && (
        <>
          <h3 className="modal-subhead">
            {detected.length ? 'Other wallets' : isMobile ? 'Open in wallet app' : 'Get a wallet'}
          </h3>
          <ul className="wallet-list">
            {missing.map((k) => {
              const useDeepLink = isMobile && Boolean(k.mobileBrowseUrl) && Boolean(currentUrl);
              const href = useDeepLink && k.mobileBrowseUrl ? k.mobileBrowseUrl(currentUrl, currentOrigin) : k.url;
              return (
                <li key={k.name}>
                  <a
                    className="wallet-option"
                    href={href}
                    {...(useDeepLink ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                  >
                    <span className="wallet-option-name">{k.name}</span>
                    <span className="wallet-option-hint">
                      {useDeepLink ? 'Open app' : 'Install'} <Icon as={ExternalLink} />
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {LEDGER_TOOLS && (
        <button type="button" className="btn btn-ghost btn-block demo-btn" onClick={lw.connectDemo}>
          <Icon as={FlaskConical} size="md" /> Try with a demo wallet (sample balance, no real funds)
        </button>
      )}
      {BURNER_WALLET && (
        <button type="button" className="btn btn-ghost btn-block demo-btn" onClick={lw.connectDemo}>
          <Icon as={FlaskConical} size="md" /> Use a burner wallet (devnet only, kept in this browser)
        </button>
      )}

      {IS_DEVNET && (
        <p className="modal-fineprint">
          <Icon as={Info} /> This is Solana Devnet with test USDC. Set your wallet to Devnet first. In Phantom: Settings → Developer Settings → Testnet Mode on → Solana Devnet.
        </p>
      )}
      {ON_CHAIN && !IS_DEVNET && (
        <p className="modal-fineprint">
          <Icon as={Info} /> <span>New to Solana? <Link to="/how-it-works#get-started" onClick={onClose}>How to get a wallet, SOL and USDC</Link></span>
        </p>
      )}
      <p className="modal-fineprint">
        <Icon as={ShieldCheck} /> Lantern will never ask for your recovery phrase. Every transaction is signed in your wallet.
      </p>
    </Modal>
  );
}

function AccountView({ onClose }: { onClose: () => void }) {
  const lw = useLanternWallet();
  const tx = useTx();
  const wrong = lw.status === 'wrong-network';
  const lowSol = ON_CHAIN && lw.sol != null && lw.sol < LOW_SOL;
  const noSol = ON_CHAIN && lw.sol != null && lw.sol < NO_SOL;
  const canSign = IS_DEVNET && lw.status === 'connected' && !!lw.address && lw.walletName !== 'Demo wallet';
  const getUsdc = () => tx.run({
    label: `Get ${fmtUsdc(FAUCET_USDC)} ${USDC_LABEL}`,
    action: 'faucet',
    exec: async () => {
      await chain.faucet(lw.address!, BigInt(FAUCET_USDC) * 1_000_000n);
      return `Added ${fmtUsdc(FAUCET_USDC)} ${USDC_LABEL} to your wallet`;
    },
  });

  return (
    <Modal title={wrong ? 'Wrong network' : 'Your wallet'} onClose={onClose}>
      {wrong && (
        <div className="callout callout-warn" role="alert">
          <Icon as={AlertTriangle} />
          <div>
            <strong>Your wallet is not on {CLUSTER_LABEL}.</strong>
            <p>Open your wallet’s settings, switch the network to {IS_DEVNET ? 'Devnet' : 'Mainnet'}, then come back. Trading and funding stay paused until then.</p>
          </div>
        </div>
      )}
      <dl className="account-grid">
        <div>
          <dt>Wallet</dt>
          <dd>{lw.walletName ?? 'Unknown'}{lw.isDemo && <span className="tag tag-muted">{lw.walletName === 'Burner wallet' ? 'Devnet' : 'Demo'}</span>}</dd>
        </div>
        <div>
          <dt>Address</dt>
          <dd>{lw.address ? <Address address={lw.address} kind="Wallet address" /> : '–'}</dd>
        </div>
        <div>
          <dt>{IS_DEVNET ? 'Test USDC' : 'USDC balance'}</dt>
          <dd className="mono">{lw.balanceError ? <span className="text-warn">Couldn’t load</span> : lw.usdc == null ? '–' : fmtUsdc(lw.usdc, 2)}</dd>
        </div>
        {ON_CHAIN && (
          <div>
            <dt>SOL for fees</dt>
            <dd className="mono">{lw.sol == null ? '–' : lowSol ? <span className="text-warn">{lw.sol.toFixed(4)}</span> : lw.sol.toFixed(4)}</dd>
          </div>
        )}
        <div>
          <dt>Network</dt>
          <dd className="network-value">
            <BrandLogo brand="solana" size="sm" />
            {wrong ? <span className="text-warn">Not {CLUSTER_LABEL}</span> : CLUSTER_LABEL}
          </dd>
        </div>
      </dl>
      {lw.balanceError && <p className="panel-hint panel-hint-warn">Solana didn’t respond when reading your balance. Disconnect and connect again, or try in a minute.</p>}
      {lowSol && (
        <p className="panel-hint panel-hint-warn">
          {IS_DEVNET ? (
            <span>
              Every transaction needs a little devnet SOL for fees. Get some free at{' '}
              <a href={SOL_FAUCET_URL} target="_blank" rel="noopener noreferrer">{SOL_FAUCET_URL.replace('https://', '')}</a>{' '}
              (choose Devnet and paste your address), then come back.
            </span>
          ) : (
            <span>Every transaction needs a little SOL for fees. Add some to this wallet (0.01 SOL covers many transactions).</span>
          )}
        </p>
      )}
      {IS_DEVNET && !lw.isDemo && (
        <p className="panel-hint">
          <Icon as={Info} /> Your wallet shows these balances only while it’s set to Devnet. In Phantom: Settings → Developer Settings → Testnet Mode on → Solana Devnet.
        </p>
      )}
      {canSign && (
        <button type="button" className="btn btn-primary btn-block" onClick={getUsdc} disabled={tx.busy || noSol}>
          <Icon as={Droplets} size="md" /> {tx.busy ? 'Waiting for confirmation…' : `Get ${fmtUsdc(FAUCET_USDC)} ${USDC_LABEL}`}
        </button>
      )}
      <div className="modal-actions">
        {lw.address && (!lw.isDemo || lw.walletName === 'Burner wallet') && (
          <a className="btn btn-secondary" href={EXPLORER_ACCOUNT_URL(lw.address)} target="_blank" rel="noopener noreferrer">
            View on {EXPLORER_NAME} <Icon as={ExternalLink} size="md" />
          </a>
        )}
        <button type="button" className="btn btn-secondary" onClick={lw.disconnect}>
          <Icon as={LogOut} size="md" /> Disconnect
        </button>
      </div>
    </Modal>
  );
}