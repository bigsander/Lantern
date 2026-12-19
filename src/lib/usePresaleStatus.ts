import { useEffect, useState } from 'react';
import { PRESALE_ENABLED } from '../config/presale';
import { nextPresaleChangeAt, shownPresaleStatus, type PresaleStatus } from './presale';

/** Longest wait between checks: a sleeping laptop delays timers, and setTimeout can't wait past ~24 days. */
const MAX_WAIT_MS = 60 * 60 * 1000;

/**
 * The presale status for the header link and the banner (null while the presale is switched off). It
 * moves on by itself at PRESALE_START_ISO and PRESALE_END_ISO, without a reload, and is checked again
 * whenever the tab comes back into view. One timer, no ticking clock.
 */
export function usePresaleStatus(): PresaleStatus | null {
  const [status, setStatus] = useState<PresaleStatus | null>(() => (PRESALE_ENABLED ? shownPresaleStatus() : null));
  useEffect(() => {
    if (!PRESALE_ENABLED) return;
    let timer = 0;
    const update = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      setStatus(shownPresaleStatus(now));
      const next = nextPresaleChangeAt(now);
      // A few ms past the boundary, so the check lands on the new side of it.
      if (next != null) timer = window.setTimeout(update, Math.min(next - now + 50, MAX_WAIT_MS));
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') update();
    };
    update();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return status;
}
