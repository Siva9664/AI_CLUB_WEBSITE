import { useEffect } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { allowed } from '../lib/permissions';
import { LoadingState } from '../ui';

/**
 * Presentation-level route guard (the API enforces access server-side).
 * - signed out → /login (remembering where the visitor wanted to go)
 * - temporary password → /change-password
 * - wrong role or missing permission → /unauthorized
 */
export function RequireAuth({ role, permission, children }) {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="grid min-h-dvh place-items-center"><LoadingState label="Verifying your session…" /></div>;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (session.must_change_password && location.pathname !== '/change-password') return <Navigate to="/change-password" replace />;
  if (role && session.role !== role) return <Navigate to="/unauthorized" replace state={{ from: location.pathname }} />;
  if (permission && !allowed(session, permission)) return <Navigate to="/unauthorized" replace state={{ from: location.pathname }} />;
  return children;
}

const PROTECTED = /^\/(student|admin|notifications|change-password)(\/|$)/;

/** Sends the visitor to /session-expired when an authenticated call returns 401. */
export function SessionExpiryWatcher() {
  const { sessionExpired, clearExpired } = useAuth();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  useEffect(() => {
    if (!sessionExpired) return;
    clearExpired();
    if (PROTECTED.test(pathname)) navigate('/session-expired', { replace: true, state: { from: pathname + search } });
  }, [sessionExpired, clearExpired, navigate, pathname, search]);
  return null;
}
