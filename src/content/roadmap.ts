/**
 * "The road ahead": Lantern's roadmap, shown on /roadmap and in short on the home page. Edit it here.
 * Rules for keeping it true:
 * - 'completed' only for what is built and live (or verified), with a `done` note saying what and where;
 * - 'in_progress' for work started; 'planned' for everything else;
 * - no dates: none have been set, and the site never invents them.
 * No imports, so tests can check it directly.
 */
export type RoadmapStatus = 'planned' | 'in_progress' | 'completed';

export const STATUS_LABEL: Record<RoadmapStatus, string> = { completed: 'Completed', in_progress: 'In progress', planned: 'Planned' };

export interface RoadmapItem {
  text: string;
  status: RoadmapStatus;
  /** For completed (and some in-progress) items: what exists today, so anyone can check it. */
  done?: string;
}

export interface RoadmapPhase {
  n: string;
  title: string;
  tagline: string;
  items: RoadmapItem[];
}

export const ROADMAP_PHASES: RoadmapPhase[] = [
  {
    n: '01',
    title: 'Trust & transparency',
    tagline: 'Making the foundations stronger.',
    items: [
      { text: 'Clear presale terms and token distribution information', status: 'completed', done: 'Sale terms, the 60 / 30 / 10 split and each distribution step are on the presale page.' },
      { text: 'Transparent explanation of program upgrade authority and multisig controls', status: 'completed', done: '“Who controls what” on How it works lists every key, read live from Solana.' },
      { text: 'Clear security and audit disclosures', status: 'completed', done: 'The site says plainly that no independent audit has been done yet.' },
      { text: 'Better documentation of how markets, vaults and payouts work', status: 'in_progress' },
      { text: 'Clear explanation of the current administrative permissions and their risks', status: 'completed', done: 'Each key’s powers and limits are listed on How it works.' },
    ],
  },
  {
    n: '02',
    title: 'Product development',
    tagline: 'Making Lantern useful before making it bigger.',
    items: [
      { text: 'Improve market creation and funding flows', status: 'in_progress', done: 'The minimum vault target is now 100 USDC (was 1,000).' },
      { text: 'Test the complete trading and market-resolution lifecycle', status: 'in_progress', done: 'Run end to end on devnet, disputes and failed funding included; not yet on mainnet.' },
      { text: 'Clearly distinguish live on-chain activity from demo data', status: 'completed', done: 'Live and Demo markets are separate and labelled, and demo data is never counted in any figure.' },
      { text: 'Improve the trader and liquidity provider experience', status: 'in_progress' },
      { text: 'Keep refining the platform on desktop and mobile', status: 'in_progress' },
      { text: 'Improve the market and vault interfaces', status: 'in_progress' },
    ],
  },
  {
    n: '03',
    title: 'Community & ecosystem',
    tagline: 'Building the people and markets behind Lantern.',
    items: [
      { text: 'Welcome early market creators and liquidity providers', status: 'planned' },
      { text: 'Introduce community-driven market initiatives', status: 'planned' },
      { text: 'Develop community engagement and educational content', status: 'planned' },
      { text: 'Collect user feedback and prioritise improvements', status: 'planned' },
      { text: 'Grow the Lantern ecosystem through real usage', status: 'planned' },
    ],
  },
  {
    n: '04',
    title: 'Future growth',
    tagline: 'Growing the platform through real utility and participation.',
    items: [
      { text: 'Improve the overall market experience', status: 'in_progress' },
      { text: 'Expand community participation', status: 'planned' },
      { text: 'Continue platform development', status: 'in_progress' },
      { text: 'Improve onboarding and user education', status: 'in_progress' },
      { text: 'Prepare additional product and ecosystem milestones', status: 'planned' },
    ],
  },
];

/**
 * The next development update: a date for sharing progress, product improvements and next steps. A
 * product update only: it never changes the presale (src/config/presale.ts), and no feature is promised
 * for it. YYYY-MM-DD, read in UTC and shown as a date: no time, no countdown.
 */
export const NEXT_DEV_UPDATE_DAY = '2026-12-22';

/** "22 December 2026" from YYYY-MM-DD (UTC); '' if it isn't a valid day. */
export function formatUpdateDay(day: string): string {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(ms)
    ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : '';
}

export interface DevUpdateView { label: string; date: string; text: string; upcoming: boolean }

/**
 * What to show about the development update at `now`: up to the end of its day (UTC) it's the next
 * one; after that, the site no longer calls it upcoming and doesn't claim what was shared. null without a valid day.
 */
export function devUpdateView(now = Date.now(), day = NEXT_DEV_UPDATE_DAY): DevUpdateView | null {
  const date = formatUpdateDay(day);
  if (!date) return null;
  const upcoming = now < Date.parse(`${day}T00:00:00Z`) + 86_400_000;
  const short = date.replace(/ \d{4}$/, '');
  return upcoming
    ? { label: 'Next development update', date, upcoming, text: `We’re continuing to build Lantern. On ${short}, we’ll share an update on our development progress, product improvements, and the next steps for the ecosystem.` }
    : { label: 'Development update', date, upcoming, text: 'Updates on development progress and next steps are shared on our channels; the roadmap below shows where each item stands.' };
}

/** A phase is completed when all its items are, in progress once any has started, else planned. */
export function phaseStatus(p: RoadmapPhase): RoadmapStatus {
  if (p.items.length && p.items.every((i) => i.status === 'completed')) return 'completed';
  return p.items.some((i) => i.status !== 'planned') ? 'in_progress' : 'planned';
}

/** How many items of each status, across the given phases. */
export function statusCounts(phases: RoadmapPhase[] = ROADMAP_PHASES): Record<RoadmapStatus, number> {
  const c: Record<RoadmapStatus, number> = { completed: 0, in_progress: 0, planned: 0 };
  for (const p of phases) for (const i of p.items) c[i.status]++;
  return c;
}

/** How the community side will be run: shown with the roadmap. */
export const COMMUNITY_RULES: string[] = [
  'No artificial volume: wash trading, self-trading and repeated transactions don’t count for any reward.',
  'Liquidity the team puts into a market is disclosed as team liquidity.',
  'Any reward follows eligibility rules published before it starts.',
  'No fake purchases, testimonials or figures: every number links to the chain.',
];
