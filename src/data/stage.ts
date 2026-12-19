import type { MarketAcct } from '../protocol/ledger';
import type { Stage } from './types';

/**
 * The stage the UI shows for a market, from its on-chain state and the time (seconds). No app
 * imports, so the local admin panel (admin/) shows the same stages as the site.
 */
export function stageOf(m: MarketAcct, now: number): Stage {
  switch (m.state) {
    case 'funding':
      return 'funding';
    case 'trading':
      return now < m.closeTs ? 'trading' : 'resolving';
    case 'resolving':
    case 'disputed':
      return 'resolving';
    case 'settled':
      return 'resolved';
    case 'cancelled':
      return 'cancelled';
  }
}
