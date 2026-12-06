import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { jsonResponse, mockFetch } from '../test/utils';
import { AuthProvider } from './AuthContext';
import { useAuth } from './useAuth';

function Probe() {
  const auth = useAuth();
  if (auth.loading) return <p>loading</p>;
  return <p>{auth.session ? `signed in as ${auth.session.member_id}` : 'signed out'}</p>;
}

describe('AuthProvider session check', () => {
  it('uses the always-200 session probe, so a signed-out visitor causes no 401', async () => {
    const { calls } = mockFetch({ '/api/v1/auth/session': { user: null } });
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByText('signed out')).toBeInTheDocument());
    expect(calls.map((call) => call.path)).toEqual(['/api/v1/auth/session']);
  });

  it('restores a signed-in session', async () => {
    mockFetch({ '/api/v1/auth/session': { user: { id: 'u1', member_id: 'AIC-1', role: 'student', permissions: [] } } });
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByText('signed in as AIC-1')).toBeInTheDocument());
  });

  it('retries sign-in on a busy server but shows an account sign-in delay at once', async () => {
    let tries = 0;
    const holder = {};
    function Grab() { Object.assign(holder, { auth: useAuth() }); return null; }
    const { calls } = mockFetch({
      '/api/v1/auth/session': { user: null },
      '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
      'POST /api/v1/auth/login': () => (++tries === 1
        ? jsonResponse({ error: 'The server is busy.', code: 'SERVER_BUSY' }, 503, { 'Retry-After': '1' })
        : jsonResponse({ user: { id: 'u1', member_id: 'AIC-1', role: 'student', permissions: [] }, redirect: '/student/dashboard' })),
    });
    render(<AuthProvider><Grab /></AuthProvider>);
    await waitFor(() => expect(holder.auth.loading).toBe(false));
    let result;
    await act(async () => { result = await holder.auth.signIn('AIC-1', 'secret'); });
    expect(result.ok).toBe(true);
    expect(calls.filter((call) => call.path === '/api/v1/auth/login')).toHaveLength(2);

    mockFetch({
      '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
      'POST /api/v1/auth/login': [429, { error: 'Too many failed sign-in attempts. Wait 4 seconds and try again.', code: 'RATE_LIMITED' }],
    });
    await act(async () => { result = await holder.auth.signIn('AIC-1', 'secret'); });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Wait 4 seconds/);
  });
});
