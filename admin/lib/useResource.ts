/**
 * Loads a resource once per refresh: tabs that need the same data (the Readiness tab reuses the
 * Presale tab's reads) share one request, and switching tabs doesn't spend RPC credits again.
 */
import { useEffect, useRef, useState } from 'react';

export interface Resource<T> { data?: T; error?: string; loading: boolean; at?: number }

interface Entry { tick: number; promise: Promise<unknown>; data?: unknown; error?: string; at?: number; done: boolean }
const cache = new Map<string, Entry>();

function start(key: string, tick: number, load: () => Promise<unknown>): Entry {
  const prev = cache.get(key);
  if (prev && prev.tick === tick) return prev;
  const entry: Entry = { tick, done: false, data: prev?.data, at: prev?.at, promise: Promise.resolve() };
  entry.promise = load().then(
    (data) => Object.assign(entry, { data, error: undefined, at: Date.now(), done: true }),
    (e) => Object.assign(entry, { error: (e as Error)?.message ?? String(e), done: true }),
  );
  cache.set(key, entry);
  return entry;
}

/** `key` names the resource, `tick` changes on Refresh; null `key` = don't load (not configured). */
export function useResource<T>(key: string | null, load: () => Promise<T>, tick: number): Resource<T> {
  const loadRef = useRef(load);
  loadRef.current = load;
  const [state, setState] = useState<Resource<T>>(() => {
    const e = key ? cache.get(key) : undefined;
    return { data: e?.data as T | undefined, error: e?.error, at: e?.at, loading: !!key && (!e || e.tick !== tick || !e.done) };
  });
  useEffect(() => {
    if (!key) return setState({ loading: false });
    let live = true;
    const entry = start(key, tick, () => loadRef.current());
    setState({ data: entry.data as T | undefined, error: entry.done ? entry.error : undefined, at: entry.at, loading: !entry.done });
    entry.promise.then(() => {
      if (live) setState({ data: entry.data as T | undefined, error: entry.error, at: entry.at, loading: false });
    });
    return () => {
      live = false;
    };
  }, [key, tick]);
  return state;
}
