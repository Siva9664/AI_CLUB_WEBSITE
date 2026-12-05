import {useCallback,useEffect,useState,useRef,useMemo} from 'react';
import {Link,useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {ClipboardCheck,Download,ArrowLeft,ArrowRight} from 'lucide-react';
import DashboardShell from '../components/DashboardShell';
import {useAuth} from '../context/useAuth';
import {hasPermission,PERMISSIONS} from '../../../shared/permissions';
import {api} from '../lib/api';
import { scheduleAfterEffect } from '../lib/scheduleAfterEffect';
import {prettyDate} from '../lib/student-assessments';
import {PageHead,StateMessage} from './StudentDashboardPage';
import './Assessments.css';

const base='/api/assessments/admin';
const path='/admin/assessment-review';
const statuses=['not_submitted','in_progress','awaiting_evaluation','awaiting_publication','awaiting_republication','published'];
const label=s=>String(s||'').replaceAll('_',' ');
const marks=n=>n==null?'Pending':Number(n).toLocaleString(undefined,{maximumFractionDigits:2});
const allowed=s=>[PERMISSIONS.MANAGE_ASSESSMENTS,PERMISSIONS.GRADE_ASSESSMENTS,PERMISSIONS.RELEASE_ASSESSMENTS].some(p=>hasPermission(s,p));
function Status({value}){return <span className={'assessment-tag is-'+value}>{label(value)}</span>;}
function Back(){return <Link className="portal-secondary-button" to={path}><ArrowLeft size={16}/>Review dashboard</Link>;}
function Field({title,children}){return <label className="assessment-field"><span>{title}</span>{children}</label>;}
function Stat({title,value}){return <div className="student-assessment-stat"><span>{title}</span><strong>{value}</strong></div>;}
function useData(url){
 const [data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const seq=useRef(0);
 const load=useCallback(async(effectIsActive)=>{const isActive=typeof effectIsActive==='function'?effectIsActive:()=>true;const n=++seq.current;setLoading(true);try{const r=await api(url);if(isActive()&&n===seq.current){setData(r);setError('');}return r;}catch(e){if(isActive()&&n===seq.current){setData(null);setError(e.message);}return null;}finally{if(isActive()&&n===seq.current)setLoading(false);}},[url]);
 useEffect(()=>{let active=true;const cancel=scheduleAfterEffect(()=>load(()=>active));return()=>{active=false;cancel();};},[load]);
 return {data,error,loading,load};
}
function AccessDenied(){return <DashboardShell section="Assessment review"><StateMessage tone="error">Assessment administration permission required.</StateMessage></DashboardShell>;}
export default function AdminAssessmentReviewPage(){
 const {session}=useAuth();
 return allowed(session)?<ReviewDashboard/>:<AccessDenied/>;
}
function ReviewDashboard(){
 const {session}=useAuth(),[params,setParams]=useSearchParams();
 const [search,setSearch]=useState(params.get('search')||'');
 const [message,setMessage]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[page,setPage]=useState(1),[reason,setReason]=useState(''),[exportFormat,setExportFormat]=useState('xlsx');
 const query=params.toString();
 const {data,error:loadError,loading,load}=useData(base+'/review?'+query);
 const canRelease=hasPermission(session,PERMISSIONS.RELEASE_ASSESSMENTS);
 const selected=data?.assessments.find(a=>a.id===params.get('assessment'));
 const update=(key,value)=>{const next=new URLSearchParams(params);if(value)next.set(key,value);else next.delete(key);setPage(1);setParams(next);};
 async function publish(){
  if(!selected||busy)return;
  const republish=Boolean(selected.resultsPublishedAt);
  if(republish&&!reason.trim()){setError('Enter a correction publication reason.');return;}
  if(!window.confirm(republish?'Republish all completed corrections for this assessment?':'Publish all completed evaluations for this assessment?'))return;
  setBusy(true);setError('');setMessage('');
  try{await api(base+'/'+selected.id+(republish?'/republish-results':'/release-results'),{method:'POST',body:JSON.stringify({reason})});setMessage(republish?'Corrected results republished.':'Results published.');setReason('');await load();}catch(e){setError(e.message);}finally{setBusy(false);}
 }
 async function download(){
  setBusy(true);setError('');
  try{const q=new URLSearchParams(query);q.set('format',exportFormat);const r=await fetch(base+'/review/export?'+q,{credentials:'include',cache:'no-store'});if(!r.ok)throw new Error((await r.json().catch(()=>null))?.error||'Export failed.');const url=URL.createObjectURL(await r.blob());const a=document.createElement('a');a.href=url;a.download='assessment-results.'+exportFormat;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){setError(e.message);}finally{setBusy(false);}
 }
 const rows=data?.rows||[],pages=Math.max(1,Math.ceil(rows.length/25)),currentPage=Math.min(page,pages);
 return <DashboardShell section="Assessment review">
  <PageHead eyebrow="ASSESSMENT EVALUATION" title="Assessment review." text="Review submissions, evaluate answers, publish results and track individual performance." action={<div className="assessment-actions"><select aria-label="Export format" value={exportFormat} onChange={e=>setExportFormat(e.target.value)}><option value="xlsx">Excel</option><option value="csv">CSV</option><option value="pdf">PDF</option></select><button className="dash-action" disabled={busy||!data} onClick={download}><Download size={16}/>Export results</button></div>}/>
  {message&&<div role="status" className="portal-banner is-success">{message}</div>}{(error||loadError)&&<StateMessage tone="error">{error||loadError}</StateMessage>}
  {loading&&!data&&<StateMessage>Loading review dashboard...</StateMessage>}
  {data&&<>
   <section className="dash-card assessment-panel"><h2>Evaluation overview</h2><p>Assignment counts represent student–assessment pairs, not individual attempts. Draft assessments are excluded from assignment counts.</p><div className="review-stats">
    <Stat title="Total assessments" value={data.counts.totalAssessments}/><Stat title="Total students assigned (pairs)" value={data.counts.assigned}/><Stat title="Students who submitted (pairs)" value={data.counts.submitted}/><Stat title="Not submitted (pairs)" value={data.counts.notSubmitted}/><Stat title="Assessments awaiting evaluation" value={data.counts.awaitingEvaluation}/><Stat title="Assessments awaiting publication" value={data.counts.awaitingPublication}/>
   </div></section>
   <section className="dash-card assessment-panel review-filter-panel"><h2>Find submissions</h2><form className="review-filters" onSubmit={e=>{e.preventDefault();update('search',search);}}>
    <Field title="Student name or register number"><input aria-label="Student name or register number" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search student"/></Field><button className="portal-secondary-button" type="submit">Search</button>
    <Field title="Department"><select value={params.get('department')||''} onChange={e=>update('department',e.target.value)}><option value="">All departments</option>{data.departments.map(d=><option key={d}>{d}</option>)}</select></Field>
    <Field title="Academic year"><select value={params.get('year')||''} onChange={e=>update('year',e.target.value)}><option value="">All years</option>{[1,2,3,4,5,6].map(y=><option key={y} value={y}>Year {y}</option>)}</select></Field>
    <Field title="Assessment name"><select value={params.get('assessment')||''} onChange={e=>{setReason('');update('assessment',e.target.value);}}><option value="">All assessments</option>{data.assessments.map(a=><option key={a.id} value={a.id}>{a.title}</option>)}</select></Field>
    <Field title="Evaluation status"><select value={params.get('status')||''} onChange={e=>update('status',e.target.value)}><option value="">All statuses</option>{statuses.map(s=><option key={s} value={s}>{label(s)}</option>)}</select></Field>
    <button className="portal-secondary-button" type="button" onClick={()=>{setSearch('');setPage(1);setReason('');setParams({});}}>Clear filters</button>
   </form>
   {selected&&canRelease&&['closed','archived'].includes(selected.status)&&<div className="assessment-info-note review-publish"><div><strong>Result publication · {selected.title}</strong><p>{selected.resultsPublishedAt?'Students retain their last published results until corrections are republished.':'Complete every submitted evaluation before publishing.'}</p>{selected.resultsPublishedAt&&<Field title="Republication reason"><input value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)}/></Field>}<button type="button" className="dash-action" disabled={busy} onClick={publish}>{selected.resultsPublishedAt?'Republish corrected results':'Publish results'}</button></div></div>}
   <p role="status">{rows.length} matching records · {loading?'Refreshing…':'Up to 25 per page'}</p>
   <div className="assessment-table-wrap"><table className="dash-table review-table"><thead><tr><th>Student</th><th>Department / year</th><th>Assessment / attempt</th><th>Status</th><th>Marks</th><th>Actions</th></tr></thead><tbody>{rows.slice((currentPage-1)*25,currentPage*25).map(r=><tr key={r.id||r.assessmentId+':'+r.studentId}><td><strong>{r.studentName}</strong><small>{r.memberId}</small></td><td>{r.department||'—'} / {r.academicYear||'—'}</td><td>{r.assessmentName}<small>{r.attemptNumber?'Attempt '+r.attemptNumber:'Not started'}{r.submittedAt?' · '+prettyDate(r.submittedAt):''}</small></td><td><Status value={r.status}/></td><td>{marks(r.score)} / {r.totalPoints}{r.percentage!=null&&<small>{r.percentage}%</small>}</td><td><div className="assessment-actions">{r.id&&<Link className="portal-secondary-button" to={path+'/attempt/'+r.id}>Review</Link>}<Link className="portal-secondary-button" to={path+'/student/'+r.studentId}>History</Link></div></td></tr>)}</tbody></table></div>
   {!rows.length&&<p>No matching submissions or assignments.</p>}
   {pages>1&&<div className="assessment-actions review-pagination"><button className="portal-secondary-button" disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>Previous</button><span>Page {currentPage} / {pages}</span><button className="portal-secondary-button" disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>Next</button></div>}
   </section>
  </>}
 </DashboardShell>;
}
function answer(q,reference=false){
 if(q.kind==='multiple_select')return (reference?q.correctOptions:q.selectedOptions||[]).map(i=>q.options[i]).filter(Boolean).join(', ')||'Unanswered';
 if(['mcq','true_false'].includes(q.kind)){const i=reference?q.correctOption:q.selectedOption;return i==null?'Unanswered':q.options[i];}
 return reference?q.modelAnswer||'Manual evaluation':q.codeAnswer||'Unanswered';
}
function QuestionEditor({q,draft,change,editable}){
 const manual=['descriptive','coding'].includes(q.kind),short=q.kind==='short_answer',canMarks=manual||(short&&draft.override);
 const net=draft.points===''?null:Number(draft.points)-(draft.override?0:q.deductedPoints);
 const selected=q.kind==='multiple_select'?(q.selectedOptions||[]):q.selectedOption==null?[]:[q.selectedOption],correct=q.kind==='multiple_select'?(q.correctOptions||[]):q.correctOption==null?[]:[q.correctOption];
 const status=q.responseStatus||'unanswered';
 return <article id={'review-question-'+q.id} className={'assessment-review-question review-question review-question--'+status}><div className="assessment-section-top"><div><span className="assessment-kicker">QUESTION {q.position+1} · {label(q.kind)} · {q.difficulty}</span><h3>{q.prompt}</h3></div><Status value={status}/></div>
  <p><strong>Question ID: {q.sourceQuestionId||q.id}</strong> · Version {q.questionVersion||1} · {q.subject||'No subject'}{q.topic?' / '+q.topic:''}</p>
  {q.options?.length>0&&<div className="assessment-review-options"><strong>Answer options in the exact displayed order</strong>{q.options.map((option,index)=><div key={q.optionIds?.[index]||index} className={'assessment-review-option'+(correct.includes(index)?' is-correct':'')+(selected.includes(index)&&!correct.includes(index)?' is-incorrect':'')}><span>{String.fromCharCode(65+index)}.</span>{option}{selected.includes(index)&&<b>Student choice</b>}{correct.includes(index)&&<b>Correct</b>}</div>)}</div>}
  <p><strong>Maximum: {q.points} marks</strong> · {status.replaceAll('_',' ')}{q.negativePoints>0?' · Incorrect penalty: '+q.negativePoints:''}{q.deductedPoints>0?' · Applied penalty: '+q.deductedPoints:''}</p>
  <div className="assessment-result-answers"><div><span>Student submitted answer</span><pre className={q.kind==='coding'?'review-code':''}>{answer(q)}</pre></div><div><span>Correct / reference answer</span><pre className={q.kind==='coding'?'review-code':''}>{answer(q,true)}</pre></div></div>
  {q.answerSubmittedAt&&<p>Answer last saved: {prettyDate(q.answerSubmittedAt)}</p>}{q.kind==='descriptive'&&<p>Descriptive answer: complete text preserved; marking status is {q.rawPoints==null?'awaiting evaluation':'evaluated'}.</p>}
  <p>Time spent on this question: not tracked by the assessment system.</p>{q.explanation&&<div className="assessment-info-note"><strong>Answer explanation:</strong> {q.explanation}</div>}
  {q.kind==='coding'&&<p>Language: {q.language||'Any'} · Read-only code; not executed.</p>}
  {short&&<label className="review-override"><input type="checkbox" checked={draft.override} disabled={!editable||q.manualOverride} onChange={e=>change({override:e.target.checked,points:e.target.checked?draft.points:String(q.rawPoints??'')})}/>Manual short-answer evaluation (reason required)</label>}
  <div className="assessment-form-grid"><Field title={'Marks awarded Q'+(q.position+1)}><input aria-label={'Marks awarded Q'+(q.position+1)} type="number" min="0" max={q.points} step=".01" value={draft.points} disabled={!editable||!canMarks} onChange={e=>change({points:e.target.value})}/></Field><div><span>Net marks</span><p><strong>{marks(net)} / {q.points}</strong>{!draft.override&&q.deductedPoints>0?' (−'+q.deductedPoints+' penalty)':''}</p></div></div>
  <Field title={'Question '+(q.position+1)+' comments'}><textarea aria-label={'Question '+(q.position+1)+' comments'} rows={2} maxLength={2000} disabled={!editable} value={draft.feedback} onChange={e=>change({feedback:e.target.value})}/></Field>
 </article>;
}
export function AdminAssessmentAttemptReviewPage(){
 const {session}=useAuth(),{attemptId}=useParams();
 return allowed(session)?<AttemptReview key={attemptId} attemptId={attemptId}/>:<AccessDenied/>;
}
function AttemptReview({attemptId}){
 const {session}=useAuth(),navigate=useNavigate(),{data,error:loadError,loading,load}=useData(base+'/attempts/'+attemptId);
 const [draft,setDraft]=useState({}),[feedback,setFeedback]=useState(''),[reason,setReason]=useState(''),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[qSearch,setQSearch]=useState(''),[qStatus,setQStatus]=useState(''),[qDifficulty,setQDifficulty]=useState(''),[flaggedOnly,setFlaggedOnly]=useState(false),[exportFormat,setExportFormat]=useState('xlsx');
 const canGrade=hasPermission(session,PERMISSIONS.GRADE_ASSESSMENTS);
 useEffect(()=>{if(!data)return undefined;return scheduleAfterEffect(()=>{setDraft(Object.fromEntries(data.questions.map(q=>[q.id,{points:q.rawPoints==null?'':String(q.rawPoints),feedback:q.feedback,override:q.manualOverride}])));setFeedback(data.attempt.evaluation_feedback||'');setReason('');setDirty(false);});},[data]);
 useEffect(()=>{const warn=e=>{if(dirty){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
 const editable=canGrade&&data?.attempt.status==='submitted'&&!busy;
 const visibleQuestions=useMemo(()=>{const contains=(value)=>String(value||'').toLowerCase().includes(qSearch.trim().toLowerCase());return (data?.questions||[]).filter(q=>(!qStatus||q.responseStatus===qStatus)&&(!qDifficulty||q.difficulty===qDifficulty)&&(!flaggedOnly||q.flaggedForReview)&&(!qSearch||contains(q.prompt)||contains(q.sourceQuestionId)||contains(q.subject)||contains(q.topic)||contains(q.codeAnswer)||contains(q.options?.join(' '))));},[data,qSearch,qStatus,qDifficulty,flaggedOnly]);
 function change(id,value){setDraft(d=>({...d,[id]:{...d[id],...value}}));setDirty(true);setMessage('');}
 async function save(complete){
  if(!editable)return;
  if(complete&&!window.confirm('Complete this evaluation? Results are not released until publication.'))return;
  const questions=data.questions.map(q=>({id:q.id,points:draft[q.id].points===''?null:Number(draft[q.id].points),feedback:draft[q.id].feedback,override:draft[q.id].override}));
  setBusy(true);setError('');setMessage('');
  try{await api(base+'/attempts/'+attemptId+'/evaluation',{method:'PUT',body:JSON.stringify({version:data.attempt.evaluation_version,complete,feedback,reason,questions})});setDirty(false);setMessage(complete?'Evaluation completed.':'Evaluation draft saved.');await load();}catch(e){setError(e.message);}finally{setBusy(false);}
 }
 async function downloadAttempt(){
  setBusy(true);setError('');try{const response=await fetch(base+'/attempts/'+attemptId+'/export?format='+exportFormat,{credentials:'include',cache:'no-store'});if(!response.ok)throw new Error((await response.json().catch(()=>null))?.error||'Attempt export failed.');const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download='assessment-attempt-'+attemptId+'.'+exportFormat;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){setError(e.message);}finally{setBusy(false);}
 }
 const preview=data&&data.questions.every(q=>draft[q.id])?Math.max(0,data.questions.reduce((sum,q)=>sum+(Number(draft[q.id].points)||0)-(draft[q.id].override?0:q.deductedPoints),0)):null;
 const back=()=>{if(!dirty||window.confirm('Discard unsaved evaluation changes?'))navigate(path);};
 return <DashboardShell section="Student evaluation"><PageHead eyebrow="INDIVIDUAL ASSESSMENT REVIEW" title={data?.student.name||'Student evaluation'} text={data?.assessment.title||'Review the submitted answers and save an evaluation.'} action={<div className="assessment-actions"><select aria-label="Attempt export format" value={exportFormat} onChange={e=>setExportFormat(e.target.value)}><option value="xlsx">Excel</option><option value="csv">CSV</option><option value="pdf">PDF</option></select><button className="portal-secondary-button" disabled={busy||!data} onClick={downloadAttempt}><Download size={16}/>Export attempt</button><button className="portal-secondary-button" onClick={back}><ArrowLeft size={16}/>Review dashboard</button></div>}/>
 {loading&&!data&&<StateMessage>Loading evaluation...</StateMessage>}{(error||loadError)&&<StateMessage tone="error">{error||loadError}</StateMessage>}{message&&<div role="status" className="portal-banner is-success">{message}</div>}
 {data&&<>
  <section className="dash-card assessment-panel review-summary"><div className="assessment-section-top"><div><h2>{data.student.name}</h2><p>Student ID: {data.student.id} · Register: {data.student.member_id} · {data.student.department||'No department'} · Batch {data.student.batch||'—'} · Section {data.student.section||'—'} · Year {data.student.academic_year||'—'}</p></div><Status value={data.attempt.status}/></div>
   <div className="review-stats"><Stat title="Attempt ID" value={data.attempt.id}/><Stat title="Attempt number" value={data.attempt.attempt_number}/><Stat title="Assessment state" value={label(data.assessment.status)}/><Stat title="Maximum marks" value={data.assessment.totalPoints}/><Stat title="Obtained marks" value={marks(data.attempt.score)}/><Stat title="Percentage" value={data.percentage==null?'Pending':data.percentage+'%'}/><Stat title="Pass / fail" value={data.passed==null?'Not configured / pending':data.passed?'Pass':'Fail'}/><Stat title="Questions" value={data.answerCounts.total}/><Stat title="Correct" value={data.answerCounts.correct}/><Stat title="Incorrect" value={data.answerCounts.incorrect}/><Stat title="Unanswered" value={data.answerCounts.unanswered}/><Stat title="Time taken" value={data.timeTakenSeconds==null?'In progress':Math.floor(data.timeTakenSeconds/60)+'m '+data.timeTakenSeconds%60+'s'}/></div><p>Assessment: {data.assessment.title} · Started: {prettyDate(data.attempt.started_at)} · Submitted: {data.attempt.submitted_at?prettyDate(data.attempt.submitted_at):'Not yet submitted'}</p><Link className="portal-secondary-button" to={path+'/student/'+data.student.id}>Student performance history <ArrowRight size={15}/></Link>
   <div className="assessment-form-grid">{Object.entries(data.difficultyPerformance).map(([level,stats])=><div className="assessment-calculation" key={level}><span>{level} assigned</span><strong>{stats.assigned}</strong><span>Correct</span><strong>{stats.correct}</strong><span>Obtained / maximum marks</span><strong>{marks(stats.obtainedMarks)} / {marks(stats.maxMarks)}</strong></div>)}</div>
   {data.assessment.resultsPublishedAt&&<p className="assessment-feedback">Published score: {marks(data.publication?.score??data.attempt.score)}. Corrections remain private until republished.</p>}
  </section>
  {data.questions.every(q=>draft[q.id])&&<section className="dash-card assessment-panel review-summary"><h2>Exact assigned question and answer review</h2><p>Objective marks are calculated from this attempt's immutable question and option snapshot. Short-answer overrides and manual descriptive or coding marks require an audit reason for corrections.</p>
   <div className="assessment-form-grid"><Field title="Search questions"><input value={qSearch} onChange={e=>setQSearch(e.target.value)} placeholder="Question ID, text, answer, subject, topic"/></Field><Field title="Answer status"><select value={qStatus} onChange={e=>setQStatus(e.target.value)}><option value="">All questions</option>{['correct','incorrect','unanswered','awaiting_evaluation','evaluated'].map(value=><option key={value} value={value}>{label(value)}</option>)}</select></Field><Field title="Difficulty"><select value={qDifficulty} onChange={e=>setQDifficulty(e.target.value)}><option value="">All levels</option>{['EASY','MEDIUM','HARD'].map(value=><option key={value}>{value}</option>)}</select></Field><label className="assessment-field"><span><input type="checkbox" checked={flaggedOnly} onChange={e=>setFlaggedOnly(e.target.checked)}/> Marked for review only</span></label></div>
   <div className="assessment-number-grid" aria-label="Attempt question navigation">{data.questions.map(q=><button key={q.id} type="button" className={'review-question-nav is-'+q.responseStatus+(q.flaggedForReview?' flagged':'')} aria-label={'Question '+(q.position+1)+' '+label(q.responseStatus)} onClick={()=>document.getElementById('review-question-'+q.id)?.scrollIntoView({behavior:'smooth',block:'start'})}>{q.position+1}</button>)}</div>
   <p>{visibleQuestions.length} questions shown · {data.questions.length-visibleQuestions.length} hidden by filters</p>{visibleQuestions.map(q=>draft[q.id]&&<QuestionEditor key={q.id} q={q} draft={draft[q.id]} change={v=>change(q.id,v)} editable={editable}/>)}{!visibleQuestions.length&&<p>No questions match these filters.</p>}
   <div className="review-final"><h2>Evaluation summary</h2><p>Current calculated total: <strong>{marks(preview)} / {data.assessment.totalPoints}</strong></p>
   <Field title="Individual student feedback"><textarea aria-label="Individual student feedback" value={feedback} disabled={!editable} rows={4} maxLength={5000} onChange={e=>{setFeedback(e.target.value);setDirty(true);}}/></Field>
   <Field title="Correction / override reason"><textarea aria-label="Correction / override reason" value={reason} disabled={!editable} rows={2} maxLength={1000} onChange={e=>{setReason(e.target.value);setDirty(true);}}/></Field>
   {editable&&<div className="assessment-actions"><button className="portal-secondary-button" onClick={()=>save(false)}>Save evaluation draft</button><button className="dash-action" onClick={()=>save(true)}><ClipboardCheck size={16}/>Mark evaluation complete</button></div>}
   {!canGrade&&<p>Read-only access. Grading permission is required to change evaluations.</p>}
   <Link className="portal-secondary-button" to={path+'?assessment='+data.assessment.id}>Result publication</Link>
   </div></section>}
  <section className="dash-card assessment-panel"><h2>Evaluation history</h2>{data.history.length?data.history.map(h=><div className="assessment-history" key={h.id}><strong>{label(h.action)} · Version {h.version}</strong><p>{h.actor||'Former administrator'} · {prettyDate(h.created_at)}</p>{h.reason&&<p>{h.reason}</p>}</div>):<p>No manual revisions yet.</p>}</section>
 </>}
 </DashboardShell>;
}
export function AdminStudentPerformancePage(){
 const {session}=useAuth(),{studentId}=useParams();
 return allowed(session)?<Performance studentId={studentId}/>:<AccessDenied/>;
}
function Performance({studentId}){
 const {data,error,loading}=useData(base+'/review/student/'+studentId);
 const graded=(data?.items||[]).filter(r=>r.percentage!=null&&r.status!=='awaiting_evaluation');
 const average=graded.length?graded.reduce((sum,r)=>sum+r.percentage,0)/graded.length:null;
 const trend=graded.length>1?graded.at(-1).percentage-graded[0].percentage:null;
 return <DashboardShell section="Student performance"><PageHead eyebrow="PERFORMANCE HISTORY" title={data?.student.name||'Student performance'} text={data?data.student.member_id+' · '+(data.student.department||'—')+' · Year '+(data.student.academic_year||'—'):'Completed assessment history'} action={<Back/>}/>
 {loading&&<StateMessage>Loading performance history...</StateMessage>}{error&&<StateMessage tone="error">{error}</StateMessage>}{data&&<>
 <section className="dash-card assessment-panel review-summary"><div className="review-stats"><Stat title="Completed attempts" value={data.items.length}/><Stat title="Evaluated attempts" value={graded.length}/><Stat title="Average percentage" value={average==null?'—':marks(average)+'%'}/><Stat title="First-to-latest change" value={trend==null?'—':(trend>0?'+':'')+marks(trend)+' pp'}/></div><p>Performance compares evaluated attempts in submission order, even when assessment difficulty differs.</p></section>
 <section className="dash-card assessment-panel"><h2>Assessment history</h2>{data.items.map(r=><article key={r.id} className="assessment-review-question"><div className="assessment-section-top"><h3>{r.title}</h3><Status value={r.status}/></div><p>{marks(r.score)} / {r.totalPoints} marks · {r.percentage==null?'Pending':r.percentage+'%'} · {prettyDate(r.submittedAt)}</p>{r.feedback&&<p className="assessment-feedback">{r.feedback}</p>}<Link className="portal-secondary-button" to={path+'/attempt/'+r.id}>Review attempt</Link></article>)}{!data.items.length&&<p>No completed assessments.</p>}</section></>}
 </DashboardShell>;
}
