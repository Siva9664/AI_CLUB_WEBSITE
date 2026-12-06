import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { vi } from 'vitest';
import { AuthContext } from '../context/auth-context';
import { ThemeProvider } from '../context/ThemeContext';
import { SiteContext } from '../site/site-context';
import { ToastProvider } from '../ui';

export function jsonResponse(body, status = 200, headers = {}) {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/**
 * Installs a fetch mock. `routes` maps "METHOD /path" (path without query) or
 * "/path" to a body, a [status, body] tuple or a function(request) → Response.
 * Unmatched requests return 404 like an unported endpoint.
 */
export function mockFetch(routes = {}) {
  const calls = [];
  const fetchMock = vi.fn(async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, 'http://localhost');
    const method = (init.method || 'GET').toUpperCase();
    const call = { url: url.pathname + url.search, path: url.pathname, method, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined, credentials: init.credentials };
    calls.push(call);
    const handler = routes[`${method} ${url.pathname}`] ?? routes[url.pathname];
    if (handler === undefined) return jsonResponse({ error: 'Not found.' }, 404);
    if (typeof handler === 'function') return handler(call);
    if (Array.isArray(handler)) return jsonResponse(handler[1], handler[0]);
    return jsonResponse(handler);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, calls };
}

export function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}{location.search}{location.hash}</output>;
}

export function authValue(overrides = {}) {
  return { session: null, loading: false, connectionError: '', sessionExpired: false, clearExpired: vi.fn(), signIn: vi.fn(), signOut: vi.fn(async () => {}), changePassword: vi.fn(), refreshSession: vi.fn(), ...overrides };
}

/** Renders `ui` at `path` with theme, toast, site and a supplied auth context value. */
export function renderWithProviders(ui, { path = '/', auth = authValue(), site = { site: null, loading: false, error: null, retry: vi.fn() }, routePath = '*' } = {}) {
  return render(<ThemeProvider>
    <AuthContext.Provider value={auth}>
      <SiteContext.Provider value={site}>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes><Route path={routePath} element={<>{ui}<LocationProbe /></>} /></Routes>
          </MemoryRouter>
        </ToastProvider>
      </SiteContext.Provider>
    </AuthContext.Provider>
  </ThemeProvider>);
}

export const STUDENT = { id: 'u-student', member_id: 'SIET-S-001', email: 'student@example.test', name: 'Test Student', role: 'student', role_key: 'student', status: 'active', permissions: [], must_change_password: false };
export const ADMIN = { id: 'u-admin', member_id: 'SIET-A-001', email: 'admin@example.test', name: 'Test Admin', role: 'admin', role_key: 'super_admin', status: 'active', permissions: ['platform:super-admin'], must_change_password: false };

/** Opens the "⋯" menu of the first row about `subject` and picks `label` from it (see ui/RowActions). */
export async function chooseRowAction(subject, label) {
  fireEvent.click((await screen.findAllByRole('button', { name: `More actions for ${subject}` }))[0]);
  fireEvent.click(within(await screen.findByRole('menu', { name: `Actions for ${subject}` })).getByRole('menuitem', { name: label }));
}
