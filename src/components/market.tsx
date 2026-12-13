import { Link } from 'react-router';
import { Users, Clock } from 'lucide-react';
import type { Market, OutcomeLabel } from '../data/types';
import { fmtCents, fmtCompact, fmtCount, fmtPct, fmtUsdc, noWidow } from '../lib/format';
import { Sparkline } from './charts';
import { Skeleton, StageBadge } from './ui';
import { Icon } from './Icon';
import { RelTime } from './RelTime';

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

export function FundingProgress({ raised, target, size = 'md' }: { raised: number; target: number; size?: 'md' | 'lg' }) {
  const pct = Math.min(100, (raised / target) * 100);
  return (
    <div className={`funding funding-${size}`}>
      <div className="funding-labels">
        <span><b className="mono">{fmtUsdc(raised)}</b> raised</span>
        <span>of <b className="mono">{fmtUsdc(target)}</b> USDC</span>
      </div>
      <div className="funding-track" role="progressbar" aria-valuemin={0} aria-valuemax={target} aria-valuenow={raised} aria-label="Vault funding">
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function change7d(m: Market) {
  const h = m.history;
  if (h.length < 169) return 0;
  return h[h.length - 1] - h[h.length - 169];
}

export function MarketCard({ m, preview = false }: { m: Market; preview?: boolean }) {
  const body = (
    <>
      <div className="card-top">
        <span className="card-cat">{m.category}</span>
        <StageBadge stage={m.stage} />
      </div>
      <h3 className="card-q">{noWidow(m.question)}</h3>

      {m.stage === 'funding' || m.stage === 'cancelled' ? (
        <>
          <div className="card-figure">
            <div>
              <span className="figure-big mono">{m.stage === 'cancelled' ? 'Not funded' : fmtPct(m.fundingRaised / m.fundingTarget)}</span>
              <span className="figure-label">{m.stage === 'cancelled' ? 'backers can withdraw in full' : 'funded'}</span>
            </div>
            {m.stage === 'funding' && (
              <div className="figure-side">
                <span className="mono">{m.sharePrice.toFixed(3)}</span>
                <span className="figure-label">USDC / share</span>
              </div>
            )}
          </div>
          <FundingProgress raised={m.fundingRaised} target={m.fundingTarget} />
        </>
      ) : m.stage === 'resolved' ? (
        <>
          <div className="card-figure">
            <div>
              <span className={`figure-big ${m.outcome === 'yes' ? 'text-yes' : m.outcome === 'no' ? 'text-no' : ''}`}>{m.outcome === 'yes' ? 'Yes' : m.outcome === 'no' ? 'No' : 'Invalid'}</span>
              <span className="figure-label">final result</span>
            </div>
          </div>
          <OddsBar yes={m.yesPrice} outcome={m.outcome} />
        </>
      ) : (
        <>
          <div className="card-figure">
            <div>
              <span className="figure-big mono">{fmtPct(m.yesPrice)}</span>
              <span className="figure-label">{m.stage === 'resolving' ? 'last Yes price' : 'chance of Yes'}</span>
            </div>
            <div className="figure-side">
              <Sparkline points={m.history.slice(-168)} />
              <DeltaText d={change7d(m)} />
            </div>
          </div>
          <OddsBar yes={m.yesPrice} />
        </>
      )}

      <div className="card-foot">
        {m.stage === 'funding' || m.stage === 'cancelled' ? (
          <>
            <span><Icon as={Users} /> {fmtCount(m.backers)} backers</span>
            <span><Icon as={Clock} /><span>Funding {m.stage === 'cancelled' ? 'ended' : 'ends'} <RelTime iso={m.fundingEndsAt} /></span></span>
          </>
        ) : (
          <>
            <span>{fmtCompact(m.volume)} USDC traded</span>
            <span><Icon as={Clock} /><span>{m.stage === 'trading' ? 'Closes' : 'Closed'} <RelTime iso={m.closesAt} /></span></span>
          </>
        )}
      </div>
    </>
  );
  if (preview) return <div className="market-card is-preview">{body}</div>;
  return (
    <Link to={`/markets/${m.id}`} className="market-card">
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
