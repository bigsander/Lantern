import type { ReactNode } from 'react';
import type { LedgerEvent } from '../protocol/ledger';
import { toUsdc } from '../protocol/indexer';
import { fmtShares } from './format';

const sideName = (s?: string) => (s === 'yes' ? 'Yes' : 'No');
const outcomeName = (o?: string) => (o === 'yes' ? 'Yes' : o === 'no' ? 'No' : 'Invalid');

/**
 * One program event in words (market activity, portfolio history), with the USDC it moved; `bond`
 * marks USDC put up as a bond.
 */
export function describeEvent(e: LedgerEvent): { what: ReactNode; usdc?: number; bond?: boolean } {
  const usdc = e.usdc != null ? toUsdc(e.usdc) : undefined;
  const shares = e.shares != null ? fmtShares(toUsdc(e.shares)) : '';
  const side = <span className={e.side === 'yes' ? 'text-yes' : 'text-no'}>{sideName(e.side)}</span>;
  switch (e.kind) {
    case 'propose': return { what: 'Proposed the market', usdc, bond: true };
    case 'fund': return { what: 'Backed the vault', usdc };
    case 'graduate': return { what: 'Filled the vault: trading opened' };
    case 'cancel': return { what: 'Closed funding short of the target' };
    case 'refund': return { what: 'Withdrew a deposit', usdc };
    case 'buy': return { what: <>Bought {shares} {side}</>, usdc };
    case 'sell': return { what: <>Sold {shares} {side}</>, usdc };
    case 'mint': return { what: `Minted ${shares} Yes + No pairs`, usdc };
    case 'merge': return { what: `Merged ${shares} pairs back into USDC`, usdc };
    case 'propose_resolution': return { what: `Proposed ${outcomeName(e.outcome)} as the outcome` };
    case 'challenge': return { what: 'Challenged the proposed outcome', usdc, bond: true };
    case 'settle': return { what: `Settled the market: ${outcomeName(e.outcome)}` };
    case 'redeem': return { what: 'Redeemed shares', usdc };
    case 'claim_lp': return { what: 'Claimed a vault share', usdc };
    case 'claim_bond': return { what: 'Collected a bond', usdc };
  }
}
