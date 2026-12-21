import { useState } from 'react';
import { Link } from 'react-router';
import { SourceChip } from '../components/market';
import { Coins, Gauge, Layers, Rocket } from 'lucide-react';
import { api } from '../data/api';
import { useAsync } from '../lib/useAsync';
import { useDevStates } from '../lib/devState';
import { fmtCompact, fmtPct, fmtShares, fmtSigned, fmtUsdc, signClass } from '../lib/format';
import { fmtStatAmount } from '../components/glance';
import { EmptyState, ErrorState, PageIntro, Skeleton, StageBadge, StatRow } from '../components/ui';
import { Icon } from '../components/Icon';
import { usePageMeta } from '../lib/pageMeta';
import { useLedgerVersion } from '../protocol/store';
import { useLanternWallet } from '../wallet/WalletContext';
import { LP_FEE_SHARE, TRADE_FEE } from '../config';
import { EARLY_LP_MIN_BALANCE, LANTERN_MINT, LANTERN_SYMBOL } from '../config/lanternToken';
import { LanternUtilityModal, REBATE_PITCH, fmtTokens } from '../components/LanternUtility';
import { EarlyLpStatus } from '../components/EarlyLpStatus';

function YourStakes({ address }: { address: string }) {
  const live = useLedgerVersion();
  const res = useAsync(() => api.getPortfolio(address), [address], live);
  if (res.status !== 'success' || !res.data.stakes.length) return null;
  return (
    <section aria-labelledby="mine-title" className="vault-section">
      <h2 id="mine-title" className="section-title">Your vault stakes</h2>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th scope="col">Market</th><th scope="col" className="num">Put in</th><th scope="col" className="num">Shares</th><th scope="col" className="num">Of vault</th><th scope="col" className="num">Value now</th><th scope="col" className="num">P/L</th></tr></thead>
          <tbody>
            {res.data.stakes.map((s) => (
              <tr key={s.marketId}>
                <td data-label="Market"><Link to={`/markets/${s.marketId}`} className="row-link">{s.question}</Link> <StageBadge stage={s.stage} /></td>
                <td data-label="Put in" className="num mono">{fmtUsdc(s.funded, 2)}</td>
                <td data-label="Shares" className="num mono">{fmtShares(s.shares)}</td>
                <td data-label="Of vault" className="num mono">{fmtPct(s.shareOfVault, 1)}</td>
                <td data-label="Value now" className="num mono">{fmtUsdc(s.value, 2)}</td>
                <td data-label="P/L" className={`num mono ${signClass(s.value - s.funded)}`}>{s.stage === 'funding' ? '–' : fmtSigned(s.value - s.funded)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const TOKEN = [
  {
    icon: Coins, title: 'Weekly fee rebate',
    body: `${REBATE_PITCH} Three tiers by balance; it comes out of the protocol’s part, never the LPs’.`,
  },
  { icon: Gauge, title: 'Lower trading fees', body: `Planned, not built yet: staking tiers that cut the trade fee from ${fmtPct(TRADE_FEE, 1)} to 1.25% or 1.0%. The discount comes out of the protocol’s part, never the LPs’.` },
  { icon: Rocket, title: 'Early LP access', body: `Holders of ${fmtTokens(EARLY_LP_MIN_BALANCE)}+ ${LANTERN_SYMBOL} are marked Early LP on vaults being funded. Planned: a short holder-only window when each vault opens, with a per-wallet cap so no one can take the cheapest shares wholesale.` },
  { icon: Layers, title: 'LP boost', body: 'Planned, not built yet: part of the protocol’s fees paid on top to LPs who also stake, so other LPs aren’t diluted.' },
];

export default function VaultPage() {
  usePageMeta('/vault');
  const [tokenInfo, setTokenInfo] = useState(false);
  const dev = useDevStates();
  const live = useLedgerVersion();
  const w = useLanternWallet();
  const res = useAsync(api.listVaults, [[...dev].join(',')], live);
  const rows = res.data ?? [];
  // Totals are on-chain only: sample vaults (config: INCLUDE_SEED_MARKETS_ON_MAINNET) are listed, never counted.
  const real = rows.filter((r) => !r.sample);
  // Sample vaults are kept apart: on-chain vaults by default, demo ones only on request.
  const [showDemo, setShowDemo] = useState(false);
  const demoCount = rows.length - real.length;
  const shown = showDemo ? rows : real;
  const open = real.filter((r) => r.stage === 'trading' || r.stage === 'resolving' || r.stage === 'funding');
  // Headline: the USDC the open vaults hold (the home page's "In vaults"); underneath, what backers put in.
  const total = open.reduce((a, r) => a + r.size, 0);
  const held = open.reduce((a, r) => a + r.held, 0);
  const fees = real.reduce((a, r) => a + r.lpFees, 0);
  const active = real.filter((r) => r.stage === 'trading' || r.stage === 'resolving').length;
  const funding = real.filter((r) => r.stage === 'funding').length;
  // Zero said in words, only once the vaults have loaded (a failed read is never shown as "empty").
  const zero = (n: number) => res.status === 'success' && n === 0;

  return (
    <div className="container page">
      <PageIntro
        title="Vaults"
        lede="Every market has its own USDC vault. Backers fund it on a curve, it takes the other side of every trade, and at settlement it pays out by formula: there’s no admin withdrawal. Only an upgrade of the program could change those rules."
      />
      <EarlyLpStatus />
      <StatRow label="Vault totals" mobileCols={2} loading={res.status === 'loading'} items={[
        { label: 'In open vaults', value: fmtStatAmount(held), unit: 'USDC', hint: held > total ? `${fmtStatAmount(total)} from backers, the rest bonds and traders’ USDC` : undefined, empty: zero(held) ? { text: 'Empty', hint: 'Fills as backers fund markets' } : undefined },
        { label: 'Fees earned by LPs', value: fmtUsdc(fees, 2), unit: 'USDC', empty: zero(fees) ? { text: 'None yet', hint: 'Vaults earn 1.2% of every trade' } : undefined },
        { label: 'Trading or resolving', value: String(active), empty: zero(active) ? { text: 'None open', hint: 'Opens when a vault is fully funded' } : undefined },
        { label: 'Funding now', value: String(funding), empty: zero(funding) ? { text: 'None open', hint: <Link to="/propose">Propose a market</Link> } : undefined },
      ]} />

      {w.status === 'connected' && w.address && <YourStakes address={w.address} />}

      <section aria-labelledby="all-title" className="vault-section">
        <h2 id="all-title" className="section-title">All vaults</h2>
        {demoCount > 0 && (
          <p className="page-note">
            {showDemo ? 'Vaults marked Demo are simulated: not on Solana, no real money, and never counted in the totals.' : `Showing on-chain vaults only (${real.length}).`}{' '}
            <button type="button" className="link-btn" onClick={() => setShowDemo(!showDemo)}>{showDemo ? 'Hide demo vaults' : `Show ${demoCount} demo vaults`}</button>
          </p>
        )}
        {res.status === 'error' ? <ErrorState title="Couldn’t load vaults" error={res.error} onRetry={res.reload} />
          : res.status === 'loading' ? <div className="table-wrap" aria-busy="true"><Skeleton w="100%" h={180} /></div>
          : !shown.length ? <EmptyState title="No vaults yet" action={<Link to="/propose" className="btn btn-primary">Propose a market</Link>}>Each proposed market opens a vault. Propose one to start.</EmptyState>
          : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th scope="col">Market</th><th scope="col" className="num">Vault</th><th scope="col" className="num">LP fees</th><th scope="col" className="num">LP value now</th><th scope="col" className="num">Backers</th><th scope="col" className="num">Volume</th></tr></thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.marketId}>
                      <td data-label="Market"><Link to={`/markets/${r.marketId}`} className="row-link">{r.question}</Link> <StageBadge stage={r.stage} /> <SourceChip sample={r.sample} /></td>
                      <td data-label="Vault" className="num mono">{fmtUsdc(r.size)}</td>
                      <td data-label="LP fees" className="num mono">{fmtUsdc(r.lpFees, 2)}</td>
                      <td data-label="LP value now" className="num mono">{r.stage === 'funding' ? '–' : fmtUsdc(r.value)}</td>
                      <td data-label="Backers" className="num mono">{r.backers}</td>
                      <td data-label="Volume" className="num mono">{fmtCompact(r.volume)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>

      <section aria-labelledby="lp-title" className="vault-section">
        <h2 id="lp-title" className="section-title">How backing a vault works</h2>
        <ol className="facts">
          <li><b>You buy vault shares on a curve.</b> The first share costs 1 USDC, the last 2 USDC. Early backers own more per USDC.</li>
          <li><b>Trading opens at the target.</b> The vault turns every USDC into one Yes and one No, and sells them to traders. It holds whichever side traders don’t.</li>
          <li><b>You earn {fmtPct(LP_FEE_SHARE)} of trading fees.</b> That’s {fmtPct(TRADE_FEE * LP_FEE_SHARE, 1)} of every trade, kept in the vault for its backers.</li>
          <li><b>You can lose.</b> The vault is the counterparty, so if traders are right more often than the fees cover, vault shares end up worth less than you paid.</li>
          <li><b>Settlement is a formula.</b> Your claim is your share of what the vault holds after winners are paid. If funding fails, you get back exactly what you put in. Once trading opens, a stake stays in the vault until the market settles.</li>
          <li><b>Money leaves a vault only by formula.</b> The program has no admin withdrawal: USDC leaves only as refunds, sales, merges, redemptions, backer and bond claims to whoever is owed them, plus the protocol’s {fmtPct(TRADE_FEE * (1 - LP_FEE_SHARE), 1)} fee to the treasury, and each move is checked against everything the vault owes. That’s the published source; the deployed build hasn’t been independently verified or audited.</li>
          <li><b>The rules can still change by upgrade.</b> Settings changes only apply to markets proposed afterwards, but the program’s upgrade authority can replace the program itself, rules included. <Link to="/how-it-works#control">Who controls what</Link></li>
        </ol>
      </section>

      <section aria-labelledby="token-title" className="vault-section">
        <h2 id="token-title" className="section-title">{LANTERN_SYMBOL}</h2>
        <p className="muted">
          {LANTERN_MINT ? 'The fee rebate and Early LP badge are live; the rest is planned.' : 'Token launching soon.'} Lantern itself runs 100% in USDC, and
          nothing on this page is an offer of the token.{' '}
          <button type="button" className="link-btn" onClick={() => setTokenInfo(true)}>Tiers and the weekly rebate</button>
        </p>
        {tokenInfo && <LanternUtilityModal onClose={() => setTokenInfo(false)} />}
        <div className="token-grid">
          {TOKEN.map((t) => (
            <div className="card token-card" key={t.title}>
              <Icon as={t.icon} size="md" />
              <h3>{t.title}</h3>
              <p>{t.body}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
