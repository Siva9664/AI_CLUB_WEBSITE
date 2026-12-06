import { useCallback, useEffect, useRef, useState } from 'react';
import { apiV1 } from '../../lib/apiV1';

/** Whole seconds left until `expiresAt` (epoch ms), never negative. */
export function codeRemaining(expiresAt, now) {
  if (typeof expiresAt !== 'number') return 0;
  return Math.max(0, Math.ceil((expiresAt - now) / 1000));
}

/** Six-digit codes are shown in two groups for reading aloud. */
export function groupCode(code) {
  return typeof code === 'string' && code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code || '';
}

/**
 * Current rotating access code with a countdown. The server returns
 * `expires_in` (seconds to rotation); the next code is requested the moment the
 * countdown reaches zero, so the invigilator never reads out a stale code.
 */
export function useAccessCode(assessmentId, { tickMs = 250, request = apiV1 } = {}) {
  const [state, setState] = useState({ code: '', expiresAt: null, windowSeconds: 60, error: null, loading: true });
  const [now, setNow] = useState(() => Date.now());
  const inflight = useRef(false);
  const requestRef = useRef(request);
  useEffect(() => { requestRef.current = request; });

  const load = useCallback(async () => {
    if (!assessmentId || inflight.current) return;
    inflight.current = true;
    try {
      const data = await requestRef.current(`/admin/assessments/${encodeURIComponent(assessmentId)}/access-code`);
      const received = Date.now();
      setState({ code: data.code, expiresAt: received + Number(data.expires_in) * 1000, windowSeconds: data.window_seconds || 60, error: null, loading: false });
      setNow(received);
    } catch (error) {
      setState((previous) => ({ ...previous, error, loading: false, expiresAt: null }));
    } finally { inflight.current = false; }
  }, [assessmentId]);

  useEffect(() => { load(); }, [load]);

  const remaining = codeRemaining(state.expiresAt, now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(timer);
  }, [tickMs]);
  useEffect(() => {
    if (state.expiresAt !== null && remaining === 0) load();
  }, [remaining, state.expiresAt, load]);

  return { code: state.code, remaining, windowSeconds: state.windowSeconds, error: state.error, loading: state.loading, refresh: load };
}
