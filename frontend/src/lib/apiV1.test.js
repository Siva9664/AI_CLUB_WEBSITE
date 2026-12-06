import { beforeEach, describe, expect, it } from 'vitest';
import { mockFetch } from '../test/utils';
import { apiV1, clearCsrfToken, safeRedirect, safeUrl } from './apiV1';

describe('api client CSRF handling', () => {
  beforeEach(() => clearCsrfToken());

  it('GET requests send cookies and no CSRF header, without fetching a token', async () => {
    const { calls } = mockFetch({ '/api/v1/public/site': { club_name: 'SIET AI Club' } });
    await expect(apiV1('/public/site')).resolves.toEqual({ club_name: 'SIET AI Club' });
    expect(calls).toHaveLength(1);
    expect(calls[0].credentials).toBe('include');
    expect(calls[0].headers['X-CSRF-Token']).toBeUndefined();
  });

  it('non-GET requests fetch the token once and double-submit it in X-CSRF-Token', async () => {
    const { calls } = mockFetch({ '/api/v1/auth/csrf': { csrfToken: 'token-123456789012345678901234567890' }, 'POST /api/v1/public/contact': [201, { ok: true, id: 'x' }] });
    await apiV1('/public/contact', { method: 'POST', body: { name: 'A' } });
    await apiV1('/public/contact', { method: 'POST', body: { name: 'B' } });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual(['GET /api/v1/auth/csrf', 'POST /api/v1/public/contact', 'POST /api/v1/public/contact']);
    expect(calls[1].headers['X-CSRF-Token']).toBe('token-123456789012345678901234567890');
    expect(calls[2].headers['X-CSRF-Token']).toBe('token-123456789012345678901234567890');
    expect(calls[1].body).toEqual({ name: 'A' });
  });

  it('refreshes a rejected token once and retries', async () => {
    let tokens = 0;
    let posts = 0;
    const { calls } = mockFetch({
      '/api/v1/auth/csrf': () => new Response(JSON.stringify({ csrfToken: `token-${++tokens}-abcdefghijklmnopqrstuvwxyz` }), { status: 200 }),
      'POST /api/v1/auth/logout': () => (++posts === 1
        ? new Response(JSON.stringify({ error: 'A valid CSRF token is required.', code: 'CSRF_INVALID' }), { status: 403 })
        : new Response(JSON.stringify({ ok: true }), { status: 200 })),
    });
    await expect(apiV1('/auth/logout', { method: 'POST' })).resolves.toEqual({ ok: true });
    const tokensSent = calls.filter((call) => call.method === 'POST').map((call) => call.headers['X-CSRF-Token']);
    expect(tokensSent).toEqual(['token-1-abcdefghijklmnopqrstuvwxyz', 'token-2-abcdefghijklmnopqrstuvwxyz']);
  });

  it('surfaces API errors with status, code, issues and Retry-After', async () => {
    mockFetch({
      '/api/v1/auth/csrf': { csrfToken: 'token-abcdefghijklmnopqrstuvwxyz0123' },
      'POST /api/v1/public/contact': () => new Response(JSON.stringify({ error: 'Slow down.', code: 'RATE_LIMITED' }), { status: 429, headers: { 'Retry-After': '120' } }),
    });
    await expect(apiV1('/public/contact', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED', retryAfter: 120, message: 'Slow down.' });
  });

  it('dispatches a session-expired event on 401 from an authenticated endpoint only', async () => {
    mockFetch({ '/api/v1/me/profile': [401, { error: 'Sign in required.' }], '/api/v1/auth/me': [401, { error: 'Sign in required.' }] });
    let expired = 0;
    const listener = () => { expired += 1; };
    window.addEventListener('aiclub:session-expired', listener);
    await expect(apiV1('/auth/me')).rejects.toMatchObject({ status: 401 });
    expect(expired).toBe(0);
    await expect(apiV1('/me/profile')).rejects.toMatchObject({ status: 401 });
    expect(expired).toBe(1);
    window.removeEventListener('aiclub:session-expired', listener);
  });
});

describe('URL safety helpers', () => {
  it('only follows same-origin redirects', () => {
    expect(safeRedirect('/admin/dashboard')).toBe('/admin/dashboard');
    expect(safeRedirect('//evil.example/x', '/')).toBe('/');
    expect(safeRedirect('https://evil.example', '/login')).toBe('/login');
  });
  it('accepts http(s) and relative media URLs only', () => {
    expect(safeUrl('/api/v1/media/1')).toBe('/api/v1/media/1');
    expect(safeUrl('https://example.org/a')).toBe('https://example.org/a');
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('')).toBeNull();
  });
});
