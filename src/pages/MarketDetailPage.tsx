import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowRight, ChevronLeft, Copy, ExternalLink, FileQuestion, Share, Star } from 'lucide-react';
import { api } from '../data/api';
import type { Market } from '../data/types';
import { useAsync } from '../lib/useAsync';
import { useDevStates } from '../lib/devState';
import { fmtCents, fmtCompact, fmtCount, fmtDate, fmtDay, fmtDuration, fmtPct, fmtUsdc, noWidow, relTime } from '../lib/format';
import { RelTime } from '../components/RelTime';
import { CurveChart, PriceChart } from '../components/charts';
import { DeltaText, FundingProgress, OddsBar, fmtFunded, isDevnetFixture } from '../components/market';
import { FundPanel, ResolutionPanel, TradePanel } from '../components/panels';
import { MarketActivity } from '../components/MarketActivity';
import { EmptyState, ErrorState, SampleMarketActions, SegmentedControl, Skeleton, StageBadge } from '../components/ui';
import { BrandLogo, Icon } from '../components/Icon';
import { Address } from '../components/Address';
import { PreviewClock } from '../components/PreviewClock';
import { copyWithToast } from '../lib/clipboard';
import { canNativeShare, nativeShare } from '../lib/share';
import { usePageMeta } from '../lib/pageMeta';
import { getLedger, ledgerOf, useLedgerVersion, wakeAt } from '../protocol/store';
import { InfoTip } from '../components/InfoTip';
import { TxLink } from '../components/TxLink';
import { LEDGER_TOOLS, ON_CHAIN, RESOLVER_COUNCIL_ADDRESS } from '../config';
import { track } from '../lib/analytics';
import { useWatchlist } from '../lib/watchlist';
import { RESOLVER_COUNCIL } from '../protocol/ledger';
import meta from '../meta.json';

type Range = '24h' | '7d' | '30d';
const RANGE_POINTS: Record<Range, number> = { '24h': 24, '7d': 168, '30d': 720 };
const outcomeName = (o?: string) => (o === 'yes' ? 'Yes' : o === 'no' ? 'No' : 'Invalid');

function Breadcrumb({ current }: { current: string }) {
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <Link to="/markets"><Icon as={ChevronLeft} /> Markets</Link>
      <span aria-hidden>/</span>
      <span aria-current="page">{current}</span>
    </nav>
  );
}

function ShareButtons({ m }: { m: Market }) {
  // /m/<number> carries this market's own preview card for X and other link previews
  // (server/share.mjs, image from /api/card), then forwards people to this page.
  const url = `${window.location.origin}/m/${m.num}`;
  const text = m.stage === 'trading' ? `${m.question}\n\nYes ${fmtCents(m.yesPrice)} · No ${fmtCents(1 - m.yesPrice)} on Lantern`
    : m.stage === 'funding' ? `${m.question}\n\nBack its vault on Lantern`
    : m.stage === 'resolved' ? `${m.question}\n\nResolved ${outcomeName(m.outcome)} on Lantern`
    : `${m.question}\n\nOn Lantern`;
  return (
    <div className="share-row">
      <a className="btn btn-secondary" href={`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`} target="_blank" rel="noopener noreferrer"
        onClick={() => track('Market shared', { market: m.id, via: 'x' })}>
        <BrandLogo brand="x" size="md" /> Post to X
      </a>
      <button type="button" className="btn btn-secondary" onClick={() => { copyWithToast(url, 'Market link'); track('Market shared', { market: m.id, via: 'copy' }); }}>
        <Icon as={Copy} size="md" /> Copy market link
      </button>
      {canNativeShare() && (
        <button type="button" className="btn btn-secondary"
          onClick={async () => { if (await nativeShare({ title: m.question, text, url })) track('Market shared', { market: m.id, via: 'native' }); }}>
          <Icon as={Share} size="md" /> Share…
        </button>
      )}
    </div>
  );
}

/** Follow a market: kept in this browser; /markets can filter to it, and the home page says what changed. */
/** Share from the top of the page: the phone's share sheet where there is one, otherwise copy the link. */
function HeaderShare({ m }: { m: Market }) {
  const url = `${window.location.origin}/m/${m.num}`;
  const share = async () => {
    if (canNativeShare() && (await nativeShare({ title: m.question, text: m.question, url }))) track('Market shared', { market: m.id, via: 'native' });
    else if (!canNativeShare()) {
      copyWithToast(url, 'Market link');
      track('Market shared', { market: m.id, via: 'copy' });
    }
  };
  return (
    <button type="button" className="btn btn-ghost btn-sm watch-btn" onClick={share}>
      <Icon as={canNativeShare() ? Share : Copy} /> {canNativeShare() ? 'Share' : 'Copy link'}
    </button>
  );
}

function WatchButton({ id }: { id: string }) {
  const { has, toggle } = useWatchlist();
  const on = has(id);
  return (
    <button type="button" className="btn btn-ghost btn-sm watch-btn" aria-pressed={on} onClick={() => { toggle(id); if (!on) track('Market saved', { market: id }); }}
      title="Find it again under Watching on Markets. Saved in this browser only.">
      <Icon as={Star} /> {on ? 'Watching' : 'Watch'}
    </button>
  );
}

const TIPS: Record<string, string> = {
  Vault: 'The USDC in this market’s vault. It backs every share, so it’s the market’s liquidity: traders buy from it and sell to it.',
  Volume: 'All USDC traded in this market since trading opened, buys and sells together. Not the same as the vault.',
  '24h volume': 'USDC traded in this market in the last 24 hours.',
  'Fees to LPs': 'Trading fees kept in the vault for its backers so far.',
  'Next share price': 'What the next vault share costs on the funding curve. It rises as the vault fills, so earlier backers pay less per share.',
};

function StatGrid({ m }: { m: Market }) {
  const items: [string, string][] =
    m.stage === 'funding' || m.stage === 'cancelled'
      ? [
          ['Stage', m.stage === 'funding' ? 'Funding' : 'Not funded'],
          [m.stage === 'funding' ? 'Funding ends' : 'Funding ended', relTime(m.fundingEndsAt)],
          ['Backers', fmtCount(m.backers)],
          ['Next share price', `${m.sharePrice.toFixed(3)} USDC`],
          ['Trading would close', fmtDate(m.closesAt)],
          ['Proposed', relTime(m.createdAt)],
        ]
      : [
          ['Stage', m.stage === 'trading' ? 'Trading' : m.stage === 'resolving' ? 'Closed, resolving' : `Resolved ${outcomeName(m.outcome)}`],
          [m.stage === 'trading' ? 'Closes' : 'Closed', fmtDate(m.closesAt)],
          ['Vault', `${fmtUsdc(m.collateral.vault)} USDC`],
          ['Volume', `${fmtCompact(m.volume)} USDC`],
          ['24h volume', `${fmtCompact(m.volume24h)} USDC`],
          ['Traders', fmtCount(m.traders)],
          ['Backers', fmtCount(m.backers)],
          ['Fees to LPs', `${fmtUsdc(m.collateral.lpFees, 2)} USDC`],
        ];
  return (
    <dl className="stat-grid">
      {items.map(([k, v]) => (
        <div key={k}><dt>{k}{TIPS[k] && <InfoTip label={k}>{TIPS[k]}</InfoTip>}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}

function ChartCard({ m }: { m: Market }) {
  const [range, setRange] = useState<Range>('7d');
  if (m.stage === 'funding' || m.stage === 'cancelled')
    return (
      <section className="card chart-card" aria-labelledby="curve-title">
        <div className="chart-head">
          <div>
            <h2 id="curve-title" className="section-title">Funding curve</h2>
            <p className="muted">Each vault share costs a little more as the vault fills: 1 USDC for the first, 2 USDC for the last.</p>
          </div>
          <Link to={`/markets/${m.id}/funding`} className="link-quiet">Full curve <Icon as={ArrowRight} /></Link>
        </div>
        <CurveChart target={m.fundingTarget} supplyAtTarget={m.supplyAtTarget} raised={m.fundingRaised} />
      </section>
    );
  const pts = m.history.slice(-RANGE_POINTS[range]);
  const hoursBack = Math.min(RANGE_POINTS[range], pts.length);
  const endIso = m.stage === 'trading' ? new Date().toISOString() : m.closesAt;
  const startIso = new Date(new Date(endIso).getTime() - hoursBack * 3_600_000).toISOString();
  return (
    <section className="card chart-card" aria-labelledby="price-title">
      <div className="chart-head">
        <div>
          <h2 id="price-title" className="section-title">Yes price</h2>
          <p className="chart-now"><span className="text-yes mono">{fmtCents(m.yesPrice)}</span> {pts.length > 1 && <DeltaText d={pts[pts.length - 1] - pts[0]} />}</p>
        </div>
        <SegmentedControl label="Chart range" value={range} onChange={setRange}
          options={[{ value: '24h', label: '24h' }, { value: '7d', label: '7d' }, { value: '30d', label: '30d' }]} />
      </div>
      <PriceChart points={pts} start={fmtDay(startIso)} end={m.stage === 'trading' ? 'Now' : fmtDay(endIso)} />
    </section>
  );
}

/** Shows where every USDC in the vault is, and that each side adds up to the same number of pairs. */
function CollateralCard({ m }: { m: Market }) {
  const c = m.collateral;
  if (!c.pairs) return null;
  const pct = (v: number) => `${((v / c.pairs) * 100).toFixed(2)}%`;
  const Side = ({ name, held, pool, residual }: { name: 'Yes' | 'No'; held: number; pool: number; residual: number }) => (
    <div className="col-side">
      <div className="col-side-head"><span>{name} shares</span><span className="mono">{fmtUsdc(c.pairs, 2)}</span></div>
      <div className="col-bar" role="img" aria-label={`${name}: traders hold ${fmtUsdc(held, 2)}, vault pool ${fmtUsdc(pool, 2)}, LP inventory ${fmtUsdc(residual, 2)}`}>
        <span className={`col-held col-${name.toLowerCase()}`} style={{ width: pct(held) }} />
        <span className="col-pool" style={{ width: pct(pool) }} />
        <span className="col-residual" style={{ width: pct(residual) }} />
      </div>
    </div>
  );
  return (
    <section className="card collateral" aria-labelledby="col-title">
      <h2 id="col-title" className="section-title">Fully collateralised</h2>
      <p className="col-equation" aria-label="One Yes plus one No equals one USDC"><b>1 Yes</b> + <b>1 No</b> = <b>1 USDC</b></p>
      <p className="muted">Every pair of shares is backed by 1 USDC in the vault, and exactly one side pays out. So the vault can always pay every winner, whatever happens.</p>
      <Side name="Yes" held={c.heldYes} pool={c.poolYes} residual={c.residualYes} />
      <Side name="No" held={c.heldNo} pool={c.poolNo} residual={c.residualNo} />
      <ul className="col-legend">
        <li><span className="swatch swatch-held" /> Held by traders</li>
        <li><span className="swatch swatch-pool" /> In the vault’s pool</li>
        <li><span className="swatch swatch-residual" /> LP inventory</li>
      </ul>
      <dl className="col-sum">
        <div><dt>Backing {fmtUsdc(c.pairs, 2)} pairs</dt><dd className="mono">{fmtUsdc(c.pairs, 2)}</dd></div>
        <div><dt>Trading fees owed to LPs</dt><dd className="mono">{fmtUsdc(c.lpFees, 2)}</dd></div>
        <div><dt>Bonds held</dt><dd className="mono">{fmtUsdc(c.bonds, 2)}</dd></div>
        <div className="col-total"><dt>USDC in the vault</dt><dd className="mono">{fmtUsdc(c.vault, 2)}</dd></div>
      </dl>
    </section>
  );
}

/** The market's state machine, with where it is now. */
function Lifecycle({ m }: { m: Market }) {
  const funded = m.stage !== 'funding' && m.stage !== 'cancelled';
  const steps: { title: string; detail: string; state: 'done' | 'now' | 'next' | 'skipped' }[] = [
    { title: 'Proposed', detail: fmtDate(m.createdAt), state: 'done' },
    {
      title: 'Funding',
      detail: m.stage === 'cancelled' ? `Didn’t reach ${fmtUsdc(m.fundingTarget)} USDC` : funded ? `Reached ${fmtUsdc(m.fundingTarget)} USDC` : `${fmtFunded(m.fundingRaised / m.fundingTarget)} of ${fmtUsdc(m.fundingTarget)} USDC, ends ${relTime(m.fundingEndsAt)}`,
      state: m.stage === 'funding' ? 'now' : 'done',
    },
    { title: 'Trading', detail: m.stage === 'trading' ? `Closes ${relTime(m.closesAt)}` : funded ? `Closed ${fmtDate(m.closesAt)}` : `Would close ${fmtDate(m.closesAt)}`, state: m.stage === 'trading' ? 'now' : funded ? 'done' : m.stage === 'cancelled' ? 'skipped' : 'next' },
    {
      title: 'Resolution',
      detail:
        m.resolution === 'awaiting' ? `Resolver proposes by ${fmtDate(m.resolveBy)}`
        : m.resolution === 'proposed' ? `${outcomeName(m.proposedOutcome)} proposed; challenge window ends ${relTime(m.challengeEndsAt!)}`
        : m.resolution === 'disputed' ? `Challenged; arbitrator rules by ${fmtDate(m.arbitrationEndsAt!)}`
        : m.resolution === 'final' ? (m.proposedOutcome ? `${outcomeName(m.proposedOutcome)} proposed, ${fmtDuration(m.acct.challengePeriod)} to challenge` : 'Resolver missed the deadline')
        : `Resolver proposes, then ${fmtDuration(m.acct.challengePeriod)} to challenge`,
      state: m.stage === 'resolving' ? 'now' : m.stage === 'resolved' ? 'done' : m.stage === 'cancelled' ? 'skipped' : 'next',
    },
    { title: 'Settled', detail: m.stage === 'resolved' ? `${outcomeName(m.outcome)} · winners redeem 1 USDC per share` : m.stage === 'cancelled' ? 'Backers withdraw in full' : 'Winners redeem, LPs claim', state: m.stage === 'resolved' || m.stage === 'cancelled' ? 'done' : 'next' },
  ];
  return (
    <section className="card lifecycle" aria-labelledby="life-title">
      <h2 id="life-title" className="section-title">Lifecycle</h2>
      <ol>
        {steps.map((s) => (
          <li key={s.title} className={`life-${s.state}`} aria-current={s.state === 'now' ? 'step' : undefined}>
            <span className="life-dot" aria-hidden />
            <div><b>{s.title}</b><span>{s.detail}</span></div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * How the market resolves, in a fixed order: the rules as written, what Yes / No / Invalid mean, the
 * source, who resolves it and the dates that matter. Only facts from the market account and the
 * protocol's rules; the rules text itself is the proposer's, shown as written.
 */
function Resolution({ m }: { m: Market }) {
  const council = m.resolver === (ON_CHAIN && !m.sample ? RESOLVER_COUNCIL_ADDRESS : RESOLVER_COUNCIL);
  const bond = Number(m.acct.challengeBond) / 1e6;
  const [fullRules, setFullRules] = useState(false);
  const longRules = (m.rules?.length ?? 0) > 420;
  const events = ledgerOf(m).data.events.filter((e) => e.market === m.acct.id);
  const latest = (kind: string) => [...events].reverse().find((e) => e.kind === kind);
  const when = (ts?: number) => (ts ? fmtDate(new Date(ts * 1000).toISOString()) : '');
  const proposed = latest('propose_resolution');
  const challenged = latest('challenge');
  const settled = latest('settle');
  const status: { text: ReactNode; sig?: string } =
    m.stage === 'funding' ? { text: <>Being funded. If the vault reaches its target by {fmtDate(m.fundingEndsAt)}, trading opens; if not, backers withdraw in full and the market never resolves.</> }
    : m.stage === 'cancelled' ? { text: <>Funding didn’t reach the target, so this market won’t resolve. Backers withdraw what they paid in full.</> }
    : m.stage === 'trading' ? { text: <>Open for trading until {fmtDate(m.closesAt)}. The outcome is proposed after trading closes.</> }
    : m.stage === 'resolved' ? { text: <>Settled <b>{outcomeName(m.outcome)}</b>{settled ? <> on {when(settled.ts)}</> : null}. This is final.</>, sig: settled?.sig }
    : m.resolution === 'proposed' ? { text: <><b>{outcomeName(m.proposedOutcome)}</b> proposed{proposed ? <> on {when(proposed.ts)}</> : null}. Anyone can challenge until {fmtDate(m.challengeEndsAt!)}; if no one does, it stands.</>, sig: proposed?.sig }
    : m.resolution === 'disputed' ? { text: <>Challenged{challenged ? <> on {when(challenged.ts)}</> : null}. The arbitrator rules by {fmtDate(m.arbitrationEndsAt!)}; if it doesn’t, the market settles as Invalid.</>, sig: challenged?.sig }
    : m.resolution === 'final' ? { text: m.proposedOutcome ? <><b>{outcomeName(m.proposedOutcome)}</b> stands: the challenge window is over. Anyone can now settle the market on-chain.</> : <>The resolver missed the deadline, so anyone can now settle the market as Invalid.</> }
    : { text: <>Trading closed on {fmtDate(m.closesAt)}. Waiting for the resolver to propose the outcome, by {fmtDate(m.resolveBy)}.</> };
  return (
    <section className="rules" aria-labelledby="rules-title">
      <h2 id="rules-title" className="section-title">How this resolves</h2>
      <dl className="rules-list">
        <div className="rules-wide rules-status">
          <dt>Status</dt>
          <dd>{status.text}{status.sig && <> <TxLink sig={status.sig} /></>}</dd>
        </div>
        <div className="rules-wide">
          <dt>Rules, as written by the proposer</dt>
          <dd className={`rules-text${longRules && !fullRules ? ' is-clamped' : ''}`} id="rules-text">{m.rules || 'This market’s rules text hasn’t loaded, or it was proposed without the rules memo this app reads. Its SHA-256 hash is on the market account either way.'}</dd>
          {longRules && (
            <dd><button type="button" className="link-btn" aria-expanded={fullRules} aria-controls="rules-text" onClick={() => setFullRules((v) => !v)}>{fullRules ? 'Show less' : 'Show the full rules'}</button></dd>
          )}
          {m.rules && ON_CHAIN && !m.sample && <dd className="rules-note">Matches the fingerprint (SHA-256) stored on the market account: the rules can’t change after the market is proposed.</dd>}
        </div>
        <div className="rules-wide">
          <dt>Yes, No or Invalid</dt>
          <dd>
            <b className="text-yes">Yes</b> if the rules above are met, <b className="text-no">No</b> if they aren’t. <b>Invalid</b> if the question can’t be answered
            fairly: every Yes and every No share then pays 0.5 USDC.
          </dd>
        </div>
        <div>
          <dt>Official source</dt>
          <dd>
            {!m.resolutionSource ? <span className="muted">Not given</span> : /^https?:\/\//.test(m.resolutionSource) ? (
              <a href={m.resolutionSource} target="_blank" rel="noopener noreferrer" className="rules-link">
                {m.resolutionSource.replace(/^https?:\/\//, '')} <Icon as={ExternalLink} />
              </a>
            ) : m.resolutionSource}
          </dd>
        </div>
        <div>
          <dt>Resolver</dt>
          <dd>
            {council ? 'Lantern resolver council ' : m.resolver === m.proposer ? 'The market’s proposer ' : ''}
            <Address address={m.resolver} kind="Resolver address" /> · <Link to="/how-it-works#control">Who controls what</Link>
          </dd>
        </div>
        <div className="rules-wide">
          <dt>After it settles</dt>
          <dd>Each winning share redeems for 1 USDC (0.5 for every share on Invalid), here or from your Portfolio. The vault’s backers then claim what’s left.</dd>
        </div>
        <div className="rules-wide">
          <dt>Key dates</dt>
          <dd>
            <ul className="rules-dates">
              <li><span className="muted">Trading closes</span> {fmtDate(m.closesAt)}</li>
              <li><span className="muted">Outcome proposed by</span> {fmtDate(m.resolveBy)}, then {fmtDuration(m.acct.challengePeriod)} for anyone to challenge with a {fmtUsdc(bond)} USDC bond</li>
              <li><span className="muted">If the resolver stays silent</span> anyone can settle the market as Invalid after that date</li>
            </ul>
          </dd>
        </div>
      </dl>
    </section>
  );
}

function RelatedMarkets({ m }: { m: Market }) {
  const live = useLedgerVersion();
  const res = useAsync(api.listMarkets, [], live);
  const related = (res.data ?? [])
    .filter((x) => x.id !== m.id && x.category === m.category && (x.stage === 'funding' || x.stage === 'trading') && !!x.sample === !!m.sample && !isDevnetFixture(x.question))
    .sort((a, b) => b.volume24h + b.funded24h - (a.volume24h + a.funded24h) || +new Date(b.createdAt) - +new Date(a.createdAt))
    .slice(0, 3);
  if (!related.length) return null;
  return (
    <section className="related" aria-labelledby="related-title">
      <div className="related-head">
        <h2 id="related-title" className="section-title">More in {m.category}</h2>
        <Link to={`/markets?cat=${encodeURIComponent(m.category)}`}>See all</Link>
      </div>
      <ul className="related-list">
        {related.map((x) => (
          <li key={x.id}>
            <Link to={`/markets/${x.id}`} className="related-row">
              <span className="related-q">{x.question}</span>
              <span className="related-meta">
                <StageBadge stage={x.stage} />
                <span className="mono">{x.stage === 'trading' ? `Yes ${fmtCents(x.yesPrice)}` : `${fmtFunded(x.fundingRaised / x.fundingTarget)} funded`}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DetailSkeleton() {
  return (
    <div className="detail-layout" aria-busy="true" aria-label="Loading market">
      <div className="detail-head">
        <Skeleton w={120} h={14} />
        <Skeleton w="90%" h={36} className="mt-16" />
        <Skeleton w="60%" h={36} className="mt-8" />
        <Skeleton w={220} h={14} className="mt-16" />
      </div>
      <div className="detail-odds"><Skeleton w="100%" h={56} /></div>
      <aside className="detail-panel">
        <div className="panel">
          <Skeleton w={80} h={20} />
          <Skeleton w="100%" h={44} className="mt-16" />
          <Skeleton w="100%" h={56} className="mt-16" />
          <Skeleton w="100%" h={56} className="mt-16" />
          <Skeleton w="100%" h={90} className="mt-16" />
          <Skeleton w="100%" h={52} className="mt-16" />
        </div>
      </aside>
      <div className="detail-body">
        <div className="card chart-card"><Skeleton w="100%" h={220} /></div>
      </div>
    </div>
  );
}

function describeMarket(m: Market) {
  if (m.stage === 'funding') return `${fmtFunded(m.fundingRaised / m.fundingTarget)} funded. Back this market’s vault on Lantern before Yes/No trading opens, all in USDC on Solana.`;
  if (m.stage === 'cancelled') return `This Lantern market didn’t reach its funding target, so backers withdraw in full.`;
  if (m.stage === 'resolved') return `Resolved ${outcomeName(m.outcome)}. See how this Lantern prediction market played out on Solana.`;
  return `Yes ${fmtCents(m.yesPrice)} · No ${fmtCents(1 - m.yesPrice)}. Trade this prediction market on Lantern, settled in USDC on Solana.`;
}

export default function MarketDetailPage() {
  const { id = '' } = useParams();
  const dev = useDevStates();
  const live = useLedgerVersion();
  const res = useAsync(() => api.getMarket(id), [id, [...dev].join(',')], live);
  const loaded = res.status === 'success' ? res.data : null;
  // Switch stage right at the market's next deadline (close, challenge window…), not at the next poll.
  // Sample markets never change, so they need no wake-up.
  const acct = loaded && !loaded.sample ? loaded.acct : undefined;
  useEffect(() => {
    if (!acct) return;
    const now = getLedger().now();
    const p = acct.proposedTs;
    const next = [acct.fundingDeadline, acct.closeTs, acct.resolveBy + 1, p ? p + acct.challengePeriod : 0, p ? p + acct.challengePeriod + acct.arbitrationPeriod : 0]
      .filter((t) => t > now)
      .sort((a, b) => a - b)[0];
    return next != null && next - now < 3_600 ? wakeAt(next) : undefined;
  }, [acct]);
  // One "Market viewed" per market page opened (not on every refresh of its data).
  const viewed = loaded?.id;
  useEffect(() => {
    if (!viewed || !loaded) return;
    track('Market viewed', { market: viewed, stage: loaded.stage, sample: loaded.sample ? 'yes' : 'no' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per market, not on every data refresh
  }, [viewed]);
  usePageMeta(
    loaded
      ? { title: `${loaded.question} · Lantern`, description: describeMarket(loaded) }
      : res.status === 'success'
        ? meta.routes['404']
        : { title: 'Market · Lantern', description: meta.routes['/markets'].description },
    { noindex: res.status === 'success' && !loaded },
  );

  if (res.status === 'loading')
    return (
      <div className="container page">
        <Breadcrumb current="Loading…" />
        <DetailSkeleton />
      </div>
    );
  if (res.status === 'error')
    return (
      <div className="container page">
        <Breadcrumb current="Market" />
        <ErrorState title="Couldn’t load this market" error={res.error} onRetry={res.reload} />
      </div>
    );
  const m = res.data;
  if (!m)
    return (
      <div className="container page">
        <Breadcrumb current="Not found" />
        <EmptyState icon={<Icon as={FileQuestion} size="lg" />} title="Market not found" action={<Link to="/markets" className="btn btn-primary">Browse markets</Link>}>
          There’s no market at this link. It may have been removed, or the link has a typo. Browse markets to find it.
        </EmptyState>
      </div>
    );

  const fundingLike = m.stage === 'funding' || m.stage === 'cancelled';
  return (
    <div className="container page">
      <div className="detail-layout">
        <div className="detail-head">
          <Breadcrumb current={m.category} />
          <div className="detail-badges"><StageBadge stage={m.stage} /><span className="card-cat">{m.category}</span>{m.sample && <span className="test-chip" title="Shown to illustrate how Lantern works: not on-chain">Sample</span>}<WatchButton id={m.id} />{!m.sample && <HeaderShare m={m} />}</div>
          <h1 className="detail-title">{noWidow(m.question)}</h1>
          <p className="detail-meta">
            Proposed by <Address address={m.proposer} kind="Proposer address" /> · {m.stage === 'trading' ? <>Closes <RelTime iso={m.closesAt} /></> : m.stage === 'funding' ? <>Funding ends <RelTime iso={m.fundingEndsAt} /></> : m.stage === 'cancelled' ? <>Funding ended <RelTime iso={m.fundingEndsAt} /></> : <>Closed <RelTime iso={m.closesAt} /></>}
          </p>
        </div>

        <div className="detail-odds">
          {fundingLike ? (
            <>
              <div className="big-figure"><span className="mono">{fmtFunded(m.fundingRaised / m.fundingTarget)}</span> funded</div>
              <FundingProgress raised={m.fundingRaised} target={m.fundingTarget} size="lg" endsAt={m.stage === 'funding' ? m.fundingEndsAt : undefined} />
            </>
          ) : (
            <>
              <div className="big-figure">
                {m.stage === 'resolved'
                  ? <span className={m.outcome === 'yes' ? 'text-yes' : m.outcome === 'no' ? 'text-no' : ''}>Resolved {outcomeName(m.outcome)}</span>
                  : <><span className="mono">{fmtPct(m.yesPrice)}</span> chance of Yes
                      <InfoTip label="prices">
                        A Yes share costs {fmtCents(m.yesPrice)} and pays 1 USDC if Yes wins, nothing if No wins; a No share costs {fmtCents(1 - m.yesPrice)}.
                        Here Yes + No always add up to 1 USDC, so the Yes price reads as the market’s implied chance. It’s what traders think now, not a guarantee.
                      </InfoTip></>}
              </div>
              <OddsBar yes={m.yesPrice} size="lg" outcome={m.outcome} />
            </>
          )}
        </div>

        <aside className="detail-panel" aria-label="Actions">
          <SampleMarketActions m={m}>
            {m.stage === 'funding' ? <FundPanel m={m} /> : m.stage === 'trading' ? <TradePanel m={m} /> : <ResolutionPanel m={m} />}
          </SampleMarketActions>
          {LEDGER_TOOLS && <PreviewClock m={m} />}
        </aside>

        <div className="detail-body">
          <ChartCard m={m} />
          <StatGrid m={m} />
          <Resolution m={m} />
          <MarketActivity key={m.id} m={m} />
          <CollateralCard m={m} />
          <Lifecycle m={m} />
          {/* Share links go through /m/<number>, which reads the market from the chain: on-chain markets only. */}
          {!m.sample && <ShareButtons m={m} />}
          <RelatedMarkets m={m} />
        </div>
      </div>
    </div>
  );
}
