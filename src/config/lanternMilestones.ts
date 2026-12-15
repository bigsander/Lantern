/**
 * $LANTERN market-cap milestones: market templates that the Markets page strip shows and the Propose
 * form can pre-fill. Start small and switch more on later:
 * - status 'active' offers a milestone (strip link, Propose template); 'upcoming' shows it locked;
 *   'completed' shows it done.
 * - Once a milestone's market is live, paste its market address into activeMarketPubkey. Until then
 *   the strip links the newest market whose question matches the label exactly, and otherwise opens
 *   Propose with the template filled in.
 */
import { LANTERN_SYMBOL } from './lanternToken';

export type MilestoneStatus = 'active' | 'upcoming' | 'completed';

export interface MilestoneTemplate {
  id: string;
  targetMcUsd: number;
  /** The market's question. */
  label: string;
  /** What counts as Yes: pre-filled into the market's rules (they travel in the propose transaction). */
  defaultResolutionRule: string;
  /** The live market's on-chain address, once it exists. */
  activeMarketPubkey?: string;
  status: MilestoneStatus;
}

/** Default rule text; give a milestone its own string instead if it needs different terms. */
const mcRule = (usd: number) =>
  `Resolves YES if the ${LANTERN_SYMBOL} market cap reaches or exceeds $${usd.toLocaleString('en-US')} on DexScreener or Birdeye at any time before trading closes, for the official ${LANTERN_SYMBOL} mint shown on Lantern. Otherwise NO.`;

export const LANTERN_MILESTONES: MilestoneTemplate[] = [
  { id: 'lantern-mc-50k', targetMcUsd: 50_000, label: `Will ${LANTERN_SYMBOL} hit $50k MC?`, defaultResolutionRule: mcRule(50_000), status: 'active' },
  { id: 'lantern-mc-100k', targetMcUsd: 100_000, label: `Will ${LANTERN_SYMBOL} hit $100k MC?`, defaultResolutionRule: mcRule(100_000), status: 'active' },
  { id: 'lantern-mc-250k', targetMcUsd: 250_000, label: `Will ${LANTERN_SYMBOL} hit $250k MC?`, defaultResolutionRule: mcRule(250_000), status: 'upcoming' },
  { id: 'lantern-mc-500k', targetMcUsd: 500_000, label: `Will ${LANTERN_SYMBOL} hit $500k MC?`, defaultResolutionRule: mcRule(500_000), status: 'upcoming' },
  { id: 'lantern-mc-1m', targetMcUsd: 1_000_000, label: `Will ${LANTERN_SYMBOL} hit $1M MC?`, defaultResolutionRule: mcRule(1_000_000), status: 'upcoming' },
];

/** "$50k", "$1M": the target as the strip shows it. */
export const shortUsd = (n: number) => (n >= 1_000_000 ? `$${+(n / 1_000_000).toFixed(2)}M` : `$${+(n / 1_000).toFixed(1)}k`);

export const milestoneById = (id: string | null | undefined) => LANTERN_MILESTONES.find((m) => m.id === id);
