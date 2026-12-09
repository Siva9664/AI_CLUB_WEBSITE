import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Archive, CalendarDays, Clock3, FileText, Flame, FlaskConical, Hash, Newspaper, Star, X } from 'lucide-react';
import { CLUB_NAME } from '../../config/brand';
import { useResource } from '../../lib/useResource';
import { EmptyState, ErrorState, Pagination, SearchInput, Select, Skeleton, Tabs } from '../../ui';
import { NewsCard } from '../cards';
import { formatDate } from '../format';
import NewsFeed from '../news/NewsFeed';
import { PageHeader } from '../Section';
import PortalHeading from '../../portal/PortalHeading';
import { articlePath, REPORT_KINDS, reportPath } from '../news/report-format';

export const SCHEDULE_TEXT = 'Updated every 30 minutes, with a full refresh daily at 6:00 AM IST.';
const VIEWS = [{ value: '', label: 'Latest' }, { value: 'archive', label: 'Archive' }];

function newsQuery({ category, q, tag, archive, page }) {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (q) params.set('q', q);
  if (tag) params.set('tag', tag);
  if (archive) params.set('archived', 'true');
  if (page > 1) params.set('page', String(page));
  const text = params.toString();
  return text ? `?${text}` : '';
}

function SideList({ title, icon: Icon, resource, portal, empty, note }) {
  const items = Array.isArray(resource.data?.items) ? resource.data.items.slice(0, 4) : [];
  return <section aria-label={title} className="ui-glass p-5">
    <h2 className="m-0 mb-3 inline-flex items-center gap-2 text-lg"><Icon size={18} aria-hidden="true" className="text-violet-ink" />{title}</h2>
    {resource.loading && <Skeleton className="h-14" />}
    {resource.error && <p className="m-0 text-sm text-muted">Unavailable right now.</p>}
    {!resource.loading && !resource.error && items.length === 0 && <p className="m-0 text-sm text-muted">{empty}</p>}
    {items.length > 0 && <ul className="m-0 grid list-none gap-3 p-0">
      {items.map((item) => <li key={item.id}>
        <Link to={articlePath(item.id, portal)} className="text-sm font-semibold leading-snug text-ink hover:text-link">{item.title}</Link>
        <p className="m-0 mt-1 text-xs text-subtle">{item.source_name}{item.published_at ? ` · ${formatDate(item.published_at)}` : ''}</p>
      </li>)}
    </ul>}
    {note && items.length > 0 && <p className="m-0 mt-3 text-xs text-subtle">{note}</p>}
  </section>;
}

// The sections are named with aria-label (the same text as their headings) rather than aria-labelledby: with
// aria-labelledby, an axe scan of this page crashed Firefox's content process (SIGSEGV) in about 1 run in 4;
// with aria-label it never crashed in 25 runs. The accessible names are unchanged.
export default function NewsPage({ portal = false }) {
  const [params, setParams] = useSearchParams();
  const category = params.get('category') || '';
  const q = params.get('q') || '';
  const tag = params.get('tag') || '';
  const view = params.get('view') === 'archive' ? 'archive' : '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [search, setSearch] = useState(q);

  useEffect(() => { document.title = `News — ${CLUB_NAME}`; }, []);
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

  const archive = view === 'archive';
  const filtered = Boolean(category || q || tag);
  const categories = useResource('/public/news/categories');
  const trending = useResource('/public/news/trending');
  const featured = useResource('/public/news/featured');
  const popularTags = useResource('/public/news/tags');
  const latestReports = useResource(`${portal ? '/student' : '/public'}/news/reports/latest`);
  const research = useResource('/public/news?type=research&page_size=4');
  const listings = useResource('/public/news?type=listing&page_size=4');
  const reportItems = ['daily', 'weekly', 'monthly'].map((kind) => latestReports.data?.[kind]).filter(Boolean);
  const reportsPath = portal ? '/student/news/reports' : '/news/reports';
  // The current stories come from the feed (newest first, endless); the archive keeps numbered pages.
  const news = useResource(archive ? `${portal ? '/student/news' : '/public/news'}${newsQuery({ category, q, tag, archive, page })}` : null);
  const categoryItems = Array.isArray(categories.data?.items) ? categories.data.items : [];
  const trendingItems = Array.isArray(trending.data?.items) ? trending.data.items.slice(0, 6) : [];
  const tagItems = Array.isArray(popularTags.data?.items) ? popularTags.data.items.slice(0, 12) : [];
  const items = Array.isArray(news.data?.items) ? news.data.items : [];
  const tabItems = [{ value: '', label: 'All' }, ...categoryItems.map((item) => ({ value: item.key, label: item.label, count: item.count }))];

  function update(changes) {
    const next = new URLSearchParams(params);
    Object.entries(changes).forEach(([key, value]) => { if (value) next.set(key, value); else next.delete(key); });
    next.delete('page');
    setParams(next, { replace: true });
  }
  const setCategory = (value) => update({ category: value });
  const setTag = (value) => update({ tag: value });

  const description = 'AI and technology news (cybersecurity, cloud, software, data science, robotics and IoT, semiconductors and VLSI, AR and VR) from reviewed publishers, with a link to every original article.';
  return <>
    {portal ? <PortalHeading eyebrow="News" title="Technology news" description={`${description} ${SCHEDULE_TEXT}`} />
      : <PageHeader eyebrow="News" title="Technology news" description={description}>
      <p className="mb-0 mt-4 inline-flex items-center gap-2 text-sm text-subtle"><Clock3 size={15} aria-hidden="true" />{SCHEDULE_TEXT} Articles belong to their original publishers.</p>
    </PageHeader>}
    <div className={portal ? 'grid min-w-0 gap-10 lg:grid-cols-[minmax(0,1fr)_20rem]' : 'site-container grid gap-10 py-10 lg:grid-cols-[minmax(0,1fr)_20rem]'}>
      <div className="grid min-w-0 content-start gap-6">
        <div className="ui-glass grid gap-4 p-4 md:p-5">
          <Tabs asFilter label="News view" value={view} onChange={(value) => update({ view: value })} items={VIEWS} />
          <SearchInput value={search} onChange={setSearch} label={archive ? 'Search the archive' : 'Search news'} placeholder="Search headlines, summaries and tags" />
          {categoryItems.length > 0 && <>
            <Tabs asFilter label="News categories" value={category} onChange={setCategory} items={tabItems} className="hidden md:inline-flex" />
            <Select label="Category" fieldClassName="md:hidden" value={category} onChange={(event) => setCategory(event.target.value)} options={tabItems.map((item) => ({ value: item.value, label: item.count !== undefined ? `${item.label} (${item.count})` : item.label }))} />
          </>}
          {tag && <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Tag:</span>
            <button type="button" className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-3 py-1 font-medium text-ink hover:text-link" onClick={() => setTag('')} aria-label={`Remove the tag filter ${tag}`}>
              #{tag}<X size={14} aria-hidden="true" />
            </button>
          </div>}
          {archive && <p className="m-0 inline-flex items-center gap-2 text-sm text-subtle"><Archive size={15} aria-hidden="true" />Articles move to the archive 90 days after publication. Nothing is deleted.</p>}
        </div>
        {!archive && <NewsFeed portal={portal} filters={{ category, q, tag }} onTag={setTag} />}
        {archive && <section aria-label="Archived articles" aria-busy={news.loading}>
          <h2 className="sr-only">Archived articles</h2>
          {news.loading && <div className="grid gap-4 md:grid-cols-2">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-44" />)}</div>}
          {news.error && <ErrorState title="News could not be loaded" error={news.error.status === 404 ? 'The news service is not available yet.' : news.error} onRetry={news.retry} />}
          {!news.loading && !news.error && items.length === 0 && <EmptyState icon={filtered ? Newspaper : Archive} title={filtered ? 'No articles match your search' : 'The archive is empty'}>
            {filtered ? 'Try another keyword, tag or category.' : 'Articles appear here 90 days after publication.'}
          </EmptyState>}
          {!news.loading && items.length > 0 && <>
            <div className="grid gap-4 md:grid-cols-2">{items.map((item) => <NewsCard key={item.id} item={item} onTag={setTag} detailPath={articlePath(item.id, portal)} />)}</div>
            <Pagination className="mt-8" page={news.data?.page || page} pageSize={news.data?.page_size || items.length} total={news.data?.total || items.length} label="News pages" onChange={(value) => { const next = new URLSearchParams(params); if (value > 1) next.set('page', String(value)); else next.delete('page'); setParams(next); window.scrollTo({ top: 0 }); }} />
          </>}
        </section>}
      </div>
      <aside aria-label="Trending and topics" className="min-w-0">
        <div className="grid gap-6 lg:sticky lg:top-24">
          {!archive && !filtered && page === 1 && <section aria-label="Technology reports" className="ui-glass grid gap-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 inline-flex items-center gap-2 text-lg"><FileText size={18} aria-hidden="true" className="text-violet-ink" />Technology reports</h2>
              <Link to={reportsPath} className="text-sm font-semibold text-link">All reports and archive</Link>
            </div>
            {latestReports.loading && <Skeleton className="h-16" />}
            {!latestReports.loading && reportItems.length === 0 && <p className="m-0 text-sm text-muted">Daily, weekly and monthly reports appear here once a club editor publishes them.</p>}
            {reportItems.length > 0 && <ul className="m-0 grid list-none gap-3 p-0">
              {reportItems.map((report) => <li key={report.id} className="grid content-start gap-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-subtle">{REPORT_KINDS[report.kind]}</span>
                <Link to={reportPath(report.slug, portal)} className="text-sm font-semibold leading-snug text-ink hover:text-link">{report.title}</Link>
                <span className="text-xs text-subtle">{report.period?.label}</span>
              </li>)}
            </ul>}
          </section>}
          <section aria-label="Trending" className="ui-glass p-5">
            <h2 id="trending-title" className="m-0 mb-4 inline-flex items-center gap-2 text-lg"><Flame size={18} aria-hidden="true" className="text-violet-ink" />Trending</h2>
            {trending.loading && <div className="grid gap-3">{[0, 1, 2].map((key) => <Skeleton key={key} className="h-14" />)}</div>}
            {trending.error && <p className="m-0 text-sm text-muted">Trending articles are unavailable right now.</p>}
            {!trending.loading && !trending.error && trendingItems.length === 0 && <p className="m-0 text-sm text-muted">No trending articles yet.</p>}
            {trendingItems.length > 0 && <ol className="m-0 grid list-none gap-4 p-0">
              {trendingItems.map((item, index) => <li key={item.id} className="flex gap-3">
                <span className="font-display text-lg font-bold text-subtle" aria-hidden="true">{index + 1}</span>
                <div className="min-w-0">
                  <Link to={articlePath(item.id, portal)} className="text-sm font-semibold leading-snug text-ink hover:text-link">{item.title}</Link>
                  <p className="m-0 mt-1 text-xs text-subtle">{item.source_name}{item.published_at ? ` · ${formatDate(item.published_at)}` : ''}</p>
                </div>
              </li>)}
            </ol>}
          </section>
          {tagItems.length > 0 && <section aria-label="Topics" className="ui-glass p-5">
            <h2 id="topics-title" className="m-0 mb-3 inline-flex items-center gap-2 text-lg"><Hash size={18} aria-hidden="true" className="text-violet-ink" />Topics</h2>
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">{tagItems.map((item) => <li key={item.tag}>
              <button type="button" aria-pressed={tag.toLowerCase() === item.tag.toLowerCase()} onClick={() => setTag(tag.toLowerCase() === item.tag.toLowerCase() ? '' : item.tag)}
                className="rounded-full bg-surface-2 px-3 py-1 text-xs font-medium text-muted hover:text-link aria-pressed:bg-[var(--violet-soft)] aria-pressed:text-ink">
                #{item.tag} <span className="text-subtle">{item.count}</span>
              </button>
            </li>)}</ul>
          </section>}
          <SideList title="Editors' picks" icon={Star} resource={featured} portal={portal}
            empty="No articles are featured right now." />
          <SideList title="Research and innovation" icon={FlaskConical} resource={research} portal={portal}
            empty="No research preprints yet." note="Preprints are not peer reviewed." />
          <SideList title="Events and opportunities" icon={CalendarDays} resource={listings} portal={portal}
            empty="No event listings right now." note="Check dates and eligibility on the organiser's page." />
        </div>
      </aside>
    </div>
  </>;
}
