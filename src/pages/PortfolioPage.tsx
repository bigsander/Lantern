import { useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, Briefcase, Wallet } from 'lucide-react';
import { api } from '../data/api';
import type { Portfolio } from '../data/types';
import { useAsync } from '../lib/useAsync';
import { useDevStates } from '../lib/devState';
import { fmtCents, fmtPct, fmtShares, fmtUsdc, fmtSigned, signClass } from '../lib/format';
import { useLanternWallet } from '../wallet/WalletContext';
import { CLUSTER_LABEL } from '../config';
import { EmptyState, ErrorState, FilterTabs, PageIntro, Skeleton, StageBadge, StatRow } from '../components/ui';
import { WalletButton } from '../components/shell';
import { Icon } from '../components/Icon';
import { usePageMeta } from '../lib/pageMeta';
import { useLedgerVersion } from '../protocol/store';

type Tab = 'positions' | 'stakes' | 'proposals';

const BOND_STATUS: Record<Portfolio['proposals'][number]['bondStatus'], string> = {
  held: 'Held until settlement',
  claimable: 'Ready to collect',
  forfeited: 'Went to LPs (Invalid)',
  returned: 'Returned',
};

function TableSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="table-wrap" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div className="skeleton-row" key={i}><Skeleton w="45%" h={16} /><Skeleton w="12%" h={16} /><Skeleton w="12%" h={16} /><Skeleton w="12%" h={16} /></div>
      ))}
    </div>
  );
}

function Positions({ p }: { p: Portfolio }) {
  if (!p.positions.length) return <EmptyState title="No positions yet" action={<Link to="/markets" className="btn btn-primary">Browse markets</Link>}>Buy Yes or No in any trading market and it shows up here.</EmptyState>;
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr><th scope="col">Market</th><th scope="col">Side</th><th scope="col" className="num">Shares</th><th scope="col" className="num">Avg price</th><th scope="col" className="num">Now</th><th scope="col" className="num">Value</th><th scope="col" className="num">P/L</th></tr></thead>
        <tbody>
          {p.positions.map((x) => (
            <tr key={x.marketId + x.side}>
              <td data-label="Market"><Link to={`/markets/${x.marketId}`} className="row-link">{x.question}</Link> <StageBadge stage={x.stage} /></td>
              <td data-label="Side"><span className={x.side === 'yes' ? 'text-yes' : 'text-no'}>{x.side === 'yes' ? 'Yes' : 'No'}</span></td>
              <td data-label="Shares" className="num mono">{fmtShares(x.shares)}</td>
              <td data-label="Avg price" className="num mono">{fmtCents(x.avgPrice)}</td>
              <td data-label="Now" className="num mono">{fmtCents(x.price)}</td>
              <td data-label="Value" className="num mono">{fmtUsdc(x.value, 2)}</td>
              <td data-label="P/L" className={`num mono ${signClass(x.pnl)}`}>{fmtSigned(x.pnl)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Stakes({ p }: { p: Portfolio }) {
  if (!p.stakes.length) return <EmptyState title="No vault stakes yet" action={<Link to="/markets" className="btn btn-primary">Find markets to fund</Link>}>Fund a market's vault while it's being funded and your stake shows up here.</EmptyState>;
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr><th scope="col">Market</th><th scope="col" className="num">Funded</th><th scope="col" className="num">Vault shares</th><th scope="col" className="num">Share of vault</th><th scope="col" className="num">Value</th><th scope="col" className="num">P/L</th></tr></thead>
        <tbody>
          {p.stakes.map((x) => (
            <tr key={x.marketId}>
              <td data-label="Market"><Link to={`/markets/${x.marketId}`} className="row-link">{x.question}</Link> <StageBadge stage={x.stage} /></td>
              <td data-label="Funded" className="num mono">{fmtUsdc(x.funded, 2)}</td>
              <td data-label="Vault shares" className="num mono">{fmtShares(x.shares)}</td>
              <td data-label="Share of vault" className="num mono">{fmtPct(x.shareOfVault, 1)}</td>
              <td data-label="Value" className="num mono">{fmtUsdc(x.value, 2)}</td>
              <td data-label="P/L" className={`num mono ${signClass(x.value - x.funded)}`}>{x.stage === 'funding' ? '–' : fmtSigned(x.value - x.funded)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Proposals({ p }: { p: Portfolio }) {
  if (!p.proposals.length) return <EmptyState title="No proposals yet" action={<Link to="/propose" className="btn btn-primary">Propose a market</Link>}>Markets you propose show up here with their funding progress.</EmptyState>;
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr><th scope="col">Market</th><th scope="col" className="num">Raised</th><th scope="col" className="num">Target</th><th scope="col" className="num">Bond</th><th scope="col">Bond status</th></tr></thead>
        <tbody>
          {p.proposals.map((x) => (
            <tr key={x.marketId}>
              <td data-label="Market"><Link to={`/markets/${x.marketId}`} className="row-link">{x.question}</Link> <StageBadge stage={x.stage} /></td>
              <td data-label="Raised" className="num mono">{fmtUsdc(x.raised)}</td>
              <td data-label="Target" className="num mono">{fmtUsdc(x.target)}</td>
              <td data-label="Bond" className="num mono">{fmtUsdc(x.bond, 2)}</td>
              <td data-label="Bond status">{BOND_STATUS[x.bondStatus]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Connected({ address }: { address: string }) {
  const dev = useDevStates();
  const live = useLedgerVersion();
  const res = useAsync(() => api.getPortfolio(address), [address, [...dev].join(',')], live);
  const [tab, setTab] = useState<Tab>('positions');
  const p = res.data;
  const posValue = p?.positions.reduce((a, x) => a + x.value, 0) ?? 0;
  const pnl = p?.positions.reduce((a, x) => a + x.pnl, 0) ?? 0;
  const stakeValue = p?.stakes.reduce((a, x) => a + x.value, 0) ?? 0;
  const claimable = (p?.positions.filter((x) => x.stage === 'resolved').reduce((a, x) => a + x.value, 0) ?? 0)
    + (p?.stakes.filter((x) => x.stage === 'resolved' || x.stage === 'cancelled').reduce((a, x) => a + x.value, 0) ?? 0);

  if (res.status === 'error') return <ErrorState title="Couldn't load your portfolio" error={res.error} onRetry={res.reload} />;
  const isEmpty = p && !p.positions.length && !p.stakes.length && !p.proposals.length;
  if (isEmpty)
    return (
      <EmptyState icon={<Icon as={Briefcase} size="lg" />} title="Nothing here yet" action={<><Link to="/markets" className="btn btn-primary">Browse markets</Link><Link to="/propose" className="btn btn-secondary">Propose a market</Link></>}>
        Trade, fund a vault or propose a market, and it will show up here.
      </EmptyState>
    );
  return (
    <>
      <StatRow label="Portfolio summary" mobileCols={2} loading={res.status === 'loading'} items={[
        { label: 'Positions', value: fmtUsdc(posValue, 2), unit: 'USDC' },
        { label: 'Vault stakes', value: fmtUsdc(stakeValue, 2), unit: 'USDC' },
        { label: 'Unrealised P/L', value: <span className={signClass(pnl)}>{fmtSigned(pnl)}</span>, unit: 'USDC' },
        { label: 'Ready to collect', value: fmtUsdc(claimable, 2), unit: 'USDC' },
      ]} />
      <FilterTabs label="Portfolio section" value={tab} onChange={setTab} options={[
        { value: 'positions', label: 'Positions', count: p?.positions.length },
        { value: 'stakes', label: 'Vault stakes', count: p?.stakes.length },
        { value: 'proposals', label: 'My proposals', count: p?.proposals.length },
      ]} />
      {res.status === 'loading' ? <TableSkeleton /> : p && (tab === 'positions' ? <Positions p={p} /> : tab === 'stakes' ? <Stakes p={p} /> : <Proposals p={p} />)}
    </>
  );
}

export default function PortfolioPage() {
  usePageMeta('/portfolio');
  const w = useLanternWallet();
  return (
    <div className="container page">
      <PageIntro title="Portfolio" lede={w.status === 'connected' ? 'Your positions, vault stakes and proposals.' : undefined} />
      {(w.status === 'disconnected' || w.status === 'connecting') && (
        <EmptyState icon={<Icon as={Wallet} size="lg" />} title="Connect a wallet to see your portfolio" action={<WalletButton />}>
          Positions, vault stakes and the markets you proposed all live on-chain under your wallet address.
        </EmptyState>
      )}
      {w.status === 'wrong-network' && (
        <EmptyState icon={<Icon as={AlertTriangle} size="lg" />} title={`Switch to ${CLUSTER_LABEL}`} action={<button type="button" className="btn btn-warn" onClick={() => w.openModal('account')}>How to switch</button>}>
          Your wallet is on another network, so Lantern can't read your positions. Change the network in your wallet's settings.
        </EmptyState>
      )}
      {w.status === 'connected' && w.address && <Connected address={w.address} />}
    </div>
  );
}
