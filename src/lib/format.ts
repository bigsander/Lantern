const int = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const dec2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const trim = (s: string) => s.replace(/\.0+$|(\.\d*?)0+$/, '$1');

/** Exact USDC amount: 1,250 or 1,250.00 */
export const fmtUsdc = (n: number, decimals: 0 | 2 = 0) => (decimals === 2 ? dec2 : int).format(n);

/** Compact amount: 950 · 5.8K · 85.7K · 1.25M · 2.4B */
export function fmtCompact(n: number) {
  const a = Math.abs(n);
  if (a >= 1e9) return `${trim((n / 1e9).toFixed(2))}B`;
  if (a >= 1e6) return `${trim((n / 1e6).toFixed(2))}M`;
  if (a >= 1e3) return `${trim((n / 1e3).toFixed(1))}K`;
  return int.format(n);
}

/** Counts stay exact until they get long: 212 · 9,840 · 12.4K */
export const fmtCount = (n: number) => (Math.abs(n) < 10_000 ? int.format(n) : fmtCompact(n));

/** Signed amount with a real minus sign: +1,180.12 · −640.50 */
export const fmtSigned = (n: number, decimals: 0 | 2 = 2) => `${n >= 0 ? '+' : '−'}${fmtUsdc(Math.abs(n), decimals)}`;

/** CSS class for a signed value: green up, red down. */
export const signClass = (n: number) => (n > 0 ? 'text-up' : n < 0 ? 'text-down' : '');

export const fmtCents = (p: number) => `${(p * 100).toFixed(p < 0.1 || p > 0.9 ? 1 : 0)}¢`;
export const fmtPct = (p: number, digits = 0) => `${digits ? (p * 100).toFixed(digits) : Math.round(p * 100)}%`;
export const fmtShares = (n: number) => (n >= 100 ? int.format(n) : n.toFixed(2));

/** Every address on the site is shown as first 4 … last 4. */
export function shortAddress(a: string) {
  return a.length <= 9 ? a : `${a.slice(0, 4)}…${a.slice(-4)}`;
}

/** Keeps the last two words of a heading together so it never ends on a single word. */
export const noWidow = (s: string) => s.trim().replace(/\s+(\S+)$/, ' $1');

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Deadlines closer than this count down in seconds. */
export const SOON = 10 * MIN;

/** A protocol window in words: "1 minute", "48 hours", "7 days". */
export function fmtDuration(seconds: number) {
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (seconds >= 3 * 86_400 && seconds % 86_400 === 0) return unit(seconds / 86_400, 'day');
  if (seconds >= 3_600 && seconds % 3_600 === 0) return unit(seconds / 3_600, 'hour');
  if (seconds >= 60 && seconds % 60 === 0) return unit(seconds / 60, 'minute');
  if (seconds > 60 && seconds < 3_600) return `${unit(Math.floor(seconds / 60), 'minute')} ${unit(seconds % 60, 'second')}`;
  return unit(seconds, 'second');
}

/** Preview time travel: relative times follow the preview ledger's clock. */
let clockOffsetMs = 0;
export const setClockOffset = (seconds: number) => {
  clockOffsetMs = seconds * 1000;
};
export const nowMs = () => Date.now() + clockOffsetMs;

/** Relative time: "just now", "2m ago", "in 5h", "in 109d"; seconds in the last minutes before a deadline ("in 1m 30s"). */
export function relTime(iso: string, now = nowMs()) {
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  if (diff > 0 && diff < SOON) {
    const s = Math.ceil(diff / 1000);
    return s < 60 ? `in ${s}s` : `in ${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  }
  if (abs < MIN) return 'just now';
  const v = abs >= DAY ? `${Math.round(abs / DAY)}d` : abs >= HOUR ? `${Math.round(abs / HOUR)}h` : `${Math.round(abs / MIN)}m`;
  return diff >= 0 ? `in ${v}` : `${v} ago`;
}

export function fmtDate(iso: string) {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
}

export function fmtDay(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
