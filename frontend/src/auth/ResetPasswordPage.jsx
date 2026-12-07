import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { CLUB_NAME } from '../config/brand';
import { apiV1 } from '../lib/apiV1';
import { Button } from '../ui';
import AuthLayout from './AuthLayout';
import { FormAlert } from './FormAlert';
import { PasswordInput } from './PasswordInput';
import { PASSWORD_MAX, passwordProblems } from './password-policy';

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState({ tone: 'error', text: '' });
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => { document.title = `Reset password — ${CLUB_NAME}`; }, []);

  async function submit(event) {
    event.preventDefault();
    const found = {};
    const problems = passwordProblems(password);
    if (problems.length) found.password = problems.join(' ');
    if (confirm !== password) found.confirm = 'The passwords do not match.';
    setErrors(found);
    if (Object.keys(found).length) return;
    setSubmitting(true);
    setMessage({ tone: 'error', text: '' });
    try {
      await apiV1('/auth/reset-password', { method: 'POST', body: { token, newPassword: password } });
      setDone(true);
    } catch (error) {
      setMessage({ tone: 'error', text: error.code === 'RESET_INVALID' ? 'This reset link is invalid or has expired. Request a new one.' : error.message });
    } finally {
      setSubmitting(false);
    }
  }

  if (token.length < 20) {
    return <AuthLayout title="Reset password" back={{ to: '/login', label: 'Back to login' }}>
      <div className="grid gap-5"><FormAlert>This reset link is incomplete or invalid. Request a new link to continue.</FormAlert><Button to="/forgot-password" variant="primary" block>Request a new link</Button></div>
    </AuthLayout>;
  }
  return <AuthLayout title="Choose a new password" description="Use at least 8 characters that are not a common password." back={{ to: '/login', label: 'Back to login' }}>
    {done ? <div className="grid gap-5"><FormAlert tone="success">Your password has been reset. Sign in with your new password.</FormAlert><Button to="/login" variant="primary" block>Go to login</Button></div>
      : <form onSubmit={submit} noValidate className="grid gap-5">
        <PasswordInput label="New password" name="new-password" autoComplete="new-password" maxLength={PASSWORD_MAX} required value={password} onChange={(event) => setPassword(event.target.value)} error={errors.password} hint="At least 8 characters. Not a common password, and without your member ID, roll number, email name or name." />
        <PasswordInput label="Confirm new password" name="confirm-password" autoComplete="new-password" maxLength={PASSWORD_MAX} required value={confirm} onChange={(event) => setConfirm(event.target.value)} error={errors.confirm} />
        <FormAlert tone={message.tone}>{message.text}</FormAlert>
        {message.text && <Button to="/forgot-password" variant="ghost" size="sm">Request a new link</Button>}
        <Button type="submit" variant="primary" size="lg" block icon={KeyRound} loading={submitting}>Reset password</Button>
      </form>}
  </AuthLayout>;
}
