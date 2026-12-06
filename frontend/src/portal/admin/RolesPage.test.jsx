import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, jsonResponse, mockFetch, renderWithProviders } from '../../test/utils';
import { validateRole } from './admin-rules';
import RolesPage from './RolesPage';

const auth = authValue({ session: ADMIN });
const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };
const ROLES = { items: [
  { key: 'super_admin', name: 'Super Administrator', description: 'Everything', base_role: 'admin', permissions: ['platform:super-admin'], is_system: true, is_fixed: true, user_count: 1 },
  { key: 'content_editor', name: 'Content Editor', description: 'Edits content', base_role: 'admin', permissions: ['content:news'], is_system: false, is_fixed: false, user_count: 2 },
], total: 2 };
const CATALOG = { items: [{ key: 'content:news', description: 'Manage news', group: 'content' }, { key: 'audit:read', description: 'Read the audit log', group: 'audit' }] };

function setup(routes = {}) {
  const handle = mockFetch({ ...CSRF, '/api/v1/admin/roles': ROLES, '/api/v1/admin/permissions': CATALOG, ...routes });
  renderWithProviders(<RolesPage />, { path: '/admin/roles', auth });
  return handle;
}

describe('role validation', () => {
  it('checks the key and name', () => {
    expect(validateRole({ key: 'reviewer', name: 'Reviewer' }, { creating: true })).toEqual({});
    expect(Object.keys(validateRole({ key: 'Bad Key', name: '' }, { creating: true }))).toEqual(['key', 'name']);
    expect(validateRole({ key: '', name: 'Fine' }, { creating: false })).toEqual({});
  });
});

describe('roles page', () => {
  it('lists roles with user counts and protects the fixed role', async () => {
    setup();
    expect(await screen.findByText('Content Editor')).toBeInTheDocument();
    expect(screen.getByText('Fixed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit role Super Administrator' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit role Content Editor' })).toBeInTheDocument();
  });

  it('shows an error state when roles cannot be loaded', async () => {
    setup({ '/api/v1/admin/roles': [403, { error: 'You do not have permission.' }] });
    expect(await screen.findByText('Roles could not be loaded')).toBeInTheDocument();
  });

  it('validates a new role before calling the API, then creates it with the chosen permissions', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/roles': () => jsonResponse({ role: ROLES.items[1] }, 201) });
    fireEvent.click(await screen.findByRole('button', { name: 'New role' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create role' }));
    expect(await screen.findByText('Enter a role name of at least 2 characters.')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    fireEvent.change(screen.getByLabelText(/Role key/), { target: { value: 'reviewer' } });
    fireEvent.change(screen.getByLabelText(/Role name/), { target: { value: 'Reviewer' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /audit:read/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Create role' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'POST' && call.path === '/api/v1/admin/roles')?.body).toEqual({ key: 'reviewer', name: 'Reviewer', description: '', permissions: ['audit:read'] }));
  });

  it('surfaces a refused permission grant', async () => {
    setup({ 'PATCH /api/v1/admin/roles/content_editor': () => jsonResponse({ error: 'You cannot grant permissions you do not hold.', code: 'PERMISSION_ESCALATION' }, 403) });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit role Content Editor' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /audit:read/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('You cannot grant permissions you do not hold.')).toBeInTheDocument();
  });

  it('confirms before deleting a role', async () => {
    const { calls } = setup({ 'DELETE /api/v1/admin/roles/content_editor': () => new Response(null, { status: 204 }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete role Content Editor' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete role Content Editor' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete role' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.path === '/api/v1/admin/roles/content_editor')).toBe(true));
  });

  it('shows the server refusal when a role is still in use', async () => {
    setup({ 'DELETE /api/v1/admin/roles/content_editor': () => jsonResponse({ error: 'This role is still assigned to accounts.', code: 'ROLE_IN_USE' }, 409) });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete role Content Editor' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete role' }));
    expect(await screen.findByText('This role is still assigned to accounts.')).toBeInTheDocument();
  });
});
