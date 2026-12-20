import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { ON_CHAIN } from '../../config';
import {
  HARD_CAP_SOL, MAX_CONTRIBUTION_SOL, MIN_CONTRIBUTION_SOL, PRESALE_MULTISIG_LABEL, SOFT_CAP_SOL, SUPPLY_SPLIT_PCT, TOKEN_LAUNCH_DATE,
  TOKENS_PER_SOL,
} from '../../config/presale';
import { LANTERN_SYMBOL } from '../../config/lanternToken';
import { isPresaleAddressSet, shownPresaleStatus } from '../../lib/presale';
import { readVaultLamports } from '../../lib/presaleReads';
import { Icon } from '../Icon';
import { PresaleMilestone } from '../PresaleMilestone';

const n = (v: number) => v.toLocaleString('en-US');

/** The vault's balance, read now and every 60 s while the tab is visible (null until read). */
export function useVaultLamports() {
  const reads = ON_CHAIN && isPresaleAddressSet();
  const [state, setState] = useState<{ value: bigint | null; loading: boolean }>({ value: null, loading: reads });
  useEffect(() => {
    if (!reads) return;
    let live = true;
    const load = () => readVaultLamports().then(
      (value) => live && setState({ value, loading: false }),
      () => live && setState((s) => ({ ...s, loading: false })),
    );
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [reads]);
  return state;
}

export function useClock(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** The presale in one card on the home page: progress, the terms that matter, and the way in. */
export function PresaleSummary() {
  const now = useClock(30_000);
  const status = shownPresaleStatus(now);
  const vault = useVaultLamports();
  return (
    <section className="container section presale-summary" aria-labelledby="presale-summary-title">
      <div className="section-head">
        <div>
          <p className="section-kicker">{LANTERN_SYMBOL} presale</p>
          <h2 id="presale-summary-title" className="section-heading">Tokenomics and presale</h2>
        </div>
        <Link to="/presale" className="btn btn-ghost">{status === 'live' ? 'Join the presale' : 'Presale details'} <Icon as={ArrowRight} size="md" /></Link>
      </div>
      <div className="presale-summary-grid">
        <div className="card">
          <PresaleMilestone raised={vault.value} loading={vault.loading} status={status} now={now} compact />
          <p className="field-hint">The presale vault’s SOL balance, read from Solana. The final eligible amount comes from the snapshot after the close.</p>
        </div>
        <dl className="card summary-terms">
          <div><dt>Price</dt><dd><b className="mono">{n(TOKENS_PER_SOL)}</b> {LANTERN_SYMBOL} per SOL</dd></div>
          <div><dt>Initial target (soft cap)</dt><dd><b className="mono">{SOFT_CAP_SOL}</b> SOL: below it, all refunded</dd></div>
          <div><dt>Extended target (hard cap)</dt><dd><b className="mono">{n(HARD_CAP_SOL)}</b> SOL, never raised</dd></div>
          <div><dt>Supply split</dt><dd>{SUPPLY_SPLIT_PCT.presale}% presale · {SUPPLY_SPLIT_PCT.liquidity}% liquidity · {SUPPLY_SPLIT_PCT.promotion}% promotion &amp; reserve</dd></div>
          <div><dt>Per wallet</dt><dd><b className="mono">{MIN_CONTRIBUTION_SOL}</b>–<b className="mono">{MAX_CONTRIBUTION_SOL}</b> SOL</dd></div>
          <div><dt>Token launch</dt><dd>{TOKEN_LAUNCH_DATE}, sent to the contributing wallets</dd></div>
          <div><dt>Custody</dt><dd>{PRESALE_MULTISIG_LABEL} vault</dd></div>
        </dl>
      </div>
    </section>
  );
}
