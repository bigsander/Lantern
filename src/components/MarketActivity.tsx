import { useState, type ReactNode } from 'react';
import type { Market } from '../data/types';
import type { LedgerEvent } from '../protocol/ledger';
import { toUsdc } from '../protocol/indexer';
import { historyBacklog, ledgerOf } from '../protocol/store';
import { fmtShares, fmtUsdc } from '../lib/format';
import { useLanternWallet } from '../wallet/WalletContext';
import { Address } from './Address';
import { RelTime } from './RelTime';

const PAGE = 12;
const sideName = (s?: string) => (s === 'yes' ? 'Yes' : 'No');
const outcomeName = (o?: string) => (o === 'yes' ? 'Yes' : o === 'no' ? 'No' : 'Invalid');

/** What one event did, and the USDC it moved (a bond is marked as one). */
function describe(e: LedgerEvent): { what: ReactNode; usdc?: number; bond?: boolean } {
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

/**
 * Every recorded event of one market, newest first: from the history the app has already read
 * (no extra RPC calls), so on-chain it fills in as history loads.
 */
export function MarketActivity({ m }: { m: Market }) {
  const w = useLanternWallet();
  const [shown, setShown] = useState(PAGE);
  const events = ledgerOf(m).data.events.filter((e) => e.market === m.acct.id).reverse();
  const loading = !m.sample && historyBacklog() !== 0;
  return (
    <section className="card activity" aria-labelledby="activity-title">
      <div className="activity-head">
        <h2 id="activity-title" className="section-title">Recent activity</h2>
        {events.length > 0 && <span className="muted">{events.length} event{events.length === 1 ? '' : 's'}</span>}
      </div>
      {loading && <p className="panel-hint" role="status"><span className="spinner" aria-hidden /> Older activity is still loading from Solana.</p>}
      {events.length === 0 ? (
        !loading && <p className="muted">Nothing recorded for this market yet.</p>
      ) : (
        <ol className="activity-list">
          {events.slice(0, shown).map((e, i) => {
            const d = describe(e);
            return (
              <li key={`${e.ts}-${i}`} className="activity-row">
                <span className="activity-what">{d.what}</span>
                {d.usdc != null && <span className="activity-usdc mono">{fmtUsdc(d.usdc, 2)} USDC{d.bond && ' bond'}</span>}
                <span className="activity-meta">
                  <Address address={e.who} kind="Wallet address" />
                  {e.who === w.address && <span className="tag tag-accent">You</span>}
                  <RelTime iso={new Date(e.ts * 1000).toISOString()} />
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {events.length > shown && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShown((n) => n + PAGE * 2)}>
          Show more ({events.length - shown} older)
        </button>
      )}
    </section>
  );
}
