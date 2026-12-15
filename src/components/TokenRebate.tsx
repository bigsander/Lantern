import { useState } from 'react';
import { Coins, X } from 'lucide-react';
import { LANTERN_MINT, LANTERN_SYMBOL } from '../config/lanternToken';
import { Icon } from './Icon';
import { LanternUtilityModal, REBATE_PITCH } from './LanternUtility';

/** Shown again when the token address changes (so the launch is announced even after a dismissal). */
const DISMISS_KEY = `lantern-token-banner:${LANTERN_MINT || 'soon'}`;

/** Slim announcement under the header: the token, the USDC-only promise and the holder rebate. */
export function TokenBanner() {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [open, setOpen] = useState(false);
  if (hidden && !open) return null;
  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Not saved: the banner comes back on the next visit.
    }
  };
  return (
    <>
      {!hidden && (
        <div className="net-banner token-banner" role="region" aria-label={`${LANTERN_SYMBOL} token`}>
          <div className="container net-banner-inner">
            <Icon as={Coins} />
            <p>
              <strong>{LANTERN_SYMBOL} {LANTERN_MINT ? 'is live.' : 'is coming.'}</strong> Trading stays 100% USDC. {REBATE_PITCH}
            </p>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => setOpen(true)}>How it works</button>
            <button type="button" className="icon-btn" aria-label={`Hide the ${LANTERN_SYMBOL} banner`} onClick={dismiss}><Icon as={X} /></button>
          </div>
        </div>
      )}
      {open && <LanternUtilityModal onClose={() => setOpen(false)} />}
    </>
  );
}
