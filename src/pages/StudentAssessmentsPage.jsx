import { ArrowRight,CheckCircle2,Clock3,Code2,FileQuestion,LockKeyhole,Play } from 'lucide-react';
import { useEffect,useState } from 'react';
import { Link,useNavigate,useSearchParams } from 'react-router-dom';
import DashboardShell from '../components/DashboardShell';
import { api } from '../lib/api';
import { PageHead,StateMessage } from './StudentDashboardPage';
import { assessmentFilters,assessmentStatus,matchesAssessment,canStart,prettyDate } from '../lib/student-assessments';
import {useStudentAssessments} from '../lib/useStudentAssessments';
import './Assessments.css';

export {default as StudentAssessmentAttemptPage} from './StudentAssessmentAttemptPage';
export {StudentAssessmentInstructionsPage,StudentAssessmentResultsPage} from './StudentAssessmentDetailsPages';

export default function StudentAssessmentsPage() {
  const {items,loading,error:listError,refresh:load}=useStudentAssessments();const [error,setError]=useState('');
  const navigate=useNavigate();
  const [history,setHistory]=useState({});
  const [params,setParams]=useSearchParams();
  const filter=assessmentFilters.some(([key])=>key===params.get('filter'))?params.get('filter'):'all';
  useEffect(()=>{if(!loading&&!listError&&!items.length)navigate('/student/dashboard',{replace:true});},[items.length,loading,listError,navigate]);
  async function openHistory(id) {
    if(history[id]){setHistory(old=>({...old,[id]:null}));return;}
    try{const data=await api('/api/assessments/student/'+id+'/history');setHistory(old=>({...old,[id]:data.items}));}
    catch(cause){setError(cause.message);}
  }
  const visible=items.filter(a=>matchesAssessment(a,filter));
  return <DashboardShell section="Assessments">
    <PageHead eyebrow="YOUR ASSESSMENTS" title="Assessments." text="Find your assigned assessments, continue an attempt and view published results."/>
    {(error||listError)&&<StateMessage tone="error">{error||listError} <button className="portal-secondary-button" onClick={load}>Retry</button></StateMessage>}
    {loading&&<StateMessage>Loading assessments...</StateMessage>}
    <nav className="assessment-tabs" aria-label="Assessment filters">{assessmentFilters.map(([key,label])=><button type="button" key={key} aria-selected={filter===key} onClick={()=>setParams(key==='all'?{}:{filter:key})}>{label} ({items.filter(a=>matchesAssessment(a,key)).length})</button>)}</nav>
    {!loading&&!items.length&&<StateMessage>No assessments available yet. New assessments will appear here once published.</StateMessage>}
    {!loading&&items.length>0&&!visible.length&&<StateMessage>No assessments in this category.</StateMessage>}
    <div className="assessment-student-grid">{visible.map(a=><article className="dash-card assessment-student-card" key={a.id}>
      <div className="assessment-student-icon">{a.kind==='coding'?<Code2 size={20}/>:<FileQuestion size={20}/>}</div>
      <div className="assessment-section-top"><span className="assessment-kicker">{a.category||a.kind.replaceAll('_',' ').toUpperCase()}</span><span className={'assessment-tag is-'+assessmentStatus(a)}>{assessmentStatus(a).replaceAll('_',' ')}</span></div>
      <h2>{a.title}</h2><p>{a.description||'Read the instructions before starting.'}</p>{a.instructions&&<p className="assessment-student-instructions"><strong>Instructions:</strong> {a.instructions}</p>}
      <div className="assessment-student-metrics"><span>{a.questionCount} questions</span><span>{a.totalPoints} marks</span><span><Clock3 size={14}/>{a.durationMinutes} min</span><span>{a.difficulty}</span></div>
      <div className="assessment-student-dates"><div>Opens: <strong>{a.startAt?prettyDate(a.startAt):'Immediately'}</strong></div><div>Closes: <strong>{prettyDate(a.endAt)}</strong></div>
        <div>Attempts: <strong>{a.attemptsUsed} / {a.attemptLimit}</strong></div></div>
      {a.latestAttempt?.resultsAvailable&&<div className="assessment-result-small"><CheckCircle2 size={17}/><strong>{a.latestAttempt.graded?'Score: '+a.latestAttempt.score+' / '+a.totalPoints:'Awaiting review'}</strong></div>}
      <div className="assessment-actions">
        {a.latestAttempt?.status==='in_progress'&&<Link className="dash-action" to={'/student/assessments/attempt/'+a.latestAttempt.id}>Continue attempt <ArrowRight size={16}/></Link>}
        {canStart(a)&&<Link className="dash-action" to={'/student/assessments/'+a.id+'/instructions'}><Play size={15}/>Start assessment</Link>}
        {!canStart(a)&&<Link className="portal-secondary-button" to={'/student/assessments/'+a.id+'/instructions'}>View instructions</Link>}
        {a.latestAttempt?.status==='submitted'&&<span className="assessment-completed"><CheckCircle2 size={16}/>Submitted</span>}
        {a.availability==='upcoming'&&<span className="assessment-locked"><LockKeyhole size={15}/>Not open yet</span>}
        {a.latestAttempt?.resultsAvailable&&<Link className="dash-action" to={'/student/assessments/attempt/'+a.latestAttempt.id+'/results'}>View results</Link>}
        {a.attemptsUsed>0&&<button className="portal-secondary-button" type="button" onClick={()=>openHistory(a.id)}>{history[a.id]?'Hide':'View'} history</button>}
      </div>
      {history[a.id]&&<div className="assessment-history"><strong>Attempt history</strong>{history[a.id].map(item=><div key={item.id}><span>Attempt {item.attemptNumber} · {item.status}<br/>{item.submittedAt?prettyDate(item.submittedAt):'In progress'}</span><span>{item.resultsAvailable?<Link to={'/student/assessments/attempt/'+item.id+'/results'}>{item.graded?item.score+' / '+a.totalPoints:'Awaiting review'} · Details</Link>:'Results not published'}</span></div>)}</div>}
    </article>)}</div>
  </DashboardShell>;
}
