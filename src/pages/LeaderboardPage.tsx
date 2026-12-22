import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Copy, Share, Trophy } from 'lucide-react';
import { api, type LeaderSort } from '../data/api';
import type { LeaderPeriod, LeaderRow } from '../data/types';
import { useAsync } from '../lib/useAsync';
import { historyBacklog, useLedgerVersion } from '../protocol/store';
import { useDevStates } from '../lib/devState';
import { copyWithToast } from '../lib/clipboard';
import { track } from '../lib/analytics';
import { canNativeShare, nativeShare } from '../lib/share';
import { fmtPct, fmtSigned, fmtUsdc, signClass } from '../lib/format';
import { Address } from '../components/Address';
import { BrandLogo, Icon } from '../components/Icon';
import { usePageMeta } from '../lib/pageMeta';
import { useLanternWallet } from '../wallet/WalletContext';
import { EmptyState, ErrorState, PageIntro, SegmentedControl, Skeleton } from '../components/ui';

/** How many rows the table shows; your own rank and a shared wallet's rank show below it if lower. */
const TOP = 25;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** URL names (?by=…&period=…&wallet=…), so a shared link opens the same view. */
const BY: Record<string, LeaderSort> = { volume: 'volume', profit: 'pnl', funded: 'funded' };
const BY_PARAM: Record<LeaderSort, string> = { volume: 'volume', pnl: 'profit', funded: 'funded' };
const PERIODS: LeaderPeriod[] = ['all', '30d', '7d'];
const PERIOD_LABEL: Record<LeaderPeriod, string> = { all: 'All time', '30d': '30 days', '7d': '7 days' };

type ColKey = 'volume' | 'trades' | 'pnl' | 'roi' | 'win' | 'funded';

const signedPct = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`;

function PnlCell({ r }: { r: LeaderRow }) {
  return (
    <span className="pnl-cell">
      <span className={signClass(r.pnl)}>{fmtSigned(r.pnl)}</span>
      <span className="pnl-split"><span>realized {fmtSigned(r.realized)}</span><span>unrealized {fmtSigned(r.unrealized)}</span></span>
    </span>
  );
}

export default function LeaderboardPage() {
  usePageMeta('/leaderboard');
  const [params, setParams] = useSearchParams();
  const sort = BY[params.get('by') ?? ''] ?? 'volume';
  const periodParam = params.get('period') as LeaderPeriod | null;
  const period: LeaderPeriod = periodParam && PERIODS.includes(periodParam) ? periodParam : 'all';
  const walletParam = params.get('wallet');
  const shared = walletParam && ADDRESS.test(walletParam) ? walletParam : null;
  const setParam = (key: string, value: string | null) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (value == null) next.delete(key);
      else next.set(key, value);
      return next;
    }, { replace: true });

  const dev = useDevStates();
  const live = useLedgerVersion();
  const res = useAsync(() => api.getLeaderboard(sort, period), [sort, period, [...dev].join(',')], live);
  const w = useLanternWallet();
  // Rankings come from transaction history, which loads in chunks (public RPCs rate-limit it).
  const pending = dev.has('empty') ? 0 : historyBacklog();

  const ranked = res.data ?? [];
  const mine = w.address ? ranked.find((r) => r.address === w.address) : undefined;
  const sharedRow = shared ? ranked.find((r) => r.address === shared) : undefined;
  // Below the top 25: your own row, and the row a shared link points at.
  const extra = [mine, sharedRow].filter((r, i, xs): r is LeaderRow => !!r && r.rank > TOP && xs.indexOf(r) === i);
  const rows = ranked.slice(0, TOP);

  // A shared link scrolls to its wallet once the rankings are in.
  const scrolled = useRef(false);
  useEffect(() => {
    if (!sharedRow || scrolled.current) return;
    scrolled.current = true;
    document.getElementById(`rank-${sharedRow.address}`)?.scrollIntoView({ block: 'center' });
  }, [sharedRow]);

  const allTime = period === 'all';
  const cols: Record<ColKey, { label: string; cell: (r: LeaderRow) => ReactNode; cls?: (r: LeaderRow) => string }> = {
    volume: { label: 'Volume', cell: (r) => fmtUsdc(r.volume) },
    trades: { label: 'Trades', cell: (r) => r.trades },
    pnl: { label: allTime ? 'Profit / loss' : 'Realized P/L', cell: (r) => (allTime ? <PnlCell r={r} /> : fmtSigned(r.pnl)), cls: (r) => (allTime ? '' : signClass(r.pnl)) },
    roi: { label: 'ROI', cell: (r) => (r.roi == null ? '–' : signedPct(r.roi)), cls: (r) => (r.roi == null ? '' : signClass(r.roi)) },
    win: { label: 'Win rate', cell: (r) => (r.settled ? <>{fmtPct(r.won / r.settled)} <span className="muted">{r.won}/{r.settled}</span></> : '–') },
    funded: { label: 'Vaults funded', cell: (r) => fmtUsdc(r.funded) },
  };
  // ROI and win rate are all-time figures, so the 7- and 30-day views leave them out.
  const order: ColKey[] = allTime ? ['volume', 'trades', 'pnl', 'roi', 'win', 'funded'] : ['volume', 'trades', 'pnl', 'funded'];
  const columns: ColKey[] = [sort, ...order.filter((k) => k !== sort)];

  const noun = sort === 'volume' ? 'volume' : sort === 'funded' ? 'vaults funded' : allTime ? 'profit' : 'realized profit';
  const over = allTime ? '' : ` over the last ${PERIOD_LABEL[period].toLowerCase()}`;
  const shareUrl = mine
    ? `${window.location.origin}/leaderboard?by=${BY_PARAM[sort]}${allTime ? '' : `&period=${period}`}&wallet=${mine.address}`
    : '';
  const shareText = mine ? `I’m #${mine.rank} by ${noun}${over} on the Lantern leaderboard.` : '';

  const row = (r: LeaderRow) => {
    const isMine = w.address === r.address;
    return (
      <tr key={r.address} id={`rank-${r.address}`}
        className={[isMine && 'is-mine', r.address === shared && 'is-shared', r.rank <= 3 && `top-rank top-${r.rank}`].filter(Boolean).join(' ') || undefined}>
        <td className="rank mono">{r.rank <= 3 ? <span className="rank-badge">{r.rank}</span> : r.rank}</td>
        <td><Address address={r.address} kind="Wallet address" to={`/wallet/${r.address}`} />{isMine && <span className="tag tag-accent">You</span>}</td>
        {columns.map((k, i) => (
          <td key={k} className={`num mono ${i === 0 ? 'col-metric' : 'col-extra'} ${cols[k].cls?.(r) ?? ''}`}>{cols[k].cell(r)}</td>
        ))}
      </tr>
    );
  };

  return (
    <div className="container page">
      <PageIntro title="Leaderboard" lede="Every wallet that traded or funded a vault, ranked from on-chain activity." />
      <div className="toolbar">
        <span className="toolbar-label" aria-hidden>Rank by</span>
        <SegmentedControl label="Rank by" value={sort} onChange={(v) => setParam('by', v === 'volume' ? null : BY_PARAM[v])}
          options={[{ value: 'volume', label: 'Volume' }, { value: 'pnl', label: 'Profit' }, { value: 'funded', label: 'Funded' }]} />
        <span className="toolbar-label" aria-hidden>Period</span>
        <SegmentedControl label="Period" value={period} onChange={(v) => setParam('period', v === 'all' ? null : v)}
          options={PERIODS.map((p) => ({ value: p, label: PERIOD_LABEL[p] }))} />
      </div>

      <div
        role="region"
        aria-label="Leaderboard prize pool"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px 20px',
          padding: '14px 18px',
          marginBottom: '16px',
          borderRadius: '12px',
          border: '1px solid rgba(245, 158, 11, 0.35)',
          background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.12), rgba(245, 158, 11, 0.03))',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ color: '#f59e0b', display: 'inline-flex', alignItems: 'center' }}>
            <Icon as={Trophy} size="lg" />
          </span>
          <div>
            <div style={{ fontWeight: 700, fontSize: '1rem' }}>$250 USDC Leaderboard Prize Pool</div>
            <div style={{ fontSize: '0.85rem', opacity: 0.82 }}>
              Top 3 traders by volume win USDC rewards paid directly to their Solana wallet.
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', fontSize: '0.85rem', fontWeight: 600 }}>
          <span style={{ padding: '4px 10px', borderRadius: '999px', background: 'rgba(245, 158, 11, 0.2)', color: '#fbbf24' }}>#1: $125</span>
          <span style={{ padding: '4px 10px', borderRadius: '999px', background: 'rgba(255, 255, 255, 0.08)' }}>#2: $75</span>
          <span style={{ padding: '4px 10px', borderRadius: '999px', background: 'rgba(255, 255, 255, 0.08)' }}>#3: $50</span>
        </div>
      </div>
      {mine && (
        <div className="rank-share" role="status">
          <p>You’re <b className="mono">#{mine.rank}</b> by {noun}{over}.</p>
          <div className="rank-share-actions">
            <a className="btn btn-secondary btn-sm" href={`https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`} target="_blank" rel="noopener noreferrer"
              onClick={() => track('Rank shared', { via: 'x', by: BY_PARAM[sort], period })}>
              <BrandLogo brand="x" /> Share my rank
            </a>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { copyWithToast(shareUrl, 'Leaderboard link'); track('Rank shared', { via: 'copy', by: BY_PARAM[sort], period }); }}>
              <Icon as={Copy} /> Copy link
            </button>
            {canNativeShare() && (
              <button type="button" className="btn btn-secondary btn-sm"
                onClick={async () => { if (await nativeShare({ title: 'Lantern leaderboard', text: shareText, url: shareUrl })) track('Rank shared', { via: 'native', by: BY_PARAM[sort], period }); }}>
                <Icon as={Share} /> Share…
              </button>
            )}
          </div>
        </div>
      )}

      {res.status === 'success' && pending !== 0 && (
        <p className="panel-hint history-note" role="status">
          <span className="spinner" aria-hidden />
          {pending == null
            ? 'Reading trade history from Solana. Rankings fill in as it loads.'
            : `Still reading trade history from Solana: ${pending} transaction${pending === 1 ? '' : 's'} to go. Rankings fill in as it loads.`}
        </p>
      )}
      {res.status === 'error' && <ErrorState title="Couldn’t load the leaderboard" error={res.error} onRetry={res.reload} />}
      {res.status === 'success' && ranked.length === 0 && (pending === 0 ? (
        <EmptyState icon={<Icon as={Trophy} size="lg" />}
          title={`${sort === 'funded' ? 'No vault deposits' : 'No trades'} ${allTime ? 'yet' : `in the last ${PERIOD_LABEL[period].toLowerCase()}`}`}
          action={sort === 'funded'
            ? <Link to="/vault" className="btn btn-secondary">See vaults</Link>
            : <Link to="/markets" className="btn btn-secondary">Explore markets</Link>}>
          {sort === 'funded'
            ? 'Backers appear here as soon as a deposit lands in a vault on-chain. Back a vault from Vaults.'
            : 'Traders appear here, ranked, as soon as a trade lands on-chain. Make one from Markets.'}
        </EmptyState>
      ) : (
        <EmptyState icon={<Icon as={Trophy} size="lg" />} title="Nothing yet">Rankings appear as trade history loads.</EmptyState>
      ))}
      {(res.status === 'loading' || (res.status === 'success' && ranked.length > 0)) && (
        <div className="table-wrap">
          <table className="data-table leaderboard" aria-busy={res.status === 'loading'}>
            <thead>
              <tr>
                <th scope="col" className="rank">#</th>
                <th scope="col">Wallet</th>
                {columns.map((k, i) => (
                  <th key={k} scope="col" className={`num ${i === 0 ? 'col-metric' : 'col-extra'}`} aria-sort={i === 0 ? 'descending' : undefined}>{cols[k].label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {res.status === 'loading'
                ? Array.from({ length: 8 }, (_, i) => (
                    <tr key={i} aria-hidden>
                      <td className="rank"><Skeleton w={16} /></td><td><Skeleton w={120} /></td>
                      {columns.map((k, j) => <td key={k} className={`num ${j === 0 ? 'col-metric' : 'col-extra'}`}><Skeleton w={60} /></td>)}
                    </tr>
                  ))
                : (
                    <>
                      {rows.map(row)}
                      {extra.length > 0 && (
                        <tr className="rank-gap" aria-hidden><td colSpan={columns.length + 2}>…</td></tr>
                      )}
                      {extra.map(row)}
                    </>
                  )}
            </tbody>
          </table>
        </div>
      )}
      <details className="method-note">
        <summary>How rankings are calculated</summary>
        <p className="footnote">
        All figures are in USDC, from Lantern’s on-chain events. Volume is the USDC value of every buy and sell, fees included. Profit / loss is
        realized plus unrealized. Realized P/L comes from shares sold, merged or redeemed, and from shares in settled markets, whose payout is final
        once a market settles. Unrealized P/L is shares in markets still open, at today’s price, minus what they cost (average cost). For 7 or 30 days,
        P/L counts only what was realized in that time. ROI is all-time P/L divided by the USDC spent on shares. Win rate counts the settled markets a
        wallet bought into where it got back more than it paid. Vaults funded is USDC deposited into vaults, less refunds. Shares moved between
        wallets outside Lantern aren’t followed, and protocol accounts are left out.
        </p>
      </details>
    </div>
  );
}
