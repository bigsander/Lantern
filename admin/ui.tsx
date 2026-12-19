/** Small building blocks of the admin panel: addresses with copy + Solscan, pills, KPIs, bars, cards. */
import { useEffect, useState, type ReactNode } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { formatSol, formatUnits } from '../src/lib/presale.ts';
import type { Resource } from './lib/useResource.ts';

export const solscanAccount = (a: string) => `https://solscan.io/account/${a}`;
export const solscanTx = (s: string) => `https://solscan.io/tx/${s}`;
export const short = (a: string, n = 4) => (a.length > 2 * n + 1 ? `${a.slice(0, n)}…${a.slice(-n)}` : a);

/* ── Formatting ── */

export const sol = (lamports: bigint, dp = 4) => formatSol(lamports, dp);
export const signedSol = (lamports: bigint, dp = 6) => `${lamports > 0n ? '+' : ''}${formatSol(lamports, dp)}`;
const group = (s: string) => {
  const [int, frac] = s.replace('-', '').split('.');
  return `${s.startsWith('-') ? '-' : ''}${BigInt(int).toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
};
/** Token amount from raw units, thousands grouped, up to `dp` decimals. */
export const tokens = (units: bigint, decimals: number, dp = 2) => {
  const s = formatUnits(units < 0n ? -units : units, decimals);
  const [int, frac = ''] = s.split('.');
  const f = frac.slice(0, dp).replace(/0+$/, '');
  return `${units < 0n ? '-' : ''}${group(int)}${f ? `.${f}` : ''}`;
};
export const usdc = (micro: bigint) => tokens(micro, 6, 2);
export const signedUsdc = (micro: bigint) => `${micro > 0n ? '+' : ''}${usdc(micro)}`;
export const num = (n: number | bigint) => n.toLocaleString('en-US');
export const pctText = (p: number) => `${p >= 10 || p === 0 ? p.toFixed(0) : p.toFixed(p < 0.1 ? 3 : 1)}%`;
export const dateTime = (sec: number | null) => (sec == null ? '–' : new Date(sec * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' }));
export const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB');

export function countdown(ms: number): string {
  if (ms <= 0) return 'now';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m` : `${h}h ${String(m).padStart(2, '0')}m ${String(s % 60).padStart(2, '0')}s`;
}

export function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/* ── Pieces ── */

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button" className="icon-btn" aria-label={`Copy ${label}`} title={`Copy ${label}`}
      onClick={() => navigator.clipboard.writeText(text).then(() => {
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      })}
    >
      {done ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

/** Shortened address, linked to Solscan, with a copy button. `full` shows the whole address. */
export function Addr({ address, label = 'address', full = false }: { address: string; label?: string; full?: boolean }) {
  return (
    <span className="addr">
      <a className="mono" href={solscanAccount(address)} target="_blank" rel="noopener noreferrer" title={`${address} on Solscan`}>{full ? address : short(address)}</a>
      <CopyButton text={address} label={label} />
    </span>
  );
}

export function TxLink({ signature }: { signature: string }) {
  return (
    <span className="addr">
      <a className="mono" href={solscanTx(signature)} target="_blank" rel="noopener noreferrer" title={`Transaction ${signature} on Solscan`}>{short(signature, 6)} <ExternalLink size={12} /></a>
      <CopyButton text={signature} label="signature" />
    </span>
  );
}

export type Tone = 'ok' | 'warn' | 'bad' | 'muted' | 'accent';
export const Pill = ({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) => <span className={`pill pill-${tone}`} title={title}>{children}</span>;

export function Kpi({ label, children, sub, tone }: { label: string; children: ReactNode; sub?: ReactNode; tone?: Tone }) {
  return (
    <div className={`kpi${tone ? ` kpi-${tone}` : ''}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{children}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

export const Bar = ({ pct, label }: { pct: number; label: string }) => (
  <div className="bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(100, pct))}>
    <span style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
  </div>
);

export function Card({ title, aside, children, className = '' }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      <header className="card-head"><h2>{title}</h2>{aside && <div className="card-aside">{aside}</div>}</header>
      {children}
    </section>
  );
}

export function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className="ext">{children} <ExternalLink size={12} /></a>;
}

/** Loading / error line for a resource; renders nothing once there's data. */
export function LoadState<T>({ res, what }: { res: Resource<T>; what: string }) {
  if (res.error) return <p className="state state-error">Couldn’t read {what}: {res.error}</p>;
  if (res.loading && res.data === undefined) return <p className="state">Reading {what}…</p>;
  return null;
}
