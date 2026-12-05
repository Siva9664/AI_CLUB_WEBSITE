import { useState } from 'react';
import { ArrowUpRight, Newspaper, Search } from 'lucide-react';
import DashboardShell from '../components/DashboardShell';
import { useNews } from '../lib/useNews';
import { NEWS_CATEGORIES, LEGACY_NEWS_CATEGORIES, safeNewsUrl } from '../../../shared/news';
import { PageHead, StateMessage } from './StudentDashboardPage';
import './StudentCollections.css';

const categories = ['All', ...LEGACY_NEWS_CATEGORIES, ...NEWS_CATEGORIES];

export default function StudentNewsPage() {
  const [filter,setFilter] = useState('All');
  const [search,setSearch] = useState('');
  const {items,total,loading,error,more,retry} = useNews({filter,search,archived:false});
  return <DashboardShell section="News">
    <PageHead eyebrow="STUDENT WORKSPACE" title="News and opportunities." text="Published club updates and approved opportunities from the same news feed shown on the public website."/>
    <section className="dash-card dash-section" aria-label="Published news">
      <label className="portal-search"><Search size={16}/><span className="sr-only">Search published news</span><input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search published news"/></label>
      <div className="student-news-filters" role="group" aria-label="Filter published news">
        {categories.map(category=><button type="button" key={category} aria-pressed={filter===category} className={filter===category?'is-active':''} onClick={()=>setFilter(category)}>{category}</button>)}
      </div>
      {loading&&<StateMessage>Loading published news…</StateMessage>}
      {error&&<StateMessage tone="error">News could not be loaded. {error} <button className="portal-secondary-button" onClick={retry}>Try again</button></StateMessage>}
      {!loading&&!error&&!items.length&&<div className="portal-empty-state"><Newspaper size={26}/><h2>No matching updates</h2><p>Published news and approved opportunities will appear here.</p></div>}
      {!error&&items.length>0&&<div className="student-collection-grid">{items.map(item=>{
        const sourceUrl=safeNewsUrl(item.news?.sourceUrl);
        return <article key={item.id}><div className="student-news-card"><span>{item.news?.category||item.type}{item.news?.publishedAt?` · ${new Date(item.news.publishedAt).toLocaleDateString()}`:''}</span><h2>{item.title}</h2><p>{item.excerpt||item.body}</p>{item.news?.opportunity?.registrationDeadline&&<p>Registration deadline: {new Date(item.news.opportunity.registrationDeadline).toLocaleString()}</p>}{sourceUrl&&<a href={sourceUrl} target="_blank" rel="noopener noreferrer">Source details <ArrowUpRight size={15}/></a>}</div></article>;
      })}</div>}
      {!loading&&items.length<total&&<button type="button" className="portal-secondary-button" onClick={more}>Load more news</button>}
    </section>
  </DashboardShell>;
}
