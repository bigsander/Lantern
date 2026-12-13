import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, HandCoins, MessageSquarePlus, Scale } from 'lucide-react';
import { api } from '../data/api';
import { useAsync } from '../lib/useAsync';
import { useLedgerVersion } from '../protocol/store';
import { useDevStates } from '../lib/devState';
import { MarketCard, MarketCardSkeleton } from '../components/market';
import { ErrorState } from '../components/ui';
import { WalletButton } from '../components/shell';
import { useLanternWallet } from '../wallet/WalletContext';
import { PROPOSAL_BOND } from '../config';
import { Icon } from '../components/Icon';
import { ContractLine } from '../components/ContractLine';
import { usePageMeta } from '../lib/pageMeta';
import meta from '../meta.json';
import { noWidow } from '../lib/format';

const STEPS = [
  { icon: MessageSquarePlus, title: 'Propose', text: `Ask a yes/no question with a public source, exact rules and a closing time. A ${PROPOSAL_BOND} USDC bond keeps questions answerable; it comes back unless the market can’t be resolved.` },
  { icon: HandCoins, title: 'Fund', text: 'Backers fill the market’s vault on a curve: 1 USDC per share at the start, 2 at the target. If it isn’t filled in time, everyone withdraws exactly what they paid.' },
  { icon: Scale, title: 'Trade', text: 'At the target, Yes and No open against the vault. Every Yes + No pair is backed by 1 USDC, so each winning share pays exactly 1 USDC.' },
];

const FAQ = [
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
  const w = useLanternWallet();
  const funding = (res.data ?? []).filter((m) => m.stage === 'funding').sort((a, b) => b.fundingRaised / b.fundingTarget - a.fundingRaised / a.fundingTarget);
  const hero = funding[0];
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
      <section className="container hero">
        <div className="hero-copy">
          <h1>{noWidow(meta.pitch)}</h1>
          <p className="lede">Propose a question, back the vault that takes the other side, and trade Yes or No in USDC once it’s funded.</p>
          <div className="hero-actions" ref={actionsRef}>
            {w.status === 'connected' ? (
              <Link to="/markets" className="btn btn-primary btn-lg">Browse markets <Icon as={ArrowRight} size="md" /></Link>
            ) : (
              <WalletButton />
            )}
            <Link to={w.status === 'connected' ? '/propose' : '/markets'} className="btn btn-secondary btn-lg">
              {w.status === 'connected' ? 'Propose a market' : 'Browse markets'}
            </Link>
          </div>
          <ContractLine />
        </div>
        <section className="hero-card" aria-labelledby="hero-card-title">
          <h2 id="hero-card-title" className="sr-only">A market being funded right now</h2>
          {res.status === 'loading' && <MarketCardSkeleton />}
          {hero && <MarketCard m={hero} />}
        </section>
      </section>

      <section className="container section" aria-labelledby="steps-title">
        <h2 id="steps-title" className="section-heading">How a Lantern market comes to life</h2>
        <p className="section-lede">A market is only as honest as what backs it. On Lantern, every share is paid for before it trades, and every answer can be challenged before it pays.</p>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="step card">
              <span className="step-index mono">0{i + 1}</span>
              <Icon as={s.icon} size="lg" className="step-icon" />
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="container section" aria-labelledby="funding-title">
        <div className="section-head">
          <h2 id="funding-title" className="section-heading">Being funded now</h2>
          <Link to="/markets" className="btn btn-ghost">All markets <Icon as={ArrowRight} size="md" /></Link>
        </div>
        {res.status === 'error' && <ErrorState title="Couldn't load markets" error={res.error} onRetry={res.reload} />}
        <div className="market-grid">
          {res.status === 'loading' && Array.from({ length: 3 }, (_, i) => <MarketCardSkeleton key={i} />)}
          {funding.slice(0, 3).map((m) => <MarketCard key={m.id} m={m} />)}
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
        {w.status === 'connected' ? <Link to="/markets" className="btn btn-primary btn-block btn-lg">Browse markets</Link> : <WalletButton block />}
      </div>
    </div>
  );
}
