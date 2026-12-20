import { Link } from 'react-router';
import { ArrowRight, PauseCircle } from 'lucide-react';
import { LANTERN_SYMBOL } from '../../config/lanternToken';
import { PRESALE_END_MS, PRESALE_START_MS, reopeningText } from '../../lib/presale';
import { usePresaleStatus } from '../../lib/usePresaleStatus';
import { Icon } from '../Icon';

const dayUtc = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/**
 * The presale in the home hero, following its status (src/config/presale.ts): visible, but beside the
 * product rather than instead of it. Live: "Presale is LIVE" and Join Presale. Upcoming: when it opens.
 * Paused (the emergency switch): a small note. Ended or switched off: nothing.
 */
export function PresaleStatusNote() {
  const status = usePresaleStatus();
  if (status === 'live') {
    return (
      <div className="hero-presale" role="region" aria-label={`${LANTERN_SYMBOL} presale is live`}>
        <p className="hero-presale-head"><span className="live-indicator" aria-hidden /> <span className="psn-label">Presale is LIVE</span></p>
        <p className="hero-presale-text">
          Become part of the Lantern ecosystem.{Number.isFinite(PRESALE_END_MS) && <span className="muted"> Ends {dayUtc(PRESALE_END_MS)}.</span>}
        </p>
        <Link to="/presale" className="btn btn-primary btn-sm">Join Presale <Icon as={ArrowRight} /></Link>
      </div>
    );
  }
  if (status === 'upcoming') {
    return (
      <Link to="/presale" className="presale-status-note">
        <span className="psn-label">Presale opens soon</span>
        {Number.isFinite(PRESALE_START_MS) && <span className="psn-date">{dayUtc(PRESALE_START_MS)}, UTC</span>}
      </Link>
    );
  }
  if (status === 'paused') {
    return (
      <Link to="/presale" className="presale-status-note" aria-label={`${LANTERN_SYMBOL} presale paused. ${reopeningText()}. Presale details`}>
        <Icon as={PauseCircle} />
        <span className="psn-label">Presale paused</span>
        <span className="psn-date">{reopeningText()}</span>
      </Link>
    );
  }
  return null;
}
