import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, UserRound } from 'lucide-react';
import { CLUB_NAME } from '../config/brand';
import { apiV1 } from '../lib/apiV1';
import { Button, Input } from '../ui';
import AuthLayout from './AuthLayout';
import { FormAlert } from './FormAlert';

export default function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => { document.title = `Forgot password — ${CLUB_NAME}`; }, []);

  async function submit(event) {
    event.preventDefault();
    if (!identifier.trim()) { setError('Enter your member ID, register number or email.'); return; }
    setSubmitting(true);
    setError('');
    try {
      const data = await apiV1('/auth/forgot-password', { method: 'POST', body: { identifier: identifier.trim() } });
      setDone(data?.message || 'If the account exists and has a registered email, a reset link has been sent.');
    } catch (cause) {
      setError(cause.status === 429 ? 'Too many reset requests. Please try again later.' : cause.message);
    } finally {
      setSubmitting(false);
    }
  }

  return <AuthLayout title="Forgot password" description="We will email a time-limited reset link to the address registered on your account." back={{ to: '/login', label: 'Back to login' }}>
    {done ? <div className="grid gap-5">
      <FormAlert tone="success">{done}</FormAlert>
      <p className="m-0 text-sm text-muted">No email? Check your spam folder, or ask a club administrator to reset your password.</p>
      <Button to="/login" variant="primary" block>Return to login</Button>
    </div> : <form onSubmit={submit} noValidate className="grid gap-5">
      <Input label="Member ID, register number or email" name="identifier" icon={UserRound} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={254} required value={identifier} onChange={(event) => { setIdentifier(event.target.value); setError(''); }} error={error && !identifier.trim() ? error : undefined} />
      {identifier.trim() && <FormAlert>{error}</FormAlert>}
      <Button type="submit" variant="primary" size="lg" block icon={Mail} loading={submitting}>Send reset link</Button>
      <p className="m-0 text-center text-sm"><Link to="/login" className="font-semibold text-link underline-offset-2 hover:underline">I remember my password</Link></p>
    </form>}
  </AuthLayout>;
}
