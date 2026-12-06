import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ADMIN, authValue, mockFetch, renderWithProviders } from '../../../test/utils';
import GalleryAdminPage from './GalleryAdminPage';

const auth = authValue({ session: ADMIN });
const BASE = '/api/v1/admin/content';
const first = async (name) => (await screen.findAllByRole('button', { name }))[0];
const ALBUM = { id: 'a1', title: 'Hack Night 2026', slug: 'hack-night', status: 'published', visibility: 'PUBLIC', item_count: 2, kind: 'event' };
const ONE = { id: 'g1', title: 'Opening', alt_text: 'Opening photo', album_id: 'a1', media_type: 'photo', file_url: '/api/v1/media/f1', visibility: 'BOTH', status: 'published' };
const TWO = { ...ONE, id: 'g2', title: 'Closing', file_url: '/api/v1/media/f2', status: 'draft' };

function setup(routes = {}) {
  const handle = mockFetch({
    '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
    [`${BASE}/albums`]: { items: [ALBUM], total: 1, page: 1, page_size: 100 },
    [`${BASE}/gallery-items`]: { items: [ONE, TWO], total: 2, page: 1, page_size: 24 }, ...routes });
  renderWithProviders(<GalleryAdminPage />, { path: '/admin/gallery', auth });
  return handle;
}

describe('gallery administration', () => {
  it('lists albums with their audience and creates and deletes with the right confirmations', async () => {
    const { calls } = setup({ [`DELETE ${BASE}/albums/a1`]: () => new Response(null, { status: 204 }) });
    expect((await screen.findAllByText('Hack Night 2026')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Public (website only)').length).toBeGreaterThan(0);
    fireEvent.click(await first('Delete Hack Night 2026'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Photos and videos inside the album are deleted too/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete album' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.url === `${BASE}/albums/a1?cascade=true`)).toBe(true));
    expect(calls.every((call) => call.path.startsWith('/api/v1/'))).toBe(true);
  });

  it('reorders albums with the up and down buttons and persists the order', async () => {
    const second = { ...ALBUM, id: 'a2', title: 'Workshop Day' };
    const { calls } = setup({ [`${BASE}/albums`]: { items: [ALBUM, second], total: 2, page: 1, page_size: 100 }, [`POST ${BASE}/albums/reorder`]: { ok: true, updated: 2 } });
    fireEvent.click(await first('Move Hack Night 2026 down'));
    await waitFor(() => expect(calls.find((call) => call.path === `${BASE}/albums/reorder`)?.body).toEqual({ ids: ['a2', 'a1'] }));
  });

  it('lists items, reorders inside an album and edits visibility', async () => {
    const { calls } = setup({ [`POST ${BASE}/gallery-items/reorder`]: { ok: true, updated: 2 }, [`PATCH ${BASE}/gallery-items/g1`]: { ...ONE, visibility: 'PRIVATE' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Photos and videos' }));
    expect((await screen.findAllByText('Opening')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Move Opening down' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Album'), { target: { value: 'a1' } });
    fireEvent.click(await first('Move Opening down'));
    await waitFor(() => expect(calls.find((call) => call.path === `${BASE}/gallery-items/reorder`)?.body).toEqual({ ids: ['g2', 'g1'] }));
    fireEvent.click(await first('Edit Opening'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Visibility'), { target: { value: 'PRIVATE' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'PATCH' && call.path === `${BASE}/gallery-items/g1`)?.body.visibility).toBe('PRIVATE'));
  });

  it('uploads a new photo and requires the file before saving', async () => {
    const seen = [];
    const handle = mockFetch({
      '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
      [`${BASE}/albums`]: { items: [ALBUM], total: 1, page: 1, page_size: 100 }, [`${BASE}/gallery-items`]: { items: [], total: 0, page: 1, page_size: 24 },
      [`POST ${BASE}/media`]: { id: 'f9', kind: 'image', original_name: 'photo.png' },
      [`POST ${BASE}/gallery-items`]: [201, { ...ONE, id: 'g9' }],
    });
    const wrapped = vi.fn((input, init) => { if (init?.body instanceof FormData) { seen.push(init.body.get('file')?.name); return handle.fetchMock(input, { ...init, body: JSON.stringify({ upload: true }) }); } return handle.fetchMock(input, init); });
    vi.stubGlobal('fetch', wrapped);
    renderWithProviders(<GalleryAdminPage />, { path: '/admin/gallery', auth });
    fireEvent.click(await screen.findByRole('button', { name: 'Photos and videos' }));
    expect(await screen.findByText('No gallery items yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Title/), { target: { value: 'Group photo' } });
    fireEvent.change(within(dialog).getByLabelText(/^Alternative text/), { target: { value: 'Everyone smiling' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add item' }));
    expect(await within(dialog).findByText('Upload a file first.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Media file'), { target: { files: [new File(['x'], 'photo.png', { type: 'image/png' })] } });
    expect(await within(dialog).findByText('photo.png')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add item' }));
    await waitFor(() => expect(handle.calls.some((call) => call.method === 'POST' && call.path === `${BASE}/gallery-items` && call.body.file_id === 'f9' && call.body.media_type === 'photo')).toBe(true));
    expect(seen).toEqual(['photo.png']);
  });

  it('replaces the file of an item and keeps the revision history reachable', async () => {
    const seen = [];
    const handle = mockFetch({
      '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
      [`${BASE}/albums`]: { items: [ALBUM], total: 1, page: 1, page_size: 100 }, [`${BASE}/gallery-items`]: { items: [ONE], total: 1, page: 1, page_size: 24 },
      [`POST ${BASE}/gallery-items/g1/replace`]: { ...ONE, file_url: '/api/v1/media/f7' },
      [`${BASE}/gallery-items/g1/revisions`]: { items: [{ revision: 2, action: 'replace', created_by_name: 'Editor', created_at: '2026-12-02T10:00:00Z' }, { revision: 1, action: 'create', created_by_name: 'Editor', created_at: '2026-12-01T10:00:00Z' }] },
    });
    vi.stubGlobal('fetch', vi.fn((input, init) => { if (init?.body instanceof FormData) { seen.push(init.body.get('file')?.name); return handle.fetchMock(input, { ...init, body: JSON.stringify({ upload: true }) }); } return handle.fetchMock(input, init); }));
    renderWithProviders(<GalleryAdminPage />, { path: '/admin/gallery', auth });
    fireEvent.click(await screen.findByRole('button', { name: 'Photos and videos' }));
    fireEvent.click(await first('Replace file of Opening'));
    fireEvent.change(screen.getByLabelText('Replacement file'), { target: { files: [new File(['y'], 'new.png', { type: 'image/png' })] } });
    await waitFor(() => expect(seen).toEqual(['new.png']));
    expect(await screen.findByText('File replaced')).toBeInTheDocument();
    fireEvent.click(await first('History of Opening'));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/#2/)).toBeInTheDocument();
    expect(within(dialog).getByText(/replace \(latest\)/)).toBeInTheDocument();
  });

  it('shows the error state when albums fail to load', async () => {
    setup({ [`${BASE}/albums`]: [500, { error: 'boom' }] });
    expect(await screen.findByText('Albums could not be loaded')).toBeInTheDocument();
  });
});
