import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { KeyRound, LogOut } from 'lucide-react';
import { CLUB_NAME } from '../config/brand';
import { useAuth } from '../context/useAuth';
import { workspacePath } from '../lib/auth-routing';
import { Button } from '../ui';
import AuthLayout from './AuthLayout';
import { FormAlert } from './FormAlert';
import { PasswordInput } from './PasswordInput';
import { PASSWORD_MAX, passwordProblems } from './password-policy';

export default function ChangePasswordPage() {
  const { session, changePassword, signOut } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => { document.title = `Change password — ${CLUB_NAME}`; }, []);

  if (!session) return <Navigate to="/login" replace />;
  const forced = Boolean(session.must_change_password);

  async function submit(event) {
    event.preventDefault();
    const found = {};
    if (!current) found.current = forced ? 'Enter your temporary password.' : 'Enter your current password.';
    const problems = passwordProblems(next, [session.name, session.email, session.member_id]);
    if (problems.length) found.next = problems.join(' ');
    else if (next === current) found.next = 'Choose a password different from the current one.';
    if (confirm !== next) found.confirm = 'The passwords do not match.';
    setErrors(found);
    setMessage('');
    if (Object.keys(found).length) return;
    setSubmitting(true);
    const result = await changePassword(current, next);
    setSubmitting(false);
    if (!result.ok) { setMessage(result.message); return; }
    navigate(result.redirect || workspacePath(result.user), { replace: true });
  }

  async function leave() {
    await signOut();
    navigate('/login', { replace: true });
  }

  return <AuthLayout title={forced ? 'Set your password' : 'Change password'} description={forced ? 'Your account uses a temporary password. Choose a personal password to open your workspace. Other sessions will be signed out.' : 'Changing your password signs out your other sessions.'} back={forced ? { to: '/', label: 'Back to website' } : { to: workspacePath(session), label: 'Back to workspace' }}>
    <form onSubmit={submit} noValidate className="grid gap-5">
      {forced && <FormAlert tone="success">Signed in as {session.name || session.member_id}. A password change is required before continuing.</FormAlert>}
      <PasswordInput label={forced ? 'Temporary password' : 'Current password'} name="current-password" autoComplete="current-password" maxLength={256} required value={current} onChange={(event) => setCurrent(event.target.value)} error={errors.current} />
      <PasswordInput label="New password" name="new-password" autoComplete="new-password" maxLength={PASSWORD_MAX} required value={next} onChange={(event) => setNext(event.target.value)} error={errors.next} hint="At least 12 characters; mix three of lowercase, uppercase, digits and symbols. Avoid your name, email or member ID." />
      <PasswordInput label="Confirm new password" name="confirm-password" autoComplete="new-password" maxLength={PASSWORD_MAX} required value={confirm} onChange={(event) => setConfirm(event.target.value)} error={errors.confirm} />
      <FormAlert>{message}</FormAlert>
      <Button type="submit" variant="primary" size="lg" block icon={KeyRound} loading={submitting}>{forced ? 'Set password and continue' : 'Update password'}</Button>
      {forced && <Button variant="ghost" icon={LogOut} onClick={leave}>Sign out instead</Button>}
    </form>
  </AuthLayout>;
}
