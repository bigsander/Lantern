import { useCallback, useEffect, useRef, useState } from 'react';

export type AsyncState<T> =
  | { status: 'loading'; data?: undefined; error?: undefined }
  | { status: 'success'; data: T; error?: undefined }
  | { status: 'error'; data?: undefined; error: Error };

/**
 * Runs `fn` whenever `deps` change (showing the loading state); `reload()` runs it again.
 * When `live` changes, `fn` re-runs quietly and swaps the data in without a loading flash,
 * so prices and balances update in place.
 */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], live?: unknown) {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    fn().then(
      (data) => alive && setState({ status: 'success', data }),
      (error: Error) => alive && setState({ status: 'error', error }),
    );
    return () => {
      alive = false;
    };
    // The caller lists what `fn` depends on in `deps` (fn itself is a new function every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let alive = true;
    fnRef.current().then(
      (data) => alive && setState((s) => (s.status === 'success' ? { status: 'success', data } : s)),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [live]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, reload };
}
