import { useEffect,useState } from 'react';
import { Trophy } from 'lucide-react';
import DashboardShell from '../components/DashboardShell';
import { api } from '../lib/api';
import { PageHead,StateMessage } from './StudentDashboardPage';
import './StudentCollections.css';

export default function StudentAchievementsPage() {
  const [items,setItems]=useState([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    api('/api/students/achievements').then(data=>{if(active)setItems(data.items||[]);}).catch(cause=>{if(active)setError(cause.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[]);
  return <DashboardShell section="Achievements">
    <PageHead
      eyebrow="STUDENT WORKSPACE"
      title="Achievements"
      text="Your linked achievements and the club’s public milestones appear here."
    />
    {error&&<StateMessage tone="error">Achievements could not be loaded. {error}</StateMessage>}
    {loading&&<StateMessage>Loading published achievements…</StateMessage>}
    {!loading&&!error&&!items.length&&<section className="dash-card student-collection-empty" aria-label="Student achievements"><span className="student-collection-empty__icon" aria-hidden="true"><Trophy size={30}/></span><h2>No published achievements yet</h2><p>Your linked awards will appear here when published. Public certificates and student contact information are never exposed.</p></section>}
    {!loading&&!error&&items.length>0&&<section className="dash-card student-collection-grid" aria-label="Student achievements">{items.map(item=><article key={item.id}>{item.photo_url&&<img src={item.photo_url} alt="" loading="lazy"/>}<div><span>{[item.is_linked?'Your achievement':null,item.category,item.event_date].filter(Boolean).join(' · ')||'Achievement'}</span><h2>{item.title}</h2>{item.event_name&&<p>{item.event_name}</p>}{item.description&&<p>{item.description}</p>}{item.award_details&&<p>{item.award_details}</p>}</div></article>)}</section>}
  </DashboardShell>;
}
