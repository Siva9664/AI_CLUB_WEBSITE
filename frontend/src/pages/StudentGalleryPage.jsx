import { useEffect,useState } from 'react';
import { Images } from 'lucide-react';
import DashboardShell from '../components/DashboardShell';
import { api } from '../lib/api';
import { PageHead,StateMessage } from './StudentDashboardPage';
import './StudentCollections.css';

export default function StudentGalleryPage() {
  const [items,setItems]=useState([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    api('/api/public/gallery').then(data=>{if(active)setItems(data.items||[]);}).catch(cause=>{if(active)setError(cause.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[]);
  return <DashboardShell section="Gallery">
    <PageHead
      eyebrow="STUDENT WORKSPACE"
      title="Gallery"
      text="A dedicated gallery within your student portal."
    />
    {error&&<StateMessage tone="error">Gallery could not be loaded. {error}</StateMessage>}
    {loading&&<StateMessage>Loading published club gallery…</StateMessage>}
    {!loading&&!error&&!items.length&&<section className="dash-card student-collection-empty" aria-label="Student gallery"><span className="student-collection-empty__icon" aria-hidden="true"><Images size={30}/></span><h2>No published gallery photos yet</h2><p>Approved gallery items will appear here and on the public website according to their publication settings.</p></section>}
    {!loading&&!error&&items.length>0&&<section className="dash-card student-collection-grid" aria-label="Published club gallery">{items.map(item=><article key={item.id}><img src={item.public_url} alt={item.alt_text||item.title} loading="lazy"/><div><span>{item.category_name||'AI Club'}</span><h2>{item.title}</h2>{item.caption&&<p>{item.caption}</p>}</div></article>)}</section>}
  </DashboardShell>;
}
