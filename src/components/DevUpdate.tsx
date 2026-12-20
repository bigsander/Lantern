import { CalendarDays } from 'lucide-react';
import { devUpdateView } from '../content/roadmap';
import { usePresaleStatus } from '../lib/usePresaleStatus';
import { Icon } from './Icon';
import { SocialLinks } from './SocialLinks';

/**
 * The next development update (NEXT_DEV_UPDATE_DAY in src/content/roadmap.ts): a date for product
 * news, shown on its own, never as a countdown, and never tied to the presale.
 */
export function DevUpdate() {
  const presale = usePresaleStatus();
  const v = devUpdateView();
  if (!v) return null;
  return (
    <aside className="dev-update" aria-labelledby="dev-update-title">
      <span className="dev-update-icon" aria-hidden><Icon as={CalendarDays} size="md" /></span>
      <div className="dev-update-body">
        <p className="section-kicker" id="dev-update-title">{v.label}</p>
        <p className="dev-update-date">{v.date}</p>
        <p className="dev-update-text">{v.text}</p>
        {presale === 'live' && <p className="dev-update-note">A product update: it doesn’t change the presale, which is live now.</p>}
      </div>
      <SocialLinks className="dev-update-social" />
    </aside>
  );
}
