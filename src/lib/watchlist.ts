/**
 * Markets someone wants to follow, kept in this browser only (localStorage): no account, nothing sent
 * anywhere. Keyed by the market's link (slug), shared across tabs.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'lantern.watchlist';
const EMPTY: string[] = [];
const listeners = new Set<() => void>();
let cache: string[] | null = null;

function read(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 200) : [];
  } catch {
    return [];
  }
}

const get = () => (cache ??= read());
const notify = () => listeners.forEach((f) => f());

function write(next: string[]) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the list still works for this visit.
  }
  notify();
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    cache = null;
    notify();
  });
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => listeners.delete(f);
}

export function useWatchlist() {
  const list = useSyncExternalStore(subscribe, get, () => EMPTY);
  return {
    list,
    has: (slug: string) => list.includes(slug),
    toggle: (slug: string) => write(list.includes(slug) ? list.filter((x) => x !== slug) : [...list, slug]),
  };
}

/**
 * When this browser last visited, in seconds, before the current visit; null on a first visit. A visit
 * starts with a new tab session; the time is updated then, so "since your last visit" stays put while
 * someone browses.
 */
export const previousVisit: number | null = (() => {
  if (typeof window === 'undefined') return null;
  try {
    const kept = sessionStorage.getItem('lantern.previousVisit');
    if (kept != null) return Number(kept) || null;
    const prev = Number(localStorage.getItem('lantern.lastVisit')) || null;
    sessionStorage.setItem('lantern.previousVisit', String(prev ?? 0));
    localStorage.setItem('lantern.lastVisit', String(Math.floor(Date.now() / 1000)));
    return prev;
  } catch {
    return null;
  }
})();
