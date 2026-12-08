import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FolderOpen, ImageOff } from 'lucide-react';
import { CLUB_NAME } from '../../config/brand';
import { safeUrl } from '../../lib/apiV1';
import { useResource } from '../../lib/useResource';
import { Badge, Button, Card, EmptyState, ErrorState, Pagination, SearchInput, Select, Skeleton, Tabs } from '../../ui';
import { formatDate, yearOf } from '../format';
import { GalleryTile } from '../GalleryTile';
import { Lightbox } from '../Lightbox';
import { PageHeader } from '../Section';
import PortalHeading from '../../portal/PortalHeading';

const KINDS = [{ value: '', label: 'All' }, { value: 'event', label: 'Events' }, { value: 'achievement', label: 'Achievements' }];
const MEDIA = [{ value: '', label: 'All media' }, { value: 'photo', label: 'Photos' }, { value: 'video', label: 'Videos' }];
const TILE_RATIOS = ['4 / 5', '4 / 3', '1 / 1', '3 / 4', '16 / 10', '4 / 3'];

function query(params) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value !== '' && value !== null && value !== undefined) search.set(key, String(value)); });
  const text = search.toString();
  return text ? `?${text}` : '';
}

function AlbumCard({ album, onOpen, active }) {
  const cover = safeUrl(album.cover_url);
  return <Card as="article" interactive className="overflow-hidden">
    <button type="button" onClick={onOpen} className="block w-full cursor-pointer border-0 bg-transparent p-0 text-left text-ink" aria-pressed={active}>
      <div className="aspect-[16/10] bg-surface-2">
        {cover ? <img src={cover} alt="" width="640" height="400" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center text-subtle" aria-hidden="true"><FolderOpen size={28} /></span>}
      </div>
      <div className="grid gap-2 p-4">
        <div className="flex flex-wrap gap-2"><Badge tone={album.kind === 'achievement' ? 'violet' : 'cyan'}>{album.kind === 'achievement' ? 'Achievement' : album.kind === 'event' ? 'Event' : 'Album'}</Badge><Badge>{album.item_count} items</Badge></div>
        <h3 className="m-0 text-base">{album.title}</h3>
        {album.event_date && <p className="m-0 text-xs text-subtle">{formatDate(album.event_date)}</p>}
      </div>
    </button>
  </Card>;
}

export default function GalleryPage({ portal = false }) {
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') || '';
  const media = params.get('media') || '';
  const album = params.get('album') || '';
  const year = params.get('year') || '';
  const q = params.get('q') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [search, setSearch] = useState(q);
  const [lightbox, setLightbox] = useState(null);

  useEffect(() => { document.title = `Gallery — ${CLUB_NAME}`; }, []);

  function update(next) {
    const merged = { kind, media, album, year, q, page: 1, ...next };
    const search = new URLSearchParams();
    Object.entries(merged).forEach(([key, value]) => { if (value && !(key === 'page' && Number(value) === 1)) search.set(key, String(value)); });
    setParams(search, { replace: true });
  }

  // Debounce the search box into the URL.
  useEffect(() => {
    if (search === q) return undefined;
    const timer = setTimeout(() => {
      const next = new URLSearchParams(params);
      if (search.trim()) next.set('q', search.trim()); else next.delete('q');
      next.delete('page');
      setParams(next, { replace: true });
    }, 350);
    return () => clearTimeout(timer);
  }, [search, q, params, setParams]);

  const albums = useResource(`${portal ? '/student/gallery/albums' : '/public/gallery/albums'}${query({ kind })}`);
  const items = useResource(`${portal ? '/student/gallery' : '/public/gallery/items'}${query({ kind, media, album, year, q, page })}`);
  const albumList = useMemo(() => (Array.isArray(albums.data?.items) ? albums.data.items : []), [albums.data]);
  const itemList = Array.isArray(items.data?.items) ? items.data.items : [];
  const years = useMemo(() => [...new Set(albumList.map((entry) => yearOf(entry.event_date)).filter(Boolean))].sort((a, b) => b - a), [albumList]);
  const currentAlbum = albumList.find((entry) => entry.slug === album);
  const filtered = Boolean(media || album || year || q);

  return <>
    {portal ? <PortalHeading eyebrow="Gallery" title="Club gallery" description="Photos and videos from club events and achievements, including those shared with members only." />
      : <PageHeader eyebrow="Gallery" title="Club gallery" description="Photos and videos from club events and achievements." />}
    <div className={portal ? 'grid min-w-0 gap-8' : 'site-container grid gap-8 py-10'}>
      <div className="ui-glass grid gap-4 p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs asFilter label="Album type" value={kind} onChange={(value) => update({ kind: value, album: '' })} items={KINDS} />
          <SearchInput value={search} onChange={setSearch} label="Search the gallery" placeholder="Search titles and captions" className="w-full sm:w-72" />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="Media type" value={media} onChange={(event) => update({ media: event.target.value })} options={MEDIA} />
          <Select label="Year" value={year} onChange={(event) => update({ year: event.target.value })} options={[{ value: '', label: 'All years' }, ...years.map((value) => ({ value: String(value), label: String(value) }))]} />
          <Select label="Album" value={album} onChange={(event) => update({ album: event.target.value })} options={[{ value: '', label: 'All albums' }, ...albumList.map((entry) => ({ value: entry.slug, label: entry.title }))]} />
        </div>
        {filtered && <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <span>Filtered{currentAlbum ? ` by album “${currentAlbum.title}”` : ''}.</span>
          <Button size="sm" variant="ghost" onClick={() => { setSearch(''); setParams(kind ? { kind } : {}, { replace: true }); }}>Clear filters</Button>
        </div>}
      </div>

      {!album && !q && albumList.length > 0 && <section aria-labelledby="albums-title">
        <h2 id="albums-title" className="mb-4 mt-0 text-xl">Albums</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{albumList.slice(0, 8).map((entry) => <AlbumCard key={entry.id} album={entry} active={album === entry.slug} onOpen={() => update({ album: entry.slug })} />)}</div>
      </section>}

      <section aria-labelledby="items-title" aria-busy={items.loading}>
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="items-title" className="m-0 text-xl">{currentAlbum ? currentAlbum.title : 'Photos and videos'}</h2>
          {items.data && <p className="m-0 text-sm text-subtle" aria-live="polite">{items.data.total ?? itemList.length} item{(items.data.total ?? itemList.length) === 1 ? '' : 's'}</p>}
        </div>
        {currentAlbum?.description && <p className="mb-5 mt-0 max-w-3xl text-muted">{currentAlbum.description}</p>}
        {items.loading && <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="aspect-[4/3]" />)}</div>}
        {items.error && <ErrorState title="The gallery could not be loaded" error={items.error.status === 404 ? 'The gallery service is not available yet.' : items.error} onRetry={items.retry} />}
        {!items.loading && !items.error && itemList.length === 0 && <EmptyState icon={ImageOff} title={filtered ? 'No items match these filters' : 'No photos or videos published yet'}>{filtered ? 'Try a different search or clear the filters.' : 'Photos and videos from club events and achievements will appear here once they are published.'}</EmptyState>}
        {!items.loading && itemList.length > 0 && <>
          {/* Masonry with depth: varied tile proportions; on hover the tile comes forward and the rest recede. */}
          <ul className="gallery-masonry gallery-depth m-0 list-none p-0">
            {itemList.map((item, index) => <li key={item.id} style={{ '--tile-ratio': TILE_RATIOS[index % TILE_RATIOS.length] }}><GalleryTile item={item} onOpen={() => setLightbox(index)} /></li>)}
          </ul>
          <Pagination className="mt-8" page={items.data?.page || page} pageSize={items.data?.page_size || itemList.length || 1} total={items.data?.total || itemList.length} onChange={(value) => { update({ page: value }); window.scrollTo({ top: 0 }); }} label="Gallery pages" />
        </>}
      </section>
    </div>
    <Lightbox items={itemList} index={lightbox} onClose={() => setLightbox(null)} onIndex={setLightbox} />
  </>;
}
