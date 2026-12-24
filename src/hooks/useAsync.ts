import { useCallback, useEffect, useRef, useState } from 'react';

interface AsyncState<T> {
  loading: boolean;
  data: T | null;
  error: string | null;
}

/**
 * Small data-fetching hook with abort support and a manual retry trigger.
 * `deps` behaves like a useEffect dependency list.
 */
export function useAsync<T>(fn: (signal: AbortSignal) => Promise<T>, deps: unknown[]): AsyncState<T> & { retry: () => void } {
  const [state, setState] = useState<AsyncState<T>>({ loading: true, data: null, error: null });
  const [nonce, setNonce] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    const ctrl = new AbortController();
    let alive = true;
    setState({ loading: true, data: null, error: null });
    fnRef
      .current(ctrl.signal)
      .then((data) => {
        if (alive) setState({ loading: false, data, error: null });
      })
      .catch((e: any) => {
        if (e?.name === 'AbortError' || ctrl.signal.aborted) return;
        if (alive) setState({ loading: false, data: null, error: e?.message || 'Something went wrong' });
      });
    return () => {
      alive = false;
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, retry };
}
