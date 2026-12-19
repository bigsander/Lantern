/** Tab 4: the pre-launch checklist, run live against mainnet and this repository. */
import { CheckCircle2, CircleDashed, XCircle, AlertTriangle } from 'lucide-react';
import {
  HARD_CAP_SOL, PRESALE_END_ISO, PRESALE_MULTISIG_LABEL, PRESALE_SQUADS_URL, PRESALE_START_ISO, PRESALE_WALLET_ADDRESS, TOKENS_PER_SOL, TOTAL_PRESALE_TOKENS,
} from '../../src/config/presale.ts';
import { configProblems } from '../../src/lib/presale.ts';
import { ENV, loadIsolation, loadMultisig, loadPresale, loadVault } from '../lib/data.ts';
import { readinessChecks, type CheckStatus, type Loaded } from '../lib/readiness.ts';
import { voters } from '../lib/squads.ts';
import { useResource, type Resource } from '../lib/useResource.ts';
import { Card, Pill, useNow, type Tone } from '../ui.tsx';
import { effectiveStatus } from './PresaleTab.tsx';

const ICON = { pass: CheckCircle2, warn: AlertTriangle, fail: XCircle, pending: CircleDashed };
const TONE: Record<CheckStatus, Tone> = { pass: 'ok', warn: 'warn', fail: 'bad', pending: 'muted' };

function loaded<T, U>(r: Resource<T>, f: (v: T) => U): Loaded<U> {
  if (r.data !== undefined) return { value: f(r.data) };
  if (r.error) return { error: r.error };
  return {};
}

export function ReadinessTab({ tick }: { tick: number }) {
  const now = useNow(30_000);
  const status = effectiveStatus(now);
  const vault = useResource('vault', loadVault, tick);
  const multisig = useResource('multisig:presale', () => loadMultisig(ENV.presaleMultisig), tick);
  // The snapshot is only needed once contributions are open (before that the vault should just be empty).
  const presale = useResource(status === 'upcoming' ? null : 'presale', () => loadPresale(), tick);
  const isolation = useResource('isolation', loadIsolation, tick);

  const checks = readinessChecks({
    now, status,
    configAddress: PRESALE_WALLET_ADDRESS, monitoredVault: ENV.presaleVault, multisigAddress: ENV.presaleMultisig,
    squadsUrl: PRESALE_SQUADS_URL, multisigLabel: PRESALE_MULTISIG_LABEL, configProblems: configProblems(), startIso: PRESALE_START_ISO, endIso: PRESALE_END_ISO,
    hardCapSol: HARD_CAP_SOL, tokensPerSol: TOKENS_PER_SOL, totalTokens: TOTAL_PRESALE_TOKENS,
    vault: loaded(vault, (v) => ({ safety: v.safety, lamports: v.lamports })),
    multisig: loaded(multisig, (m) => ({ threshold: m.state.threshold, voters: voters(m.state).length, members: m.state.members.length })),
    reconciliation: loaded(presale, (r) => ({ ok: r.rec.ok, live: r.rec.live, refundOwed: r.snap.totalRefund })),
    isolation: loaded(isolation, (i) => i),
  });
  const count = (s: CheckStatus) => checks.filter((c) => c.status === s).length;

  return (
    <div className="stack">
      <Card title="Pre-launch readiness" aside={<span className="summary">
        <Pill tone="ok">{count('pass')} pass</Pill> <Pill tone="warn">{count('warn')} warn</Pill> <Pill tone="bad">{count('fail')} fail</Pill>
        {count('pending') ? <> <Pill tone="muted">{count('pending')} checking</Pill></> : null}
      </span>}>
        <ol className="checks">
          {checks.map((c) => {
            const I = ICON[c.status];
            return (
              <li key={c.id} className={`check check-${c.status}`}>
                <I size={18} aria-hidden />
                <div>
                  <div className="check-title"><span className="mono check-n">{c.id}.</span> {c.title} <Pill tone={TONE[c.status]}>{c.status.toUpperCase()}</Pill></div>
                  <p>{c.detail}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </Card>
      {isolation.data && (
        <Card title="Build isolation details" aside={<span className="muted">Also: <code>npm run admin:check</code></span>}>
          <ul className="findings">
            {isolation.data.findings.map((f) => <li key={f.text}><Pill tone={TONE[f.status]}>{f.status.toUpperCase()}</Pill> {f.text}</li>)}
          </ul>
        </Card>
      )}
    </div>
  );
}
