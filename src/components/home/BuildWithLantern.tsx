import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { SOCIAL_LINKS } from '../../content/social';
import { Icon } from '../Icon';
import { SocialLinks } from '../SocialLinks';

/**
 * The community call: the official accounts (src/content/social.ts) and the two ways to help right now.
 * No follower counts, partners or testimonials: none are shown unless they can be checked.
 */
export function BuildWithLantern({ inPage = false }: { inPage?: boolean }) {
  const accounts = SOCIAL_LINKS.filter((s) => s.icon !== 'github');
  return (
    <section className={`${inPage ? '' : 'container '}section build`} aria-labelledby="build-title">
      <div className="build-card">
        <div>
          <p className="section-kicker">Build with Lantern</p>
          <h2 id="build-title" className="section-heading">Help shape the next phase of community-powered prediction markets.</h2>
          <p className="build-text">
            Propose a question you want answered, back a market’s vault, or tell us what to build next.
            {accounts.length > 0 && <> Follow along on {accounts.map((a) => a.label.replace(/^Lantern on /, '')).join(' and ')}.</>}
          </p>
        </div>
        <div className="build-actions">
          <SocialLinks className="build-social" />
          <Link to="/propose" className="btn btn-primary">Propose a market <Icon as={ArrowRight} size="md" /></Link>
          <Link to="/vault" className="btn btn-secondary">Back a vault</Link>
        </div>
      </div>
    </section>
  );
}
