import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockFetch } from '../test/utils';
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
});
