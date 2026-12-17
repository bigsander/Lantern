import { SEASON } from '../config/season';
import { PREVIEW_TOOLS } from '../config';

const KEY = 'lantern.season';

/**
 * Preview tools only (dev and preview builds): `?season=on|off` forces the theme in this browser
 * (`?season=auto` goes back to the dates). The browser tests switch it off this way.
 */
function override(): 'on' | 'off' | null {
  if (!PREVIEW_TOOLS || typeof window === 'undefined') return null;
  try {
    const q = new URLSearchParams(window.location.search).get('season');
    if (q === 'on' || q === 'off') localStorage.setItem(KEY, q);
    else if (q === 'auto') localStorage.removeItem(KEY);
    const v = localStorage.getItem(KEY);
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
}

/** Whether the seasonal theme shows in this visit (decided once, at load). */
export const SEASON_ACTIVE: boolean = (() => {
  const forced = override();
  if (forced) return forced === 'on';
  if (!SEASON.enabled) return false;
  const now = Date.now();
  return now >= Date.parse(SEASON.start) && now < Date.parse(SEASON.end);
})();

/** Marks <html> so season.css applies. Called once from main.tsx. */
export function applySeason() {
  if (SEASON_ACTIVE) document.documentElement.dataset.season = SEASON.theme;
}

/**
 * Snow only where it costs nothing noticeable: not with reduced motion, data saver, or a device
 * reporting 4 CPU cores or fewer. Phone-sized screens get fewer flakes (see Snowfall).
 */
export const SNOW_ALLOWED: boolean = (() => {
  if (!SEASON_ACTIVE || typeof window === 'undefined') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return false;
  if (nav.hardwareConcurrency && nav.hardwareConcurrency <= 4) return false;
  return true;
})();
