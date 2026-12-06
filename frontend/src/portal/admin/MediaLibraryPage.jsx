import { useRef, useState } from 'react';
import { Copy, Eye, FileText, Film, Image as ImageIcon, Trash2, Upload } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { apiV1, safeUrl } from '../../lib/apiV1';
import { allowed, P } from '../../lib/permissions';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, EmptyState, ErrorState, Modal, Pagination, SearchInput, Select, Skeleton, Toggle, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { errorText, formatBytes, query } from './api';
import { ConfirmDialog } from './account-shared';
import { DEFAULT_LIMITS, EXTENSIONS, useDebounced, validateUpload } from './admin-rules';

const PAGE_SIZE = 24;
const KIND_ICON = { image: ImageIcon, video: Film, document: FileText };
const ACCEPT = Object.values(EXTENSIONS).flat().join(',');

function Thumb({ item }) {
  const src = safeUrl(item.url);
  const Icon = KIND_ICON[item.kind] || FileText;
  if (item.kind === 'image' && src) return <img src={src} alt="" loading="lazy" className="h-36 w-full rounded-lg bg-surface-2 object-cover" />;
  return <div className="flex h-36 w-full items-center justify-center rounded-lg bg-surface-2 text-subtle" aria-hidden="true"><Icon size={36} /></div>;
}

function Preview({ item, onClose }) {
  const src = safeUrl(item.url);
  return <Modal open onClose={onClose} size="wide" title={item.original_name} description={`${item.mime_type} · ${formatBytes(item.size)}${item.width ? ` · ${item.width}×${item.height}` : ''}`} footer={<Button onClick={onClose}>Close</Button>}>
    <div className="grid gap-3">
      {src && item.kind === 'image' && <img src={src} alt={item.original_name} className="max-h-[60vh] w-full rounded-lg bg-surface-2 object-contain" />}
      {src && item.kind === 'video' && <video src={src} controls preload="metadata" className="max-h-[60vh] w-full rounded-lg bg-surface-2"><track kind="captions" /></video>}
      {src && item.kind === 'document' && <p className="m-0 text-sm text-muted">Documents open in a new tab.</p>}
      {src && <div><Button href={src} target="_blank" rel="noopener noreferrer" icon={Eye}>Open in a new tab</Button></div>}
      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div><dt className="text-xs text-subtle">Uploaded by</dt><dd className="m-0">{item.uploaded_by_name || 'Unknown'}</dd></div>
        <div><dt className="text-xs text-subtle">Uploaded</dt><dd className="m-0">{formatDateTime(item.created_at)}</dd></div>
        <div><dt className="text-xs text-subtle">Used in</dt><dd className="m-0">{item.reference_count} place{item.reference_count === 1 ? '' : 's'}</dd></div>
        <div><dt className="text-xs text-subtle">Visibility</dt><dd className="m-0">{item.is_public ? 'Public' : 'Private'}</dd></div>
      </dl>
    </div>
  </Modal>;
}

export default function MediaLibraryPage() {
  const toast = useToast();
  const { session } = useAuth();
  const canDelete = allowed(session, P.MEDIA);
  const canUpload = allowed(session, [P.MEDIA, P.SITE, P.ABOUT, P.EVENTS, P.PROJECTS, P.GALLERY, P.NEWS, P.AWARDS]);
  const fileInput = useRef(null);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [kind, setKind] = useState('');
  const [unused, setUnused] = useState(false);
  const [page, setPage] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [previewing, setPreviewing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const list = useResource(`/admin/content/media${query({ kind, q, unused: unused ? 'true' : '', page, page_size: PAGE_SIZE })}`);
  const usage = useResource('/admin/content/media/usage');
  const limits = usage.data?.limits || DEFAULT_LIMITS;
  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const { retry: reloadList } = list;
  const { retry: reloadUsage } = usage;
  const hasFilters = Boolean(q || kind || unused);

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const problem = validateUpload(file, limits);
    if (problem) { setUploadError(problem); return; }
    setUploading(true); setUploadError('');
    try {
      const body = new FormData();
      body.append('file', file);
      await apiV1('/admin/content/media', { method: 'POST', body });
      toast({ title: 'File uploaded', description: file.name, tone: 'success' });
      setPage(1); reloadList(); reloadUsage();
    } catch (cause) { setUploadError(errorText(cause)); } finally { setUploading(false); }
  }

  async function remove() {
    await apiV1(`/admin/content/media/${encodeURIComponent(removing.id)}`, { method: 'DELETE' });
    toast({ title: 'File deleted', description: removing.original_name, tone: 'success' });
    setRemoving(null); reloadList(); reloadUsage();
  }

  async function copyLink(item) {
    const link = safeUrl(item.url);
    try { await navigator.clipboard.writeText(new URL(link, window.location.origin).href); toast({ title: 'Link copied', tone: 'success' }); } catch { toast({ title: 'Copying was blocked', description: 'Open the file and copy the address manually.', tone: 'error' }); }
  }

  return <PortalShell section="Media">
    <PortalHeading eyebrow="Content" title="Media library" description="Images, videos and documents used on the public site. Files are checked by content, not by name, when they are uploaded."
      actions={canUpload && <>
        <input ref={fileInput} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label="Choose a file to upload" onChange={upload} />
        <Button variant="primary" icon={Upload} loading={uploading} onClick={() => fileInput.current?.click()}>Upload file</Button>
      </>} />
    {uploadError && <p className="mb-4 rounded-lg bg-surface-2 p-3 text-sm font-medium text-[var(--danger,#b42318)]" role="alert">{uploadError}</p>}
    <p className="mb-4 text-sm text-subtle">Accepted: JPEG, PNG, WebP (up to {formatBytes(limits.image)}), PDF, DOCX, XLSX (up to {formatBytes(limits.document)}), MP4, WebM (up to {formatBytes(limits.video)}).{usage.data ? ` ${usage.data.file_count} files, ${formatBytes(usage.data.total_bytes)} stored.` : ''}</p>
    <Card className="mb-4 grid gap-3 p-4">
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SearchInput className="sm:col-span-2" label="Search files" placeholder="Search by file name" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
        <Select label="Type" value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); }} options={[{ value: '', label: 'All types' }, { value: 'image', label: 'Images' }, { value: 'video', label: 'Videos' }, { value: 'document', label: 'Documents' }]} />
        <Toggle label="Unused files only" checked={unused} onChange={(value) => { setUnused(value); setPage(1); }} />
      </div>
    </Card>
    {list.loading && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><Skeleton className="h-56" /><Skeleton className="h-56" /><Skeleton className="h-56" /></div>}
    {list.error && <ErrorState title="Files could not be loaded" error={list.error} onRetry={reloadList} />}
    {list.data && <div className="grid gap-4">
      <p className="m-0 text-sm text-subtle" aria-live="polite">{total} file{total === 1 ? '' : 's'}</p>
      {items.length === 0 ? <EmptyState icon={ImageIcon} title={hasFilters ? 'No files match' : 'No files uploaded'}>{hasFilters ? 'Try different filters.' : 'Upload the first file to get started.'}</EmptyState>
        : <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" aria-label="Files">
          {items.map((item) => <li key={item.id}><Card className="grid h-full gap-3 p-3">
            <Thumb item={item} />
            <div className="min-w-0">
              <p className="m-0 font-semibold [overflow-wrap:anywhere]">{item.original_name}</p>
              <p className="m-0 text-xs text-subtle">{formatBytes(item.size)} · {formatDateTime(item.created_at)}{item.uploaded_by_name ? ` · ${item.uploaded_by_name}` : ''}</p>
              <p className="mt-1 mb-0 flex flex-wrap gap-1"><Badge>{item.kind}</Badge><Badge tone={item.is_public ? 'success' : 'neutral'}>{item.is_public ? 'Public' : 'Private'}</Badge><Badge tone={item.reference_count ? 'cyan' : 'warning'}>{item.reference_count ? `Used ${item.reference_count}×` : 'Unused'}</Badge></p>
            </div>
            <div className="mt-auto flex flex-wrap gap-2">
              <Button size="sm" icon={Eye} aria-label={`Preview ${item.original_name}`} onClick={() => setPreviewing(item)}>Preview</Button>
              <Button size="sm" icon={Copy} aria-label={`Copy link to ${item.original_name}`} onClick={() => copyLink(item)}>Copy link</Button>
              {canDelete && <Button size="sm" variant="danger" icon={Trash2} aria-label={`Delete ${item.original_name}`} onClick={() => setRemoving(item)}>Delete</Button>}
            </div>
          </Card></li>)}
        </ul>}
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} label="File pages" />
    </div>}
    {previewing && <Preview item={previewing} onClose={() => setPreviewing(null)} />}
    {removing && <ConfirmDialog title="Delete this file?" confirmLabel="Delete file" onClose={() => setRemoving(null)} onConfirm={remove}>
      <p className="m-0"><strong>{removing.original_name}</strong> will be permanently deleted from storage.{removing.reference_count > 0 ? ` It is used in ${removing.reference_count} place(s), so the server will refuse until those references are removed.` : ''}</p>
    </ConfirmDialog>}
  </PortalShell>;
}
