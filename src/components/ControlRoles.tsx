import { useEffect, useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { CHALLENGE_BOND, DEPLOYMENT, EXPLORER_ACCOUNT_URL, EXPLORER_NAME, ON_CHAIN, PROTOCOL_FEE, RESOLVER_COUNCIL_ADDRESS } from '../config';
import { fmtPct } from '../lib/format';
import { readProtocolRoles, type ProtocolRoles } from '../lib/protocolRoles';
import { Address } from './Address';
import { Icon } from './Icon';

type Read = { status: 'loading' } | { status: 'live'; roles: ProtocolRoles } | { status: 'recorded' };

function Wallet({ address, none }: { address: string | null | undefined; none: string }) {
  if (!address) return <span className="role-none">{none}</span>;
  return (
    <span className="role-wallet">
      <Address address={address} kind="Wallet address" />
      <a href={EXPLORER_ACCOUNT_URL(address)} target="_blank" rel="noopener noreferrer">{EXPLORER_NAME} <Icon as={ExternalLink} /></a>
    </span>
  );
}

/**
 * "Who controls what": every key with a power over Lantern, what it can and can't do, and the wallet
 * holding it, read from the chain when the page loads (else the wallets recorded at launch).
 */
export function ControlRoles() {
  const [read, setRead] = useState<Read>(() => (ON_CHAIN ? { status: 'loading' } : { status: 'recorded' }));
  useEffect(() => {
    if (!ON_CHAIN) return;
    let live = true;
    readProtocolRoles().then(
      (roles) => live && setRead({ status: 'live', roles }),
      () => live && setRead({ status: 'recorded' }),
    );
    return () => {
      live = false;
    };
  }, []);

  const r = read.status === 'live' ? read.roles : null;
  const loading = read.status === 'loading';
  const upgrade = r ? r.upgradeAuthority : DEPLOYMENT.upgradeAuthority;
  const settings = r?.settingsAuthority;
  const arbitrator = r?.arbitrator ?? DEPLOYMENT.arbitrator;
  const council = RESOLVER_COUNCIL_ADDRESS;
  const treasury = r?.treasury ?? DEPLOYMENT.treasury;
  const shared = r && upgrade && [settings, arbitrator, council].every((k) => k === upgrade);

  const roles: { name: string; can: ReactNode; limits: ReactNode; wallet: ReactNode }[] = [
    {
      name: 'Program upgrade authority',
      can: 'Replace the program with a new version. A new version could change any rule, including for markets already open.',
      limits: 'Nothing in the program limits it. It’s the biggest thing to trust until it’s given up or moved to a multisig.',
      wallet: <Wallet address={upgrade} none={r ? 'None: the program can no longer be upgraded' : 'Not recorded'} />,
    },
    {
      name: 'Settings authority',
      can: 'Change fees (up to 5%), bonds, funding targets and time windows for new markets, and name a new arbitrator or settings authority.',
      limits: 'Can’t change a market that already exists, except who arbitrates its disputes. Can’t move funds.',
      wallet: <Wallet address={settings} none={loading ? 'Reading…' : 'Couldn’t read it just now'} />,
    },
    {
      name: 'Arbitrator',
      can: 'Pick the outcome of a market whose proposed outcome was challenged.',
      limits: 'Can’t act on a market nobody challenged, and can’t move funds. If it doesn’t rule in time, anyone can settle the market as Invalid.',
      wallet: <Wallet address={arbitrator} none="Not recorded" />,
    },
    {
      name: 'Lantern resolver council',
      can: 'Propose the outcome of markets that chose it as their resolver.',
      limits: <>Anyone can challenge its proposal during the challenge window by posting a {CHALLENGE_BOND} USDC bond. Can’t move funds.</>,
      wallet: <Wallet address={council} none="Not recorded" />,
    },
    {
      name: 'Treasury',
      can: <>Receives the protocol’s {fmtPct(PROTOCOL_FEE, 1)} of every trade.</>,
      limits: 'It’s a USDC account outside every vault: it holds protocol fees, never vault funds.',
      wallet: <Wallet address={treasury} none="Not recorded" />,
    },
  ];

  return (
    <>
      <ul className="roles" aria-busy={loading}>
        {roles.map((x) => (
          <li key={x.name} className="role">
            <div className="role-head">
              <h3>{x.name}</h3>
              {x.wallet}
            </div>
            <p><b>Can:</b> {x.can}</p>
            <p><b>Limits:</b> {x.limits}</p>
          </li>
        ))}
      </ul>
      <p className="roles-status" role="status">
        {loading ? 'Reading these wallets from Solana…' : r ? 'Read from Solana when this page loaded.' : ON_CHAIN ? 'Couldn’t read Solana just now, so this shows the wallets recorded at launch.' : 'Preview build: these are the mainnet wallets recorded at launch.'}
      </p>
      {shared && <p><b>Today one wallet holds the upgrade authority, settings, arbitrator and resolver council roles.</b></p>}
      <p>
        No instruction in the current program lets any of these wallets withdraw a vault’s funds; only a program upgrade could change that. The
        program hasn’t been audited yet.
      </p>
    </>
  );
}
