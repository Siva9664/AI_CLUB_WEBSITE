import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiV1, clearCsrfToken, safeRedirect } from '../lib/apiV1';
import { workspacePath } from '../lib/auth-routing';
import { retryBusy } from '../lib/retry';
import { AuthContext } from './auth-context';

// A temporary network error must not be confused with a signed-out session.
async function checkSavedSession() {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // /auth/session answers 200 with user null when signed out, so public pages log no 401 error.
      const data = await apiV1('/auth/session');
      return { user: data.user, error: null };
    } catch (error) {
      if (error.status === 401 || error.status === 403) return { user: null, error: null };
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
    }
  }
  return { user: null, error: lastError?.message || 'The service is temporarily unavailable.' };
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState('');
  const [sessionExpired, setSessionExpired] = useState(false);

  const refreshSession = useCallback(async () => {
    const state = await checkSavedSession();
    setConnectionError(state.error || '');
    if (!state.error) setSession(state.user);
    return state.user;
  }, []);

  useEffect(() => {
    let active = true;
    const expireSession = () => {
      if (!active) return;
      setSession((current) => { if (current) setSessionExpired(true); return null; });
    };
    window.addEventListener('aiclub:session-expired', expireSession);
    checkSavedSession().then((state) => {
      if (!active) return;
      setConnectionError(state.error || '');
      if (!state.error) setSession(state.user);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; window.removeEventListener('aiclub:session-expired', expireSession); };
  }, []);

  const signIn = useCallback(async (identifier, password, remember = true) => {
    try {
      // A busy server (503) or a dropped connection is retried; a 429 is this account's sign-in delay and is shown.
      const data = await retryBusy(() => apiV1('/auth/login', { method: 'POST', body: { identifier, password, remember } }),
        { retryOn: (error) => error?.status === 503 || error?.status === 0 });
      setConnectionError('');
      setSessionExpired(false);
      setSession(data.user);
      return { ok: true, user: data.user, redirect: safeRedirect(data.redirect, workspacePath(data.user)) };
    } catch (error) {
      return { ok: false, status: error.status, message: error.message };
    }
  }, []);

  const signOut = useCallback(async () => {
    try { await apiV1('/auth/logout', { method: 'POST' }); }
    catch { /* the session is cleared locally either way */ }
    finally { clearCsrfToken(); setSession(null); }
  }, []);

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    try {
      const data = await apiV1('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } });
      // The server rotates the session; refresh the CSRF pairing and the user.
      clearCsrfToken();
     
      const user = await refreshSession();
      if (!user) return { ok: false, message: 'Password updated. Sign in again to continue.' };
      return { ok: true, user, redirect: safeRedirect(data?.redirect, workspacePath(user)) };
    } catch (error) {
      return { ok: false, status: error.status, message: error.message, issues: error.issues };
    }
  }, [refreshSession]);

  const clearExpired = useCallback(() => setSessionExpired(false), []);
  const value = useMemo(() => ({
    session, loading, connectionError, sessionExpired, clearExpired, signIn, signOut, changePassword, refreshSession,
  }), [session, loading, connectionError, sessionExpired, clearExpired, signIn, signOut, changePassword, refreshSession]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
