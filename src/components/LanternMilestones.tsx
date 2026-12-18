import { Link } from 'react-router';
import { CheckCircle2, Lock, Target } from 'lucide-react';
import type { Market } from '../data/types';
import { LANTERN_MILESTONES, shortUsd, type MilestoneTemplate } from '../config/lanternMilestones';
import { LANTERN_SYMBOL } from '../config/lanternToken';
import { fmtPct } from '../lib/format';
import { fmtFunded } from './market';
import { Icon } from './Icon';

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The market a milestone links to: the one at activeMarketPubkey, else the newest market (not
 * cancelled) whose question is exactly the milestone's label.
 */
export function milestoneMarket(t: MilestoneTemplate, markets: Market[]): Market | undefined {
  if (t.activeMarketPubkey) {
    const linked = markets.find((m) => m.address === t.activeMarketPubkey);
    if (linked) return linked;
  }
  return markets
    .filter((m) => m.stage !== 'cancelled' && norm(m.question) === norm(t.label))
    .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))[0];
}

function marketState(m: Market): string {
  switch (m.stage) {
    case 'funding': return `Funding ${fmtFunded(m.fundingRaised / m.fundingTarget)}`;
    case 'trading': return `${fmtPct(m.yesPrice)} Yes`;
    case 'resolving': return 'Resolving';
    case 'resolved': return m.outcome ? `Resolved ${m.outcome === 'yes' ? 'Yes' : m.outcome === 'no' ? 'No' : 'Invalid'}` : 'Resolved';
    default: return 'Closed';
  }
}

function Milestone({ t, markets, loading }: { t: MilestoneTemplate; markets: Market[]; loading: boolean }) {
  const target = `${shortUsd(t.targetMcUsd)} MC`;
  if (t.status === 'upcoming')
    return (
      <span className="milestone is-locked" aria-label={`${target}: upcoming`}>
        <span className="milestone-target">{target}</span>
        <span className="milestone-state"><Icon as={Lock} /> Upcoming</span>
      </span>
    );
  const m = milestoneMarket(t, markets);
  if (loading && !m)
    return (
      <span className="milestone" aria-busy="true">
        <span className="milestone-target">{target}</span>
        <span className="skeleton" style={{ width: 56, height: 12 }} />
      </span>
    );
  if (t.status === 'completed')
    return m ? (
      <Link to={`/markets/${m.id}`} className="milestone is-done">
        <span className="milestone-target">{target}</span>
        <span className="milestone-state"><Icon as={CheckCircle2} /> {marketState(m)}</span>
      </Link>
    ) : (
      <span className="milestone is-done">
        <span className="milestone-target">{target}</span>
        <span className="milestone-state"><Icon as={CheckCircle2} /> Done</span>
      </span>
    );
  return m ? (
    <Link to={`/markets/${m.id}`} className="milestone is-active" title={t.label}>
      <span className="milestone-target">{target}</span>
      <span className="milestone-state">{marketState(m)}</span>
    </Link>
  ) : (
    <Link to={`/propose?milestone=${t.id}`} className="milestone is-active" title={`${t.label} Not proposed yet: open it in Propose`}>
      <span className="milestone-target">{target}</span>
      <span className="milestone-state milestone-cta">Propose it</span>
    </Link>
  );
}

/** Compact strip of $LANTERN market-cap milestones: active targets link to their market, upcoming ones show locked. */
export function LanternMilestones({ markets, loading }: { markets: Market[]; loading: boolean }) {
  if (!LANTERN_MILESTONES.length) return null;
  return (
    <section className="milestones" aria-labelledby="milestones-title">
      <h2 id="milestones-title" className="milestones-title"><Icon as={Target} /> {LANTERN_SYMBOL} milestones</h2>
      <ol className="milestone-list">
        {LANTERN_MILESTONES.map((t) => (
          <li key={t.id}><Milestone t={t} markets={markets} loading={loading} /></li>
        ))}
      </ol>
    </section>
  );
}
