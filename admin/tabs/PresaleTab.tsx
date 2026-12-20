/** Tab 1: the presale vault, from the same snapshot the payout files are made from. */
import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  HARD_CAP_SOL, MAX_CONTRIBUTION_SOL, MIN_CONTRIBUTION_SOL, PRESALE_END_ISO, PRESALE_MULTISIG_LABEL, PRESALE_START_ISO, PRESALE_STATUS,
  SOFT_CAP_SOL, TOKENS_PER_SOL, TOTAL_PRESALE_TOKENS,
} from '../../src/config/presale.ts';
import { configProblems, PRESALE_END_MS, PRESALE_START_MS, presaleStatus, reopeningText, type PresaleStatus, type RefundReason } from '../../src/lib/presale.ts';
import type { PresaleReport } from '../../src/lib/presaleReport.ts';
import type { VaultSafety } from '../lib/accounts.ts';
import { ENV, loadPresale, loadVault } from '../lib/data.ts';
import { download, EXPORT_FILES, exportFiles } from '../lib/exports.ts';
import { contributorRows, filterLedger, ledgerRows, presaleAlerts, presaleKpis, type LedgerFilter, type LedgerStatus } from '../lib/presaleView.ts';
import { useResource } from '../lib/useResource.ts';
import { Addr, Bar, Card, countdown, dateTime, ExtLink, Kpi, LoadState, num, pctText, Pill, sol, tokens, TxLink, useNow, type Tone } from '../ui.tsx';

/** Same rule as the /presale page: settings with problems never count as live. */
export function effectiveStatus(now: number): PresaleStatus {
  const s = presaleStatus(now);
  return configProblems().length ? (s === 'ended' ? 'ended' : 'upcoming') : s;
}

export function SafetyBadge({ safety }: { safety: VaultSafety | undefined }) {
  if (!safety) return <Pill tone="muted">Checking vault…</Pill>;
  const facts = `System-owned: ${safety.systemOwned} · data bytes 0: ${safety.noData} · executable: ${!safety.notExecutable} · on curve: ${safety.onCurve} · Squads vault #0 of the multisig: ${safety.derivedFromMultisig}`;
  if (safety.verdict === 'squads_vault') return <Pill tone="ok" title={facts}><ShieldCheck size={14} /> Squads vault · PDA verified</Pill>;
  if (safety.verdict === 'missing') return <Pill tone="muted" title={facts}>No account yet</Pill>;
  if (safety.verdict === 'wallet') return <Pill tone="warn" title={facts}><ShieldAlert size={14} /> {safety.onCurve ? 'Ordinary wallet (on curve)' : 'Not this multisig’s vault'}</Pill>;
  return <Pill tone="bad" title={facts}><ShieldAlert size={14} /> Unsafe: program-owned or has data</Pill>;
}

const STATUS_TONE: Record<PresaleStatus, Tone> = { upcoming: 'muted', live: 'accent', paused: 'warn', ended: 'muted' };
const LEDGER_LABEL: Record<LedgerStatus, string> = { valid: 'Valid', partial: 'Partial', refund: 'Refund', outgoing: 'Outgoing' };
const LEDGER_TONE: Record<LedgerStatus, Tone> = { valid: 'ok', partial: 'warn', refund: 'warn', outgoing: 'bad' };
const REASON: Record<RefundReason, string> = {
  under_min: 'under min', over_wallet_max: 'over wallet max', over_hard_cap: 'past hard cap',
  after_end: 'after end', before_start: 'before start', unknown_time: 'no block time', during_pause: 'during a pause', soft_cap_missed: 'soft cap missed',
};
const MAX_ROWS = 500;

export function PresaleTab({ tick }: { tick: number }) {
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const presale = useResource('presale', () => loadPresale((read, total) => setProgress([read, total])), tick);
  const vault = useResource('vault', loadVault, tick);
  const now = useNow(1000);
  const status = effectiveStatus(now);
  const r = presale.data;

  return (
    <div className="stack">
      <Card
        title={<>Presale vault <Pill tone="muted">{PRESALE_MULTISIG_LABEL}</Pill></>}
        aside={<ExtLink href={ENV.presaleSquadsUrl}>Open in Squads</ExtLink>}
      >
        <div className="vault-row">
          <Addr address={ENV.presaleVault} label="presale vault address" full />
          <SafetyBadge safety={vault.data?.safety} />
          <span className="muted">multisig <Addr address={ENV.presaleMultisig} label="multisig address" /></span>
        </div>
        {vault.error && <p className="state state-error">Couldn’t check the vault account: {vault.error}</p>}
        {ENV.presaleVault !== ENV.configVault && (
          <p className="state state-warn">This panel monitors {ENV.presaleVault} (VITE_PRESALE_VAULT), but src/config/presale.ts sends contributors to {ENV.configVault}.</p>
        )}
      </Card>

      <LoadState res={presale} what={`the vault’s history${progress && presale.loading ? ` (${progress[0]}/${progress[1]} transactions)` : ''}`} />
      {r && <PresaleBody r={r} status={status} now={now} safety={vault.data?.safety ?? null} reading={presale.loading} />}
    </div>
  );
}

function PresaleBody({ r, status, now, safety, reading }: { r: PresaleReport; status: PresaleStatus; now: number; safety: VaultSafety | null; reading: boolean }) {
  const k = presaleKpis(r);
  const alerts = presaleAlerts(r);
  const rows = useMemo(() => ledgerRows(r), [r]);
  const contributors = useMemo(() => contributorRows(r), [r]);
  const [view, setView] = useState<'ledger' | 'contributors'>('ledger');
  const [filter, setFilter] = useState<LedgerFilter>('all');
  const [query, setQuery] = useState('');
  const shown = filterLedger(rows, filter, query);
  const counts = { all: rows.length, valid: filterLedger(rows, 'valid').length, flagged: filterLedger(rows, 'flagged').length, outgoing: filterLedger(rows, 'outgoing').length };
  const target = status === 'live' ? PRESALE_END_MS : status === 'upcoming' && Number.isFinite(PRESALE_START_MS) ? PRESALE_START_MS : NaN;

  const exportAll = (name: (typeof EXPORT_FILES)[keyof typeof EXPORT_FILES]) => {
    const files = exportFiles(r, {
      generatedAt: new Date().toISOString(), rpcHost: ENV.rpcHost, status, multisig: ENV.presaleMultisig,
      squadsUrl: ENV.presaleSquadsUrl, vaultSafety: safety, configProblems: configProblems(),
    });
    download(name, files[name]);
  };

  return (
    <>
      <div className={`alerts${alerts.length ? '' : ' alerts-clear'}`} role="status">
        {alerts.length ? alerts.map((a) => (
          <div key={a.title} className={`alert alert-${a.level}`}>
            <AlertTriangle size={16} />
            <div><b>{a.title}</b><p>{a.detail}</p></div>
          </div>
        )) : (
          <div className="alert alert-ok"><CheckCircle2 size={16} /><div><b>No anomalies</b><p>Nothing sent out of the vault, its balance matches its history, and no refunds are owed.</p></div></div>
        )}
      </div>

      <div className="kpis">
        <Kpi label="Vault balance (live)" tone={k.deltaExplained ? undefined : 'bad'} sub={<>
          Eligible deposits <b className="mono">{sol(k.eligible)}</b> SOL<br />
          Δ <b className="mono">{sol(k.delta, 9)}</b> SOL {k.delta === 0n ? '' : k.deltaExplained ? '= refunds owed' : '≠ refunds owed: check alerts'}
        </>}>
          <span className="mono">{sol(k.live, 6)}</span> SOL
        </Kpi>
        <Kpi label="Hard cap" sub={<><Bar pct={k.hardCapPct} label="Eligible SOL of the hard cap" />{pctText(k.hardCapPct)} of {num(HARD_CAP_SOL)} SOL · soft cap {num(SOFT_CAP_SOL)} SOL {r.snap.softCapMissed ? 'missed' : r.snap.softCapReached ? 'reached' : 'not yet'}</>}>
          <span className="mono">{sol(k.eligible)}</span> / {num(HARD_CAP_SOL)} SOL
        </Kpi>
        <Kpi label="Eligible contributors" sub={<><b className="mono">{num(k.validTransfers)}</b> valid of {num(k.transfers)} transfers in</>}>
          <span className="mono">{num(k.contributors)}</span>
        </Kpi>
        <Kpi label="$LANTERN owed" sub={<><Bar pct={k.unitsPct} label="$LANTERN owed of the presale allocation" />{pctText(k.unitsPct)} of {num(TOTAL_PRESALE_TOKENS)}</>}>
          <span className="mono">{tokens(k.units, r.decimals, 0)}</span>
        </Kpi>
        <Kpi label="Status" sub={<>
          {Number.isFinite(target) ? <>{status === 'live' ? 'Ends' : 'Opens'} in <b className="mono">{countdown(target - now)}</b><br /></> : null}
          {status === 'upcoming' && !Number.isFinite(PRESALE_START_MS) ? <>No start time · PRESALE_STATUS = '{PRESALE_STATUS}'<br /></> : null}
          {status === 'paused' ? <>Paused on the website only · {reopeningText(now)}<br />Direct transfers still arrive; the snapshot refunds them (during_pause).<br /></> : null}
          End {PRESALE_END_ISO}{PRESALE_START_ISO ? <> · start {PRESALE_START_ISO}</> : null}
        </>}>
          <Pill tone={STATUS_TONE[status]}>{status}</Pill>
        </Kpi>
      </div>

      <Card title="Exports" aside={<span className="muted">Same files as <code>npm run presale:snapshot</code> · {num(r.transactions)} transactions read{reading ? ' · refreshing…' : ''}</span>}>
        <div className="exports">
          <button type="button" className="btn" onClick={() => exportAll(EXPORT_FILES.allocations)}><Download size={14} /> {EXPORT_FILES.allocations}</button>
          <button type="button" className="btn" onClick={() => exportAll(EXPORT_FILES.refunds)}><Download size={14} /> {EXPORT_FILES.refunds}</button>
          <button type="button" className="btn" onClick={() => exportAll(EXPORT_FILES.audit)}><Download size={14} /> {EXPORT_FILES.audit}</button>
        </div>
        <p className="hint">Rules: {MIN_CONTRIBUTION_SOL}–{MAX_CONTRIBUTION_SOL} SOL per wallet, {num(SOFT_CAP_SOL)} SOL soft cap (below it at the end, everything is refunded), {num(HARD_CAP_SOL)} SOL hard cap, {num(TOKENS_PER_SOL)} $LANTERN per SOL, raw units at {r.decimals} decimals. Finalized transactions only.</p>
      </Card>

      <Card
        title={(
          <span className="seg" role="tablist" aria-label="Presale view">
            <button type="button" role="tab" aria-selected={view === 'ledger'} onClick={() => setView('ledger')}>Transaction ledger</button>
            <button type="button" role="tab" aria-selected={view === 'contributors'} onClick={() => setView('contributors')}>Contributors</button>
          </span>
        )}
        aside={view === 'ledger' && (
          <div className="filters">
            <span className="seg" role="group" aria-label="Filter transfers">
              {(['all', 'valid', 'flagged', 'outgoing'] as const).map((f) => (
                <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {f === 'flagged' ? 'Flagged / refund' : f[0].toUpperCase() + f.slice(1)} <span className="count">{counts[f]}</span>
                </button>
              ))}
            </span>
            <input type="search" placeholder="Search wallet or signature" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search wallet or signature" />
          </div>
        )}
      >
        {view === 'ledger' ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Time</th><th>Wallet</th><th className="num">Amount</th><th className="num">Eligible</th><th className="num">Refund</th><th>Status</th><th>Transaction</th></tr></thead>
              <tbody>
                {shown.slice(0, MAX_ROWS).map((row) => (
                  <tr key={row.key}>
                    <td className="nowrap">{dateTime(row.blockTime)}</td>
                    <td>{row.kind === 'out' ? <span className="muted">to </span> : null}<Addr address={row.wallet} label="wallet address" /></td>
                    <td className="num mono">{row.kind === 'out' ? '−' : ''}{sol(row.lamports, 9)}</td>
                    <td className="num mono">{row.kind === 'out' ? '–' : sol(row.eligible, 9)}</td>
                    <td className="num mono">{row.kind === 'out' ? '–' : sol(row.refund, 9)}</td>
                    <td><Pill tone={LEDGER_TONE[row.status]}>{LEDGER_LABEL[row.status]}</Pill>{row.reasons.length ? <span className="reasons"> {row.reasons.map((x) => REASON[x]).join(', ')}</span> : null}</td>
                    <td><TxLink signature={row.signature} /></td>
                  </tr>
                ))}
                {!shown.length && <tr><td colSpan={7} className="empty">{rows.length ? 'No transfers match.' : 'No transfers into the vault yet.'}</td></tr>}
              </tbody>
            </table>
            {shown.length > MAX_ROWS && <p className="hint">Showing the newest {MAX_ROWS} of {num(shown.length)}: search to find others, or export the audit snapshot.</p>}
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Wallet</th><th className="num">Sent</th><th className="num">Eligible</th><th className="num">Refund owed</th><th className="num">$LANTERN</th><th className="num">Txs</th><th>Refund reasons</th></tr></thead>
              <tbody>
                {contributors.slice(0, MAX_ROWS).map((c) => (
                  <tr key={c.wallet}>
                    <td><Addr address={c.wallet} label="wallet address" /></td>
                    <td className="num mono">{sol(c.sent, 9)}</td>
                    <td className="num mono">{sol(c.eligible, 9)}</td>
                    <td className="num mono">{c.refund ? sol(c.refund, 9) : '–'}</td>
                    <td className="num mono">{tokens(c.units, r.decimals, r.decimals)}</td>
                    <td className="num mono">{c.txCount}</td>
                    <td className="reasons">{c.reasons.map((x) => REASON[x]).join(', ') || '–'}</td>
                  </tr>
                ))}
                {!contributors.length && <tr><td colSpan={7} className="empty">No contributors yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
