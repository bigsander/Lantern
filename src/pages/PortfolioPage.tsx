import { useState, type ReactNode } from 'react';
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
import { describeEvent } from '../lib/activity';
import { RelTime } from '../components/RelTime';
import { TxLink } from '../components/TxLink';

type Tab = 'positions' | 'stakes' | 'proposals' | 'results' | 'history';

interface Collectable { marketId: string; question: string; what: string; usdc: number }

/**
 * What this wallet can collect now: winnings in settled markets, vault shares in settled markets,
 * deposits in vaults that weren't funded, proposal bonds. Each is collected on its market's page.
 */
function collectables(p: Portfolio): Collectable[] {
  const items: Collectable[] = [];
  const winnings = new Map<string, Collectable>();
  for (const x of p.positions) {
    if (x.stage !== 'resolved' || x.value < 0.005) continue;
    const w = winnings.get(x.marketId) ?? { marketId: x.marketId, question: x.question, what: 'Redeem your winning shares', usdc: 0 };
    w.usdc += x.value;
    winnings.set(x.marketId, w);
  }
  items.push(...winnings.values());
  for (const s of p.stakes) {
    if (s.stage === 'resolved') items.push({ marketId: s.marketId, question: s.question, what: 'Claim your vault share', usdc: s.value });
    else if (s.stage === 'cancelled') items.push({ marketId: s.marketId, question: s.question, what: 'Withdraw your deposit', usdc: s.value });
  }
  for (const b of p.proposals) if (b.bondStatus === 'claimable') items.push({ marketId: b.marketId, question: b.question, what: 'Collect your proposal bond', usdc: b.bond });
  return items;
}

function ReadyToCollect({ items }: { items: Collectable[] }) {
  if (!items.length) return null;
  const total = items.reduce((a, i) => a + i.usdc, 0);
  return (
    <section className="collect" aria-labelledby="collect-title">
      <div className="collect-head">
        <h2 id="collect-title" className="section-title">Ready to collect</h2>
        <span className="mono">{fmtUsdc(total, 2)} USDC</span>
      </div>
      <ul className="collect-list">
        {items.map((i) => (
          <li key={i.marketId + i.what} className="collect-row">
            <span className="collect-what"><b>{i.what}</b> <Link to={`/markets/${i.marketId}`}>{i.question}</Link></span>
            <span className="collect-usdc mono">{fmtUsdc(i.usdc, 2)} USDC</span>
            <Link to={`/markets/${i.marketId}`} className="btn btn-primary btn-sm">Collect</Link>
          </li>
        ))}
      </ul>
      <p className="panel-hint">Each one is a transaction you sign on the market’s page.</p>
    </section>
  );
}

const outcomeText = (o?: string) => (o === 'yes' ? 'Yes' : o === 'no' ? 'No' : 'Invalid');

function Results({ p }: { p: Portfolio }) {
  if (!p.results.length) return <EmptyState title="No trades yet" action={<Link to="/markets" className="btn btn-primary">Browse markets</Link>}>Every market you trade in shows up here with what you paid, what you got back and your result.</EmptyState>;
  return (
    <>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th scope="col">Market</th><th scope="col" className="num">Paid</th><th scope="col" className="num">Got back</th><th scope="col" className="num">Realized P/L</th><th scope="col" className="num">Unrealized P/L</th></tr></thead>
          <tbody>
            {p.results.map((r) => (
              <tr key={r.marketId}>
                <td data-label="Market">
                  <Link to={`/markets/${r.marketId}`} className="row-link">{r.question}</Link> <StageBadge stage={r.stage} />
                  {r.stage === 'resolved' && r.outcome && <span className="muted"> {outcomeText(r.outcome)}</span>}
                </td>
                <td data-label="Paid" className="num mono">{fmtUsdc(r.paid, 2)}</td>
                <td data-label="Got back" className="num mono">{fmtUsdc(r.received, 2)}</td>
                <td data-label="Realized P/L" className={`num mono ${signClass(r.realized)}`}>{fmtSigned(r.realized)}</td>
                <td data-label="Unrealized P/L" className={`num mono ${signClass(r.unrealized)}`}>{r.stage === 'resolved' ? '–' : fmtSigned(r.unrealized)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="footnote">
        Realized P/L comes from shares sold, merged or redeemed, and from shares in settled markets, whose payout is final once a market settles.
        Unrealized P/L is shares in markets still open, at today’s price, minus what they cost (average cost). Got back counts sales, merges and
        redemptions; winnings not yet redeemed are in Ready to collect.
      </p>
    </>
  );
}

function History({ p }: { p: Portfolio }) {
  if (!p.history.length) return <EmptyState title="No activity yet" action={<Link to="/markets" className="btn btn-primary">Browse markets</Link>}>Your trades, deposits, claims and proposals show up here.</EmptyState>;
  return (
    <ol className="activity-list card history-list">
      {p.history.map((h, i) => {
        const d = describeEvent(h.event);
        return (
          <li key={`${h.event.ts}-${i}`} className="activity-row">
            <span className="activity-what">{d.what as ReactNode}</span>
            {d.usdc != null && <span className="activity-usdc mono">{fmtUsdc(d.usdc, 2)} USDC{d.bond && ' bond'}</span>}
            <span className="activity-meta">
              <Link to={`/markets/${h.marketId}`}>{h.question}</Link>
              <RelTime iso={new Date(h.event.ts * 1000).toISOString()} />
              {h.event.sig && <TxLink sig={h.event.sig} />}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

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
  if (!p.stakes.length) return <EmptyState title="No vault stakes yet" action={<Link to="/markets" className="btn btn-primary">Find markets to fund</Link>}>Fund a market’s vault while it’s being funded and your stake shows up here.</EmptyState>;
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

/**
 * One wallet's Lantern activity. `own`: the connected wallet's portfolio (with Ready to collect);
 * otherwise the public view on /wallet/:address (the same on-chain facts, nothing to act on).
 */
export function PortfolioView({ address, own = true }: { address: string; own?: boolean }) {
  const dev = useDevStates();
  const live = useLedgerVersion();
  const res = useAsync(() => api.getPortfolio(address), [address, [...dev].join(',')], live);
  const [tab, setTab] = useState<Tab>('positions');
  const p = res.data;
  const posValue = p?.positions.reduce((a, x) => a + x.value, 0) ?? 0;
  const stakeValue = p?.stakes.reduce((a, x) => a + x.value, 0) ?? 0;
  const collect = p ? collectables(p) : [];

  if (res.status === 'error') return <ErrorState title={own ? 'Couldn’t load your portfolio' : 'Couldn’t load this wallet'} error={res.error} onRetry={res.reload} />;
  const isEmpty = p && !p.positions.length && !p.stakes.length && !p.proposals.length && !p.history.length;
  if (isEmpty && !own)
    return (
      <EmptyState icon={<Icon as={Briefcase} size="lg" />} title="No Lantern activity yet" action={<Link to="/markets" className="btn btn-secondary">Browse markets</Link>}>
        This wallet hasn’t traded, funded a vault or proposed a market on Lantern.
      </EmptyState>
    );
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
        { label: 'Realized P/L', value: <span className={signClass(p?.realized ?? 0)}>{fmtSigned(p?.realized ?? 0)}</span>, unit: 'USDC' },
        { label: 'Unrealized P/L', value: <span className={signClass(p?.unrealized ?? 0)}>{fmtSigned(p?.unrealized ?? 0)}</span>, unit: 'USDC' },
      ]} />
      {own && <ReadyToCollect items={collect} />}
      <FilterTabs label="Portfolio section" value={tab} onChange={setTab} options={[
        { value: 'positions', label: 'Positions', count: p?.positions.length },
        { value: 'stakes', label: 'Vault stakes', count: p?.stakes.length },
        { value: 'proposals', label: own ? 'My proposals' : 'Proposals', count: p?.proposals.length },
        { value: 'results', label: 'Results', count: p?.results.length },
        { value: 'history', label: 'History', count: p?.history.length },
      ]} />
      {res.status === 'loading' ? <TableSkeleton /> : p && (
        tab === 'positions' ? <Positions p={p} /> : tab === 'stakes' ? <Stakes p={p} /> : tab === 'proposals' ? <Proposals p={p} />
          : tab === 'results' ? <Results p={p} /> : <History p={p} />
      )}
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
          Your wallet is on another network, so Lantern can’t read your positions. Change the network in your wallet’s settings.
        </EmptyState>
      )}
      {w.status === 'connected' && w.address && <PortfolioView address={w.address} />}
    </div>
  );
}
