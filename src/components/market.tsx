import type { PointerEvent } from 'react';
import { Link } from 'react-router';
import { Users, Clock } from 'lucide-react';
import type { Market, OutcomeLabel } from '../data/types';
import { IS_DEVNET, NETWORK } from '../config';
import { marketSource, SOURCE_LABEL, SOURCE_TITLE } from '../data/marketSource';
import { fmtCents, fmtCompact, fmtCount, fmtPct, fmtUsdc, noWidow, nowMs } from '../lib/format';
import { Sparkline } from './charts';
import { Skeleton, StageBadge } from './ui';
import { Icon } from './Icon';
import { RelTime } from './RelTime';

/**
 * Put on a container of market cards (onPointerMove): moves the hovered card's soft light to the
 * pointer through two CSS variables. Mouse only; nothing re-renders.
 */
export function trackSpotlight(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== 'mouse') return;
  const card = (e.target as HTMLElement).closest<HTMLElement>('a.market-card');
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty('--mx', `${Math.round(e.clientX - r.left)}px`);
  card.style.setProperty('--my', `${Math.round(e.clientY - r.top)}px`);
}

export function OddsBar({ yes, size = 'md', outcome }: { yes: number; size?: 'md' | 'lg'; outcome?: OutcomeLabel }) {
  const pct = Math.round(yes * 100);
  return (
    <div className={`odds odds-${size}`}>
      <div className="odds-labels">
        <span className="odds-yes">Yes <b className="mono">{fmtCents(yes)}</b>{outcome === 'yes' && ' · won'}</span>
        <span className="odds-no">No <b className="mono">{fmtCents(1 - yes)}</b>{outcome === 'no' && ' · won'}</span>
      </div>
      <div className="odds-track" role="img" aria-label={`Yes ${pct}%, No ${100 - pct}%`}>
        <span className="odds-fill-yes" style={{ width: `${pct}%` }} />
        <span className="odds-fill-no" style={{ width: `${100 - pct}%` }} />
      </div>
    </div>
  );
}

/**
 * "% funded" without rounding a real deposit away: under 1% reads "<1%", under 10% gets one decimal
 * (3.4%), otherwise whole percent. The bar uses the exact ratio.
 */
export function fmtFunded(ratio: number): string {
  if (ratio > 0 && ratio < 0.01) return '<1%';
  return ratio > 0 && ratio < 0.1 ? fmtPct(ratio, 1) : fmtPct(Math.min(ratio, 1));
}

/**
 * Raised of target as a bar. The large size (shown under the big "% funded" figure) adds what's left
 * and, while funding is open, the time left. Any deposit shows at least a sliver, so it never looks empty.
 */
export function FundingProgress({ raised, target, size = 'md', endsAt }: { raised: number; target: number; size?: 'md' | 'lg'; endsAt?: string }) {
  const ratio = target > 0 ? raised / target : 0;
  const pct = Math.min(100, ratio * 100);
  const funded = fmtFunded(ratio);
  const left = Math.max(0, target - raised);
  return (
    <div className={`funding funding-${size}`}>
      <div className="funding-labels">
        <span><b className="mono">{fmtUsdc(raised)}</b> raised</span>
        <span>of <b className="mono">{fmtUsdc(target)}</b> USDC</span>
      </div>
      <div className="funding-track" role="progressbar" aria-valuemin={0} aria-valuemax={target} aria-valuenow={raised} aria-label="Vault funding"
        aria-valuetext={`${funded} funded: ${fmtUsdc(raised)} of ${fmtUsdc(target)} USDC`}>
        <span style={{ width: `${pct}%` }} className={raised > 0 ? 'has-value' : undefined} />
      </div>
      {size === 'lg' && (
        <p className="funding-meta">
          <span><b className="mono">{fmtUsdc(left)}</b> USDC to go</span>
          {endsAt && <span>Ends <RelTime iso={endsAt} /></span>}
        </p>
      )}
    </div>
  );
}

function change7d(m: Market) {
  const h = m.history;
  if (h.length < 169) return 0;
  return h[h.length - 1] - h[h.length - 169];
}

/** Devnet fixtures: the smoke, lifecycle and test markets created by the scripts and the test-market panel. Never on mainnet. */
export function isDevnetFixture(question: string) {
  return IS_DEVNET && /^Devnet (smoke|lifecycle|test)\b/i.test(question);
}

/** Live (mainnet), Devnet or Demo: where a market's data comes from (src/data/marketSource.ts). Nothing in preview builds. */
export function SourceChip({ sample }: { sample?: boolean }) {
  const source = marketSource({ sample }, NETWORK);
  if (source === 'preview') return null;
  return <span className={`source-chip is-${source}`} title={SOURCE_TITLE[source]}>{SOURCE_LABEL[source]}</span>;
}

/** A market about $LANTERN itself (its category, or its question): Lantern never features one. */
export const aboutLantern = (m: Market) => m.category === 'Lantern' || /\$LANTERN\b/i.test(m.question);

const RING_R = 20.25; // 44px box minus the 3.5px stroke, halved
const RING_C = 2 * Math.PI * RING_R;

/** The Yes chance as a ring beside the big percent. Decorative: the percent next to it is what's read out. */
function YesRing({ yes }: { yes: number }) {
  const arc = Math.min(1, Math.max(0, yes)) * RING_C;
  return (
    <svg className="yes-ring" width="44" height="44" viewBox="0 0 44 44" aria-hidden="true" focusable="false">
      <circle className="yes-ring-track" cx="22" cy="22" r={RING_R} fill="none" strokeWidth="3.5" />
      {arc > 0.5 && (
        <circle
          className="yes-ring-arc" cx="22" cy="22" r={RING_R} fill="none" strokeWidth="3.5" strokeLinecap="round"
          strokeDasharray={`${arc.toFixed(2)} ${RING_C.toFixed(2)}`} transform="rotate(-90 22 22)"
        />
      )}
    </svg>
  );
}

const DAY_MS = 86_400_000;
/**
 * Small facts for discovery, from the market's own on-chain dates: "New" for markets proposed in the last
 * 3 days, "Ends soon" when trading or funding ends within 2 days. Never on sample markets: their dates
 * are illustrations, not activity.
 */
function timeChip(m: Market): 'new' | 'soon' | null {
  if (m.sample) return null;
  const now = nowMs();
  const end = m.stage === 'trading' ? Date.parse(m.closesAt) : m.stage === 'funding' ? Date.parse(m.fundingEndsAt) : NaN;
  if (end > now && end - now < 2 * DAY_MS) return 'soon';
  const created = Date.parse(m.createdAt);
  if ((m.stage === 'funding' || m.stage === 'trading') && now - created >= 0 && now - created < 3 * DAY_MS) return 'new';
  return null;
}

export function MarketCard({ m, preview = false, featured = false }: { m: Market; preview?: boolean; featured?: boolean }) {
  const test = isDevnetFixture(m.question);
  const chip = preview ? null : timeChip(m);
  const size = featured ? 'lg' : 'md';
  const spark = featured ? { width: 220, height: 56 } : { width: 128, height: 40 };
  const body = (
    <>
      <div className="card-top">
        <span className="card-tags">
          <span className="card-cat">{m.category}</span>
          {test && <span className="test-chip">Test</span>}
          <SourceChip sample={m.sample} />
          {chip === 'new' && <span className="time-chip is-new">New</span>}
          {chip === 'soon' && <span className="time-chip is-soon"><Icon as={Clock} /> Ends soon</span>}
        </span>
        <StageBadge stage={m.stage} />
      </div>
      <h3 className="card-q">{noWidow(m.question)}</h3>

      {m.stage === 'funding' || m.stage === 'cancelled' ? (
        <>
          <div className="card-figure">
            <div>
              <span className="figure-big mono">{m.stage === 'cancelled' ? 'Not funded' : fmtFunded(m.fundingRaised / m.fundingTarget)}</span>
              <span className="figure-label">{m.stage === 'cancelled' ? 'backers can withdraw in full' : 'funded'}</span>
            </div>
            {m.stage === 'funding' && (
              <div className="figure-side">
                <span className="mono">{m.sharePrice.toFixed(3)}</span>
                <span className="figure-label">USDC / share</span>
              </div>
            )}
          </div>
          <FundingProgress raised={m.fundingRaised} target={m.fundingTarget} size={size} />
        </>
      ) : m.stage === 'resolved' ? (
        <>
          <div className="card-figure">
            <div>
              <span className={`figure-big ${m.outcome === 'yes' ? 'text-yes' : m.outcome === 'no' ? 'text-no' : ''}`}>{m.outcome === 'yes' ? 'Yes' : m.outcome === 'no' ? 'No' : 'Invalid'}</span>
              <span className="figure-label">final result</span>
            </div>
          </div>
          <OddsBar yes={m.yesPrice} outcome={m.outcome} size={size} />
        </>
      ) : (
        <>
          <div className="card-figure">
            <div>
              <div className="figure-value">
                <span className="figure-big mono">{fmtPct(m.yesPrice)}</span>
                <YesRing yes={m.yesPrice} />
              </div>
              <span className="figure-label">{m.stage === 'resolving' ? 'last Yes price' : 'chance of Yes'}</span>
            </div>
            <div className="figure-side">
              <Sparkline points={m.history.slice(-168)} width={spark.width} height={spark.height} area />
              <DeltaText d={change7d(m)} />
            </div>
          </div>
          <OddsBar yes={m.yesPrice} size={size} />
        </>
      )}

      <div className="card-foot">
        {m.stage === 'funding' || m.stage === 'cancelled' ? (
          <>
            <span><Icon as={Users} /> {fmtCount(m.backers)} {m.backers === 1 ? 'backer' : 'backers'}</span>
            <span><Icon as={Clock} /><span>Funding {m.stage === 'cancelled' ? 'ended' : 'ends'} <RelTime iso={m.fundingEndsAt} /></span></span>
          </>
        ) : (
          <>
            {/* Until it settles, the vault's USDC is the market's liquidity: what backs every share and every trade. */}
            <span title={m.stage === 'resolved' ? 'USDC traded' : 'USDC traded · USDC in the vault'}>
              {fmtCompact(m.volume)} traded{m.stage !== 'resolved' && <> · {fmtCompact(m.collateral.vault)} in vault</>}
            </span>
            <span><Icon as={Clock} /><span>{m.stage === 'trading' ? 'Closes' : 'Closed'} <RelTime iso={m.closesAt} /></span></span>
          </>
        )}
      </div>
    </>
  );
  const cls = `market-card${featured ? ' is-featured' : ''}${test ? ' is-test' : ''}`;
  if (preview) return <div className={`${cls} is-preview`} data-cat={m.category}>{body}</div>;
  return (
    <Link to={`/markets/${m.id}`} className={cls} data-cat={m.category}>
      {body}
    </Link>
  );
}

export function DeltaText({ d }: { d: number }) {
  if (Math.abs(d) < 0.0005) return <span className="delta">0.0¢ 7d</span>;
  return (
    <span className={`delta ${d > 0 ? 'is-up' : 'is-down'}`}>
      {d > 0 ? '+' : '−'}{Math.abs(d * 100).toFixed(1)}¢ 7d
    </span>
  );
}

export function MarketCardSkeleton() {
  return (
    <div className="market-card is-skeleton" aria-hidden>
      <div className="card-top"><Skeleton w={60} h={12} /><Skeleton w={64} h={20} /></div>
      <div className="card-q"><Skeleton w="95%" h={18} /><Skeleton w="70%" h={18} /></div>
      <div className="card-figure"><Skeleton w={90} h={32} /><Skeleton w={96} h={32} /></div>
      <div><Skeleton w="100%" h={12} /><Skeleton w="100%" h={8} className="mt-8" /></div>
      <div className="card-foot"><Skeleton w={110} h={12} /><Skeleton w={90} h={12} /></div>
    </div>
  );
}
