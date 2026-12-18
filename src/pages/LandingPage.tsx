import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Lock, Scale, ShieldCheck } from 'lucide-react';
import { api } from '../data/api';
import { useAsync } from '../lib/useAsync';
import { useLedgerVersion } from '../protocol/store';
import { useDevStates } from '../lib/devState';
import { MarketCard, MarketCardSkeleton, isDevnetFixture } from '../components/market';
import { ErrorState } from '../components/ui';
import { IS_DEVNET, PROPOSAL_BOND } from '../config';
import { Icon } from '../components/Icon';
import { ContractLine } from '../components/ContractLine';
import { SinceLastVisit } from '../components/SinceLastVisit';
import { usePageMeta } from '../lib/pageMeta';
import meta from '../meta.json';
import { noWidow } from '../lib/format';
import { Snowfall } from '../components/Snowfall';
import { ChapterFund, ChapterPropose, ChapterTrade, HeroLantern } from '../components/LanternArt';

const STEPS = [
  { Art: ChapterPropose, title: 'Propose', text: `Ask a yes/no question with a public source, exact rules and a closing time. A ${PROPOSAL_BOND} USDC bond keeps questions answerable; it comes back unless the market can’t be resolved.` },
  { Art: ChapterFund, title: 'Fund', text: 'Backers fill the market’s vault on a curve: 1 USDC per share at the start, 2 at the target. If it isn’t filled in time, everyone withdraws exactly what they paid.' },
  { Art: ChapterTrade, title: 'Trade', text: 'At the target, Yes and No open against the vault. Every Yes + No pair is backed by 1 USDC, so each winning share pays exactly 1 USDC.' },
];

/** First steps for someone new to Solana (on devnet: the devnet beta instructions). */
const START = IS_DEVNET ? '/how-it-works#devnet' : '/how-it-works#get-started';

const FAQ: { q: string; a: ReactNode }[] = [
  { q: 'What is a prediction market?', a: 'A market on a question with a clear answer. You buy Yes or No, and the price moves with what traders expect: Yes at 40¢ means the market puts the chance at 40%. When the answer is known, each winning share pays 1 USDC and the other side pays nothing. Prices can move against you, and you can lose what you put in.' },
  {
    q: 'What do I need to start?',
    a: <>A Solana wallet such as Phantom or Solflare, USDC on Solana to trade or back a vault, and a little SOL for network fees (0.01 SOL covers many transactions). You can browse every market without connecting. <Link to={START}>Getting started</Link></>,
  },
  { q: 'Who decides what a market resolves to?', a: 'The market’s resolver proposes the outcome after close, using the source and rules fixed when it was proposed. Anyone can challenge within 48 hours by posting a bond. Disputes go to an arbitrator who can choose the outcome but can’t touch the money.' },
  { q: 'What do vault backers earn, and what can they lose?', a: 'Backers keep 80% of trading fees, which is 1.2% of every trade. They also take the other side of every trade, so if traders are right more often than the fees cover, vault shares lose value. It’s a real risk.' },
  { q: 'Can anyone take the money in a vault?', a: 'No. A vault only pays out by formula: refunds, sales, redemptions, backer claims and bonds. There’s no admin withdrawal, and every instruction checks that the vault still covers everything it owes.' },
  { q: 'What if a market never gets funded?', a: 'If the vault doesn’t reach its target before funding ends, backers withdraw in full and the proposer gets the bond back.' },
  { q: 'Which wallets work?', a: 'Any Solana wallet that supports Wallet Standard, including Phantom, Solflare and Backpack. All amounts are in USDC.' },
];

export default function LandingPage() {
  const dev = useDevStates();
  const live = useLedgerVersion();
  const res = useAsync(api.listMarkets, [[...dev].join(',')], live);
  const all = res.data ?? [];
  const funding = all.filter((m) => m.stage === 'funding').sort((a, b) => b.fundingRaised / b.fundingTarget - a.fundingRaised / a.fundingTarget);
  // The hero shows a real market whenever one is open: the fullest vault being funded, else the busiest
  // market trading. A sample market (config: INCLUDE_SEED_MARKETS_ON_MAINNET) only when none is.
  const real = (m: (typeof all)[number]) => !m.sample && !isDevnetFixture(m.question);
  const hero =
    funding.find(real) ??
    all.filter((m) => real(m) && m.stage === 'trading').sort((a, b) => b.volume24h - a.volume24h || b.volume - a.volume)[0] ??
    funding[0];
  const fundingList = [...funding.filter((m) => !m.sample), ...funding.filter((m) => m.sample)];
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
          <p className="hero-kicker">A light on the question</p>
          <h1>{noWidow(meta.pitch)}</h1>
          <p className="lede">Buy Yes or No on real-world questions, all in USDC.</p>
          <div className="hero-stage">
            <Snowfall variant="hero" />
            <HeroLantern className="hero-lantern" />
            {(hero || res.status === 'loading') && (
              <section className="hero-card" aria-labelledby="hero-card-title">
                <h2 id="hero-card-title" className="sr-only">{hero?.stage === 'trading' ? 'A market trading right now' : 'A market being funded right now'}</h2>
                {hero ? <MarketCard m={hero} /> : <MarketCardSkeleton />}
              </section>
            )}
          </div>
          {/* Browsing needs no wallet: exploring comes first, Connect wallet stays in the header. */}
          <div className="hero-actions" ref={actionsRef}>
            <Link to="/markets" className="btn btn-primary btn-lg">Explore markets <Icon as={ArrowRight} size="md" /></Link>
            <Link to="/propose" className="btn btn-secondary btn-lg">Create a market</Link>
            <Link to={START} className="hero-start">New to Solana? Get started</Link>
          </div>
          <p className="hero-explain">
            A price is the market’s odds: Yes at 40¢ means a 40% chance. If Yes happens, each Yes share pays 1 USDC; if not, it pays nothing. Anyone can
            propose a question and back the vault that takes the other side.
          </p>
          <ul className="hero-trust" aria-label="What keeps Lantern markets honest">
            <li><Icon as={ShieldCheck} /> Every share backed by 1 USDC</li>
            <li><Icon as={Lock} /> Vaults pay out only by on-chain formula</li>
            <li><Icon as={Scale} /> Outcomes can be challenged before they pay</li>
            <li><Link to="/how-it-works#control">Who controls what</Link></li>
          </ul>
          <ContractLine />
        </div>
      </section>

      {/* Returning visitors: what changed for the markets they follow (nothing shown otherwise). */}
      <div className="container since-wrap"><SinceLastVisit /></div>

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

      <section className="container section funding-section" aria-labelledby="funding-title">
        <div className="section-head">
          <h2 id="funding-title" className="section-heading">Being funded now</h2>
          <Link to="/markets" className="btn btn-ghost">All markets <Icon as={ArrowRight} size="md" /></Link>
        </div>
        {res.status === 'error' && <ErrorState title="Couldn’t load markets" error={res.error} onRetry={res.reload} />}
        <div className="market-grid">
          {res.status === 'loading' && Array.from({ length: 3 }, (_, i) => <MarketCardSkeleton key={i} />)}
          {fundingList.slice(0, 3).map((m) => <MarketCard key={m.id} m={m} />)}
        </div>
        {res.status === 'success' && funding.length === 0 && (
          <p className="muted">Nothing is being funded right now. <Link to="/propose">Propose a market</Link> to start one.</p>
        )}
      </section>

      <section className="container section narrow-section" aria-labelledby="faq-title">
        <h2 id="faq-title" className="section-heading">Questions</h2>
        <dl className="faq">
          {FAQ.map((f) => (
            <div key={f.q} className="faq-item">
              <dt>{f.q}</dt>
              <dd>{f.a}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className={`mobile-action-bar${actionsVisible ? '' : ' is-shown'}`}>
        <Link to="/markets" className="btn btn-primary btn-block btn-lg">Explore markets</Link>
      </div>
    </div>
  );
}
