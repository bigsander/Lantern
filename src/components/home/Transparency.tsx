import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ExternalLink } from 'lucide-react';
import { CLUSTER_LABEL, DEPLOYMENT, EXPLORER_ACCOUNT_URL, EXPLORER_NAME, IS_DEVNET, ON_CHAIN, PROGRAM_ID } from '../../config';
import { PRESALE_SQUADS_URL, PRESALE_WALLET_ADDRESS } from '../../config/presale';
import { LANTERN_EXPLORER_URL, LANTERN_LAUNCHED, LANTERN_MINT, LANTERN_SYMBOL } from '../../config/lanternToken';
import { AUDIT, GITHUB_URL, SECURITY_POLICY_URL, SINGLE_KEY_WALLETS, TEAM_DISCLOSURE, VERIFIED_BUILD } from '../../content/transparency';
import { usePresaleStatus } from '../../lib/usePresaleStatus';
import { readPresaleMultisig, type MultisigFacts } from '../../lib/presaleReads';
import { readProtocolRoles } from '../../lib/protocolRoles';
import { Address } from '../Address';
import { Icon } from '../Icon';

const Ext = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer">{children} <Icon as={ExternalLink} /></a>
);

type Read<T> = { status: 'loading' | 'error' } | { status: 'ok'; value: T };

function useRead<T>(read: () => Promise<T>): Read<T> {
  const [s, setS] = useState<Read<T>>(() => (ON_CHAIN ? { status: 'loading' } : { status: 'error' }));
  useEffect(() => {
    if (!ON_CHAIN) return;
    let live = true;
    read().then((value) => live && setS({ status: 'ok', value }), () => live && setS({ status: 'error' }));
    return () => {
      live = false;
    };
  }, [read]);
  return s;
}

/** "Built with transparency": what can be checked, what can't yet, and links to check it. */
export function Transparency() {
  const presale = usePresaleStatus();
  const roles = useRead(readProtocolRoles);
  const ms = useRead<MultisigFacts>(readPresaleMultisig);
  const program = PROGRAM_ID ?? DEPLOYMENT.programId;
  const upgrade = roles.status === 'ok' ? roles.value.upgradeAuthority : DEPLOYMENT.upgradeAuthority ?? null;

  const single = !!upgrade && SINGLE_KEY_WALLETS.includes(upgrade);
  const rows: { title: string; status: ReactNode; detail: ReactNode }[] = [
    {
      title: 'Network',
      status: <span className="t-ok">{CLUSTER_LABEL}</span>,
      detail: IS_DEVNET ? 'This build runs on Solana devnet with test USDC: nothing here has real value.' : 'Markets, vaults and trades run on Solana mainnet, in real USDC.',
    },
    {
      title: 'Lantern program',
      status: <span className="t-ok">Source public</span>,
      detail: <><Address address={program} kind="Program address" /> <Ext href={EXPLORER_ACCOUNT_URL(program)}>{EXPLORER_NAME}</Ext> <Ext href={GITHUB_URL}>GitHub</Ext></>,
    },
    {
      title: 'Verified build',
      status: VERIFIED_BUILD ? <span className="t-ok">Verified</span> : <span className="t-warn">Not yet</span>,
      detail: VERIFIED_BUILD ? 'The deployed program matches the public source.' : 'No published proof yet that the deployed program was built from the public source.',
    },
    {
      title: 'Program upgrade authority',
      status: upgrade ? <span className="t-warn">{single ? 'Upgradeable by one wallet' : 'Upgradeable'}</span> : roles.status === 'ok' ? <span className="t-ok">Immutable</span> : <span className="muted">Reading…</span>,
      detail: upgrade
        ? <><Address address={upgrade} kind="Upgrade authority" /> {single ? 'is a single wallet, not a multisig. It' : ''} can replace the program, including its rules. <Link to="/how-it-works#control">Who controls what</Link></>
        : 'Nobody can change the program any more.',
    },
    {
      title: 'Presale custody',
      status: ms.status === 'ok' ? <span className="t-ok">{ms.value.threshold} of {ms.value.voters} to move funds</span> : <span className="muted">{ms.status === 'loading' ? 'Reading…' : 'Squads multisig'}</span>,
      detail: <>SOL goes to a Squads multisig vault{ms.status === 'ok' ? `: any transfer out needs ${ms.value.threshold} of its ${ms.value.members} members to approve (read live from Solana)` : ''}. Signers aren’t named on this site. <Ext href={EXPLORER_ACCOUNT_URL(PRESALE_WALLET_ADDRESS)}>Vault on {EXPLORER_NAME}</Ext> <Ext href={PRESALE_SQUADS_URL}>Squads</Ext></>,
    },
    {
      title: 'Presale administration',
      status: <span className="t-warn">Off-chain</span>,
      detail: <>The presale has no smart contract. The caps, the rate and the refunds are applied by a published snapshot of the vault’s history, and the team sends {LANTERN_SYMBOL} and refunds from it: that step is administered by people, not enforced on-chain. {presale === 'paused' && 'The current pause is on this website only: the vault can still receive SOL sent to it directly, and the snapshot refunds anything that arrives during the pause.'} <Link to="/presale">Presale details</Link></>,
    },
    {
      title: `${LANTERN_SYMBOL} mint and freeze authority`,
      status: LANTERN_LAUNCHED ? <span className="t-ok">Minted</span> : <span className="muted">Not minted yet</span>,
      detail: LANTERN_LAUNCHED
        ? <><Address address={LANTERN_MINT} kind="Mint address" /> <Ext href={LANTERN_EXPLORER_URL(LANTERN_MINT)}>Check its authorities on {EXPLORER_NAME}</Ext></>
        : `${LANTERN_SYMBOL} doesn’t exist yet, so its mint and freeze authority can only be checked after the launch.`,
    },
    {
      title: 'Independent security audit',
      status: AUDIT ? <span className="t-ok">Completed</span> : <span className="t-warn">Not yet completed</span>,
      detail: AUDIT ? <>By {AUDIT.firm}, {AUDIT.date}. <Ext href={AUDIT.reportUrl}>Report</Ext></> : 'Neither the program nor the presale has been audited. A multisig vault isn’t an audit.',
    },
    {
      title: 'Team',
      status: <span className="muted">Not named</span>,
      detail: TEAM_DISCLOSURE,
    },
    {
      title: 'On-chain history',
      status: <span className="t-ok">Public</span>,
      detail: <>Every market, vault, trade and presale contribution is a Solana transaction anyone can look up. <Ext href={SECURITY_POLICY_URL}>Report a vulnerability</Ext></>,
    },
  ];

  return (
    <section className="container section transparency" aria-labelledby="transparency-title">
      <p className="section-kicker">Trust</p>
      <h2 id="transparency-title" className="section-heading">Built with transparency</h2>
      <dl className="t-list">
        {rows.map((r) => (
          <div key={r.title} className="t-row">
            <dt>{r.title}</dt>
            <dd className="t-status">{r.status}</dd>
            <dd className="t-detail">{r.detail}</dd>
          </div>
        ))}
      </dl>
      <p className="t-risk">
        Prediction markets and crypto assets carry substantial risk: prices move against you, vault stakes can lose value, tokens can lose all their value,
        and software can fail. Nothing on Lantern is investment advice or a promise of returns. <Link to="/how-it-works#risks">Risks</Link>
      </p>
    </section>
  );
}
