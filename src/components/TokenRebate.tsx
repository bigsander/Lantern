import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ArrowRight, Coins, PauseCircle, X } from 'lucide-react';
import { LANTERN_MINT, LANTERN_SYMBOL } from '../config/lanternToken';
import { PRESALE_END_ISO, PRESALE_REOPENS_ON, PRESALE_START_ISO, TOKEN_LAUNCH_DATE, TOKENS_PER_SOL } from '../config/presale';
import { PRESALE_END_MS, PRESALE_START_MS, reopeningText } from '../lib/presale';
import { usePresaleStatus } from '../lib/usePresaleStatus';
import { Icon } from './Icon';
import { LanternUtilityModal, REBATE_PITCH } from './LanternUtility';

/**
 * Each banner has its own "hidden" flag, so hiding one never hides the next: the token banner comes
 * back when the token address changes, and the presale banners are new for each presale window.
 */
const TOKEN_KEY = `lantern-token-banner:${LANTERN_MINT || 'soon'}`;
const UPCOMING_KEY = `lantern-presale-banner:upcoming:${PRESALE_START_ISO || 'tba'}`;
const LIVE_KEY = `lantern-presale-banner:live:${PRESALE_END_ISO}`;
const PAUSED_KEY = `lantern-presale-banner:paused:${PRESALE_REOPENS_ON || 'tba'}`;
/** Pages that already say the presale is paused (the home hero, /presale, /roadmap): no banner there. */
const PAUSE_SAID = ['/', '/presale', '/roadmap'];

/** "31 Dec" and "19:00", in UTC like the rest of the presale's times. */
const dayUtc = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const timeUtc = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
/** "1 January 2027" → "1 Jan 2027". */
export const LAUNCH_SHORT = TOKEN_LAUNCH_DATE.replace(/\b([A-Z][a-z]{2})[a-z]+\b/, '$1');
const RATE = `${TOKENS_PER_SOL.toLocaleString('en-US')} ${LANTERN_SYMBOL} per SOL`;

/** Hidden for good (localStorage), or for this visit when storage is unavailable. */
function useHidden(key: string): [boolean, () => void] {
  const [hiddenThisVisit, setHiddenThisVisit] = useState<string[]>([]);
  let stored = false;
  try {
    stored = localStorage.getItem(key) === '1';
  } catch {
    // No storage: only this visit's choice counts.
  }
  const hide = () => {
    setHiddenThisVisit((keys) => [...keys, key]);
    try {
      localStorage.setItem(key, '1');
    } catch {
      // Not saved: the banner comes back on the next visit.
    }
  };
  return [stored || hiddenThisVisit.includes(key), hide];
}

/**
 * The slim announcement under the header, following the presale (src/config/presale.ts):
 *  - live: the presale is open, with the rate, the closing day and the launch, and "Join Presale";
 *  - upcoming: when it opens, with a link to /presale;
 *  - paused: temporarily paused on the website, the reopening day, and a link to the roadmap;
 *  - otherwise (closed, or switched off): $LANTERN, the USDC-only promise and the holder rebate.
 * The presale banners stay off /presale itself, which already says all of it.
 */
export function TokenBanner() {
  const presale = usePresaleStatus();
  const { pathname } = useLocation();
  const kind = presale === 'live' || presale === 'upcoming' || presale === 'paused' ? presale : 'token';
  const [hidden, hide] = useHidden(kind === 'live' ? LIVE_KEY : kind === 'upcoming' ? UPCOMING_KEY : kind === 'paused' ? PAUSED_KEY : TOKEN_KEY);
  const [open, setOpen] = useState(false);
  const close = (
    <button type="button" className="icon-btn" aria-label={kind === 'token' ? `Hide the ${LANTERN_SYMBOL} banner` : 'Hide the presale banner'} onClick={hide}>
      <Icon as={X} />
    </button>
  );

  if (kind === 'paused') {
    if (hidden || PAUSE_SAID.includes(pathname)) return null;
    return (
      <div className="net-banner token-banner presale-banner is-paused" role="region" aria-label={`${LANTERN_SYMBOL} presale`}>
        <div className="container net-banner-inner">
          <Icon as={PauseCircle} />
          <p>
            <strong>{LANTERN_SYMBOL} presale temporarily paused</strong>
            <span> · {reopeningText()}</span>
            <span className="banner-long"> · We’re focusing on the product, transparency and the community.</span>
          </p>
          <Link to="/roadmap" className="banner-cta">See the roadmap <Icon as={ArrowRight} /></Link>
          {close}
        </div>
      </div>
    );
  }

  if (kind !== 'token') {
    if (hidden || pathname === '/presale') return null;
    return kind === 'live' ? (
      <div className="net-banner token-banner presale-banner" role="region" aria-label={`${LANTERN_SYMBOL} presale`}>
        <div className="container net-banner-inner">
          <span className="live-indicator" aria-hidden />
          <p>
            <strong>{LANTERN_SYMBOL} Presale is LIVE</strong>
            <span className="banner-mid"> · {RATE}</span>
            {Number.isFinite(PRESALE_END_MS) && <span> · Ends {dayUtc(PRESALE_END_MS)}</span>}
            <span className="banner-long"> (Launch {LAUNCH_SHORT})</span>
          </p>
          <Link to="/presale" className="banner-cta">Join Presale <Icon as={ArrowRight} /></Link>
          {close}
        </div>
      </div>
    ) : (
      <div className="net-banner token-banner" role="region" aria-label={`${LANTERN_SYMBOL} presale`}>
        <div className="container net-banner-inner">
          <Icon as={Coins} />
          <p>
            <strong>{LANTERN_SYMBOL} Presale opens soon.</strong>
            {Number.isFinite(PRESALE_START_MS) && (
              <span className="banner-mid"> Opens {dayUtc(PRESALE_START_MS)}, {timeUtc(PRESALE_START_MS)} UTC · {RATE}.</span>
            )}{' '}
            <Link to="/presale" className="banner-link">Presale details <Icon as={ArrowRight} /></Link>
          </p>
          {close}
        </div>
      </div>
    );
  }

  if (hidden && !open) return null;
  return (
    <>
      {!hidden && (
        <div className="net-banner token-banner" role="region" aria-label={`${LANTERN_SYMBOL} token`}>
          <div className="container net-banner-inner">
            <Icon as={Coins} />
            {/* One line on desktop; on smaller screens a shorter sentence, so the banner never takes over the screen. */}
            <p>
              <strong>{LANTERN_SYMBOL} {LANTERN_MINT ? 'is live.' : 'is coming.'}</strong>{' '}
              <span className="banner-long">{REBATE_PITCH}</span>
              <span className="banner-short">Holders get a weekly USDC fee rebate.</span>{' '}
              <button type="button" className="link-btn banner-link" onClick={() => setOpen(true)}>How it works</button>
            </p>
            {close}
          </div>
        </div>
      )}
      {open && <LanternUtilityModal onClose={() => setOpen(false)} />}
    </>
  );
}
