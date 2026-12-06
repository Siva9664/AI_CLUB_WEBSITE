import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AppRoutes } from '../App';
import { AuthContext } from '../context/auth-context';
import { ThemeProvider } from '../context/ThemeContext';
import { SiteContext } from '../site/site-context';
import { ADMIN, authValue, LocationProbe, mockFetch, STUDENT } from '../test/utils';
import { ToastProvider } from '../ui';

function renderApp(path, session = null) {
  mockFetch({});
  return render(<ThemeProvider><AuthContext.Provider value={authValue({ session })}>
    <SiteContext.Provider value={{ site: null, loading: false, error: null, retry: () => {} }}>
      <ToastProvider><MemoryRouter initialEntries={[path]}><AppRoutes /><LocationProbe /></MemoryRouter></ToastProvider>
    </SiteContext.Provider>
  </AuthContext.Provider></ThemeProvider>);
}

const location = () => screen.getByTestId('location').textContent;

describe('retired public routes', () => {
  it.each([
    ['/about', '/#about'], ['/events', '/#events'], ['/achievements', '/#achievements'], ['/projects', '/#projects'],
    ['/team', '/#team'], ['/research', '/#domains'], ['/guests', '/#events'], ['/contact-us', '/contact'],
  ])('%s redirects to %s', async (from, to) => {
    renderApp(from);
    await screen.findByTestId('location');
    await expect.poll(location).toBe(to);
  });

  it('/chat redirects home and opens the assistant', async () => {
    renderApp('/chat');
    expect(await screen.findByRole('dialog', { name: 'Club assistant' })).toBeInTheDocument();
    expect(location()).toBe('/');
  });
});

describe('404', () => {
  it('unknown routes render a real 404 page inside the public chrome', async () => {
    renderApp('/does-not-exist');
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByText('/does-not-exist')).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Primary' }).length).toBeGreaterThan(0);
  });
});

describe('route guards', () => {
  it('signed-out visitors are sent to login', async () => {
    renderApp('/student/settings');
    await expect.poll(location).toBe('/login');
  });

  it('a student cannot open admin pages', async () => {
    renderApp('/admin/dashboard', STUDENT);
    expect(await screen.findByRole('heading', { name: "You don't have access to this page" })).toBeInTheDocument();
    expect(location()).toBe('/unauthorized');
  });

  it('an admin without the permission is refused', async () => {
    renderApp('/admin/backups', { ...ADMIN, permissions: ['content:news'] });
    await expect.poll(location).toBe('/unauthorized');
  });

  it('an admin with the permission reaches the page', async () => {
    renderApp('/admin/backups', { ...ADMIN, permissions: ['backup:manage'] });
    expect(await screen.findByRole('heading', { level: 1, name: 'Backup/Restore' })).toBeInTheDocument();
  });

  it('a temporary password forces the change-password page', async () => {
    renderApp('/student/settings', { ...STUDENT, must_change_password: true });
    await expect.poll(location).toBe('/change-password');
    expect(await screen.findByRole('heading', { name: 'Set your password' })).toBeInTheDocument();
  });

  it('/dashboard sends each role to its own workspace', async () => {
    renderApp('/dashboard', ADMIN);
    await expect.poll(location).toBe('/admin/dashboard');
  });
});
