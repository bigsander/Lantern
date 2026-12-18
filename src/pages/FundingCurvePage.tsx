import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ChevronLeft, FileQuestion } from 'lucide-react';
import { api } from '../data/api';
import type { Market } from '../data/types';
import { useAsync } from '../lib/useAsync';
import { useDevStates } from '../lib/devState';
import { fmtDate, fmtPct, fmtShares, fmtUsdc, noWidow } from '../lib/format';
import { FundingProgress, fmtFunded } from '../components/market';
import { TxLink } from '../components/TxLink';
import { CurveChart, curvePriceAt } from '../components/charts';
import { FundPanel } from '../components/panels';
import { EmptyState, ErrorState, SampleMarketActions, Skeleton, StageBadge } from '../components/ui';
import { Icon } from '../components/Icon';
import { Address } from '../components/Address';
import { RelTime } from '../components/RelTime';
import { usePageMeta } from '../lib/pageMeta';
import { ledgerOf, useLedgerVersion } from '../protocol/store';
import { toUsdc } from '../protocol/indexer';
import { useLanternWallet } from '../wallet/WalletContext';
import meta from '../meta.json';

/** Deposits listed before "Show all". */
const DEPOSITS_SHOWN = 20;

/** Every deposit on this market's curve, oldest first, with where it landed. */
function deposits(m: Market) {
  let raised = 0;
  return ledgerOf(m).data.events
    .filter((e) => e.market === m.acct.id && e.kind === 'fund')
    .map((e) => {
      const usdc = toUsdc(e.usdc ?? 0n);
      const shares = toUsdc(e.shares ?? 0n);
      const row = { ts: e.ts, who: e.who, usdc, shares, from: raised, to: raised + usdc, sig: e.sig };
      raised += usdc;
      return row;
    });
}

/**
 * How the curve prices shares: a plain summary first, the formulas (unchanged, with this market's
 * numbers) one click away. Every figure comes from the market account or the existing curve helpers.
 */
function Formula({ m }: { m: Market }) {
  const T = m.fundingTarget;
  const S = m.supplyAtTarget;
  const D = T - S;
  const k = curvePriceAt(T, S, T);
  const s = m.lpSupply;
  return (
    <section className="card formula" aria-labelledby="formula-title">
      <h2 id="formula-title" className="section-title">How the share price works</h2>
      <p className="formula-summary">
        Early backers get shares at a lower price. As the vault fills, the price rises steadily: from 1 USDC for the first share
        to {k.toFixed(2)} USDC for the last. Right now the next share costs <b className="mono">{m.sharePrice.toFixed(3)}</b> USDC.
      </p>
      <p className="muted">Every vault share has the same claim at settlement, so backers who come early own more of the vault per USDC. Deposits can’t be withdrawn while funding is open, which is why buying ahead of someone can’t be flipped back to them for a profit.</p>
      <details className="formula-details">
        <summary>Show the math, with this market’s numbers</summary>
        <dl className="formula-vars" aria-label="What the letters mean">
          <div><dt><code>T</code></dt><dd>the vault target: {fmtUsdc(T)} USDC</dd></div>
          <div><dt><code>k</code></dt><dd>the price of the last share: {k.toFixed(2)} USDC (the first costs 1)</dd></div>
          <div><dt><code>S</code></dt><dd>how many shares exist once the target is reached</dd></div>
          <div><dt><code>s</code></dt><dd>shares sold so far: {fmtShares(s)}</dd></div>
          <div><dt><code>D</code></dt><dd>the extra USDC the rising price raises over 1 USDC a share: <code>T − S</code></dd></div>
        </dl>
        <dl className="formula-list">
          <div><dt>Shares at the target</dt><dd><code>S = 2·T / (1 + k)</code> = 2 × {fmtUsdc(T)} / {(1 + k).toFixed(0)} = <b className="mono">{fmtShares(S)}</b></dd></div>
          <div><dt>USDC raised at supply s</dt><dd><code>C(s) = s + D·s² / S²</code>, with D = T − S = <b className="mono">{fmtUsdc(D, 2)}</b></dd></div>
          <div><dt>Price of the next share</dt><dd><code>p(s) = 1 + 2·D·s / S²</code> = <b className="mono">{m.sharePrice.toFixed(4)}</b> USDC now</dd></div>
          <div><dt>Check</dt><dd><code>C(S) = S + D = T</code>: the last deposit always lands exactly on {fmtUsdc(T)} USDC, and trading opens in the same transaction.</dd></div>
        </dl>
      </details>
    </section>
  );
}

export default function FundingCurvePage() {
  const { id = '' } = useParams();
  const dev = useDevStates();
  const live = useLedgerVersion();
  const w = useLanternWallet();
  const [showAll, setShowAll] = useState(false);
  const res = useAsync(() => api.getMarket(id), [id, [...dev].join(',')], live);
  const loaded = res.status === 'success' ? res.data : null;
  usePageMeta(
    loaded
      ? { title: `Funding curve: ${loaded.question} · Lantern`, description: `${fmtPct(loaded.fundingRaised / loaded.fundingTarget)} of a ${fmtUsdc(loaded.fundingTarget)} USDC vault funded on Lantern’s bonding curve. Next vault share: ${loaded.sharePrice.toFixed(3)} USDC.` }
      : res.status === 'success' ? meta.routes['404'] : { title: 'Funding curve · Lantern', description: meta.routes['/markets'].description },
    { noindex: res.status === 'success' && !loaded },
  );

  if (res.status === 'loading')
    return <div className="container page"><Skeleton w="60%" h={36} /><Skeleton w="100%" h={300} className="mt-16" /></div>;
  if (res.status === 'error')
    return <div className="container page"><ErrorState title="Couldn’t load this market" error={res.error} onRetry={res.reload} /></div>;
  const m = res.data;
  if (!m)
    return (
      <div className="container page">
        <EmptyState icon={<Icon as={FileQuestion} size="lg" />} title="Market not found" action={<Link to="/markets" className="btn btn-primary">Browse markets</Link>}>
          There’s no market at this link. Browse markets to find it.
        </EmptyState>
      </div>
    );

  const rows = deposits(m);
  const depositors = new Set(rows.map((r) => r.who)).size;
  const totalDeposited = rows.reduce((a, r) => a + r.usdc, 0);
  const mine = w.address ? rows.filter((r) => r.who === w.address) : [];
  const sold = m.lpSupply;
  const avg = sold ? m.fundingRaised / sold : 1;

  return (
    <div className="container page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to={`/markets/${m.id}`}><Icon as={ChevronLeft} /> Back to the market</Link>
      </nav>
      <div className="detail-layout">
        <div className="detail-head">
          <div className="detail-badges"><StageBadge stage={m.stage} /><span className="card-cat">Funding curve</span>{m.sample && <span className="test-chip">Sample</span>}</div>
          <h1 className="detail-title">{noWidow(m.question)}</h1>
          <p className="detail-meta">{m.stage === 'funding' ? <>Funding ends <RelTime iso={m.fundingEndsAt} /></> : m.stage === 'cancelled' ? 'Funding ended without reaching the target' : 'Fully funded: trading opened when the last share was sold'}</p>
        </div>
        {(m.stage === 'funding' || m.stage === 'cancelled') && (
          <div className="detail-odds">
            <div className="big-figure"><span className="mono">{fmtFunded(m.fundingRaised / m.fundingTarget)}</span> funded</div>
            <FundingProgress raised={m.fundingRaised} target={m.fundingTarget} size="lg" endsAt={m.stage === 'funding' ? m.fundingEndsAt : undefined} />
          </div>
        )}
        <aside className="detail-panel" aria-label="Fund">
          {m.stage === 'funding' ? <SampleMarketActions m={m}><FundPanel m={m} showCurveLink={false} /></SampleMarketActions> : (
            <section className="panel">
              <h2 className="panel-title">{m.stage === 'cancelled' ? 'Funding closed' : 'Fully funded'}</h2>
              <p className="panel-lede">{m.stage === 'cancelled' ? 'This vault didn’t reach its target, so backers withdraw exactly what they paid.' : 'This vault reached its target. Its shares now earn trading fees and settle with the market.'}</p>
              <Link to={`/markets/${m.id}`} className="btn btn-secondary btn-block">Go to the market</Link>
            </section>
          )}
        </aside>
        <div className="detail-body">
          <section className="card chart-card" aria-labelledby="curve-title">
            <h2 id="curve-title" className="section-title">Price per vault share</h2>
            <CurveChart target={m.fundingTarget} supplyAtTarget={m.supplyAtTarget} raised={m.fundingRaised} mine={mine} height={300} />
            {mine.length > 0 && <p className="muted curve-note"><span className="swatch swatch-mine" /> Where your deposits landed on the curve</p>}
          </section>
          <dl className="stat-grid">
            <div><dt>Raised</dt><dd>{fmtUsdc(m.fundingRaised, 2)} of {fmtUsdc(m.fundingTarget)}</dd></div>
            <div><dt>Shares sold</dt><dd>{fmtShares(sold)} of {fmtShares(m.supplyAtTarget)}</dd></div>
            <div><dt>Next share</dt><dd>{m.sharePrice.toFixed(3)} USDC</dd></div>
            <div><dt>Average so far</dt><dd>{avg.toFixed(3)} USDC</dd></div>
            <div><dt>Last share</dt><dd>{curvePriceAt(m.fundingTarget, m.supplyAtTarget, m.fundingTarget).toFixed(2)} USDC</dd></div>
            <div><dt>Backers</dt><dd>{m.backers}</dd></div>
          </dl>
          <Formula m={m} />
          <section className="card" aria-labelledby="backers-title">
            <div className="deposits-head">
              <h2 id="backers-title" className="section-title">Deposits</h2>
              {rows.length > 0 && (
                <p className="deposits-sum">
                  <b className="mono">{rows.length}</b> deposit{rows.length === 1 ? '' : 's'} from <b className="mono">{depositors}</b> wallet{depositors === 1 ? '' : 's'},{' '}
                  <b className="mono">{fmtUsdc(totalDeposited, 2)}</b> USDC in all
                </p>
              )}
            </div>
            {rows.length ? (
              <>
                <div className="table-wrap">
                  <table className="data-table deposits-table">
                    <thead><tr><th scope="col">When</th><th scope="col">Backer</th><th scope="col" className="num">USDC</th><th scope="col" className="num">Shares</th><th scope="col" className="num">Price paid</th><th scope="col"><span className="sr-only">Transaction</span></th></tr></thead>
                    <tbody>
                      {(showAll ? rows : rows.slice(-DEPOSITS_SHOWN)).slice().reverse().map((r) => {
                        const iso = new Date(r.ts * 1000).toISOString();
                        return (
                          <tr key={`${r.ts}-${r.who}-${r.from}`} className={r.who === w.address ? 'is-mine' : undefined}>
                            <td data-label="When"><span title={fmtDate(iso)}><RelTime iso={iso} /></span></td>
                            <td data-label="Backer"><Address address={r.who} kind="Backer address" to={`/wallet/${r.who}`} />{r.who === w.address && <span className="tag tag-accent">You</span>}</td>
                            <td data-label="USDC" className="num mono">{fmtUsdc(r.usdc, 2)}</td>
                            <td data-label="Shares" className="num mono">{fmtShares(r.shares)}</td>
                            <td data-label="Price paid" className="num mono">{(r.usdc / r.shares).toFixed(3)}</td>
                            <td data-label="Transaction" className="deposit-tx">{r.sig ? <TxLink sig={r.sig} /> : <span className="muted" aria-label="No transaction link">–</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {rows.length > DEPOSITS_SHOWN && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowAll((v) => !v)}>
                    {showAll ? `Show the latest ${DEPOSITS_SHOWN}` : `Show all ${rows.length} deposits`}
                  </button>
                )}
              </>
            ) : <p className="muted">No deposits yet. The first backer pays 1.000 USDC per share.</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
