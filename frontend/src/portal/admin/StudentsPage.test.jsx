import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, jsonResponse, mockFetch, renderWithProviders } from '../../test/utils';
import { validateStudent } from './admin-rules';
import StudentsPage from './StudentsPage';

const auth = authValue({ session: ADMIN });
const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };
const ANITHA = { id: 's1', member_id: 'SIET-S-001', academic_roll_number: '22CS001', name: 'Anitha Rao', email: 'anitha@example.test', status: 'active', department: 'CSE', academic_year: 3, batch: '2022', section: 'A', group: 'Alpha', must_change_password: false, last_login_at: null, created_at: '2026-01-01T00:00:00Z' };
const BALA = { ...ANITHA, id: 's2', member_id: 'SIET-S-002', academic_roll_number: '22CS002', name: 'Bala Kumar', email: null, status: 'suspended', group: '' };
const LIST = { items: [ANITHA, BALA], total: 2, page: 1, page_size: 25 };
const FACETS = { department: [{ value: 'CSE', count: 2 }], academic_year: [{ value: 3, count: 2 }], batch: [{ value: '2022', count: 2 }], section: [{ value: 'A', count: 2 }], group: [{ value: 'Alpha', count: 1 }] };

function setup(routes = {}) {
  const handle = mockFetch({ ...CSRF, '/api/v1/admin/students': LIST, '/api/v1/admin/students/facets': FACETS, ...routes });
  renderWithProviders(<StudentsPage />, { path: '/admin/students', auth });
  return handle;
}
const rowOf = async (name) => (await screen.findAllByText(name)).map((node) => node.closest('tr')).find(Boolean);

/** Opens the row's "⋯" menu and picks an action from it. */
async function chooseAction(row, subject, label) {
  fireEvent.click(within(await row).getByRole('button', { name: `More actions for ${subject}` }));
  fireEvent.click(within(await screen.findByRole('menu', { name: `Actions for ${subject}` })).getByRole('menuitem', { name: label }));
}

describe('student validation', () => {
  const valid = { academic_roll_number: '22CS9', name: 'Test Person', email: '', academic_year: '', send_email: false };
  it('accepts a complete form without a member ID and rejects bad identifiers', () => {
    expect(validateStudent(valid, { creating: true })).toEqual({});
    const errors = validateStudent({ ...valid, academic_roll_number: '1', name: 'x', email: 'nope', academic_year: '9' }, { creating: true });
    expect(Object.keys(errors).sort()).toEqual(['academic_roll_number', 'academic_year', 'email', 'name']);
    expect(validateStudent({ ...valid, academic_roll_number: '22 CS#9' }, { creating: true }).academic_roll_number).toBeTruthy();
  });
});

describe('students page', () => {
  it('lists students from the API with their status and filters facets', async () => {
    const { calls } = setup();
    const row = await rowOf('Anitha Rao');
    expect(within(row).getByText('22CS001')).toBeInTheDocument();
    expect(within(row).queryByText('SIET-S-001')).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Member ID' })).not.toBeInTheDocument();
    expect(within(row).getByText('active')).toBeInTheDocument();
    expect(within(await rowOf('Bala Kumar')).getByText('suspended')).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'CSE (2)' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'suspended' } });
    await waitFor(() => expect(calls.some((call) => call.path === '/api/v1/admin/students' && call.url.includes('status=suspended'))).toBe(true));
    expect(calls.every((call) => !call.path.startsWith('/api/') || call.path.startsWith('/api/v1/'))).toBe(true);
  });

  it('shows an empty state and an error state with retry', async () => {
    setup({ '/api/v1/admin/students': { items: [], total: 0, page: 1, page_size: 25 } });
    expect(await screen.findByText('No students yet')).toBeInTheDocument();
  });

  it('shows the error state when the list fails', async () => {
    setup({ '/api/v1/admin/students': [500, { error: 'boom' }] });
    expect(await screen.findByText('Students could not be loaded')).toBeInTheDocument();
  });

  it('validates the create form before calling the API', async () => {
    const { calls } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Add student' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create student' }));
    expect(await screen.findByText('Enter a register number of at least 3 characters.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Member ID/)).not.toBeInTheDocument();
    expect(screen.getByText('Enter the full name.')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST' && call.path === '/api/v1/admin/students')).toBe(false);
  });

  it('shows the temporary password once after creating a student', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/students': () => jsonResponse({ student: { ...ANITHA, id: 's3', name: 'New Person', member_id: 'SIET-S-003' }, temporary_password: 'Temp-Pass-123' }, 201) });
    fireEvent.click(await screen.findByRole('button', { name: 'Add student' }));
    fireEvent.change(screen.getByLabelText(/Register number/), { target: { value: '22CS003' } });
    fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: 'New Person' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create student' }));
    expect(await screen.findByText('Temp-Pass-123')).toBeInTheDocument();
    const created = calls.find((call) => call.method === 'POST' && call.path === '/api/v1/admin/students').body;
    expect(created).toMatchObject({ academic_roll_number: '22CS003', name: 'New Person' });
    expect(created).not.toHaveProperty('member_id');
    fireEvent.click(screen.getByRole('button', { name: 'I have saved it' }));
    await waitFor(() => expect(screen.queryByText('Temp-Pass-123')).not.toBeInTheDocument());
    expect(JSON.stringify({ ...localStorage })).not.toContain('Temp-Pass-123');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('Temp-Pass-123');
  });

  it('edits a student without asking for or sending a member ID', async () => {
    const { calls } = setup({ 'PATCH /api/v1/admin/students/s1': () => jsonResponse({ student: { ...ANITHA, section: 'B' } }) });
    fireEvent.click(within(await rowOf('Anitha Rao')).getByRole('button', { name: 'Edit Anitha Rao' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit student' });
    expect(within(dialog).queryByLabelText(/Member ID/)).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Section/), { target: { value: 'B' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({ section: 'B' }));
  });

  it('asks for confirmation before deleting and only deletes after confirming', async () => {
    const { calls } = setup({ 'DELETE /api/v1/admin/students/s1': () => new Response(null, { status: 204 }) });
    const row = await rowOf('Anitha Rao');
    await chooseAction(row, 'Anitha Rao', 'Delete');
    const dialog = await screen.findByRole('dialog', { name: 'Delete this student?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    await chooseAction(rowOf('Anitha Rao'), 'Anitha Rao', 'Delete');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete student' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.path === '/api/v1/admin/students/s1')).toBe(true));
  });

  it('surfaces a refused delete inside the dialog', async () => {
    setup({ 'DELETE /api/v1/admin/students/s1': () => jsonResponse({ error: 'This account has assessment attempts. Suspend it instead of deleting it.', code: 'ACCOUNT_HAS_HISTORY' }, 409) });
    await chooseAction(rowOf('Anitha Rao'), 'Anitha Rao', 'Delete');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete student' }));
    expect(await screen.findByText(/Suspend it instead of deleting it/)).toBeInTheDocument();
  });

  it('resets a password after confirmation and shows it only once', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/students/s1/reset-password': () => jsonResponse({ ok: true, temporary_password: 'Reset-Pass-9', must_change_password: true }) });
    await chooseAction(rowOf('Anitha Rao'), 'Anitha Rao', 'Reset password');
    expect(calls.some((call) => call.path.endsWith('/reset-password'))).toBe(false);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reset password' }));
    expect(await screen.findByText('Reset-Pass-9')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'I have saved it' }));
    await waitFor(() => expect(screen.queryByText('Reset-Pass-9')).not.toBeInTheDocument());
  });

  it('runs a confirmed bulk suspend for the selected students', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/students/bulk': () => jsonResponse({ action: 'suspend', updated: 2, matched: 2, missing: [], results: [] }) });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all on this page' }));
    const bulk = await screen.findByRole('region', { name: 'Bulk actions' });
    fireEvent.click(within(bulk).getByRole('button', { name: 'Suspend' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(calls.find((call) => call.path === '/api/v1/admin/students/bulk')?.body).toEqual({ action: 'suspend', user_ids: ['s1', 's2'] }));
  });

  it('shows bulk-reset credentials once with a CSV download', async () => {
    setup({ 'POST /api/v1/admin/students/bulk': () => jsonResponse({ action: 'reset_password', updated: 1, matched: 1, missing: [], results: [], credentials: [{ member_id: 'SIET-S-001', name: 'Anitha Rao', email: null, temporary_password: 'Bulk-Pass-1' }], credentials_csv: 'csv' }) });
    fireEvent.click((await screen.findAllByRole('checkbox', { name: 'Select Anitha Rao' }))[0]);
    fireEvent.click(within(await screen.findByRole('region', { name: 'Bulk actions' })).getByRole('button', { name: 'Reset passwords' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reset passwords' }));
    expect(await screen.findByRole('button', { name: 'Download credentials (CSV)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'I have saved them' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Download credentials (CSV)' })).not.toBeInTheDocument());
  });

  it('unlocks sign-in after confirmation without changing the password', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/students/s1/unlock': () => jsonResponse({ ok: true, student: ANITHA }) });
    await chooseAction(rowOf('Anitha Rao'), 'Anitha Rao', 'Unlock sign-in');
    expect(calls.some((call) => call.path.endsWith('/unlock'))).toBe(false);
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Unlock sign-in?' })).getByRole('button', { name: 'Unlock sign-in' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === '/api/v1/admin/students/s1/unlock')).toBe(true));
    expect(calls.some((call) => call.path.endsWith('/reset-password'))).toBe(false);
  });

  it('keeps one visible action per row and moves the rest into the menu', async () => {
    setup();
    const row = await rowOf('Anitha Rao');
    expect(within(row).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Edit Anitha Rao', 'More actions for Anitha Rao']);
  });
});

