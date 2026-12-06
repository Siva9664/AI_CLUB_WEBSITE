import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/auth-context';
import { ThemeProvider } from '../context/ThemeContext';
import { workspacePath } from '../lib/auth-routing';
import { ADMIN, authValue, LocationProbe, STUDENT } from '../test/utils';
import LoginPage from './LoginPage';

function renderLogin(signIn, entry = '/login') {
  return render(<ThemeProvider><AuthContext.Provider value={authValue({ signIn })}>
    <MemoryRouter initialEntries={[entry]}>
      <Routes><Route path="*" element={<><LoginPage /><LocationProbe /></>} /></Routes>
    </MemoryRouter>
  </AuthContext.Provider></ThemeProvider>);
}

function fillAndSubmit(identifier = 'SIET-A-001', password = 'correct horse battery') {
  fireEvent.change(screen.getByLabelText(/^Member ID, register number or email/), { target: { value: identifier } });
  fireEvent.change(screen.getByLabelText(/^Password/, { selector: 'input' }), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

const location = () => screen.getByTestId('location').textContent;

describe('workspacePath (presentation routing by role)', () => {
  it('sends each role to its own workspace', () => {
    expect(workspacePath(ADMIN)).toBe('/admin/dashboard');
    expect(workspacePath(STUDENT)).toBe('/student/dashboard');
    expect(workspacePath({ ...STUDENT, must_change_password: true })).toBe('/change-password');
    expect(workspacePath({ role: 'guest' })).toBe('/login');
    expect(workspacePath(null)).toBe('/login');
  });
});

describe('login redirects by role', () => {
  it('admin goes to the admin dashboard', async () => {
    const signIn = vi.fn(async () => ({ ok: true, user: ADMIN, redirect: '/admin/dashboard' }));
    renderLogin(signIn);
    fillAndSubmit();
    await expect.poll(location).toBe('/admin/dashboard');
    expect(signIn).toHaveBeenCalledWith('SIET-A-001', 'correct horse battery', true);
  });

  it('student goes to the student dashboard', async () => {
    renderLogin(vi.fn(async () => ({ ok: true, user: STUDENT, redirect: '/student/dashboard' })));
    fillAndSubmit('SIET-S-001');
    await expect.poll(location).toBe('/student/dashboard');
  });

  it('a temporary password goes to change-password even when a return path exists', async () => {
    const user = { ...STUDENT, must_change_password: true };
    render(<ThemeProvider><AuthContext.Provider value={authValue({ signIn: vi.fn(async () => ({ ok: true, user, redirect: '/change-password' })) })}>
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/student/profile' } }]}>
        <Routes><Route path="*" element={<><LoginPage /><LocationProbe /></>} /></Routes>
      </MemoryRouter>
    </AuthContext.Provider></ThemeProvider>);
    fillAndSubmit();
    await expect.poll(location).toBe('/change-password');
  });

  it('returns to the requested page only when it belongs to the same role', async () => {
    render(<ThemeProvider><AuthContext.Provider value={authValue({ signIn: vi.fn(async () => ({ ok: true, user: STUDENT, redirect: '/student/dashboard' })) })}>
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/admin/settings' } }]}>
        <Routes><Route path="*" element={<><LoginPage /><LocationProbe /></>} /></Routes>
      </MemoryRouter>
    </AuthContext.Provider></ThemeProvider>);
    fillAndSubmit();
    await expect.poll(location).toBe('/student/dashboard');
  });

  it('validates empty fields without calling the API and shows server errors', async () => {
    const signIn = vi.fn(async () => ({ ok: false, status: 401, message: 'Invalid credentials.' }));
    renderLogin(signIn);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your member ID, register number or email.')).toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();
    fillAndSubmit();
    expect(await screen.findByText('Invalid credentials.')).toBeInTheDocument();
    expect(location()).toBe('/login');
  });
});
