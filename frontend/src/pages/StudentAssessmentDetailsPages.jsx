import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,CheckCircle2,Clock3,LockKeyhole,Play} from 'lucide-react';
import {Link,useNavigate,useParams} from 'react-router-dom';
import DashboardShell from '../components/DashboardShell';
import {api} from '../lib/api';
import { scheduleAfterEffect } from '../lib/scheduleAfterEffect';
import {PageHead,StateMessage} from './StudentDashboardPage';
import {canStart,prettyDate} from '../lib/student-assessments';
import './Assessments.css';

function Back(){return <Link className="portal-secondary-button" to="/student/assessments"><ArrowLeft size={16}/>All assessments</Link>;}
export function StudentAssessmentInstructionsPage(){
 const {id}=useParams(),navigate=useNavigate();
 const [data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
 const starting=useRef(false);
 const load=useCallback(async()=>{try{const r=await api('/api/assessments/student/'+id+'/instructions');setData(r.assessment);setError('');}catch(e){setData(null);setError(e.message);}finally{setLoading(false);}},[id]);
 useEffect(()=>{const cancelInitial=scheduleAfterEffect(load);const timer=setInterval(load,30000);return()=>{cancelInitial();clearInterval(timer);};},[load]);
 async function start(){
  if(starting.current||!data||!canStart(data))return;
  if(!window.confirm('Start this timed assessment? The timer starts immediately and will continue even if you leave or refresh the page.'))return;
  starting.current=true;setBusy(true);
  try{const r=await api('/api/assessments/student/'+id+'/start',{method:'POST'});navigate('/student/assessments/attempt/'+r.attempt.id,{replace:true});}
  catch(e){setError(e.message);await load();}finally{starting.current=false;setBusy(false);}
 }
 return <DashboardShell section="Assessment instructions">
  <PageHead eyebrow="BEFORE YOU BEGIN" title={data?.title||'Assessment instructions'} text="Read the instructions and check your time limit before starting." action={<Back/>}/>
  {loading&&<StateMessage>Loading instructions...</StateMessage>}{error&&<StateMessage tone="error">{error}</StateMessage>}
  {data&&<section className="dash-card assessment-panel assessment-instructions">
   <div className="assessment-facts"><span><strong>{data.totalPoints}</strong> total marks</span><span><strong>{data.questionCount}</strong> questions</span><span><strong>{data.durationMinutes}</strong> minutes</span><span><strong>{data.attemptsUsed} / {data.attemptLimit}</strong> attempts used</span></div>
   <h2>Description</h2><p className="assessment-preserve">{data.description||'No description provided.'}</p>
   <h2>Instructions</h2><p className="assessment-preserve">{data.instructions||'Answer all questions and submit before your timer expires.'}</p>
   <div className="assessment-student-dates"><div>Start time: <strong>{data.startAt?prettyDate(data.startAt):'Immediately'}</strong></div><div>Deadline: <strong>{prettyDate(data.endAt)}</strong></div><div>Difficulty: <strong>{data.difficulty}</strong></div><div>Negative marking: <strong>{data.negativeMarking.enabled?'Enabled on '+data.negativeMarking.questionCount+' questions; up to '+data.negativeMarking.maxPenalty+' marks per incorrect answer.':'Not enabled'}</strong></div></div>
   <div className="assessment-info-note"><Clock3 size={18}/><span>Your time is enforced by the server. It does not pause during refreshes or disconnections. Only answers received before the deadline count.</span></div>
   <div className="assessment-info-note"><LockKeyhole size={18}/><span>{data.allowBackward?'You may revisit questions before submission.':'Questions lock after advancing; you cannot return to earlier questions.'} Unanswered questions have no penalty.</span></div>
   <div className="assessment-actions">
    {canStart(data)&&<button className="dash-action" disabled={busy} onClick={start}><Play size={16}/>{busy?'Starting...':'Start assessment'}</button>}
    {data.latestAttempt?.status==='in_progress'&&<Link className="dash-action" to={'/student/assessments/attempt/'+data.latestAttempt.id}>Continue attempt <ArrowRight size={16}/></Link>}
    {!canStart(data)&&data.latestAttempt?.status!=='in_progress'&&<p role="status">{data.availability==='upcoming'?'This assessment has not opened yet.':data.availability==='closed'?'This assessment is closed.':'You have used all allowed attempts.'}</p>}
   </div>
  </section>}
 </DashboardShell>;
}
function selected(q,values){return (values||[]).map(i=>q.options[i]).filter(Boolean).join(', ')||'Unanswered';}
function responseText(q){
 if(q.kind==='multiple_select')return selected(q,q.selectedOptions);
 if(['mcq','true_false'].includes(q.kind))return q.selectedOption==null?'Unanswered':q.options[q.selectedOption];
 return q.codeAnswer||'Unanswered';
}
function referenceText(q){
 if(q.kind==='multiple_select')return selected(q,q.correctOptions);
 if(['mcq','true_false'].includes(q.kind))return q.options[q.correctOption];
 return q.modelAnswer||'Manual evaluation';
}
export function StudentAssessmentResultsPage(){
 const {attemptId}=useParams();
 const [data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const load=useCallback(async()=>{try{const r=await api('/api/assessments/student/attempts/'+attemptId+'/results');setData(r);setError('');}catch(e){setData(null);setError(e.message);}finally{setLoading(false);}},[attemptId]);
 useEffect(()=>scheduleAfterEffect(load),[load]);
 return <DashboardShell section="Assessment results">
  <PageHead eyebrow="PUBLISHED RESULTS" title={data?.assessment.title||'Assessment results'} text="Your personal result and question-wise feedback." action={<Back/>}/>
  {loading&&<StateMessage>Loading results...</StateMessage>}{error&&<StateMessage tone="error">{error} <button className="portal-secondary-button" onClick={load}>Retry</button></StateMessage>}
  {data&&<>
   <section className="dash-card assessment-panel assessment-result-summary"><CheckCircle2 size={28}/><h2>{data.score==null?'Results published':data.score+' / '+data.assessment.totalPoints+' marks'}</h2>{data.percentage!=null&&<p>{data.percentage}%{data.passed!=null?' · '+(data.passed?'Pass':'Fail'):''} · Attempt {data.attempt.attemptNumber}</p>}{data.score==null&&data.percentage==null&&<p>Attempt {data.attempt.attemptNumber} · marks are hidden by assessment settings</p>}<p>Submitted: {prettyDate(data.attempt.submittedAt)}</p></section>
   {data.feedback&&<section className="dash-card assessment-panel review-summary"><h2>Overall feedback</h2><p className="assessment-preserve">{data.feedback}</p></section>}
   {data.questions.length>0&&<section className="dash-card assessment-panel assessment-results-list"><h2>Question-wise results</h2>{data.questions.map((q,i)=><article key={q.id} className="assessment-review-question"><h3>Question {q.position+1||i+1}. {q.prompt}</h3>{q.awardedPoints!==null&&q.awardedPoints!==undefined&&<p><strong>{q.awardedPoints} marks</strong>{q.deductedPoints>0?' · '+q.deductedPoints+' negative marks':''}</p>}<div className="assessment-result-answers"><div><span>Your answer</span><pre>{responseText(q)}</pre></div>{('correctOption'in q||'correctOptions'in q||'modelAnswer'in q)&&<div><span>Correct / reference answer</span><pre>{referenceText(q)}</pre></div>}</div>{q.explanation&&<p className="assessment-feedback"><strong>Explanation:</strong> {q.explanation}</p>}{q.feedback&&<p className="assessment-feedback"><strong>Admin feedback:</strong> {q.feedback}</p>}</article>)}</section>}
  </>}
 </DashboardShell>;
}
