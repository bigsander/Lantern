import { FlaskConical } from 'lucide-react';
import { toast } from 'sonner';
import type { Market } from '../data/types';
import { advanceClock, getLedger, resetLedger } from '../protocol/store';
import { Icon } from './Icon';

/** The deadline that would move this market to its next step, if any. */
function nextDeadline(m: Market): { ts: number; label: string } | null {
  const a = m.acct;
  switch (a.state) {
    case 'funding':
      return { ts: a.fundingDeadline, label: 'funding deadline' };
    case 'trading':
      return getLedger().now() < a.closeTs ? { ts: a.closeTs, label: 'close' } : { ts: a.resolveBy + 1, label: 'resolver deadline' };
    case 'resolving':
      return { ts: a.proposedTs + a.challengePeriod, label: 'challenge window' };
    case 'disputed':
      return { ts: a.proposedTs + a.challengePeriod + a.arbitrationPeriod, label: 'arbitration window' };
    default:
      return null;
  }
}

/**
 * Preview tools only: moves the preview ledger's clock so deadlines (funding, close, challenge,
 * arbitration) can be reached without waiting days. Off in production builds.
 */
export function PreviewClock({ m }: { m: Market }) {
  const l = getLedger();
  const offset = l.data.clockOffset;
  const next = nextDeadline(m);
  const days = offset / 86_400;
  return (
    <section className="panel preview-clock" aria-labelledby="clock-title">
      <h2 id="clock-title" className="panel-title"><Icon as={FlaskConical} /> Preview clock</h2>
      <p className="panel-hint">
        {offset ? `Running ${days >= 1 ? `${days.toFixed(1)} days` : `${Math.round(offset / 3_600)} hours`} ahead of real time.` : 'Running on real time.'} Skip ahead to try deadlines.
      </p>
      <div className="preview-clock-row">
        <button type="button" className="btn btn-secondary" onClick={() => advanceClock(3_600)}>+1 hour</button>
        <button type="button" className="btn btn-secondary" onClick={() => advanceClock(86_400)}>+1 day</button>
      </div>
      {next && (
        <button type="button" className="btn btn-secondary btn-block" onClick={() => {
          advanceClock(Math.max(60, next.ts - l.now() + 60));
          toast('Clock moved', { description: `Skipped past the ${next.label}.` });
        }}>
          Skip past the {next.label}
        </button>
      )}
      <button type="button" className="link-btn" onClick={() => {
        resetLedger();
        toast('Preview reset', { description: 'Sample markets rebuilt and the clock is back to real time.' });
      }}>
        Reset preview data
      </button>
    </section>
  );
}
