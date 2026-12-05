import { ArrowRight,CheckCircle2 } from 'lucide-react';
import { useEffect,useState } from 'react';
import { Link } from 'react-router-dom';
import DashboardShell from '../components/DashboardShell';
import { useAuth } from '../context/useAuth';
import { api } from '../lib/api';
import { useClockNow } from '../lib/useClockNow';
import { useStudentAssessments } from '../lib/useStudentAssessments';
import {matchesAssessment,prettyDate} from '../lib/student-assessments';
import './Assessments.css';

export default function StudentDashboardPage() {
  const { session } = useAuth();
  const now = useClockNow();
  const {items:assessments,loading:assessmentsLoading,error:assessmentsError}=useStudentAssessments();
  const [data,setData] = useState(null);
  const [error,setError] = useState('');

  useEffect(() => {
    let active = true;
    api('/api/students/me/profile')
      .then(profile => { if (active) setData({ profile:profile.profile }); })
      .catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  },[]);

  return <DashboardShell section="Overview">
    <PageHead eyebrow="STUDENT WORKSPACE" title="Your workspace." text={`Welcome back, ${session.name}. Keep your profile and learning progress up to date.`}/>
    {error && <StateMessage tone="error">{error}</StateMessage>}
    {!data && !error && <StateMessage>Loading your workspace…</StateMessage>}
    {data && <>
      <div className="portal-overview-grid">
        <section className="dash-card portal-identity-panel">
          <div className="portal-identity"><div className="portal-overview-avatar">{data.profile.avatarUrl ? <img src={data.profile.avatarUrl} alt=""/> : <span aria-hidden="true">{session.name.slice(0,1)}</span>}</div><div><span className="portal-eyebrow">YOUR MEMBER PROFILE</span><h2>{data.profile.name}</h2><p className="portal-metadata">Member ID · {data.profile.memberId}</p><p>Academic roll number · {data.profile.academicRollNumber || 'Not provided'}</p><p>{[data.profile.department,data.profile.academicYear ? `Year ${data.profile.academicYear}` : ''].filter(Boolean).join(' · ') || 'Add your academic details'}</p></div></div>
          <div className="portal-completion"><div className="dash-section__head"><h3>Profile completeness</h3><strong>{profileCompletion(data.profile)}%</strong></div><div className="dash-progress-track" role="progressbar" aria-label="Profile completeness" aria-valuenow={profileCompletion(data.profile)} aria-valuemin={0} aria-valuemax={100}><span style={{ width:`${profileCompletion(data.profile)}%` }}/></div><p>{missingFields(data.profile).length ? `Still to add: ${missingFields(data.profile).join(', ')}.` : 'Your profile is complete. Keep it up to date as you learn and build.'}</p><Link className="dash-action" to="/student/profile">Edit profile <ArrowRight size={16}/></Link></div>
        </section>
        <section className="dash-card portal-directory-summary"><span className="portal-eyebrow">YOUR ACCOUNT</span><h2>Keep your identity current.</h2><p>Your official name and member ID are maintained by an administrator. You can update your academic details, profile photo, skills, and links.</p><Link className="portal-text-link" to="/student/profile">Manage your profile <ArrowRight size={16}/></Link><div className="portal-privacy-note">Your profile details and photo are available only to signed-in members.</div></section>
      </div>
{!assessmentsLoading&&!assessmentsError&&assessments.length>0&&<>      <section className="dash-card assessment-panel student-assessment-overview"><div className="assessment-section-top"><div><span className="assessment-kicker">YOUR LEARNING PROGRESS</span><h2>Assessment overview</h2></div><Link className="portal-secondary-button" to="/student/assessments">View assessments <ArrowRight size={16}/></Link></div>
        <div className="student-assessment-stats">{[['all','Total assigned'],['pending','Pending assessments'],['completed','Completed assessments'],['results','Published results']].map(([key,label])=><Link key={key} to={'/student/assessments?filter='+key} className="student-assessment-stat"><span>{label}</span><strong>{assessments.filter(a=>matchesAssessment(a,key)).length}</strong></Link>)}</div>
        <h3>Upcoming deadlines</h3><div className="assessment-deadline-list">{assessments.filter(a=>a.endAt&&Date.parse(a.endAt)>now&&matchesAssessment(a,'pending')).sort((a,b)=>Date.parse(a.endAt)-Date.parse(b.endAt)).slice(0,5).map(a=><Link key={a.id} to={'/student/assessments/'+a.id+'/instructions'}><strong>{a.title}</strong><span>{prettyDate(a.endAt)}</span></Link>)}{!assessments.some(a=>a.endAt&&Date.parse(a.endAt)>now&&matchesAssessment(a,'pending'))&&<p>No upcoming assessment deadlines.</p>}</div>
      </section>
</>}
      {!assessmentsLoading&&!assessmentsError&&assessments.length>0&&<section className="dash-card dash-section" aria-label="Your available assessments">
        <div className="dash-section__head"><h2>Assessments</h2><span>{assessmentsError?'NOT AVAILABLE':assessmentsLoading?'CHECKING':assessments.length+' PUBLISHED'}</span></div>
        {assessmentsError&&<StateMessage tone="error">{assessmentsError}</StateMessage>}
        {assessmentsLoading&&!assessmentsError&&<p>Checking your assessments...</p>}
        {!assessmentsLoading&&!assessmentsError&&<>
          <p>{assessments.length} published assessment{assessments.length!==1?'s':''} available to you.</p>
          <div className="portal-assessment-summary">{assessments.slice(0,3).map(a=><div key={a.id}><strong>{a.title}</strong><span>{a.availability==='upcoming'?'Upcoming':a.availability==='active'?'Open now':'Closed'}</span></div>)}</div>
        </>}
        <Link className="portal-text-link" to="/student/assessments">View assessments <ArrowRight size={16}/></Link>
      </section>}
      <section className="dash-card dash-section">
        <div className="dash-notice"><CheckCircle2 size={20} aria-hidden="true"/><div><h3>Your account is secured</h3><p>Password setup is complete. Contact an administrator if you lose access. A password reset ends all previous sessions.</p></div><span className="dash-chip is-active">Active</span></div>
      </section>
    </>}
  </DashboardShell>;
}

export function PageHead({ eyebrow,title,text,action }) {
  return <div className="dash-page-head"><div><span className="portal-eyebrow">{eyebrow}</span><h1>{title}</h1><p>{text}</p></div>{action && <div className="portal-head-action">{action}</div>}</div>;
}

export function StateMessage({ children,tone = 'loading' }) {
  return <div className={`dash-card dash-empty portal-state is-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}

function profileCompletion(profile) {
  const fields = [profile.department,profile.academicYear,profile.githubUrl,profile.linkedinUrl,profile.description,profile.avatarUrl,profile.skills.length];
  return Math.round(fields.filter(Boolean).length / fields.length * 100);
}

function missingFields(profile) {
  return [[profile.department,'department'],[profile.academicYear,'year'],[profile.githubUrl,'GitHub'],[profile.linkedinUrl,'LinkedIn'],[profile.description,'description'],[profile.avatarUrl,'photo'],[profile.skills.length,'skills']].filter(([value]) => !value).map(([,label]) => label);
}
