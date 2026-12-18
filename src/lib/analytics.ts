/**
 * Product analytics: which pages and markets people view, and where they stop between connecting a
 * wallet, proposing, funding and trading. Off unless a provider is set at build time (Vercel env):
 *
 *   VITE_ANALYTICS=umami      VITE_ANALYTICS_ID=<website id>          Umami (cloud.umami.is, or self-hosted: VITE_ANALYTICS_SRC)
 *   VITE_ANALYTICS=plausible  VITE_ANALYTICS_DOMAIN=lanternmarkets.fun Plausible (plausible.io, or self-hosted: VITE_ANALYTICS_SRC)
 *   VITE_ANALYTICS=vercel                                              Vercel Web Analytics (switch it on in the Vercel project)
 *
 * All three are cookieless and count page views themselves, including in-app navigation. The events
 * below carry only an event name and a few labels: a market's link, the action, the wallet app's name,
 * the network. Never a wallet address, an amount, or anything typed into a form. Browsers that send
 * Do Not Track load nothing.
 *
 * Attempts and results are separate events ("Transaction started" vs "Transaction confirmed" /
 * "Transaction failed"), so the funnel shows where people stop.
 */
import { NETWORK } from '../config';

export type AnalyticsEvent =
  | 'Market viewed'
  | 'Wallet connect opened'
  | 'Wallet connected'
  | 'Transaction started'
  | 'Transaction confirmed'
  | 'Transaction failed'
  | 'Market shared'
  | 'Rank shared'
  | 'Search used'
  | 'Filter changed'
  | 'Market saved'
  | 'Returning visitor';

type Props = Record<string, string>;
type Provider = 'umami' | 'plausible' | 'vercel';

const env = import.meta.env;
const PROVIDER = (['umami', 'plausible', 'vercel'] as const).find((p) => p === env.VITE_ANALYTICS) as Provider | undefined;

declare global {
  interface Window {
    umami?: { track: (name: string, data?: Props) => void };
    plausible?: ((name: string, opts?: { props?: Props }) => void) & { q?: unknown[] };
    va?: (...args: unknown[]) => void;
    vaq?: unknown[];
    /** Dev builds: the last events tracked, to check the wiring in the browser console. */
    __lanternEvents?: { name: AnalyticsEvent; props: Props }[];
  }
}

const doNotTrack = () =>
  typeof navigator !== 'undefined' && (navigator.doNotTrack === '1' || (window as { doNotTrack?: string }).doNotTrack === '1');

let ready = false;
/** Events tracked before the provider's script defined its function (Umami has no queue of its own). */
const pending: { name: AnalyticsEvent; props: Props }[] = [];

function send(name: AnalyticsEvent, props: Props) {
  if (PROVIDER === 'umami') {
    if (!window.umami) return void pending.push({ name, props });
    window.umami.track(name, props);
  } else if (PROVIDER === 'plausible') window.plausible?.(name, { props });
  else if (PROVIDER === 'vercel') window.va?.('event', { name, data: props });
}

/** Loads the provider's script, once, if one is configured (production builds only). */
export function initAnalytics() {
  if (ready || !PROVIDER || !env.PROD || typeof document === 'undefined' || doNotTrack()) return;
  const s = document.createElement('script');
  s.defer = true;
  if (PROVIDER === 'umami') {
    if (!env.VITE_ANALYTICS_ID) return console.warn('[analytics] VITE_ANALYTICS=umami needs VITE_ANALYTICS_ID.');
    s.src = env.VITE_ANALYTICS_SRC || 'https://cloud.umami.is/script.js';
    s.dataset.websiteId = env.VITE_ANALYTICS_ID;
    s.onload = () => pending.splice(0).forEach((e) => send(e.name, e.props));
  } else if (PROVIDER === 'plausible') {
    s.src = env.VITE_ANALYTICS_SRC || 'https://plausible.io/js/script.js';
    s.dataset.domain = env.VITE_ANALYTICS_DOMAIN || window.location.hostname;
    // Plausible's own queue: calls made before the script loads are sent once it has.
    window.plausible ??= Object.assign((...args: unknown[]) => void (window.plausible!.q ??= []).push(args), { q: [] as unknown[] });
  } else {
    // Vercel Web Analytics, served from the site itself once it's switched on in the project.
    s.src = '/_vercel/insights/script.js';
    window.va ??= (...args: unknown[]) => void (window.vaq ??= []).push(args);
  }
  document.head.appendChild(s);
  ready = true;
}

/** Records one product event. Does nothing when analytics is off; never throws. */
export function track(name: AnalyticsEvent, props: Props = {}) {
  const all = { network: NETWORK, ...props };
  if (env.DEV) {
    const log = (window.__lanternEvents ??= []);
    log.push({ name, props: all });
    if (log.length > 50) log.shift();
  }
  if (!ready) return;
  try {
    send(name, all);
  } catch {
    // Analytics must never get in the way of the app.
  }
}
