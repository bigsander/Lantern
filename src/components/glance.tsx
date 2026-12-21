import { Link } from 'react-router';
import type { Stats } from '../data/types';
import { fmtCompact } from '../lib/format';
import type { StatItem } from './ui';

/** An amount for a headline figure: anything above zero but under 1 shows as "<1", never as "0". */
export const fmtStatAmount = (n: number) => (n > 0 && n < 1 ? '<1' : fmtCompact(n));

/**
 * "Lantern at a glance" (the home and markets pages), from the chain only. A figure that is zero says
 * so in words, with what changes it, instead of a bare 0: the numbers themselves are never adjusted.
 */
export function glanceItems(data: Stats | undefined, fundingLabel = 'Being funded'): StatItem[] {
  const zero = (n: number | undefined) => data != null && n === 0;
  return [
    {
      label: 'Trading',
      value: data?.live ?? '–',
      empty: zero(data?.live) ? { text: 'None open', hint: 'Opens when a vault is fully funded' } : undefined,
    },
    {
      label: fundingLabel,
      value: data?.funding ?? '–',
      empty: zero(data?.funding) ? { text: 'None open', hint: <Link to="/propose">Propose a market</Link> } : undefined,
    },
    {
      label: 'In vaults',
      value: data ? fmtStatAmount(data.vaultTotal) : '–',
      unit: 'USDC',
      empty: zero(data?.vaultTotal) ? { text: 'Empty', hint: 'Fills as backers fund markets' } : undefined,
    },
    {
      label: '24h volume',
      value: data ? fmtStatAmount(data.volume24h) : '–',
      unit: 'USDC',
      empty: zero(data?.volume24h)
        ? { text: 'No trades', hint: data!.live > 0 ? <Link to="/markets?stage=trading">Make the first trade</Link> : 'Starts once a market opens for trading' }
        : undefined,
    },
  ];
}
