import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { LogIn, UserRound } from 'lucide-react';
import { CLUB_NAME } from '../config/brand';
import { useAuth } from '../context/useAuth';
import { workspacePath } from '../lib/auth-routing';
import { Button, Input, LoadingState } from '../ui';
import AuthLayout from './AuthLayout';
import { FormAlert } from './FormAlert';
import { PasswordInput } from './PasswordInput';

/** Return to the page that required sign-in only when it belongs to the same role. */
function returnPath(from, user, redirect) {
  if (user.must_change_password || typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) return redirect;
  const prefix = user.role === 'admin' ? '/admin/' : '/student/';
  return from.startsWith(prefix) || from === '/notifications' ? from : redirect;
}

export default function LoginPage() {
  const { signIn, session, loading, connectionError, refreshSession } = useAuth();
  const location = useLocation();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [redirectTo, setRedirectTo] = useState(null);

  useEffect(() => { document.title = `Login — ${CLUB_NAME}`; }, []);

  async function submit(event) {
    event.preventDefault();
    if (submitting) return;
    const found = {};
    if (!identifier.trim()) found.identifier = 'Enter your member ID, register number or email.';
    if (!password) found.password = 'Enter your password.';
    setErrors(found);
    setMessage('');
    if (Object.keys(found).length) return;
    setSubmitting(true);
    const result = await signIn(identifier.trim(), password, remember);
    setSubmitting(false);
    if (!result.ok) {
      setPassword('');
      setMessage(result.status === 429 ? 'Too many failed sign-in attempts. Please wait 15 minutes and try again.' : result.message);
      return;
    }
    setRedirectTo(returnPath(location.state?.from, result.user, result.redirect));
  }

  if (loading) return <AuthLayout title="Login"><LoadingState label="Checking your session…" /></AuthLayout>;
  if (redirectTo) return <Navigate to={redirectTo} replace />;
  if (session && !submitting) return <Navigate to={workspacePath(session)} replace />;

  return <AuthLayout title="Login" description="Sign in to your SIET AI Club workspace.">
    {connectionError && <div className="mb-5"><FormAlert>The server could not be reached to check your saved session. <button type="button" className="font-semibold underline" onClick={refreshSession}>Retry</button></FormAlert></div>}
    <form onSubmit={submit} noValidate className="grid gap-5">
      <Input id="portal-identifier" label="Member ID, register number or email" name="identifier" icon={UserRound} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={254} required value={identifier} onChange={(event) => { setIdentifier(event.target.value); setErrors((current) => ({ ...current, identifier: undefined })); }} error={errors.identifier} />
      <PasswordInput id="portal-password" label="Password" name="password" autoComplete="current-password" maxLength={256} required value={password} onChange={(event) => { setPassword(event.target.value); setErrors((current) => ({ ...current, password: undefined })); }} error={errors.password} />
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <label className="inline-flex cursor-pointer items-center gap-2 text-muted"><input type="checkbox" className="h-4 w-4 accent-[var(--cyan)]" checked={remember} onChange={(event) => setRemember(event.target.checked)} />Keep me signed in</label>
        <Link to="/forgot-password" className="font-semibold text-link underline-offset-2 hover:underline">Forgot password?</Link>
      </div>
      <FormAlert>{message}</FormAlert>
      <Button type="submit" variant="primary" size="lg" block icon={LogIn} loading={submitting}>{submitting ? 'Signing in…' : 'Sign in'}</Button>
      <p className="m-0 text-center text-xs text-subtle">Accounts are issued by the club administrators. There is no public registration.</p>
    </form>
  </AuthLayout>;
}
