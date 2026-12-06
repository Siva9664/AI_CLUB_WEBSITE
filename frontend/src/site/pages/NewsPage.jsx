import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Clock3, Flame, Newspaper } from 'lucide-react';
import { CLUB_NAME } from '../../config/brand';
import { useResource } from '../../lib/useResource';
import { EmptyState, ErrorState, Pagination, SearchInput, Select, Skeleton, Tabs } from '../../ui';
import { NewsCard } from '../cards';
import { OutboundLink } from '../ExternalLink';
import { formatDate } from '../format';
import { PageHeader } from '../Section';
import PortalHeading from '../../portal/PortalHeading';

function newsQuery(category, q, page) {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (q) params.set('q', q);
  if (page > 1) params.set('page', String(page));
  const text = params.toString();
  return text ? `?${text}` : '';
}

export default function NewsPage({ portal = false }) {
  const [params, setParams] = useSearchParams();
  const category = params.get('category') || '';
  const q = params.get('q') || '';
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

  const categories = useResource('/public/news/categories');
  const trending = useResource('/public/news/trending');
  const news = useResource(`${portal ? '/student/news' : '/public/news'}${newsQuery(category, q, page)}`);
  const categoryItems = Array.isArray(categories.data?.items) ? categories.data.items : [];
  const trendingItems = Array.isArray(trending.data?.items) ? trending.data.items.slice(0, 6) : [];
  const items = Array.isArray(news.data?.items) ? news.data.items : [];
  const tabItems = [{ value: '', label: 'All' }, ...categoryItems.map((item) => ({ value: item.key, label: item.label, count: item.count }))];

  function setCategory(value) {
    const next = new URLSearchParams(params);
    if (value) next.set('category', value); else next.delete('category');
    next.delete('page');
    setParams(next, { replace: true });
  }

  return <>
    {portal ? <PortalHeading eyebrow="News" title="AI news" description="Curated artificial intelligence news from external publishers. Retrieved daily at 5:00 AM IST." />
      : <PageHeader eyebrow="News" title="AI news" description="Curated artificial intelligence news from external publishers, with links to every original article.">
      <p className="mb-0 mt-4 inline-flex items-center gap-2 text-sm text-subtle"><Clock3 size={15} aria-hidden="true" />Retrieved daily at 5:00 AM IST. Articles belong to their original publishers.</p>
    </PageHeader>}
    <div className={portal ? 'grid min-w-0 gap-10 lg:grid-cols-[minmax(0,1fr)_20rem]' : 'site-container grid gap-10 py-10 lg:grid-cols-[minmax(0,1fr)_20rem]'}>
      <div className="grid min-w-0 content-start gap-6">
        <div className="ui-glass grid gap-4 p-4 md:p-5">
          <SearchInput value={search} onChange={setSearch} label="Search news" placeholder="Search headlines and summaries" />
          {categoryItems.length > 0 && <>
            <Tabs asFilter label="News categories" value={category} onChange={setCategory} items={tabItems} className="hidden md:inline-flex" />
            <Select label="Category" fieldClassName="md:hidden" value={category} onChange={(event) => setCategory(event.target.value)} options={tabItems.map((item) => ({ value: item.value, label: item.count !== undefined ? `${item.label} (${item.count})` : item.label }))} />
          </>}
        </div>
        <section aria-labelledby="latest-title" aria-busy={news.loading}>
          <h2 id="latest-title" className="sr-only">Latest articles</h2>
          {news.loading && <div className="grid gap-4 md:grid-cols-2">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-44" />)}</div>}
          {news.error && <ErrorState title="News could not be loaded" error={news.error.status === 404 ? 'The news service is not available yet.' : news.error} onRetry={news.retry} />}
          {!news.loading && !news.error && items.length === 0 && <EmptyState icon={Newspaper} title={q || category ? 'No articles match your search' : 'No news articles yet'}>{q || category ? 'Try another keyword or category.' : 'Articles appear here after the daily retrieval run.'}</EmptyState>}
          {!news.loading && items.length > 0 && <>
            <div className="grid gap-4 md:grid-cols-2">{items.map((item) => <NewsCard key={item.id} item={item} />)}</div>
            <Pagination className="mt-8" page={news.data?.page || page} pageSize={news.data?.page_size || items.length} total={news.data?.total || items.length} label="News pages" onChange={(value) => { const next = new URLSearchParams(params); if (value > 1) next.set('page', String(value)); else next.delete('page'); setParams(next); window.scrollTo({ top: 0 }); }} />
          </>}
        </section>
      </div>
      <aside aria-labelledby="trending-title" className="min-w-0">
        <div className="ui-glass p-5 lg:sticky lg:top-24">
          <h2 id="trending-title" className="m-0 mb-4 inline-flex items-center gap-2 text-lg"><Flame size={18} aria-hidden="true" className="text-violet-ink" />Trending</h2>
          {trending.loading && <div className="grid gap-3">{[0, 1, 2].map((key) => <Skeleton key={key} className="h-14" />)}</div>}
          {trending.error && <p className="m-0 text-sm text-muted">Trending articles are unavailable right now.</p>}
          {!trending.loading && !trending.error && trendingItems.length === 0 && <p className="m-0 text-sm text-muted">No trending articles yet.</p>}
          {trendingItems.length > 0 && <ol className="m-0 grid list-none gap-4 p-0">
            {trendingItems.map((item, index) => <li key={item.id} className="flex gap-3">
              <span className="font-display text-lg font-bold text-subtle" aria-hidden="true">{index + 1}</span>
              <div className="min-w-0">
                <OutboundLink href={item.original_url} icon={false} className="text-sm font-semibold leading-snug text-ink hover:text-link">{item.title}</OutboundLink>
                <p className="m-0 mt-1 text-xs text-subtle">{item.source_name}{item.published_at ? ` · ${formatDate(item.published_at)}` : ''}</p>
              </div>
            </li>)}
          </ol>}
        </div>
      </aside>
    </div>
  </>;
}
