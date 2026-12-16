import { useState } from 'react';
import { Link } from 'react-router';
import { X } from 'lucide-react';
import type { LedgerEvent } from '../protocol/ledger';
import { getLedger, useLedgerVersion } from '../protocol/store';
import { previousVisit, useWatchlist } from '../lib/watchlist';
import { useLanternWallet } from '../wallet/WalletContext';
import { RelTime } from './RelTime';
import { Icon } from './Icon';

/** Shorter gaps than this aren't "a last visit", just the same session in another tab. */
const MIN_GAP = 3_600;
const MAX_ITEMS = 5;
const outcomeName = (o?: string) => (o === 'yes' ? 'Yes' : o === 'no' ? 'No' : 'Invalid');

/** What changed for a market someone follows, in words. */
function change(e: LedgerEvent): string | null {
  switch (e.kind) {
    case 'graduate': return 'vault filled, trading is open';
    case 'cancel': return 'funding closed short of the target';
    case 'propose_resolution': return `${outcomeName(e.outcome)} proposed as the outcome`;
    case 'challenge': return 'the proposed outcome was challenged';
    case 'settle': return `settled ${outcomeName(e.outcome)}`;
    default: return null;
  }
}

/**
 * Since your last visit: new markets, and what happened to markets you watch or hold. From the
 * history the app already reads (on-chain markets only), and the browser's own record of when it
 * last visited. Nothing to say, nothing shown.
 */
export function SinceLastVisit() {
  useLedgerVersion();
  const { list } = useWatchlist();
  const w = useLanternWallet();
  const [hidden, setHidden] = useState(() => sessionStorage.getItem('lantern.sinceHidden') === '1');
  if (hidden || previousVisit == null || Date.now() / 1000 - previousVisit < MIN_GAP) return null;

  const l = getLedger();
  const byId = new Map(l.data.markets.map((m) => [m.id, m]));
  const followed = new Set<number>();
  for (const m of l.data.markets) {
    if (list.includes(m.slug)) followed.add(m.id);
    if (w.address) {
      const s = l.shares(m.id, w.address);
      if (s.yes > 0n || s.no > 0n || l.lp(m.id, w.address) || m.proposer === w.address) followed.add(m.id);
    }
  }
  const recent = l.data.events.filter((e) => e.ts > previousVisit!);
  const fresh = recent.filter((e) => e.kind === 'propose' && byId.has(e.market));
  // The latest change per followed market.
  const updates = new Map<number, string>();
  for (const e of recent) {
    const text = followed.has(e.market) ? change(e) : null;
    if (text) updates.set(e.market, text);
  }
  if (!fresh.length && !updates.size) return null;

  const dismiss = () => {
    sessionStorage.setItem('lantern.sinceHidden', '1');
    setHidden(true);
  };
  return (
    <section className="since" aria-labelledby="since-title">
      <div className="since-head">
        <h2 id="since-title" className="since-title">Since your last visit <span className="muted">(<RelTime iso={new Date(previousVisit * 1000).toISOString()} />)</span></h2>
        <button type="button" className="icon-btn" aria-label="Hide what changed since your last visit" onClick={dismiss}><Icon as={X} /></button>
      </div>
      <ul className="since-list">
        {fresh.length > 0 && (
          <li>
            <b>{fresh.length} new market{fresh.length === 1 ? '' : 's'}</b>:{' '}
            {fresh.slice(-MAX_ITEMS).reverse().map((e, i) => {
              const m = byId.get(e.market)!;
              return <span key={m.id}>{i > 0 && ' · '}<Link to={`/markets/${m.slug}`}>{m.question}</Link></span>;
            })}
          </li>
        )}
        {[...updates].slice(-MAX_ITEMS).reverse().map(([id, text]) => {
          const m = byId.get(id)!;
          return <li key={id}><Link to={`/markets/${m.slug}`}>{m.question}</Link>: {text}</li>;
        })}
      </ul>
    </section>
  );
}
