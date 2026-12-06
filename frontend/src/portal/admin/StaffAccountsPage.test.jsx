import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, jsonResponse, mockFetch, renderWithProviders } from '../../test/utils';
import { validateStaff } from './admin-rules';
import StaffAccountsPage from './StaffAccountsPage';

const auth = authValue({ session: ADMIN });
const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };
const ROOT = { id: 'a1', member_id: 'SIET-A-100', email: 'root@example.test', name: 'Root Admin', role: 'admin', role_key: 'super_admin', role_name: 'Super Administrator', status: 'active', permissions: ['platform:super-admin'], is_super_admin: true, must_change_password: false, last_login_at: null };
const EDITOR = { ...ROOT, id: 'a2', member_id: 'SIET-A-200', email: 'editor@example.test', name: 'Edith Editor', role_key: 'content_editor', role_name: 'Content Editor', is_super_admin: false, permissions: [] };
const LIST = { items: [ROOT, EDITOR], total: 2, page: 1, page_size: 25 };
const ROLES = { items: [{ key: 'super_admin', name: 'Super Administrator' }, { key: 'content_editor', name: 'Content Editor' }], total: 2 };
const FINAL = { error: 'The final active Super Administrator cannot lose access.', code: 'FINAL_SUPER_ADMIN' };

function setup(routes = {}) {
  const handle = mockFetch({ ...CSRF, '/api/v1/admin/accounts': LIST, '/api/v1/admin/roles': ROLES, ...routes });
  renderWithProviders(<StaffAccountsPage />, { path: '/admin/accounts', auth });
  return handle;
}
const rowOf = async (name) => (await screen.findAllByText(name)).map((node) => node.closest('tr')).find(Boolean);

/** Opens the row's "⋯" menu and picks an action from it. */
async function chooseAction(row, subject, label) {
  fireEvent.click(within(await row).getByRole('button', { name: `More actions for ${subject}` }));
  fireEvent.click(within(await screen.findByRole('menu', { name: `Actions for ${subject}` })).getByRole('menuitem', { name: label }));
}

describe('staff validation', () => {
  it('requires identity, a valid email and a role', () => {
    expect(validateStaff({ member_id: 'SIET-A-9', name: 'Some One', email: 'a@b.co', role_key: 'content_editor', send_email: false }, { creating: true })).toEqual({});
    expect(Object.keys(validateStaff({ member_id: '', name: '', email: 'x', role_key: '', send_email: false }, { creating: true })).sort()).toEqual(['email', 'member_id', 'name', 'role_key']);
  });
});

describe('staff accounts page', () => {
  it('lists accounts with roles and flags the super administrator', async () => {
    setup();
    const row = await rowOf('Root Admin');
    expect(within(row).getByText('Super admin')).toBeInTheDocument();
    expect(within(await rowOf('Edith Editor')).getByText('Content Editor')).toBeInTheDocument();
  });

  it('shows an error state when the list cannot be loaded', async () => {
    setup({ '/api/v1/admin/accounts': [500, { error: 'boom' }] });
    expect(await screen.findByText('Accounts could not be loaded')).toBeInTheDocument();
  });

  it('validates the create form without calling the API', async () => {
    const { calls } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Enter a member ID of at least 3 characters.')).toBeInTheDocument();
    expect(screen.getByText('Choose a role.')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('creates an account and shows its temporary password only once', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/accounts': () => jsonResponse({ account: { ...EDITOR, id: 'a3', name: 'Nora New', member_id: 'SIET-A-300' }, temporary_password: 'Staff-Temp-77' }, 201) });
    fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
    fireEvent.change(screen.getByLabelText(/Member ID/), { target: { value: 'SIET-A-300' } });
    fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: 'Nora New' } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'nora@example.test' } });
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(/^Role/), { target: { value: 'content_editor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Staff-Temp-77')).toBeInTheDocument();
    expect(calls.find((call) => call.method === 'POST' && call.path === '/api/v1/admin/accounts').body).toMatchObject({ member_id: 'SIET-A-300', role_key: 'content_editor', status: 'active' });
    fireEvent.click(screen.getByRole('button', { name: 'I have saved it' }));
    await waitFor(() => expect(screen.queryByText('Staff-Temp-77')).not.toBeInTheDocument());
  });

  it('confirms before suspending and surfaces the final super administrator refusal', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/accounts/a1/suspend': () => jsonResponse(FINAL, 409) });
    await chooseAction(rowOf('Root Admin'), 'Root Admin', 'Suspend');
    expect(calls.some((call) => call.path.endsWith('/suspend'))).toBe(false);
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Suspend this account?' })).getByRole('button', { name: 'Suspend' }));
    expect(await screen.findByText('The final active Super Administrator cannot lose access.')).toBeInTheDocument();
  });

  it('surfaces the final super administrator refusal when changing the role', async () => {
    setup({ 'PATCH /api/v1/admin/accounts/a1': () => jsonResponse(FINAL, 409) });
    fireEvent.click(within(await rowOf('Root Admin')).getByRole('button', { name: 'Edit Root Admin' }));
    fireEvent.change(within(await screen.findByRole('dialog')).getByLabelText(/^Role/), { target: { value: 'content_editor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('The final active Super Administrator cannot lose access.')).toBeInTheDocument();
  });

  it('confirms before deleting an account', async () => {
    const { calls } = setup({ 'DELETE /api/v1/admin/accounts/a2': () => new Response(null, { status: 204 }) });
    await chooseAction(rowOf('Edith Editor'), 'Edith Editor', 'Delete');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    await chooseAction(rowOf('Edith Editor'), 'Edith Editor', 'Delete');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete account' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.path === '/api/v1/admin/accounts/a2')).toBe(true));
  });

  it('resets a password after confirmation and shows it once', async () => {
    setup({ 'POST /api/v1/admin/accounts/a2/reset-password': () => jsonResponse({ ok: true, temporary_password: 'Staff-Reset-5', must_change_password: true }) });
    await chooseAction(rowOf('Edith Editor'), 'Edith Editor', 'Reset password');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reset password' }));
    expect(await screen.findByText('Staff-Reset-5')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'I have saved it' }));
    await waitFor(() => expect(screen.queryByText('Staff-Reset-5')).not.toBeInTheDocument());
  });

  it('unlocks a staff sign-in after confirmation', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/accounts/a2/unlock': () => jsonResponse({ ok: true }) });
    await chooseAction(rowOf('Edith Editor'), 'Edith Editor', 'Unlock sign-in');
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Unlock sign-in?' })).getByRole('button', { name: 'Unlock sign-in' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === '/api/v1/admin/accounts/a2/unlock')).toBe(true));
  });
});

