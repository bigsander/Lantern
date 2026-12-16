import { Link, useParams } from 'react-router';
import { ChevronLeft, FileQuestion } from 'lucide-react';
import { api } from '../data/api';
import type { Market } from '../data/types';
import { useAsync } from '../lib/useAsync';
import { useDevStates } from '../lib/devState';
import { fmtPct, fmtShares, fmtUsdc, noWidow } from '../lib/format';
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

/** Every deposit on this market's curve, oldest first, with where it landed. */
function deposits(m: Market) {
  let raised = 0;
  return ledgerOf(m).data.events
    .filter((e) => e.market === m.acct.id && e.kind === 'fund')
    .map((e) => {
      const usdc = toUsdc(e.usdc ?? 0n);
      const shares = toUsdc(e.shares ?? 0n);
      const row = { ts: e.ts, who: e.who, usdc, shares, from: raised, to: raised + usdc };
      raised += usdc;
      return row;
    });
}

function Formula({ m }: { m: Market }) {
  const T = m.fundingTarget;
  const S = m.supplyAtTarget;
  const D = T - S;
  const k = curvePriceAt(T, S, T);
  return (
    <section className="card formula" aria-labelledby="formula-title">
      <h2 id="formula-title" className="section-title">The math, with this market’s numbers</h2>
      <p className="muted">Price rises in a straight line with the number of vault shares sold, from 1 USDC for the first share to {k.toFixed(2)} USDC for the last.</p>
      <dl className="formula-list">
        <div><dt>Shares at the target</dt><dd><code>S = 2·T / (1 + k)</code> = 2 × {fmtUsdc(T)} / {(1 + k).toFixed(0)} = <b className="mono">{fmtShares(S)}</b></dd></div>
        <div><dt>USDC raised at supply s</dt><dd><code>C(s) = s + D·s² / S²</code>, with D = T − S = <b className="mono">{fmtUsdc(D, 2)}</b></dd></div>
        <div><dt>Price of the next share</dt><dd><code>p(s) = 1 + 2·D·s / S²</code> = <b className="mono">{m.sharePrice.toFixed(4)}</b> USDC now</dd></div>
        <div><dt>Check</dt><dd><code>C(S) = S + D = T</code>: the last deposit always lands exactly on {fmtUsdc(T)} USDC, and trading opens in the same transaction.</dd></div>
      </dl>
      <p className="muted">Every vault share has the same claim at settlement, so backers who come early own more of the vault per USDC. Deposits can’t be withdrawn while funding is open, which is why buying ahead of someone can’t be flipped back to them for a profit.</p>
    </section>
  );
}

export default function FundingCurvePage() {
  const { id = '' } = useParams();
  const dev = useDevStates();
  const live = useLedgerVersion();
  const w = useLanternWallet();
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
            <h2 id="backers-title" className="section-title">Deposits</h2>
            {rows.length ? (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th scope="col">When</th><th scope="col">Backer</th><th scope="col" className="num">USDC</th><th scope="col" className="num">Shares</th><th scope="col" className="num">Price paid</th></tr></thead>
                  <tbody>
                    {rows.slice(-20).reverse().map((r) => (
                      <tr key={`${r.ts}-${r.who}-${r.from}`} className={r.who === w.address ? 'is-mine' : undefined}>
                        <td data-label="When"><RelTime iso={new Date(r.ts * 1000).toISOString()} /></td>
                        <td data-label="Backer"><Address address={r.who} kind="Backer address" /></td>
                        <td data-label="USDC" className="num mono">{fmtUsdc(r.usdc, 2)}</td>
                        <td data-label="Shares" className="num mono">{fmtShares(r.shares)}</td>
                        <td data-label="Price paid" className="num mono">{(r.usdc / r.shares).toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="muted">No deposits yet. The first backer pays 1.000 USDC per share.</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
