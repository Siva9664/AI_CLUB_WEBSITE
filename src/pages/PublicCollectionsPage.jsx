import { useEffect,useState } from 'react';
import { CalendarDays,Mail,MapPin,Phone,Trophy,UserRound } from 'lucide-react';
import { api } from '../lib/api';
import { usePublishedContent,usePublicSettings } from '../lib/useCms';
import { ConceptFooter } from '../concept/InnerCommon';
import './PublicCollectionsPage.css';

const headings={events:['AI Club events','Published events and activities.'],achievements:['Club achievements','Verified achievements shared by AI Club.'],guests:['Our guests','Verified guest visits and sessions.'],contact:['Contact AI Club','Official club contact information.']};

export default function PublicCollectionsPage({kind}) {
  const settings=usePublicSettings();
  const {items:eventItems}=usePublishedContent({page:'events',type:'event'});
  const [loadedCollection,setLoadedCollection]=useState(null);
  useEffect(()=>{
    if(!['achievements','guests'].includes(kind))return;
    let active=true;
    api(`/api/public/${kind}`).then(data=>{
      if(active)setLoadedCollection({kind,items:data.items||[],error:''});
    }).catch(cause=>{
      if(active)setLoadedCollection({kind,items:[],error:cause.message});
    });
    return()=>{active=false;};
  },[kind]);
  const currentCollection=loadedCollection?.kind===kind?loadedCollection:null;
  const items=currentCollection?.items||[];
  const loading=['achievements','guests'].includes(kind)&&!currentCollection;
  const error=currentCollection?.error||'';
  const [title,subtitle]=headings[kind];
  return <main className="concept-page public-collection-page">
    <section className="public-collection-hero"><span className="concept-kicker">SRI SHAKTHI · AI CLUB</span><h1>{title}</h1><p>{subtitle}</p></section>
    {kind==='contact'&&<section className="concept-wrap public-contact-grid">
      {settings['contact.email']&&<article><Mail size={20}/><h2>Email</h2><a href={`mailto:${settings['contact.email']}`}>{settings['contact.email']}</a></article>}
      {settings['contact.phone']&&<article><Phone size={20}/><h2>Phone</h2><a href={`tel:${String(settings['contact.phone']).replace(/[^+\d]/g,'')}`}>{settings['contact.phone']}</a></article>}
      {(settings['contact.address']||settings['footer.contact.address'])&&<article><MapPin size={20}/><h2>Address</h2><p>{settings['contact.address']||settings['footer.contact.address']}</p></article>}
      {!settings['contact.email']&&!settings['contact.phone']&&!settings['contact.address']&&!settings['footer.contact.address']&&<div className="concept-empty">Contact information has not been published yet.</div>}
    </section>}
    {kind!=='contact'&&<section className="concept-wrap public-collection-list">
      {loading&&<div className="concept-empty" role="status">Loading published records…</div>}
      {error&&<div className="concept-empty" role="alert">Records could not be loaded. {error}</div>}
      {!loading&&!error&&kind==='events'&&eventItems.length===0&&<div className="concept-empty">No events have been published yet.</div>}
      {!loading&&!error&&kind==='events'&&eventItems.map(item=><article className="public-collection-card" key={item.id}><span className="public-collection-card__icon"><CalendarDays size={21}/></span><div><small>{item.payload?.date||item.payload?.startAt||'AI Club event'}</small><h2>{item.title}</h2><p>{item.body||item.excerpt}</p>{item.payload?.venue&&<span>{item.payload.venue}</span>}</div></article>)}
      {!loading&&!error&&['achievements','guests'].includes(kind)&&items.length===0&&<div className="concept-empty">No {kind} have been published yet.</div>}
      {!loading&&!error&&kind==='achievements'&&items.map(item=><article className="public-collection-card" key={item.id}>{item.photo_url&&<img src={item.photo_url} alt="" loading="lazy"/>}<span className="public-collection-card__icon"><Trophy size={21}/></span><div><small>{[item.category,item.event_date].filter(Boolean).join(' · ')||'Achievement'}</small><h2>{item.title}</h2><p>{item.description}</p>{item.award_details&&<span>{item.award_details}</span>}</div></article>)}
      {!loading&&!error&&kind==='guests'&&items.map(item=><article className="public-collection-card" key={item.id}>{item.photo_url&&<img src={item.photo_url} alt={`${item.name}`} loading="lazy"/>}<span className="public-collection-card__icon"><UserRound size={21}/></span><div><small>{[item.designation,item.organization].filter(Boolean).join(' · ')||'Guest speaker'}</small><h2>{item.name}</h2><p>{item.bio}</p>{item.event_name&&<span>{item.event_name}{item.event_date?` · ${item.event_date}`:''}</span>}</div></article>)}
    </section>}
    <ConceptFooter/>
  </main>;
}
