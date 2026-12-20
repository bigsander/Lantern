import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Lock, Scale, ShieldCheck } from 'lucide-react';
import { api } from '../data/api';
import type { Market } from '../data/types';
import { marketsForView } from '../data/marketSource';
import { useAsync } from '../lib/useAsync';
import { useLedgerVersion } from '../protocol/store';
import { useDevStates } from '../lib/devState';
import { MarketCard, MarketCardSkeleton, isDevnetFixture } from '../components/market';
import { ErrorState, StatRow } from '../components/ui';
import { IS_DEVNET, PROPOSAL_BOND } from '../config';
import { Icon } from '../components/Icon';
import { ContractLine } from '../components/ContractLine';
import { SinceLastVisit } from '../components/SinceLastVisit';
import { usePageMeta } from '../lib/pageMeta';
import { fmtCompact } from '../lib/format';
import { Snowfall } from '../components/Snowfall';
import { ChapterFund, ChapterPropose, ChapterTrade, HeroLantern } from '../components/LanternArt';
import { PresaleStatusNote } from '../components/home/PresaleStatusNote';

// Below the first screen: one chunk, loaded after the hero and live markets.
const ParticipateSections = lazy(() => import('../components/home/sections').then((m) => ({ default: m.ParticipateSections })));
const TrustSections = lazy(() => import('../components/home/sections').then((m) => ({ default: m.TrustSections })));

const STEPS = [
  { Art: ChapterPropose, title: 'Propose', text: `Ask a yes/no question with a public source, exact rules and a closing time. A ${PROPOSAL_BOND} USDC bond keeps questions answerable; it comes back unless the market can’t be resolved.` },
  { Art: ChapterFund, title: 'Fund', text: 'Backers fill the market’s vault on a curve: 1 USDC per share at the start, 2 at the target. If it isn’t filled in time, everyone withdraws exactly what they paid.' },
  { Art: ChapterTrade, title: 'Trade', text: 'At the target, Yes and No open against the vault. Every Yes + No pair is backed by 1 USDC, so each winning share pays exactly 1 USDC.' },
];

/** First steps for someone new to Solana (on devnet: the devnet beta instructions). */
const START = IS_DEVNET ? '/how-it-works#devnet' : '/how-it-works#get-started';
const OPEN: Record<Market['stage'], number> = { trading: 0, funding: 1, resolving: 2, resolved: 3, cancelled: 4 };

export default function LandingPage() {
  const dev = useDevStates();
  const live = useLedgerVersion();
  const res = useAsync(api.listMarkets, [[...dev].join(',')], live);
  const stats = useAsync(api.getStats, [[...dev].join(',')], live);
  const all = res.data ?? [];
  // Only on-chain markets here: samples (config: INCLUDE_SEED_MARKETS_ON_MAINNET) live under Demo on /markets.
  const real = marketsForView(all, 'live').filter((m) => !isDevnetFixture(m.question))
    .sort((a, b) => OPEN[a.stage] - OPEN[b.stage] || b.volume - a.volume || b.fundingRaised - a.fundingRaised);
  const demoCount = all.filter((m) => m.sample).length;
  usePageMeta('/');

  // The fixed mobile bar only appears once the hero buttons have scrolled away,
  // so the first screen never shows the same button three times.
  const actionsRef = useRef<HTMLDivElement>(null);
  const [actionsVisible, setActionsVisible] = useState(true);
  useEffect(() => {
    const el = actionsRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setActionsVisible(e.isIntersecting), { rootMargin: '-64px 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div className="landing">
      {/* Full-bleed night: the background runs edge to edge, the copy stays in the container. */}
      <section className="hero">
        <div className="container hero-inner">
          <p className="hero-kicker">Community-powered prediction markets on Solana</p>
          <h1>The future of prediction markets is community&#8209;powered.</h1>
          <p className="lede">Lantern is building a platform where communities create markets, traders participate, and liquidity providers help power the ecosystem.</p>
          <div className="hero-stage" aria-hidden>
            <Snowfall variant="hero" />
            <HeroLantern className="hero-lantern" />
          </div>
          {/* Browsing needs no wallet: exploring comes first, Connect wallet stays in the header. */}
          <div className="hero-actions" ref={actionsRef}>
            <Link to="/markets" className="btn btn-primary btn-lg">Explore markets <Icon as={ArrowRight} size="md" /></Link>
            <Link to="/roadmap" className="btn btn-secondary btn-lg">Explore the roadmap</Link>
            <Link to={START} className="hero-start">New to Solana? Get started</Link>
          </div>
          <div className="hero-explain">
            <p className="hero-motto">Build first. Activate the community. Grow together.</p>
            <PresaleStatusNote />
          </div>
          <ul className="hero-trust" aria-label="What keeps Lantern markets honest">
            <li><Icon as={ShieldCheck} /> Every share backed by 1 USDC</li>
            <li><Icon as={Lock} /> Vaults pay out only by on-chain formula</li>
            <li><Icon as={Scale} /> Outcomes can be challenged before they pay</li>
          </ul>
          <ContractLine />
        </div>
      </section>

      {/* Returning visitors: what changed for the markets they follow (nothing shown otherwise). */}
      <div className="container since-wrap"><SinceLastVisit /></div>

      <section className="container section live-markets" aria-labelledby="live-title">
        <StatRow
          label={`Lantern at a glance (${IS_DEVNET ? 'Solana devnet, test USDC' : 'on-chain, Solana mainnet'})`}
          loading={stats.status === 'loading'}
          mobileCols={2}
          items={[
            { label: 'Trading', value: stats.data?.live ?? '–' },
            { label: 'Being funded', value: stats.data?.funding ?? '–' },
            { label: 'In vaults', value: stats.data ? fmtCompact(stats.data.vaultTotal) : '–', unit: 'USDC' },
            { label: '24h volume', value: stats.data ? fmtCompact(stats.data.volume24h) : '–', unit: 'USDC' },
          ]}
        />
        <div className="section-head">
          <h2 id="live-title" className="section-heading">{IS_DEVNET ? 'Devnet markets' : 'Live markets'}</h2>
          <Link to="/markets" className="btn btn-ghost">All markets <Icon as={ArrowRight} size="md" /></Link>
        </div>
        {res.status === 'error' && <ErrorState title="Couldn’t load markets" error={res.error} onRetry={res.reload} />}
        <div className="market-grid">
          {res.status === 'loading' && Array.from({ length: 3 }, (_, i) => <MarketCardSkeleton key={i} />)}
          {real.slice(0, 6).map((m) => <MarketCard key={m.id} m={m} />)}
        </div>
        {res.status === 'success' && (
          <p className="live-note muted">
            {real.length === 0 ? <>No market is on-chain yet. <Link to="/propose">Propose the first one</Link>.</>
              : <>{real.length === 1 ? 'One market is' : `${real.length} markets are`} on-chain so far: Lantern is new, and every market shown here is real.</>}
            {demoCount > 0 && <> <Link to="/markets?view=demo">See demo markets</Link> to explore how everything works.</>}
          </p>
        )}
      </section>

      <Suspense fallback={<div className="home-lazy" />}><ParticipateSections /></Suspense>

      {/* The one light band on the site: three chapters on paper. */}
      <section className="chapters" aria-labelledby="steps-title">
        <div className="container">
          <h2 id="steps-title" className="chapters-heading">How a Lantern market comes to life</h2>
          <p className="chapters-lede">A market is only as honest as what backs it. On Lantern, every share is paid for before it trades, and every answer can be challenged before it pays.</p>
          <ol className="chapter-list">
            {STEPS.map((s, i) => (
              <li key={s.title} className={`chapter${i % 2 === 1 ? ' is-flipped' : ''}`}>
                <span className="chapter-index">0{i + 1}</span>
                <div className="chapter-art"><s.Art /></div>
                <div className="chapter-text">
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <Suspense fallback={<div className="home-lazy" />}><TrustSections /></Suspense>

      <div className={`mobile-action-bar${actionsVisible ? '' : ' is-shown'}`}>
        <Link to="/markets" className="btn btn-primary btn-block btn-lg">Explore markets</Link>
      </div>
    </div>
  );
}
