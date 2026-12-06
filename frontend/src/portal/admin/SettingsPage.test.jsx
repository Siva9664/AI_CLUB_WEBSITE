import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, jsonResponse, mockFetch, renderWithProviders } from '../../test/utils';
import { groupFor, parseDraft } from './admin-rules';
import SettingsPage from './SettingsPage';

const auth = authValue({ session: ADMIN });
const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };
const SETTINGS = { items: [
  { key: 'site.name', type: 'string', description: 'Site name', managed: true, is_set: true, value: 'AI Club', is_public: true, updated_at: '2026-03-01T10:00:00Z', updated_by_name: 'Root Admin' },
  { key: 'registration.enabled', type: 'boolean', description: 'Allow self-registration', managed: true, is_set: false, value: false, is_public: true, updated_at: null, updated_by_name: null },
  { key: 'navigation.items', type: 'array', description: 'Header navigation links', managed: true, is_set: false, value: [], is_public: true, updated_at: null, updated_by_name: null },
], upload_limits: { max_image_bytes: 10485760, max_document_bytes: 26214400, max_video_bytes: 209715200, student_import_max_bytes: 2097152, student_import_max_rows: 500 } };
const HISTORY = { items: [{ id: 'h1', key: 'site.name', old_value: 'Old Club', new_value: 'AI Club', changed_by_name: 'Root Admin', changed_at: '2026-03-01T10:00:00Z' }], total: 1, page: 1, page_size: 20 };

function setup(routes = {}) {
  const handle = mockFetch({ ...CSRF, '/api/v1/admin/settings': SETTINGS, '/api/v1/admin/settings/history': HISTORY, ...routes });
  renderWithProviders(<SettingsPage />, { path: '/admin/settings', auth });
  return handle;
}

describe('settings helpers', () => {
  it('groups keys and validates list values', () => {
    expect(groupFor('site.name')).toBe('General');
    expect(groupFor('contact.email')).toBe('Contact');
    expect(groupFor('registration.enabled')).toBe('Behaviour');
    expect(parseDraft({ type: 'array' }, '[{"label":"About","to":"/about"}]')).toEqual([{ label: 'About', to: '/about' }]);
    expect(() => parseDraft({ type: 'array' }, '{oops')).toThrow(/valid JSON/);
    expect(() => parseDraft({ type: 'array' }, '{"a":1}')).toThrow(/list/);
  });
});

describe('settings page', () => {
  it('renders settings grouped with upload limits', async () => {
    setup();
    expect(await screen.findByLabelText('Site name')).toHaveValue('AI Club');
    expect(screen.getByRole('switch', { name: /Allow self-registration/ })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('Upload limits')).toBeInTheDocument();
  });

  it('saves only a changed setting through PUT', async () => {
    const { calls } = setup({ 'PUT /api/v1/admin/settings/site.name': () => jsonResponse({ setting: { key: 'site.name', value: 'SIET AI Club', is_public: true, changed: true } }) });
    const input = await screen.findByLabelText('Site name');
    const save = screen.getByRole('button', { name: 'Save Site name' });
    expect(save).toBeDisabled();
    fireEvent.change(input, { target: { value: 'SIET AI Club' } });
    fireEvent.click(save);
    await waitFor(() => expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ value: 'SIET AI Club', is_public: true }));
  });

  it('rejects invalid JSON without calling the API and surfaces server validation errors', async () => {
    const { calls } = setup({ 'PUT /api/v1/admin/settings/site.name': () => jsonResponse({ error: 'Enter a safe HTTPS URL or same-site path.', code: 'INVALID_SETTING' }, 422) });
    fireEvent.change(await screen.findByLabelText('Header navigation links'), { target: { value: '{oops' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Header navigation links' }));
    expect(await screen.findByText(/Enter valid JSON/)).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
    fireEvent.change(screen.getByLabelText('Site name'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Site name' }));
    expect(await screen.findByText('Enter a safe HTTPS URL or same-site path.')).toBeInTheDocument();
  });

  it('shows the change history', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Change history' }));
    const row = (await screen.findAllByText('Old Club')).map((node) => node.closest('tr')).find(Boolean);
    expect(within(row).getByText('site.name')).toBeInTheDocument();
    expect(within(row).getByText('Root Admin')).toBeInTheDocument();
  });

  it('shows an error state when settings cannot load', async () => {
    setup({ '/api/v1/admin/settings': [500, { error: 'boom' }] });
    expect(await screen.findByText('Settings could not be loaded')).toBeInTheDocument();
  });
});
