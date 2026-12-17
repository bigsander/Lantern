import { useState } from 'react';
import type { Market } from '../data/types';
import { historyBacklog, ledgerOf } from '../protocol/store';
import { fmtUsdc } from '../lib/format';
import { describeEvent } from '../lib/activity';
import { useLanternWallet } from '../wallet/WalletContext';
import { Address } from './Address';
import { RelTime } from './RelTime';
import { TxLink } from './TxLink';

const PAGE = 12;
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
            const d = describeEvent(e);
            return (
              <li key={`${e.ts}-${i}`} className="activity-row">
                <span className="activity-what">{d.what}</span>
                {d.usdc != null && <span className="activity-usdc mono">{fmtUsdc(d.usdc, 2)} USDC{d.bond && ' bond'}</span>}
                <span className="activity-meta">
                  <Address address={e.who} kind="Wallet address" to={`/wallet/${e.who}`} />
                  {e.who === w.address && <span className="tag tag-accent">You</span>}
                  <RelTime iso={new Date(e.ts * 1000).toISOString()} />
                  {e.sig && <TxLink sig={e.sig} />}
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
