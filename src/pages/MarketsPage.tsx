import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PlusCircle, SearchX, Sprout, Star, X } from 'lucide-react';
import { api } from '../data/api';
import { CATEGORIES, STAGES, STAGE_LABEL, type Category, type Market, type Stage } from '../data/types';
import { useAsync } from '../lib/useAsync';
import { useLedgerVersion } from '../protocol/store';
import { useDevStates } from '../lib/devState';
import { fmtCompact } from '../lib/format';
import { EmptyState, ErrorState, FilterTabs, PageIntro, SearchBar, StatRow } from '../components/ui';
import { Select } from '../components/Select';
import { Icon } from '../components/Icon';
import { usePageMeta } from '../lib/pageMeta';
import { MarketCard, MarketCardSkeleton, isDevnetFixture, trackSpotlight } from '../components/market';
import { LanternMilestones } from '../components/LanternMilestones';
import { SinceLastVisit } from '../components/SinceLastVisit';
import { previousVisit, useWatchlist } from '../lib/watchlist';
import { SEASON_ACTIVE } from '../lib/season';
import { track } from '../lib/analytics';
import { Snowfall } from '../components/Snowfall';
import { TrustRow } from '../components/TrustRow';

type SortKey = 'trending' | 'closing' | 'newest' | 'funded' | 'volume';
const SORTS: { value: SortKey; label: string }[] = [
  { value: 'trending', label: 'Trending' },
  { value: 'closing', label: 'Closing soon' },
  { value: 'newest', label: 'Newest' },
  { value: 'funded', label: 'Most funded' },
  { value: 'volume', label: 'Most traded' },
];

function sortMarkets(xs: Market[], key: SortKey) {
  const s = [...xs];
  // Trending: most USDC moved in the last 24 hours, traded or deposited into the vault. Markets with none
  // keep the feed's order (live trading first, then funding), since the sort is stable.
  if (key === 'trending') s.sort((a, b) => b.volume24h + b.funded24h - (a.volume24h + a.funded24h));
  if (key === 'closing') s.sort((a, b) => +new Date(a.closesAt) - +new Date(b.closesAt));
  if (key === 'newest') s.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  if (key === 'funded') s.sort((a, b) => b.fundingRaised / b.fundingTarget - a.fundingRaised / a.fundingTarget);
  if (key === 'volume') s.sort((a, b) => b.volume - a.volume);
  // On-chain markets always come before sample ones; within each, closed markets sink below open
  // ones, then devnet test markets below real ones. The sort is stable, so the order picked above
  // holds inside every group.
  const sample = (m: Market) => (m.sample ? 1 : 0);
  const rank = (m: Market) => (m.stage === 'resolving' || m.stage === 'resolved' || m.stage === 'cancelled' ? 1 : 0);
  const fixture = (m: Market) => (isDevnetFixture(m.question) ? 1 : 0);
  return s.sort((a, b) => sample(a) - sample(b) || rank(a) - rank(b) || fixture(a) - fixture(b));
}

/**
 * The market shown big above the grid: the most traded real market, else the fullest one being funded,
 * else the first one listed. On-chain markets come first: a sample is featured only when none qualifies.
 */
function pickFeatured(visible: Market[]): Market | undefined {
  const onChain = visible.filter((m) => !m.sample && !isDevnetFixture(m.question));
  return pickFrom(onChain) ?? pickFrom(visible.filter((m) => m.sample)) ?? visible[0];
}

function pickFrom(real: Market[]): Market | undefined {
  const trading = real.filter((m) => m.stage === 'trading').sort((a, b) => b.volume - a.volume)[0];
  if (trading) return trading;
  return real.filter((m) => m.stage === 'funding').sort((a, b) => b.fundingRaised / b.fundingTarget - a.fundingRaised / a.fundingTarget)[0];
}

const STRIP_KEY = 'lantern.howto.dismissed';

/**
 * Analytics: one "Search used" per page view, a second after someone starts typing. Only the fact of a
 * search is sent, never what was typed.
 */
function useSearchTracking(query: string) {
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (sent || !query.trim()) return;
    const t = setTimeout(() => {
      track('Search used');
      setSent(true);
    }, 1000);
    return () => clearTimeout(t);
  }, [query, sent]);
}

/** "/" jumps to the search box (unless you're already typing somewhere). */
function useSearchShortcut() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
      if (e.key !== '/' || typing || e.metaKey || e.ctrlKey || e.altKey) return;
      const input = document.querySelector<HTMLInputElement>('.filters .search input');
      if (!input) return;
      e.preventDefault();
      input.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** The three steps, for first-time visitors only (and until hidden): returning visitors go straight to markets. */
function HowItWorksStrip() {
  const [hidden, setHidden] = useState(() => previousVisit != null || localStorage.getItem(STRIP_KEY) === '1');
  if (hidden) return null;
  return (
    <section className="howto-strip" aria-label="How Lantern works">
      <ol>
        <li><span className="step-num">1</span><span><b>Propose</b><span className="step-more"> a yes/no question</span></span></li>
        <li><span className="step-num">2</span><span><b>Fund</b><span className="step-more"> its vault on a curve</span></span></li>
        <li><span className="step-num">3</span><span><b>Trade</b><span className="step-more"> Yes or No once funded</span></span></li>
      </ol>
      <Link to="/how-it-works" className="howto-link">How it works</Link>
      <button type="button" className="icon-btn" aria-label="Hide this explainer" onClick={() => { localStorage.setItem(STRIP_KEY, '1'); setHidden(true); }}>
        <Icon as={X} size="md" />
      </button>
    </section>
  );
}

export default function MarketsPage() {
  usePageMeta('/markets');
  const dev = useDevStates();
  const devKey = [...dev].join(',');
  const live = useLedgerVersion();
  const markets = useAsync(api.listMarkets, [devKey], live);
  const stats = useAsync(api.getStats, [devKey], live);
  // Search, category, sort, stage and the watching filter live in the address (?q=…&cat=…&sort=…&stage=…&watching=1),
  // so a filtered view can be shared, reloaded or reached with Back. Filtering is local: no extra RPC calls.
  const [params, setParams] = useSearchParams();
  // The search box keeps its own state (typing never waits on navigation) and is written to ?q= a
  // moment after typing stops; a change from Back/Forward or a shared link is picked up the other way.
  const urlQuery = params.get('q') ?? '';
  const [query, setQueryState] = useState(urlQuery);
  const written = useRef(urlQuery);
  useEffect(() => {
    if (urlQuery !== written.current) {
      written.current = urlQuery;
      setQueryState(urlQuery);
    }
  }, [urlQuery]);
  const category = (CATEGORIES as readonly string[]).includes(params.get('cat') ?? '') ? (params.get('cat') as Category) : 'all';
  const sort = SORTS.some((s) => s.value === params.get('sort')) ? (params.get('sort') as SortKey) : 'trending';
  const stage = (STAGES as readonly string[]).includes(params.get('stage') ?? '') ? (params.get('stage') as Stage) : 'all';
  const watchOnly = params.get('watching') === '1';
  // Built from the live address, so two quick changes never undo each other.
  const setParam = useCallback((key: string, value: string | null) => {
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === 'q') written.current = value ?? '';
    setParams(next, { replace: true });
  }, [setParams]);
  useEffect(() => {
    if (query === written.current) return;
    const t = setTimeout(() => setParam('q', query || null), 250);
    return () => clearTimeout(t);
  }, [query, setParam]);
  const setQuery = setQueryState;
  const setCategory = (v: Category | 'all') => setParam('cat', v === 'all' ? null : v);
  const setSort = (v: SortKey) => setParam('sort', v === 'trending' ? null : v);
  const setStage = (v: Stage | 'all') => setParam('stage', v === 'all' ? null : v);
  const setWatchOnly = (v: boolean) => setParam('watching', v ? '1' : null);
  const clearFilters = () => {
    written.current = '';
    setQueryState('');
    setParams(new URLSearchParams(), { replace: true });
  };
  const watch = useWatchlist();
  useSearchShortcut();
  useSearchTracking(query);

  const all = useMemo(() => markets.data ?? [], [markets.data]);
  // Only categories that have markets, with how many; the one picked stays listed even if it empties.
  const categoryOptions = CATEGORIES.filter((c) => c === category || all.some((m) => m.category === c)).map((c) => ({
    value: c, label: `${c} (${all.filter((m) => m.category === c).length})`,
  }));
  const filteredNoStage = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((m) => (category === 'all' || m.category === category) && (!q || m.question.toLowerCase().includes(q) || m.category.toLowerCase() === q)
      && (!watchOnly || watch.list.includes(m.id)));
  }, [all, query, category, watchOnly, watch.list]);
  const visible = useMemo(() => sortMarkets(filteredNoStage.filter((m) => stage === 'all' || m.stage === stage), sort), [filteredNoStage, stage, sort]);

  const stageOptions = [
    { value: 'all' as const, label: 'All', count: markets.status === 'success' ? filteredNoStage.length : undefined },
    ...STAGES.map((s) => ({ value: s, label: STAGE_LABEL[s], count: markets.status === 'success' ? filteredNoStage.filter((m) => m.stage === s).length : undefined })),
  ];
  const filtersActive = query !== '' || category !== 'all' || stage !== 'all' || watchOnly;
  const watchedCount = all.filter((m) => watch.list.includes(m.id)).length;
  // One featured card above the grid, only on the unfiltered list; it isn't repeated in the grid.
  const featured = !filtersActive && visible.length > 0 ? pickFeatured(visible) : undefined;
  const gridMarkets = featured ? visible.filter((m) => m.id !== featured.id) : visible;
  const fixtureCount = all.filter((m) => isDevnetFixture(m.question)).length;
  const sampleCount = all.filter((m) => m.sample).length;

  return (
    <div className={`container page${SEASON_ACTIVE ? ' has-snow' : ''}`}>
      <Snowfall variant="band" />
      <PageIntro title="Markets" lede="Back a question you care about, or trade the ones already funded. Every price is in USDC." />
      {fixtureCount > 0 && fixtureCount < all.length && <p className="page-note">Devnet test markets are dimmed.</p>}
      {sampleCount > 0 && <p className="page-note">Markets marked Sample show how Lantern works. They aren’t on-chain and aren’t counted in the totals.</p>}
      <SinceLastVisit />
      <HowItWorksStrip />

      {/* Figures and $LANTERN milestones share one compact row, so markets start higher on the page. */}
      <div className="markets-overview">
        <StatRow
          label="Lantern at a glance"
          loading={stats.status === 'loading'}
          mobileCols={2}
          items={[
            { label: 'Trading', value: stats.data?.live ?? '–' },
            { label: 'Funding', value: stats.data?.funding ?? '–' },
            { label: 'In vaults', value: stats.data ? fmtCompact(stats.data.vaultTotal) : '–', unit: 'USDC' },
            { label: '24h volume', value: stats.data ? fmtCompact(stats.data.volume24h) : '–', unit: 'USDC' },
          ]}
        />
        <LanternMilestones markets={all} loading={markets.status === 'loading'} />
      </div>

      <div className="filters">
        <SearchBar value={query} onChange={setQuery} placeholder="Search markets" label="Search markets" />
        <div className="filters-selects">
          <Select label="Category" value={category} onChange={setCategory} options={[{ value: 'all', label: 'All categories' }, ...categoryOptions]} />
          <Select label="Sort by" value={sort} onChange={setSort} options={SORTS} />
        </div>
      </div>

      <div className="filter-bar">
        <FilterTabs label="Market stage" options={stageOptions} value={stage} onChange={setStage} />
        {(watchedCount > 0 || watchOnly) && (
          <div className="filter-tabs watch-filter">
            <button type="button" className="filter-tab" aria-pressed={watchOnly} onClick={() => setWatchOnly(!watchOnly)}
              title="Markets you starred with Watch. Saved in this browser only.">
              <Icon as={Star} /> Watching <span className="filter-count">{watchedCount}</span>
            </button>
          </div>
        )}
      </div>

      <h2 className="sr-only">Market list</h2>
      {markets.status === 'success' && filtersActive && (
        <p className="sr-only" role="status">{visible.length} market{visible.length === 1 ? '' : 's'} match{visible.length === 1 ? 'es' : ''}</p>
      )}
      {markets.status === 'loading' && (
        <div className="market-grid" aria-busy="true" aria-label="Loading markets">
          {Array.from({ length: 6 }, (_, i) => <MarketCardSkeleton key={i} />)}
        </div>
      )}

      {markets.status === 'error' && <ErrorState title="Couldn’t load markets" error={markets.error} onRetry={markets.reload} />}

      {markets.status === 'success' && all.length === 0 && (
        <EmptyState
          icon={<Icon as={Sprout} size="lg" />}
          title="No markets yet"
          action={<Link to="/propose" className="btn btn-primary"><Icon as={PlusCircle} size="md" /> Propose the first market</Link>}
        >
          Lantern markets start with a proposal. Ask a yes/no question and the community can fund it.
        </EmptyState>
      )}

      {markets.status === 'success' && all.length > 0 && visible.length === 0 && (
        <EmptyState
          icon={<Icon as={SearchX} size="lg" />}
          title="Nothing matches"
          action={
            <>
              {filtersActive && <button type="button" className="btn btn-secondary" onClick={clearFilters}>Clear filters</button>}
              <Link to="/propose" className="btn btn-ghost">Propose this market</Link>
            </>
          }
        >
          No market fits your search and filters. Clear them to see every market, or propose the question yourself.
        </EmptyState>
      )}

      {featured && (
        <section className="featured-row" aria-labelledby="featured-title" onPointerMove={trackSpotlight}>
          <h2 id="featured-title" className="sr-only">Featured market</h2>
          <MarketCard m={featured} featured />
        </section>
      )}

      {gridMarkets.length > 0 && (
        <div className="market-grid" onPointerMove={trackSpotlight}>
          {gridMarkets.map((m) => <MarketCard key={m.id} m={m} />)}
        </div>
      )}

      <TrustRow />
    </div>
  );
}
