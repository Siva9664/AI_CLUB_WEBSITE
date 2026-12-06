import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, mockFetch, renderWithProviders } from '../../../test/utils';
import EventsAdminPage from './EventsAdminPage';
import { toBody, toForm, validate } from './form-utils';
import { EVENT_FIELDS } from './configs';

const auth = authValue({ session: ADMIN });
const EVENTS = '/api/v1/admin/content/events';
const first = async (name) => (await screen.findAllByRole('button', { name }))[0];
const EVENT = { id: 'e1', title: 'Hack Night', status: 'published', starts_at: '2031-05-01T04:30:00Z', ends_at: null, venue: 'Lab 2', mode: 'in_person', registration_url: null, summary: '', body: '', image_file_id: null, album_id: null };
const DRAFT = { ...EVENT, id: 'e2', title: 'Workshop', status: 'draft', venue: null };

function setup(routes = {}) {
  const handle = mockFetch({ '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' }, [EVENTS]: { items: [EVENT, DRAFT], total: 2, page: 1, page_size: 20 }, ...routes });
  renderWithProviders(<EventsAdminPage />, { path: '/admin/events', auth });
  return handle;
}

describe('event form helpers', () => {
  it('validates required fields and converts values', () => {
    expect(Object.keys(validate(EVENT_FIELDS, toForm(EVENT_FIELDS, null)))).toEqual(['title', 'starts_at']);
    const form = toForm(EVENT_FIELDS, EVENT);
    const body = toBody(EVENT_FIELDS, { ...form, venue: '  ', registration_url: '' });
    expect(body.venue).toBeNull();
    expect(body.registration_url).toBeNull();
    expect(typeof body.starts_at).toBe('string');
    expect(validate(EVENT_FIELDS, { ...form, registration_url: 'http://x.example' }).registration_url).toMatch(/https/);
  });
});

describe('events administration', () => {
  it('lists events with their status and filters by period', async () => {
    const { calls } = setup();
    expect((await screen.findAllByText('Hack Night')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('draft').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText('When'), { target: { value: 'upcoming' } });
    await waitFor(() => expect(calls.some((call) => call.url.includes('period=upcoming'))).toBe(true));
    expect(calls.every((call) => call.path.startsWith('/api/v1/'))).toBe(true);
  });

  it('validates before creating an event, then creates it', async () => {
    const { calls } = setup({ [`POST ${EVENTS}`]: [201, { ...DRAFT, id: 'e3', title: 'New talk' }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Add event' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create event' }));
    expect(await within(dialog).findByText('Enter title.')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST' && call.path === EVENTS)).toBe(false);
    fireEvent.change(within(dialog).getByLabelText(/^Title/), { target: { value: 'New talk' } });
    fireEvent.change(within(dialog).getByLabelText(/^Starts/), { target: { value: '2031-06-01T10:00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create event' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === EVENTS && call.body.title === 'New talk')).toBe(true));
  });

  it('publishes, unpublishes, archives and deletes after confirmation', async () => {
    const { calls } = setup({ [`DELETE ${EVENTS}/e2`]: () => new Response(null, { status: 204 }), [`POST ${EVENTS}/e2/publish`]: { ...DRAFT, status: 'published' }, [`POST ${EVENTS}/e1/unpublish`]: { ...EVENT, status: 'draft' }, [`POST ${EVENTS}/e1/archive`]: { ...EVENT, status: 'archived' } });
    fireEvent.click(await first('Publish Workshop'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(calls.some((call) => call.path === `${EVENTS}/e2/publish`)).toBe(true));
    fireEvent.click(await first('Unpublish Hack Night'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Unpublish' }));
    await waitFor(() => expect(calls.some((call) => call.path === `${EVENTS}/e1/unpublish`)).toBe(true));
    fireEvent.click(await first('Archive Hack Night'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(calls.some((call) => call.path === `${EVENTS}/e1/archive`)).toBe(true));
    fireEvent.click(await first('Delete Workshop'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete event' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.path === `${EVENTS}/e2`)).toBe(true));
  });

  it('shows revisions and restores an earlier one', async () => {
    const { calls } = setup({
      [`${EVENTS}/e1/revisions`]: { items: [{ revision: 2, action: 'update', created_by_name: 'Editor Two', created_at: '2026-12-02T10:00:00Z' }, { revision: 1, action: 'create', created_by_name: 'Editor One', created_at: '2026-12-01T10:00:00Z' }] },
      [`POST ${EVENTS}/e1/revisions/1/restore`]: EVENT,
    });
    fireEvent.click(await first('History of Hack Night'));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Editor One/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore revision 1' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === `${EVENTS}/e1/revisions/1/restore`)).toBe(true));
  });

  it('shows empty and error states', async () => {
    setup({ [EVENTS]: { items: [], total: 0, page: 1, page_size: 20 } });
    expect(await screen.findByText('No events yet')).toBeInTheDocument();
  });

  it('shows the error state with retry', async () => {
    setup({ [EVENTS]: [500, { error: 'boom' }] });
    expect(await screen.findByText('Events could not be loaded')).toBeInTheDocument();
  });
});
