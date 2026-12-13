import { useEffect, useState } from 'react';
import { SOON, nowMs, relTime } from '../lib/format';

/**
 * Shared clocks so every relative time on screen updates together: once a minute, or once a second
 * for deadlines in the next few minutes (they count down in seconds).
 */
const clocks = new Map<number, { listeners: Set<(n: number) => void>; timer?: number }>();
function subscribe(every: number, fn: (n: number) => void) {
  let c = clocks.get(every);
  if (!c) clocks.set(every, (c = { listeners: new Set() }));
  const clock = c;
  clock.listeners.add(fn);
  clock.timer ??= window.setInterval(() => clock.listeners.forEach((l) => l(nowMs())), every);
  return () => {
    clock.listeners.delete(fn);
    if (!clock.listeners.size && clock.timer) {
      window.clearInterval(clock.timer);
      clock.timer = undefined;
    }
  };
}

/** "in 5h" / "2m ago" / "in 45s" as a real <time> element (exact date in its dateTime). */
export function RelTime({ iso }: { iso: string }) {
  const [now, setNow] = useState(nowMs());
  const left = new Date(iso).getTime() - now;
  const every = left > -1_000 && left < SOON ? 1_000 : 60_000;
  useEffect(() => subscribe(every, setNow), [every]);
  return (
    <time dateTime={iso}>{relTime(iso, now)}</time>
  );
}
