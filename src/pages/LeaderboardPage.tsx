import { useState } from 'react';
import { Trophy } from 'lucide-react';
import { api, type LeaderSort } from '../data/api';
import { useAsync } from '../lib/useAsync';
import { historyBacklog, useLedgerVersion } from '../protocol/store';
import { useDevStates } from '../lib/devState';
import { fmtSigned, fmtUsdc, signClass } from '../lib/format';
import { Address } from '../components/Address';
import { Icon } from '../components/Icon';
import { usePageMeta } from '../lib/pageMeta';
import { useLanternWallet } from '../wallet/WalletContext';
import { EmptyState, ErrorState, PageIntro, SegmentedControl, Skeleton } from '../components/ui';

const METRIC_LABEL: Record<LeaderSort, string> = { volume: 'Volume', pnl: 'Profit / loss', funded: 'Vaults funded' };

export default function LeaderboardPage() {
  usePageMeta('/leaderboard');
  const [sort, setSort] = useState<LeaderSort>('volume');
  const dev = useDevStates();
  const live = useLedgerVersion();
  const res = useAsync(() => api.getLeaderboard(sort), [sort, [...dev].join(',')], live);
  const w = useLanternWallet();
  // Devnet: rankings come from transaction history, which loads in chunks (public RPCs rate-limit it).
  const pending = dev.has('empty') ? 0 : historyBacklog();

  const metric = (r: { volume: number; pnl: number; funded: number }) =>
    sort === 'pnl' ? fmtSigned(r.pnl) : fmtUsdc(r[sort]);

  return (
    <div className="container page">
      <PageIntro title="Leaderboard" lede="Every wallet that traded or funded a vault, ranked from on-chain activity." />
      <div className="toolbar">
        <span className="toolbar-label" aria-hidden>Rank by</span>
        <SegmentedControl label="Rank by" value={sort} onChange={setSort}
          options={[{ value: 'volume', label: 'Volume' }, { value: 'pnl', label: 'Profit' }, { value: 'funded', label: 'Funded' }]} />
      </div>

      {res.status === 'success' && pending !== 0 && (
        <p className="panel-hint history-note" role="status">
          <span className="spinner" aria-hidden />
          {pending == null
            ? 'Reading trade history from Solana. Rankings fill in as it loads.'
            : `Still reading trade history from Solana: ${pending} transaction${pending === 1 ? '' : 's'} to go. Rankings fill in as it loads.`}
        </p>
      )}
      {res.status === 'error' && <ErrorState title="Couldn't load the leaderboard" error={res.error} onRetry={res.reload} />}
      {res.status === 'success' && res.data.length === 0 && (pending === 0 ? (
        <EmptyState icon={<Icon as={Trophy} size="lg" />} title={sort === 'funded' ? 'No vault deposits yet' : 'No trades yet'}>
          {sort === 'funded'
            ? 'Backers appear here as soon as the first deposit lands in a vault on-chain. Back a vault from Vaults.'
            : 'Traders appear here, ranked, as soon as the first trade lands on-chain. Make the first one from Markets.'}
        </EmptyState>
      ) : (
        <EmptyState icon={<Icon as={Trophy} size="lg" />} title="Nothing yet">Rankings appear as trade history loads.</EmptyState>
      ))}
      {(res.status === 'loading' || (res.status === 'success' && res.data.length > 0)) && (
        <div className="table-wrap">
          <table className="data-table leaderboard" aria-busy={res.status === 'loading'}>
            <thead>
              <tr>
                <th scope="col" className="rank">#</th>
                <th scope="col">Wallet</th>
                <th scope="col" className="num col-metric">{METRIC_LABEL[sort]}</th>
                <th scope="col" className="num col-extra">Trades</th>
                <th scope="col" className="num col-extra">{sort === 'volume' ? 'Profit / loss' : 'Volume'}</th>
                <th scope="col" className="num col-extra">{sort === 'funded' ? 'Profit / loss' : 'Vaults funded'}</th>
              </tr>
            </thead>
            <tbody>
              {res.status === 'loading'
                ? Array.from({ length: 8 }, (_, i) => (
                    <tr key={i} aria-hidden>
                      <td className="rank"><Skeleton w={16} /></td><td><Skeleton w={120} /></td><td className="num col-metric"><Skeleton w={70} /></td>
                      <td className="num col-extra"><Skeleton w={30} /></td><td className="num col-extra"><Skeleton w={70} /></td><td className="num col-extra"><Skeleton w={70} /></td>
                    </tr>
                  ))
                : res.data.map((r) => {
                    const mine = w.address === r.address;
                    const second = sort === 'volume' ? r.pnl : r.volume;
                    const third = sort === 'funded' ? r.pnl : r.funded;
                    return (
                      <tr key={r.address} className={mine ? 'is-mine' : undefined}>
                        <td className="rank mono">{r.rank}</td>
                        <td><Address address={r.address} kind="Wallet address" />{mine && <span className="tag tag-accent">You</span>}</td>
                        <td className={`num mono col-metric ${sort === 'pnl' ? signClass(r.pnl) : ''}`}>{metric(r)}</td>
                        <td className="num mono col-extra">{r.trades}</td>
                        <td className={`num mono col-extra ${sort === 'volume' ? signClass(second) : ''}`}>
                          {sort === 'volume' ? fmtSigned(second) : fmtUsdc(second)}
                        </td>
                        <td className={`num mono col-extra ${sort === 'funded' ? signClass(third) : ''}`}>
                          {sort === 'funded' ? fmtSigned(third) : fmtUsdc(third)}
                        </td>
                      </tr>
                    );
                  })}
            </tbody>
          </table>
        </div>
      )}
      <p className="footnote">
        All figures are in USDC, from Lantern's on-chain events. Volume is the USDC value of every buy and sell, fees included. Profit / loss is what
        sells, merges and redemptions paid minus what buys and pair mints cost, plus shares still held at today's price (or their payout once the
        market settles). Vaults funded is USDC deposited into vaults, less refunds. Protocol accounts are left out.
      </p>
    </div>
  );
}
