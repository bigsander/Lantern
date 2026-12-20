import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { COMMUNITY_RULES } from '../content/roadmap';
import { Roadmap } from '../components/Roadmap';
import { BuildWithLantern } from '../components/home/BuildWithLantern';
import { DevUpdate } from '../components/DevUpdate';
import { Icon } from '../components/Icon';
import { usePageMeta } from '../lib/pageMeta';

/** /roadmap: where Lantern is going, phase by phase, with the status of every item. */
export default function RoadmapPage() {
  usePageMeta('/roadmap');
  return (
    <div className="container page roadmap-page">
      <header className="rm-head">
        <p className="section-kicker">The road ahead</p>
        <h1>Building Lantern. One milestone at a time.</h1>
        <p className="lede">
          We’re building the next generation of community-powered prediction markets on Solana. Here’s what we’re working on and where Lantern is heading.
        </p>
      </header>

      <DevUpdate />

      <section aria-label="Roadmap phases">
        <Roadmap />
      </section>
      <p className="rm-footnote muted">
        Roadmap items have no delivery dates yet, so none are shown. “Completed” means built and live on this site, with a note saying what and where.
      </p>

      <section className="rm-rules card" aria-labelledby="rules-title">
        <h2 id="rules-title" className="section-title">How we’ll grow the community</h2>
        <ul>{COMMUNITY_RULES.map((r) => <li key={r}>{r}</li>)}</ul>
        <Link to="/how-it-works" className="btn btn-ghost">How Lantern works <Icon as={ArrowRight} size="md" /></Link>
      </section>

      <BuildWithLantern inPage />
    </div>
  );
}
