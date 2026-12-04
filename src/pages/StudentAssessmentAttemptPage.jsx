import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,CheckCircle2,Clock3,Flag,LockKeyhole,Send} from 'lucide-react';
import {Link,useParams} from 'react-router-dom';
import DashboardShell from '../components/DashboardShell';
import {useAuth} from '../context/useAuth';
import {api} from '../lib/api';
import { scheduleAfterEffect } from '../lib/scheduleAfterEffect';
import {PageHead,StateMessage} from './StudentDashboardPage';
import {answerBody,answerPresent} from '../lib/student-assessments';
import './Assessments.css';

export default function StudentAssessmentAttemptPage(){
 const {attemptId}=useParams(),{session}=useAuth();
 return <Attempt key={attemptId+':'+session.id} attemptId={attemptId} userId={session.id}/>;
}
function Attempt({attemptId,userId}){
 const endpoint='/api/assessments/student/attempts/'+attemptId;
 const storageKey='aiclub:attempt-draft:'+userId+':'+attemptId;
 const [payload,setPayload]=useState(null),[answers,setAnswers]=useState({}),[position,setPosition]=useState(0);
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[saveState,setSaveState]=useState(''),[busy,setBusy]=useState(false),[remaining,setRemaining]=useState(null),[warning,setWarning]=useState('');
 const state=useRef(null),values=useRef({}),pending=useRef({}),flight=useRef(null),clock=useRef(null),debounce=useRef(null),mounted=useRef(false),action=useRef(false),statusFlight=useRef(false);
 const persist=useCallback(()=>{
  try{if(Object.keys(pending.current).length)sessionStorage.setItem(storageKey,JSON.stringify(pending.current));else sessionStorage.removeItem(storageKey);}
  catch{setWarning('Browser draft storage is unavailable. Keep this page open until your answers are saved.');}
 },[storageKey]);
 const anchor=useCallback(attempt=>{
  clock.current={server:Date.parse(attempt.serverNow),local:performance.now(),expiry:Date.parse(attempt.expiresAt)};
  setRemaining(Math.max(0,Math.ceil((clock.current.expiry-clock.current.server)/1000)));
 },[]);
 const applyAttempt=useCallback(attempt=>{
  if(!mounted.current)return;
  if(state.current?.attempt.status==='submitted'&&attempt.status!=='submitted')return;
  anchor(attempt);
  if(state.current){state.current={...state.current,attempt};setPayload(state.current);}
  if(attempt.status==='submitted'){
   if(Object.keys(pending.current).length)setWarning('The assessment has ended. Answers not received by the server before the deadline could not be included.');
   pending.current={};persist();setSaveState('Submitted');
  }
 },[anchor,persist]);
 const load=useCallback(async()=>{
  try{
   const r=await api(endpoint);
   if(!mounted.current)return;
   if(state.current?.attempt.status==='submitted'&&r.attempt.status!=='submitted')return;
   const server=Object.fromEntries(r.answers.map(a=>[a.questionId,a]));
   if(r.attempt.status==='in_progress'){
    for(const q of r.questions){if(!q.locked&&pending.current[q.id])server[q.id]={...server[q.id],...pending.current[q.id]};}
   }
   state.current=r;values.current=server;setPayload(r);setAnswers(server);
   setPosition(v=>r.assessment.allowBackward?Math.min(v,r.questions.length-1):r.attempt.furthestPosition);
   applyAttempt(r.attempt);setError('');
  }catch(e){if(mounted.current)setError(e.message);}
  finally{if(mounted.current)setLoading(false);}
 },[endpoint,applyAttempt]);
 const syncStatus=useCallback(async()=>{
  if(statusFlight.current||!state.current)return;
  statusFlight.current=true;
  try{const r=await api(endpoint+'/status');applyAttempt(r.attempt);}
  catch{if(mounted.current&&state.current?.attempt.status==='in_progress')setSaveState('Connection interrupted. Retrying...');}
  finally{statusFlight.current=false;}
 },[endpoint,applyAttempt]);
 const flush=useCallback(()=>{
  if(flight.current)return flight.current;
  if(!state.current||state.current.attempt.status!=='in_progress')return Promise.resolve(false);
  if(!Object.keys(pending.current).length)return Promise.resolve(true);
  flight.current=(async()=>{
   try{
    while(Object.keys(pending.current).length&&state.current?.attempt.status==='in_progress'){
     const [id,body]=Object.entries(pending.current)[0];
     if(mounted.current)setSaveState('Saving...');
     await api(endpoint+'/answers/'+id,{method:'PUT',body:JSON.stringify(body)});
     if(pending.current[id]===body){delete pending.current[id];persist();}
    }
    if(mounted.current&&state.current?.attempt.status==='in_progress')setSaveState('Saved');
    return !Object.keys(pending.current).length&&state.current?.attempt.status==='in_progress';
   }catch(e){
    if(mounted.current)setSaveState(e.status===403||e.status===409?'Unable to save. Checking assessment status...':'Not yet saved. Reconnecting...');
    if(e.status===403||e.status===409||e.status===404)await syncStatus();
    return false;
   }finally{flight.current=null;}
  })();
  return flight.current;
 },[endpoint,persist,syncStatus]);
 useEffect(()=>{
  mounted.current=true;
  try{const draft=JSON.parse(sessionStorage.getItem(storageKey)||'{}');if(draft&&typeof draft==='object'&&!Array.isArray(draft))pending.current=draft;}catch{}
  const cancelInitial=scheduleAfterEffect(()=>load().then(()=>{if(Object.keys(pending.current).length)flush();}));
  const tick=setInterval(()=>{
   if(!clock.current)return;
   const c=clock.current;
   const left=Math.max(0,Math.ceil((c.expiry-c.server-(performance.now()-c.local))/1000));
   setRemaining(left);
   if(left===0&&state.current?.attempt.status==='in_progress')syncStatus();
  },1000);
  const retry=setInterval(()=>{if(!state.current)load().then(()=>flush());else if(Object.keys(pending.current).length)flush();},2500);
  const poll=setInterval(syncStatus,15000);
  const online=()=>{if(!state.current)load().then(()=>flush());else{flush();syncStatus();}};
  const hide=()=>{if(document.visibilityState==='hidden'&&Object.keys(pending.current).length)flush();};
  const unload=e=>{if(Object.keys(pending.current).length){e.preventDefault();e.returnValue='';}};
  window.addEventListener('online',online);window.addEventListener('beforeunload',unload);document.addEventListener('visibilitychange',hide);
  return()=>{mounted.current=false;cancelInitial();clearInterval(tick);clearInterval(retry);clearInterval(poll);clearTimeout(debounce.current);window.removeEventListener('online',online);window.removeEventListener('beforeunload',unload);document.removeEventListener('visibilitychange',hide);};
 },[storageKey,load,flush,syncStatus]);
 const assessment=payload?.assessment,attempt=payload?.attempt,current=payload?.questions[position];
 const locked=busy||remaining===0||attempt?.status!=='in_progress';
 function change(update,immediate=false){
  if(!current||current.locked||locked||action.current)return;
  const next={...values.current[current.id],...update};
  values.current={...values.current,[current.id]:next};setAnswers(values.current);
  pending.current[current.id]=answerBody(current,next);persist();setSaveState('Unsaved changes');
  clearTimeout(debounce.current);
  if(immediate)flush();else debounce.current=setTimeout(flush,350);
 }
 async function move(index){
  if(locked||action.current||index<0||index>=payload.questions.length)return;
  if(assessment.allowBackward){clearTimeout(debounce.current);flush();setPosition(index);return;}
  action.current=true;setBusy(true);
  try{
   if(Object.keys(pending.current).length&&!(await flush())){setError('Your answer must be saved before advancing. Reconnect and try again.');return;}
   await api(endpoint+'/advance',{method:'POST',body:JSON.stringify({expectedPosition:position})});await load();setError('');
  }catch(e){setError(e.message);await load();}
  finally{action.current=false;setBusy(false);}
 }
 async function submit(){
  if(locked||action.current)return;
  if(!window.confirm('Submit your assessment? You cannot edit answers afterward.'))return;
  action.current=true;setBusy(true);setError('');
  try{
   clearTimeout(debounce.current);
   if((Object.keys(pending.current).length||flight.current)&&!(await flush())){setError('Some answers are not yet saved. Reconnect and try submitting again before the deadline.');return;}
   const r=await api(endpoint+'/submit',{method:'POST'});applyAttempt(r.attempt);
  }catch(e){setError(e.message);await syncStatus();}
  finally{action.current=false;setBusy(false);}
 }
 const isAnswered=(q)=>q.locked?(payload.answeredPositions||[]).includes(q.position):answerPresent(answers[q.id]);
 const isFlagged=(q)=>q.locked?(payload.flaggedPositions||[]).includes(q.position):Boolean(answers[q.id]?.flaggedForReview);
 const answered=payload?.questions.filter(isAnswered).length||0,flagged=payload?.questions.filter(isFlagged).length||0;
 const timer=remaining==null?'--:--':String(Math.floor(remaining/60)).padStart(2,'0')+':'+String(remaining%60).padStart(2,'0');
 return <DashboardShell section="Assessment attempt">
  <PageHead eyebrow="SECURE ASSESSMENT" title={assessment?.title||'Assessment attempt'} text={assessment?.instructions||'Answers save automatically to the server.'} action={<Link className="portal-secondary-button" to="/student/assessments"><ArrowLeft size={16}/>All assessments</Link>}/>
  {error&&<StateMessage tone="error">{error} {!payload&&<button className="portal-secondary-button" onClick={load}>Retry</button>}</StateMessage>}
  {warning&&<div className="portal-banner is-error" role="alert">{warning}</div>}
  {loading&&<StateMessage>Loading secure assessment...</StateMessage>}
  {attempt?.status==='submitted'&&<section className="dash-card assessment-finished"><CheckCircle2 size={40}/><h2>Assessment submitted.</h2><p>{attempt.resultsAvailable?'Your result is available.':'Your server-saved responses have been recorded. Marks remain private until the administrator publishes results.'}</p>{attempt.resultsAvailable&&<><strong>{attempt.score??'Pending'} / {assessment.totalPoints} marks</strong><Link className="dash-action" to={'/student/assessments/attempt/'+attemptId+'/results'}>View results <ArrowRight size={16}/></Link></>}<Link className="portal-secondary-button" to="/student/assessments">Return to assessments</Link></section>}
  {payload&&attempt.status==='in_progress'&&<div className="assessment-test-layout">
   <section className="dash-card assessment-test-main">
    <div className="assessment-test-info"><span>QUESTION {position+1} OF {payload.questions.length}</span><div className={'assessment-countdown'+(remaining<60?' is-urgent':'')} role="timer" aria-label="Time remaining"><Clock3 size={18}/><strong>{timer}</strong><small>remaining</small></div></div>
    <div className="assessment-progress-line"><span style={{width:answered/payload.questions.length*100+'%'}}/></div>
    {remaining===0&&<p role="alert">Time has ended. Waiting for server confirmation. You cannot edit answers now.</p>}
    {current&&!current.locked&&<div className="assessment-question-body">
     <div className="assessment-question-heading"><span className="assessment-kicker">{current.kind.replaceAll('_',' ').toUpperCase()} · {current.points} MARKS {current.negativePoints>0?'· −'+current.negativePoints+' WRONG':''}</span><button type="button" className="portal-secondary-button" aria-pressed={isFlagged(current)} disabled={locked} onClick={()=>change({flaggedForReview:!isFlagged(current)},true)}><Flag size={15}/>{isFlagged(current)?'Remove review flag':'Mark for review'}</button></div>
     <h2>{current.prompt}</h2>
     {['mcq','true_false'].includes(current.kind)?<fieldset className="assessment-options" disabled={locked}><legend className="assessment-sr-only">Choose your answer</legend>{current.options.map((option,i)=><label className={answers[current.id]?.selectedOption===i?'selected':''} key={i}><input type="radio" name={'question-'+current.id} checked={answers[current.id]?.selectedOption===i} onChange={()=>change({selectedOption:i},true)}/><span className="assessment-option-letter">{String.fromCharCode(65+i)}</span><span>{option}</span></label>)}</fieldset>
     :current.kind==='multiple_select'?<fieldset className="assessment-options" disabled={locked}><legend>Select all correct answers</legend>{current.options.map((option,i)=><label key={i}><input type="checkbox" checked={(answers[current.id]?.selectedOptions||[]).includes(i)} onChange={e=>{const old=values.current[current.id]?.selectedOptions||[];change({selectedOptions:e.target.checked?[...new Set([...old,i])]:old.filter(x=>x!==i)},true);}}/><span>{option}</span></label>)}</fieldset>
     :<>{current.kind==='coding'&&<p>Language: {current.language||'Any language'} · Code is saved for manual evaluation.</p>}{current.externalUrl&&<a href={current.externalUrl} target="_blank" rel="noopener noreferrer" className="assessment-external-link">Open HackerRank exercise <ArrowRight size={15}/></a>}<label className="assessment-field"><span>{current.kind==='coding'?'Your code / written solution':'Your answer'}</span><textarea aria-label={current.kind==='coding'?'Your code / written solution':'Your answer'} className={current.kind==='coding'?'assessment-code-editor':''} rows={current.kind==='short_answer'?4:13} spellCheck={current.kind!=='coding'} maxLength={50000} disabled={locked} value={answers[current.id]?.codeAnswer||''} onChange={e=>change({codeAnswer:e.target.value})} onBlur={()=>{if(Object.keys(pending.current).length)flush();}}/></label>{current.kind==='coding'&&<p className="assessment-editor-note">{(answers[current.id]?.codeAnswer||'').split('\n').length} lines · No server-side code execution.</p>}</>}
     <button type="button" className="portal-secondary-button assessment-clear" disabled={locked} onClick={()=>change({selectedOption:null,selectedOptions:[],codeAnswer:''},true)}>Clear answer</button>
    </div>}
    <div className="assessment-test-footer"><span aria-live="polite">{saveState||'Answers saved automatically'}</span><div className="assessment-actions">{assessment.allowBackward&&position>0&&<button className="portal-secondary-button" disabled={locked} onClick={()=>move(position-1)}><ArrowLeft size={15}/>Previous</button>}{position<payload.questions.length-1&&<button className="dash-action" disabled={locked} onClick={()=>move(position+1)}>Next <ArrowRight size={16}/></button>}{(assessment.allowBackward||position===payload.questions.length-1)&&<button className="dash-action" disabled={locked} onClick={submit}><Send size={16}/>Submit assessment</button>}</div></div>
   </section>
   <aside className="dash-card assessment-test-sidebar"><h2>Question progress</h2><p>{answered} answered · {payload.questions.length-answered} unanswered · {flagged} marked for review</p><div className="assessment-number-grid">{payload.questions.map((q,i)=><button type="button" key={q.id} disabled={locked||!assessment.allowBackward} onClick={()=>move(i)} className={(position===i?'current ':'')+(isAnswered(q)?'answered ':'')+(isFlagged(q)?'flagged':'')} aria-label={'Question '+(i+1)+(isFlagged(q)?', marked for review':'')} aria-current={position===i?'step':undefined}>{i+1}{isFlagged(q)&&<Flag size={10}/>}</button>)}</div>{!assessment.allowBackward&&<div className="assessment-info-note"><LockKeyhole size={17}/>Earlier questions lock after advancing.</div>}<div className="assessment-info-note">Answers are saved to the server. Temporary unsent drafts are kept in this browser tab and retried while the deadline permits.</div></aside>
  </div>}
 </DashboardShell>;
}
