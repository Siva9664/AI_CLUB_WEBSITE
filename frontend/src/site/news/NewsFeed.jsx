import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigationType } from 'react-router-dom';
import { ArrowUp, Newspaper } from 'lucide-react';
import { apiV1 } from '../../lib/apiV1';
import { Badge, Button, EmptyState, ErrorState, Skeleton } from '../../ui';
import { formatDateTime } from '../format';
import { articlePath } from './report-format';
import { MediaCredit, StoryMedia } from './StoryMedia';

export const FIRST_PAGE = 13; // the lead and twelve stories
export const MORE_PAGE = 12;
export const HEAD_POLL_MS = 60_000;
const SNAPSHOT = 'news-feed:';
const SNAPSHOT_TTL_MS = 30 * 60_000; // an older saved feed is refetched rather than restored

function feedQuery({ category, q, tag }) {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (q) params.set('q', q);
  if (tag) params.set('tag', tag);
  const text = params.toString();
  return text ? `?${text}` : '';
}

function feedUrl(key, extra = {}, suffix = '') {
  const [path, search = ''] = key.split('?');
  const params = new URLSearchParams(search);
  Object.entries(extra).forEach(([name, value]) => { if (value !== undefined && value !== null) params.set(name, String(value)); });
  const text = params.toString();
  return `${path}${suffix}${text ? `?${text}` : ''}`;
}

function readSnapshot(key) {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(SNAPSHOT + key) || 'null');
    const recent = saved && Date.now() - (saved.at || 0) < SNAPSHOT_TTL_MS;
    return recent && Array.isArray(saved.items) && saved.items.length ? saved : null;
  } catch { return null; }
}

function writeSnapshot(key, value) {
  try { window.sessionStorage.setItem(SNAPSHOT + key, JSON.stringify(value)); } catch { /* storage full or disabled: no restoration */ }
}

/** The first story whose top edge is on screen (or that covers the top of the screen), and its offset from the top. */
function topStory() {
  const nodes = document.querySelectorAll('[data-story-id]');
  for (const node of nodes) {
    const box = node.getBoundingClientRect();
    if (box.bottom > 0) return { id: node.getAttribute('data-story-id'), offset: Math.round(box.top) };
  }
  return null;
}

function Byline({ item }) {
  return <p className="m-0 text-xs text-subtle">
    <span className="font-semibold text-muted">{item.source_name}</span>
    {item.published_at && <> · <time dateTime={item.published_at}>{formatDateTime(item.published_at)}</time></>}
  </p>;
}

function Tags({ item, onTag }) {
  const tags = Array.isArray(item.tags) ? item.tags.slice(0, 3) : [];
  if (!tags.length || !onTag) return null;
  return <ul className="m-0 hidden list-none flex-wrap gap-1.5 p-0 sm:flex" aria-label="Tags">
    {tags.map((tag) => <li key={tag}><button type="button" onClick={() => onTag(tag)} aria-label={`Show articles tagged ${tag}`}
      className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted hover:text-link focus-visible:text-link">#{tag}</button></li>)}
  </ul>;
}

/** The newest story: a wide card with its picture, headline, short summary, publisher and time (IST). */
export function LeadStory({ item, portal, headingRef }) {
  const href = articlePath(item.id, portal);
  return <article className="news-lead ui-glass grid overflow-hidden md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" aria-label="Lead story">
    <div className="relative">
      <StoryMedia media={item.media} variant="lead" eager sizes="(min-width: 768px) 60vw, 100vw" />
      <Link to={href} tabIndex={-1} aria-hidden="true" className="absolute inset-0" />
    </div>
    <div className="grid content-center gap-3 p-5 md:p-7">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="violet">Latest</Badge>
        {item.category_label && <Badge tone="cyan">{item.category_label}</Badge>}
      </div>
      <h2 className="m-0 text-2xl leading-tight md:text-3xl">
        <Link ref={headingRef} to={href} className="news-headline-link">{item.title}</Link>
      </h2>
      {item.summary && item.rights !== 'headline' && <p className="m-0 line-clamp-4 text-base text-muted">{item.summary}</p>}
      <Byline item={item} />
      <MediaCredit media={item.media} />
    </div>
  </article>;
}

/** One older story: a thumbnail beside its headline, consistent crop, quieter than the lead. */
export function StoryRow({ item, portal, onTag }) {
  const href = articlePath(item.id, portal);
  return <article className="news-row grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-4 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-5">
    <div className="relative overflow-hidden rounded-lg">
      <StoryMedia media={item.media} variant="thumb" sizes="(min-width: 640px) 12rem, 6.5rem" />
      <Link to={href} tabIndex={-1} aria-hidden="true" className="absolute inset-0" />
    </div>
    <div className="grid min-w-0 content-start gap-1.5">
      {item.category_label && <span className="text-xs font-semibold uppercase tracking-wide text-violet-ink">{item.category_label}</span>}
      <h3 className="m-0 text-base leading-snug md:text-lg"><Link to={href} className="news-headline-link">{item.title}</Link></h3>
      {item.summary && item.rights !== 'headline' && <p className="m-0 line-clamp-2 hidden text-sm text-muted sm:block">{item.summary}</p>}
      <Byline item={item} />
      <Tags item={item} onTag={onTag} />
    </div>
  </article>;
}

/**
 * The newsroom feed shared by /news and /student/news: the newest published story as the lead, then older stories
 * newest first (the server orders by publication time, then id, and pages with a keyset cursor, so stories arriving
 * while a reader scrolls never shift or repeat the pages below). More stories load as the reader nears the end, with
 * a Load more button for keyboards and when observers are unavailable. A light poll of the feed head offers
 * "New stories available" instead of moving the page under the reader. The loaded stories and scroll position are
 * kept for the tab session, so Back from an article returns to the same place.
 */
export default function NewsFeed({ portal = false, filters, onTag }) {
  const key = `${portal ? '/student/news/feed' : '/public/news/feed'}${feedQuery(filters)}`;
  const navigation = useNavigationType();
  // Everything below belongs to one feed (`key`: route and filters); a state for another key counts as not loaded.
  const [state, setState] = useState({ key: null, items: [], cursor: null, error: null, restore: null });
  const [more, setMore] = useState({ key: null, loading: false, error: null });
  const [freshFor, setFreshFor] = useState(null);
  const [announce, setAnnounce] = useState('');
  const [shownKey, setShownKey] = useState(null);
  const sentinel = useRef(null);
  const leadHeading = useRef(null);
  const top = useRef(null);
  const loadingMore = useRef(false);

  // Back from an article: take the saved feed for this key (stories, cursor, scroll position) instead of refetching.
  if (shownKey !== key) {
    setShownKey(key);
    const saved = navigation === 'POP' ? readSnapshot(key) : null;
    if (saved) setState({ key, items: saved.items, cursor: saved.cursor || null, error: null, restore: { y: saved.y || 0, anchor: saved.anchor || null } });
  }
  const ready = state.key === key;

  // `fresh`: revalidate with the server (the reader asked for the newest stories; a cached first page may predate them).
  const loadFirst = useCallback((signal, fresh = false) => apiV1(feedUrl(key, { limit: FIRST_PAGE }), { signal, cache: fresh ? 'no-cache' : undefined })
    .then((data) => ({ key, items: Array.isArray(data?.items) ? data.items : [], cursor: data?.next_cursor || null, error: null, restore: null }))
    .catch((error) => { if (error?.name === 'AbortError') throw error; return { key, items: [], cursor: null, error, restore: null }; }), [key]);

  useEffect(() => {
    if (ready) return undefined;
    const controller = new AbortController();
    loadFirst(controller.signal).then((next) => { if (!controller.signal.aborted) setState(next); }).catch(() => { /* aborted */ });
    return () => controller.abort();
  }, [ready, loadFirst]);

  // Restore the position after the layout's own scroll-to-top on route change has run (a parent effect). The story
  // that was at the top of the screen is put back at the same offset, and kept there for about a second and a half
  // while content above it (the reports strip, fonts, images) settles, unless the reader scrolls first.
  useLayoutEffect(() => {
    if (!state.restore) return undefined;
    const { y, anchor } = state.restore;
    let frames = 0;
    let id = 0;
    let stopped = false;
    const stop = () => { stopped = true; };
    const target = () => {
      const node = anchor ? document.querySelector(`[data-story-id="${CSS.escape(anchor.id)}"]`) : null;
      return node ? Math.round(node.getBoundingClientRect().top + window.scrollY - anchor.offset) : y;
    };
    const apply = () => {
      if (stopped) return;
      const top = target();
      if (Math.abs(window.scrollY - top) > 1) window.scrollTo({ top, behavior: 'auto' });
      frames += 1;
      if (frames < 90) id = window.requestAnimationFrame(apply);
    };
    const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    events.forEach((name) => window.addEventListener(name, stop, { passive: true, once: true }));
    id = window.requestAnimationFrame(apply);
    return () => { window.cancelAnimationFrame(id); events.forEach((name) => window.removeEventListener(name, stop)); };
  }, [state.restore]);

  // Keep the snapshot current: stories loaded, the cursor, and where the reader is.
  useEffect(() => {
    if (!ready || state.error || !state.items.length) return undefined;
    let frame = 0;
    const path = window.location.pathname;
    // Saved only while this feed is on screen: while the next page loads, the feed may stay mounted but hidden, and the
    // layout's scroll to the top must not overwrite the reader's position.
    const showing = () => window.location.pathname === path && Boolean(top.current?.getClientRects().length);
    const save = () => { frame = 0; if (!showing()) return; writeSnapshot(key, { items: state.items, cursor: state.cursor, y: Math.round(window.scrollY), anchor: topStory(), at: Date.now() }); };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(save); };
    if (!state.restore) save();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); if (frame) window.cancelAnimationFrame(frame); };
  }, [ready, state.items, state.cursor, state.error, state.restore, key]);

  const moreState = more.key === key ? more : { loading: false, error: null };
  const loadMore = useCallback(async () => {
    if (loadingMore.current || !ready || !state.cursor) return;
    loadingMore.current = true;
    setMore({ key, loading: true, error: null });
    try {
      const data = await apiV1(feedUrl(key, { limit: MORE_PAGE, before: state.cursor }));
      const incoming = Array.isArray(data?.items) ? data.items : [];
      setState((current) => {
        if (current.key !== key) return current;
        const seen = new Set(current.items.map((item) => item.id));
        return { ...current, items: [...current.items, ...incoming.filter((item) => !seen.has(item.id))], cursor: data?.next_cursor || null, restore: null };
      });
      setMore({ key, loading: false, error: null });
      setAnnounce(incoming.length ? `${incoming.length} more ${incoming.length === 1 ? 'story' : 'stories'} loaded.` : 'No more stories.');
    } catch (error) {
      setMore({ key, loading: false, error });
    } finally {
      loadingMore.current = false;
    }
  }, [ready, state.cursor, key]);

  // Infinite scroll: load the next page as the end of the list approaches (the button below does the same by hand).
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !ready || !state.cursor || moreState.error || typeof window.IntersectionObserver !== 'function') return undefined;
    const observer = new window.IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) loadMore(); }, { rootMargin: '600px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ready, state.cursor, moreState.error, loadMore]);

  // Watch the feed head: a newer story than the lead means new stories are available.
  const fresh = freshFor === key;
  const newestId = ready ? state.items[0]?.id : null;
  const newestAt = ready ? state.items[0]?.published_at : null;
  const restored = Boolean(state.restore);
  useEffect(() => {
    if (!newestId || fresh) return undefined;
    let controller = null;
    const check = () => {
      if (document.hidden) return;
      controller?.abort();
      controller = new AbortController();
      apiV1(feedUrl(key, {}, '/head'), { signal: controller.signal, cache: 'no-cache' })
        .then((head) => {
          if (!head?.id || head.id === newestId) return;
          if (head.published_at && newestAt && new Date(head.published_at) < new Date(newestAt)) return;
          setFreshFor(key);
          setAnnounce('New stories are available.');
        })
        .catch(() => { /* a failed check is retried at the next interval */ });
    };
    if (restored) check(); // a restored feed may be behind: check at once
    const timer = window.setInterval(check, HEAD_POLL_MS);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); controller?.abort(); };
  }, [newestId, newestAt, fresh, restored, key]);

  async function showNew() {
    const next = await loadFirst(undefined, true).catch((error) => ({ key, items: state.items, cursor: state.cursor, error, restore: null }));
    if (next.error) { setMore({ key, loading: false, error: next.error }); return; }
    setState(next);
    setFreshFor(null);
    setAnnounce('Showing the newest stories.');
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    top.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    window.requestAnimationFrame(() => leadHeading.current?.focus({ preventScroll: true }));
  }

  function retry() {
    setState((current) => ({ ...current, key: null }));
  }

  const loading = !ready;
  const [lead, ...rest] = loading ? [] : state.items;
  const filtered = Boolean(filters.category || filters.q || filters.tag);

  return <section aria-label="Latest stories" aria-busy={loading} className="grid min-w-0 gap-6" ref={top}>
    <h2 className="sr-only">Latest stories</h2>
    <p className="sr-only" role="status" aria-live="polite">{announce}</p>
    {/* Out of the page flow: the offer floats below the header instead of pushing the stories under the reader. */}
    {fresh && <div className="pointer-events-none fixed inset-x-0 top-20 z-30 flex justify-center px-4">
      <Button variant="primary" icon={ArrowUp} onClick={showNew} className="pointer-events-auto shadow-lg">New stories available</Button>
    </div>}
    {loading && <div className="grid gap-6" aria-hidden="true">
      <Skeleton className="aspect-[3/2] md:aspect-[21/8]" />
      {[0, 1, 2].map((index) => <div key={index} className="grid grid-cols-[6.5rem_1fr] gap-4 sm:grid-cols-[12rem_1fr]"><Skeleton className="aspect-[3/2]" /><Skeleton className="h-16" /></div>)}
    </div>}
    {!loading && state.error && <ErrorState title="News could not be loaded" error={state.error.status === 404 ? 'The news service is not available yet.' : state.error}
      onRetry={retry} />}
    {!loading && !state.error && !lead && <EmptyState icon={Newspaper} title={filtered ? 'No articles match your search' : 'No news articles yet'}>
      {filtered ? 'Try another keyword, tag or category.' : 'Articles appear here after the next collection run.'}
    </EmptyState>}
    {lead && <div data-story-id={lead.id}><LeadStory item={lead} portal={portal} headingRef={leadHeading} /></div>}
    {rest.length > 0 && <div className="ui-glass p-4 md:p-6">
      <h2 className="m-0 mb-4 text-lg">More stories</h2>
      <ol className="news-list m-0 grid list-none gap-0 p-0" aria-label="More stories, newest first">
        {rest.map((item) => <li key={item.id} data-story-id={item.id}><StoryRow item={item} portal={portal} onTag={onTag} /></li>)}
      </ol>
      <div ref={sentinel} aria-hidden="true" />
      <div className="mt-5 flex flex-col items-center gap-2">
        {moreState.error && <p className="m-0 text-sm text-danger" role="alert">More stories could not be loaded. Try again.</p>}
        {state.cursor
          ? <Button onClick={loadMore} aria-busy={moreState.loading || undefined}>{moreState.loading ? 'Loading stories…' : 'Load more stories'}</Button>
          : <p className="m-0 text-sm text-subtle">You have reached the oldest current story. Older articles are in the archive.</p>}
      </div>
    </div>}
  </section>;
}
