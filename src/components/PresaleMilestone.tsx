import { CheckCircle2 } from 'lucide-react';
import { HARD_CAP_SOL, PRESALE_END_ISO, SOFT_CAP_SOL } from '../config/presale';
import { formatSol, milestonePercentText, presaleMilestone, raisedInStage, PRESALE_END_MS, PRESALE_START_MS, reopeningText, type PresaleStatus } from '../lib/presale';
import { fmtDate } from '../lib/format';
import { Icon } from './Icon';

const n = (v: number) => v.toLocaleString('en-US');

/** "11d 04h 12m" until `target` (or "now"). */
export function timeLeft(target: number, now: number): string {
  const s = Math.max(0, Math.floor((target - now) / 1000));
  if (!s) return 'now';
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m` : `${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * The fundraising progress, in two stages from the caps in src/config/presale.ts: first toward the
 * soft cap (the initial target, which decides whether the token launches at all), then from it toward
 * the hard cap (the extended target). `raised` is the vault's SOL balance in lamports, read from Solana;
 * null while it hasn't been read. The countdown uses the presale's own start/end times.
 */
export function PresaleMilestone({ raised, loading, status, now, compact = false }: {
  raised: bigint | null; loading?: boolean; status: PresaleStatus; now: number; compact?: boolean;
}) {
  const v = presaleMilestone(raised ?? 0n);
  const read = raised != null;
  const extended = read && v.stage !== 'initial';
  const target = extended ? HARD_CAP_SOL : SOFT_CAP_SOL;
  const sol = (l: bigint, dp = 3) => formatSol(l, dp);
  const pctText = milestonePercentText(v);
  // Any SOL in the stage shows at least a sliver, as market funding bars do.
  const barWidth = !read ? '0%' : raisedInStage(v) > 0n ? `max(${v.pct}%, 4px)` : `${v.pct}%`;
  const valueText = read ? `${sol(raised)} SOL raised: ${pctText} of the ${extended ? `${SOFT_CAP_SOL}–${n(HARD_CAP_SOL)} SOL extended stage` : `${SOFT_CAP_SOL} SOL initial target`}` : 'Not read yet';
  const clock = status === 'live' ? <>Ends in <b className="mono">{timeLeft(PRESALE_END_MS, now)}</b></>
    : status === 'upcoming' && Number.isFinite(PRESALE_START_MS) ? <>Opens in <b className="mono">{timeLeft(PRESALE_START_MS, now)}</b></>
    : status === 'paused' ? <>Paused · {reopeningText(now)}</>
    : status === 'ended' ? <>Closed {fmtDate(PRESALE_END_ISO)}</> : null;

  return (
    <div className={`pms is-${extended ? v.stage : 'initial'}${compact ? ' is-compact' : ''}`}>
      <div className="pms-head">
        {extended ? (
          <p className="pms-kicker is-done"><Icon as={CheckCircle2} /> {v.stage === 'full' ? 'Hard cap reached' : 'Initial milestone achieved'} · Extended target</p>
        ) : (
          <p className="pms-kicker">Initial fundraising target</p>
        )}
        <p className="pms-target"><b className="mono">{n(target)}</b> SOL</p>
      </div>
      {!compact && (
        <p className="pms-text">
          {v.stage === 'full'
            ? <>The presale is full. SOL sent to the vault from now on is refunded to the wallet that sent it.</>
            : extended
              ? <>With the initial milestone achieved, the presale continues toward its extended target of up to {n(HARD_CAP_SOL)} SOL, the hard cap.</>
              : <>Our first milestone, and the soft cap: if less than {SOFT_CAP_SOL} SOL is eligible when the presale closes, every contribution is refunded. Past it, the presale continues toward an extended target of up to {n(HARD_CAP_SOL)} SOL. Both caps are applied by the published snapshot, not enforced by a smart contract.</>}
        </p>
      )}
      <div className="pms-bar">
        <div className="funding-track pms-track" role="progressbar" aria-label={extended ? `Progress from ${SOFT_CAP_SOL} to ${n(HARD_CAP_SOL)} SOL` : `Progress toward ${SOFT_CAP_SOL} SOL`}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(read ? v.pct : 0)} aria-valuetext={valueText}>
          <span style={{ width: barWidth }} />
        </div>
        <div className="pms-ends mono" aria-hidden><span>{extended ? SOFT_CAP_SOL : 0} SOL</span><span>{n(target)} SOL</span></div>
      </div>
      <dl className="pms-stats">
        <div><dt>Raised</dt><dd><b className="mono">{read ? sol(raised) : loading ? '…' : '–'}</b> SOL</dd></div>
        <div><dt>Progress</dt><dd><b className="mono">{read ? pctText : '–'}</b></dd></div>
        <div><dt>{extended ? 'To the hard cap' : `To ${SOFT_CAP_SOL} SOL`}</dt><dd><b className="mono">{read ? sol(v.remaining) : '–'}</b> SOL</dd></div>
        {clock && <div><dt>{status === 'paused' ? 'Status' : 'Deadline'}</dt><dd>{clock}</dd></div>}
      </dl>
    </div>
  );
}
