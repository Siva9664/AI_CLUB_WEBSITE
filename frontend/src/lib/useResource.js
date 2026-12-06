import { useCallback, useEffect, useState } from 'react';
import { apiV1 } from './apiV1';

/**
 * Loads a GET resource from /api/v1 with loading / error / retry state.
 * `path` may be null to skip loading. Stale responses are ignored.
 * Re-fetches of the same path keep showing the previous data (`refreshing`).
 * `revalidate` (ms) also re-fetches on that interval, on window focus and when
 * the tab becomes visible, so server-side changes appear without a reload.
 */
export function useResource(path, { enabled = true, revalidate = 0 } = {}) {
  const [attempt, setAttempt] = useState(0);
  const key = path && enabled ? `${path}#${attempt}` : null;
  const [state, setState] = useState({ key: null, path: null, data: null, error: null });

  useEffect(() => {
    if (!key) return undefined;
    const controller = new AbortController();
    apiV1(path, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setState({ key, path, data, error: null }); })
      .catch((error) => {
        if (error?.name === 'AbortError' || controller.signal.aborted) return;
        setState({ key, path, data: null, error });
      });
    return () => controller.abort();
  }, [key, path]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    if (!revalidate || !path || !enabled) return undefined;
    const kick = () => { if (!document.hidden) retry(); };
    const timer = setInterval(kick, revalidate);
    window.addEventListener('focus', kick);
    document.addEventListener('visibilitychange', kick);
    return () => { clearInterval(timer); window.removeEventListener('focus', kick); document.removeEventListener('visibilitychange', kick); };
  }, [revalidate, path, enabled, retry]);

  if (!key) return { data: null, error: null, loading: false, refreshing: false, retry };
  if (state.key !== key) {
    if (state.path === path && state.data !== null) return { data: state.data, error: null, loading: false, refreshing: true, retry };
    return { data: null, error: null, loading: true, refreshing: false, retry };
  }
  return { data: state.data, error: state.error, loading: false, refreshing: false, retry };
}
