import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ADMIN, authValue, jsonResponse, mockFetch, renderWithProviders } from '../../test/utils';
import { validateUpload } from './admin-rules';
import MediaLibraryPage from './MediaLibraryPage';

const auth = authValue({ session: ADMIN });
const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };
const PHOTO = { id: 'f1', original_name: 'team.png', mime_type: 'image/png', kind: 'image', size: 2048, width: 100, height: 80, url: '/api/v1/media/f1', is_public: true, reference_count: 2, uploaded_by_name: 'Root Admin', created_at: '2026-03-01T10:00:00Z' };
const REPORT = { ...PHOTO, id: 'f2', original_name: 'report.pdf', mime_type: 'application/pdf', kind: 'document', url: '/api/v1/media/f2', is_public: false, reference_count: 0, width: null, height: null };
const LIST = { items: [PHOTO, REPORT], total: 2, page: 1, page_size: 24 };
const USAGE = { total_bytes: 4096, file_count: 2, by_kind: [], limits: { image: 10485760, document: 26214400, video: 209715200 } };

function setup(routes = {}) {
  const handle = mockFetch({ ...CSRF, '/api/v1/admin/content/media': LIST, '/api/v1/admin/content/media/usage': USAGE, ...routes });
  renderWithProviders(<MediaLibraryPage />, { path: '/admin/media', auth });
  return handle;
}
const upload = (name, type, size = 10) => {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  fireEvent.change(screen.getByLabelText('Choose a file to upload'), { target: { files: [file] } });
};

describe('upload validation', () => {
  it('checks type and size', () => {
    expect(validateUpload(new File(['x'], 'a.png'))).toBe('');
    expect(validateUpload(new File(['x'], 'a.exe'))).toMatch(/not accepted/);
    const big = new File(['x'], 'a.png');
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    expect(validateUpload(big)).toMatch(/limit for images is 10\.0 MB/);
  });
});

describe('media library page', () => {
  it('lists files with usage and previews through the v1 media URL', async () => {
    setup();
    expect(await screen.findByText('team.png')).toBeInTheDocument();
    expect(screen.getByText('Used 2×')).toBeInTheDocument();
    expect(screen.getByText('Unused')).toBeInTheDocument();
    expect(document.querySelector('img[src="/api/v1/media/f1"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Preview team.png' }));
    expect(await screen.findByRole('dialog', { name: 'team.png' })).toBeInTheDocument();
  });

  it('shows empty and error states', async () => {
    setup({ '/api/v1/admin/content/media': { items: [], total: 0, page: 1, page_size: 24 } });
    expect(await screen.findByText('No files uploaded')).toBeInTheDocument();
  });

  it('shows the error state', async () => {
    setup({ '/api/v1/admin/content/media': [500, { error: 'boom' }] });
    expect(await screen.findByText('Files could not be loaded')).toBeInTheDocument();
  });

  it('rejects an unsupported or oversized file before uploading', async () => {
    const { calls } = setup();
    await screen.findByText('team.png');
    upload('script.exe', 'application/octet-stream');
    expect(await screen.findByText(/not accepted/)).toBeInTheDocument();
    upload('huge.mp4', 'video/mp4', 300 * 1024 * 1024);
    expect(await screen.findByText(/The limit for videos is 200 MB/)).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('uploads a valid file and surfaces a server rejection', async () => {
    const { fetchMock } = setup();
    const uploads = [];
    const responses = [jsonResponse(PHOTO, 201), jsonResponse({ error: 'The file extension does not match the file content.', code: 'MEDIA_TYPE_MISMATCH' }, 415)];
    vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
      if (init.body instanceof FormData) { uploads.push({ url: String(input), method: init.method, file: init.body.get('file') }); return responses.shift(); }
      return fetchMock(input, init);
    }));
    await screen.findByText('team.png');
    upload('team.png', 'image/png');
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0]).toMatchObject({ url: '/api/v1/admin/content/media', method: 'POST' });
    expect(uploads[0].file.name).toBe('team.png');
    upload('fake.png', 'image/png');
    expect(await screen.findByText('The file extension does not match the file content.')).toBeInTheDocument();
  });

  it('confirms before deleting and shows the in-use refusal', async () => {
    const { calls } = setup({ 'DELETE /api/v1/admin/content/media/f1': () => jsonResponse({ error: 'This file is still used by content.', code: 'MEDIA_IN_USE' }, 409), 'DELETE /api/v1/admin/content/media/f2': () => new Response(null, { status: 204 }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete team.png' }));
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete file' }));
    expect(await screen.findByText('This file is still used by content.')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete report.pdf' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete file' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.path.endsWith('/f2'))).toBe(true));
  });

  it('hides delete for admins without media permission', async () => {
    mockFetch({ ...CSRF, '/api/v1/admin/content/media': LIST, '/api/v1/admin/content/media/usage': USAGE });
    renderWithProviders(<MediaLibraryPage />, { path: '/admin/media', auth: authValue({ session: { ...ADMIN, permissions: ['content:gallery'] } }) });
    expect(await screen.findByText('team.png')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete team.png' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload file' })).toBeInTheDocument();
  });
});
