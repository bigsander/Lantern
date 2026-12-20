import { Link } from 'react-router';
import { ArrowRight, CheckCircle2, Circle, CircleDashed } from 'lucide-react';
import { ROADMAP_PHASES, STATUS_LABEL, phaseStatus, statusCounts, type RoadmapStatus } from '../content/roadmap';
import { Icon } from './Icon';

const STATUS_ICON: Record<RoadmapStatus, typeof Circle> = { completed: CheckCircle2, in_progress: CircleDashed, planned: Circle };

export function StatusPill({ status }: { status: RoadmapStatus }) {
  return <span className={`rm-pill is-${status}`}><Icon as={STATUS_ICON[status]} /> {STATUS_LABEL[status]}</span>;
}

/**
 * The roadmap's four phases (src/content/roadmap.ts). Full on /roadmap: every item with its status.
 * Compact on the home page: each phase's status and how far it has got, with a link to the full page.
 * A timeline in both: a row of milestones on wide screens, a vertical line on phones.
 */
export function Roadmap({ compact = false, headingLevel = 2 }: { compact?: boolean; headingLevel?: 2 | 3 }) {
  const counts = statusCounts();
  const total = counts.completed + counts.in_progress + counts.planned;
  const H = headingLevel === 2 ? 'h3' : 'h4';
  return (
    <div className={`rm${compact ? ' is-compact' : ''}`}>
      <div className="rm-legend" aria-label="Roadmap progress">
        {(['completed', 'in_progress', 'planned'] as const).map((s) => (
          <span key={s} className={`rm-legend-item is-${s}`}><Icon as={STATUS_ICON[s]} /> {STATUS_LABEL[s]} <b className="mono">{counts[s]}</b></span>
        ))}
        <span className="rm-legend-total muted">{counts.completed} of {total} items completed</span>
      </div>
      <ol className="rm-phases">
        {ROADMAP_PHASES.map((p) => {
          const status = phaseStatus(p);
          const done = p.items.filter((i) => i.status === 'completed').length;
          return (
            <li key={p.n} className={`rm-phase is-${status}`}>
              <span className="rm-node" aria-hidden><span className="mono">{p.n}</span></span>
              <div className="rm-card">
                <div className="rm-card-head">
                  <span className="rm-n mono">Phase {p.n}</span>
                  <StatusPill status={status} />
                </div>
                <H className="rm-title">{p.title}</H>
                <p className="rm-tagline">{p.tagline}</p>
                {compact ? (
                  <p className="rm-progress"><b className="mono">{done}</b> of {p.items.length} completed</p>
                ) : (
                  <ul className="rm-items">
                    {p.items.map((i) => (
                      <li key={i.text} className={`rm-item is-${i.status}`}>
                        <Icon as={STATUS_ICON[i.status]} />
                        <div>
                          <span className="rm-item-text">{i.text}</span>
                          <span className="sr-only"> ({STATUS_LABEL[i.status]})</span>
                          {i.done && <span className="rm-item-done">{i.done}</span>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {compact && <Link to="/roadmap" className="btn btn-secondary rm-more">See the full roadmap <Icon as={ArrowRight} size="md" /></Link>}
    </div>
  );
}
