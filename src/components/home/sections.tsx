/**
 * The home page's sections below the first screen, in one chunk loaded after the page: positioning,
 * the two ways to take part, the roadmap, the presale (only while it's open or opening), transparency,
 * the community and the FAQ. Keeps the first load as light as before; the hero and live markets render
 * without waiting for it.
 */
import { faqFor } from '../../content/faq';
import { usePresaleStatus } from '../../lib/usePresaleStatus';
import { DevUpdate } from '../DevUpdate';
import { Roadmap } from '../Roadmap';
import { BuildWithLantern } from './BuildWithLantern';
import { PresaleSummary } from './PresaleSummary';
import { Transparency } from './Transparency';
import { TwoPaths } from './TwoPaths';
import { WhyLantern } from './WhyLantern';

export function ParticipateSections() {
  return (
    <>
      <WhyLantern />
      <TwoPaths />
    </>
  );
}

export function TrustSections() {
  const presale = usePresaleStatus();
  return (
    <>
      <section className="container section road-ahead" aria-labelledby="road-ahead-title">
        <p className="section-kicker">The road ahead</p>
        <h2 id="road-ahead-title" className="section-heading">Building Lantern. One milestone at a time.</h2>
        <DevUpdate />
        <Roadmap compact />
      </section>
      {(presale === 'live' || presale === 'upcoming') && <PresaleSummary />}
      <Transparency />
      <BuildWithLantern />
      <section className="container section narrow-section" aria-labelledby="faq-title">
        <h2 id="faq-title" className="section-heading">Questions</h2>
        <div className="faq">
          {faqFor(presale).map((f) => (
            <details key={f.q} className="faq-item">
              <summary>{f.q}</summary>
              <div className="faq-answer">{f.a}</div>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}
