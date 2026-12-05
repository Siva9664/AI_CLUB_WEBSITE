import { ArrowRight,BookOpen,CheckCircle2,ChevronLeft,ClipboardList,FileSpreadsheet,Plus,ShieldCheck,UploadCloud } from 'lucide-react';
import { useCallback,useEffect,useMemo,useState } from 'react';
import DashboardShell from '../components/DashboardShell';
import {Link} from 'react-router-dom';
import AssessmentStudentSelector from '../components/AssessmentStudentSelector';
import { emptyAssignment } from '../lib/assessment-assignment';
import { scheduleAfterEffect } from '../lib/scheduleAfterEffect';
import { api } from '../lib/api';
import { PageHead,StateMessage } from './StudentDashboardPage';
import { useAuth } from '../context/useAuth';
import { hasPermission,PERMISSIONS } from '../../../shared/permissions';
import './Assessments.css';

const blankBank={ title:'',description:'',academicYear:'',batch:'' };
const NO_ITEMS=Object.freeze([]);
const blankQuestion={ kind:'mcq',prompt:'',options:['','','',''],correctOption:0,correctOptions:[],modelAnswer:'',points:1,negativePoints:0,language:'',externalUrl:'',subject:'',topic:'',difficulty:'MEDIUM',explanation:'' };
const types=[['mcq','MCQ'],['multiple_select','Multiple select'],['true_false','True / False'],['short_answer','Short answer'],['descriptive','Descriptive'],['coding','Coding']];
const blankAssessment={ title:'',description:'',instructions:'',kind:'mcq',bankId:'',questionCount:1,
  questionIds:[],allowBackward:true,pointsMode:'difficulty',totalPoints:2,selectionMode:'fixed',easyCount:0,mediumCount:1,hardCount:0,
  marksEasy:1,marksMedium:2,marksHard:3,questionMarkOverrides:{},subject:'',topics:[],passingMarks:'',passingPercentage:'',
  randomizeQuestions:false,randomizeOptions:false,negativeMarkingEnabled:false,resultVisibility:'manual',
  resultVisibilityRules:{marks:true,percentage:true,passFail:true,questionMarks:true,correctAnswers:true,explanations:true,difficultyPerformance:true},
  durationMinutes:30,startAt:'',endAt:'',attemptLimit:1,eligibilityYear:'',assignment:emptyAssignment,category:'',difficulty:'medium' };
function dateValue(value) { if (!value) return ''; const time=new Date(value);return Number.isNaN(time.getTime())?'':new Date(time.getTime()-time.getTimezoneOffset()*60000).toISOString().slice(0,16); }
function dateIso(value) { return value ? new Date(value).toISOString() : null; }
function selectBankYear(value) { return value ? Number(value) : null; }
function tag(value) { return <span className={'assessment-tag is-'+value}>{value.replaceAll('_',' ')}</span>; }
function displayStatus(item) {
  if (item.status!=='published') return item.status;
  if (item.startAt && Date.parse(item.startAt)>Date.now()) return 'scheduled';
  if (item.endAt && Date.parse(item.endAt)<=Date.now()) return 'ended';
  return 'active';
}
function Field({ title,children,wide=false,help }) {
  return <label className={'assessment-field'+(wide?' is-wide':'')}><span>{title}</span>{children}{help&&<small>{help}</small>}</label>;
}
function Button({ children,onClick,disabled,secondary=false,type='button' }) {
  return <button type={type} disabled={disabled} className={secondary?'portal-secondary-button':'dash-action'} onClick={onClick}>{children}</button>;
}
export default function AdminAssessmentsPage() {
  const { session }=useAuth();
  const canManage=hasPermission(session,PERMISSIONS.MANAGE_ASSESSMENTS);
  const canRelease=hasPermission(session,PERMISSIONS.RELEASE_ASSESSMENTS);
  const [tab,setTab]=useState('assessments');
  const [filters,setFilters]=useState({search:'',kind:'',status:'',year:'',batch:''});
  const [banks,setBanks]=useState([]),[assessments,setAssessments]=useState([]);
  const [bank,setBank]=useState(blankBank),[activeBank,setActiveBank]=useState('');
  const [questionState,setQuestionState]=useState({bankId:'',items:[],approved:[],meta:{total:0,pages:1}}),[question,setQuestion]=useState(blankQuestion),[editQuestion,setEditQuestion]=useState('');
  const [questionFilters,setQuestionFilters]=useState({search:'',difficulty:'',reviewStatus:'',subject:'',topic:''}),[questionPage,setQuestionPage]=useState(1),[selectedReview,setSelectedReview]=useState([]);
  const [questionRefresh,setQuestionRefresh]=useState(0);
  const [questionHistory,setQuestionHistory]=useState(null);
  const [form,setForm]=useState(blankAssessment),[editAssessment,setEditAssessment]=useState('');
  const [assessmentPreview,setAssessmentPreview]=useState(null);
  const [expanded,setExpanded]=useState(''),[attempts,setAttempts]=useState([]);
  const [roster,setRoster]=useState(null);
  async function viewRoster(id){try{const data=await api('/api/assessments/admin/'+id+'/assigned-students');setRoster({id,items:data.items});}catch(cause){setError(cause.message);}}
  const [preview,setPreview]=useState(null),[file,setFile]=useState(null);
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [error,setError]=useState('');
  const update=(setter,key,value)=>setter(current=>({ ...current,[key]:value }));
  const activeBankData=useMemo(()=>banks.find(item=>item.id===activeBank),[banks,activeBank]);
  const questions=questionState.bankId===activeBank?questionState.items:NO_ITEMS;
  const approvedQuestions=questionState.bankId===activeBank?questionState.approved:NO_ITEMS;
  const questionMeta=questionState.bankId===activeBank?questionState.meta:{total:0,pages:1};
  const filteredAssessments=useMemo(()=>assessments.filter(a=>
    (!filters.search||a.title.toLowerCase().includes(filters.search.toLowerCase())) &&
    (!filters.kind||a.kind===filters.kind) && (!filters.status||displayStatus(a)===filters.status) &&
    (!filters.year||String(a.bankYear)===filters.year) &&
    (!filters.batch||(a.bankBatch||'').toLowerCase().includes(filters.batch.toLowerCase()))
  ),[assessments,filters]);
  const matchingQuestions=useMemo(()=>approvedQuestions.filter(q=>(form.kind==='mixed'||q.kind===form.kind)&&(!form.subject||q.subject.toLowerCase()===form.subject.toLowerCase())&&(!form.topics.length||form.topics.includes(q.topic))),[approvedQuestions,form.kind,form.subject,form.topics]);
  const chosenQuestions=useMemo(()=>form.questionIds.length ? form.questionIds.map(id=>matchingQuestions.find(q=>q.id===id)).filter(Boolean) : ['EASY','MEDIUM','HARD'].flatMap(level=>matchingQuestions.filter(q=>q.difficulty===level).slice(0,Number(form[{EASY:'easyCount',MEDIUM:'mediumCount',HARD:'hardCount'}[level]]||0))),[form,matchingQuestions]);
  const calculatedTotal=form.selectionMode==='randomized'?['EASY','MEDIUM','HARD'].reduce((sum,level)=>{
    const count=Number(form[{EASY:'easyCount',MEDIUM:'mediumCount',HARD:'hardCount'}[level]]||0),representative=(form.questionIds.length?matchingQuestions.filter(q=>form.questionIds.includes(q.id)):matchingQuestions).find(q=>q.difficulty===level);
    const per=form.pointsMode==='custom'?Number(representative?.points||0):form.pointsMode==='equal'?Number(form.totalPoints)/Math.max(1,Number(form.questionCount)):Number(({EASY:form.marksEasy,MEDIUM:form.marksMedium,HARD:form.marksHard})[level]);
    return sum+count*per;
  },0):chosenQuestions.reduce((sum,q)=>sum+Number(form.questionMarkOverrides?.[q.id]??(form.pointsMode==='custom'?q.points:form.pointsMode==='equal'?Number(form.totalPoints)/Math.max(1,Number(form.questionCount)):({EASY:form.marksEasy,MEDIUM:form.marksMedium,HARD:form.marksHard})[q.difficulty])),0);
  const exactDistribution=Number(form.easyCount||0)+Number(form.mediumCount||0)+Number(form.hardCount||0)===Number(form.questionCount);
  const totalPointsValue=['custom','difficulty'].includes(form.pointsMode)?Math.round(calculatedTotal*100)/100:Number(form.totalPoints);
  const load=useCallback(async()=> {
    try {
      const [b,a]=await Promise.all([api('/api/assessments/admin/banks'),api('/api/assessments/admin')]);
      setBanks(b.items);setAssessments(a.items);setError('');
    } catch(cause) { setError(cause.message); }
    finally { setLoading(false); }
  },[]);
  useEffect(()=>scheduleAfterEffect(load),[load]);
  useEffect(()=>{
    let active=true;
    if (!activeBank) return undefined;
    const query=new URLSearchParams({...Object.fromEntries(Object.entries(questionFilters).filter(([,value])=>value)),page:String(questionPage),pageSize:'25'});
    Promise.all([api('/api/assessments/admin/banks/'+activeBank+'/questions?'+query),api('/api/assessments/admin/banks/'+activeBank+'/approved-questions')]).then(([data,approved])=>{if(active){setQuestionState({bankId:activeBank,items:data.items,meta:{total:data.total,pages:data.pages},approved:approved.items});}}).catch(cause=>{if(active)setError(cause.message);});
    return ()=>{active=false;};
  },[activeBank,questionFilters,questionPage,questionRefresh]);
  async function perform(action,success) {
    setBusy(true);setMessage('');setError('');
    try { await action();setMessage(success);await load();window.dispatchEvent(new Event('aiclub:assessments-changed')); }
    catch(cause){if(cause.details?.issues)setPreview(cause.details);setError(cause.message+(cause.issues?.length?' '+cause.issues.slice(0,8).map(item=>'Row '+item.row+': '+item.error).join('; '):''));}
    finally{setBusy(false);}
  }
  async function saveBank(event) {
    event.preventDefault();
    await perform(async()=>{
      const result=await api('/api/assessments/admin/banks',{method:'POST',body:JSON.stringify({ ...bank,academicYear:selectBankYear(bank.academicYear) })});
      setBank(blankBank);setActiveBank(result.id);
    },'Question bank created.');
  }
  function resetQuestion() { setQuestion(blankQuestion);setEditQuestion(''); }
  async function saveQuestion(event) {
    event.preventDefault();
    await perform(async()=>{
      const path='/api/assessments/admin/banks/'+activeBank+'/questions'+(editQuestion?'/'+editQuestion:'');
      await api(path,{method:editQuestion?'PUT':'POST',body:JSON.stringify({ ...question,points:Number(question.points),correctOption:Number(question.correctOption??0),negativePoints:Number(question.negativePoints||0) })});
      resetQuestion();setQuestionPage(1);setQuestionRefresh(n=>n+1);
    },editQuestion?'Question updated.':'Question added.');
  }
  async function importFile(persist=false) {
    if (!file || !activeBank) return;
    const data=new FormData();data.set('file',file);
    await perform(async()=>{
      const result=await api('/api/assessments/admin/banks/'+activeBank+'/'+(persist?'import':'import-preview'),{ method:'POST',body:data });
      if(persist) {
        setPreview(null);setFile(null);
        setQuestionPage(1);setQuestionRefresh(n=>n+1);
      } else setPreview(result);
    },persist?'Excel questions imported.':'Excel preview validated. No questions imported yet.');
  }
  async function downloadTemplate() {
    setBusy(true);setError('');
    try {
      const response=await fetch('/api/assessments/admin/excel-template',{credentials:'include'});
      if(!response.ok) throw new Error('Template download failed.');
      const blob=await response.blob();
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.download='ai-club-assessment-template.xlsx';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(cause){setError(cause.message);}finally{setBusy(false);}
  }
  async function downloadCsvTemplate(){
    setBusy(true);setError('');try{const response=await fetch('/api/assessments/admin/banks/'+activeBank+'/csv-template',{credentials:'include'});if(!response.ok)throw new Error('CSV template download failed.');const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download='ai-club-question-template.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(cause){setError(cause.message);}finally{setBusy(false);}
  }
  async function reviewQuestion(id,decision){
    const reason=decision==='rejected'?window.prompt('Provide the rejection reason:'):'';if(decision==='rejected'&&!reason?.trim())return;
    await perform(()=>api('/api/assessments/admin/banks/'+activeBank+'/questions/'+id+'/review',{method:'POST',body:JSON.stringify({decision,reason:reason||''})}),'Question '+decision+'.');setQuestionRefresh(n=>n+1);
  }
  async function reviewSelected(decision){
    if(!selectedReview.length)return;const reason=decision==='rejected'?window.prompt('Provide the rejection reason for selected questions:'):'';if(decision==='rejected'&&!reason?.trim())return;
    await perform(()=>api('/api/assessments/admin/questions/review-bulk',{method:'POST',body:JSON.stringify({questionIds:selectedReview,decision,reason:reason||''})}),'Selected questions '+decision+'.');setSelectedReview([]);setQuestionRefresh(n=>n+1);
  }
  async function showQuestionHistory(id){try{setQuestionHistory(await api('/api/assessments/admin/banks/'+activeBank+'/questions/'+id+'/history'));}catch(cause){setError(cause.message);}}
  async function showBank(id) {
    setActiveBank(id);
    setForm(current=>({ ...current,bankId:id,questionIds:[] }));
    setPreview(null);setFile(null);resetQuestion();
    setTab('banks');
  }
  function editDraft(item) {
    setForm({ title:item.title,description:item.description,instructions:item.instructions,kind:item.kind,bankId:item.bankId,
      questionCount:item.questionCount,questionIds:item.questionIds,allowBackward:item.allowBackward,pointsMode:item.pointsMode,
      selectionMode:item.selectionMode||'fixed',easyCount:item.easyCount??0,mediumCount:item.mediumCount??item.questionCount,hardCount:item.hardCount??0,
      marksEasy:item.marksEasy??1,marksMedium:item.marksMedium??2,marksHard:item.marksHard??3,questionMarkOverrides:item.questionMarkOverrides||{},subject:item.subject||'',topics:item.topics||[],
      passingMarks:item.passingMarks??'',passingPercentage:item.passingPercentage??'',randomizeQuestions:Boolean(item.randomizeQuestions),randomizeOptions:Boolean(item.randomizeOptions),negativeMarkingEnabled:Boolean(item.negativeMarkingEnabled),
      resultVisibility:item.resultVisibility||'manual',resultVisibilityRules:item.resultVisibilityRules||blankAssessment.resultVisibilityRules,
      totalPoints:item.totalPoints,durationMinutes:item.durationMinutes,startAt:dateValue(item.startAt),endAt:dateValue(item.endAt),
      attemptLimit:item.attemptLimit,eligibilityYear:item.eligibilityYear||'',assignment:item.assignment||emptyAssignment,category:item.category||'',difficulty:item.difficulty||'medium' });
    setEditAssessment(item.id);setActiveBank(item.bankId);setTab('create');setMessage('');
  }
  async function duplicate(item) {await perform(async()=>{const result=await api('/api/assessments/admin/'+item.id+'/duplicate',{method:'POST'});const detail=await api('/api/assessments/admin/'+result.id);editDraft(detail.assessment);},'Assessment copied as a new draft.');}
  function startNew() {setForm(blankAssessment);setEditAssessment('');setActiveBank('');setTab('create');setMessage('');}
  async function saveAssessment(event) {
    event.preventDefault();
    await perform(async()=>{
      const body=assessmentPayload();
      const result=await api('/api/assessments/admin'+(editAssessment?'/'+editAssessment:''),{method:editAssessment?'PUT':'POST',body:JSON.stringify(body)});
      setEditAssessment(result.id);setTab('assessments');
    },'Assessment draft saved. Publish it when ready.');
  }
  function assessmentPayload(){return {...form,questionCount:Number(form.questionCount),totalPoints:totalPointsValue,easyCount:Number(form.easyCount),mediumCount:Number(form.mediumCount),hardCount:Number(form.hardCount),marksEasy:Number(form.marksEasy),marksMedium:Number(form.marksMedium),marksHard:Number(form.marksHard),passingMarks:form.passingMarks===''?null:Number(form.passingMarks),passingPercentage:form.passingPercentage===''?null:Number(form.passingPercentage),durationMinutes:Number(form.durationMinutes),attemptLimit:Number(form.attemptLimit),startAt:dateIso(form.startAt),endAt:dateIso(form.endAt),eligibilityYear:selectBankYear(form.eligibilityYear)};}
  async function previewAssessment(){setBusy(true);setError('');setAssessmentPreview(null);try{const result=await api('/api/assessments/admin/preview',{method:'POST',body:JSON.stringify(assessmentPayload())});setAssessmentPreview(result);}catch(cause){setError(cause.message);}finally{setBusy(false);}}
  async function operate(id,action) {
    const item=assessments.find(a=>a.id===id);
    if(action==='publish'&&item&&Number(item.easyCount||0)+Number(item.mediumCount||0)+Number(item.hardCount||0)!==Number(item.questionCount)){
      setError(`Cannot publish: Easy ${item.easyCount||0} + Medium ${item.mediumCount||0} + Hard ${item.hardCount||0} must equal ${item.questionCount} total questions.`);return;
    }
    const prompt={publish:'Publish this assessment to the chosen students? Its questions, marks and assigned roster will be locked.',
      unpublish:'Unpublish this assessment? It will disappear from student pages, in-progress attempts will be submitted, and previous results will be preserved.',
      delete:'Permanently delete this assessment? Assessments with attempts must be archived instead.',
      close:'Close this assessment and submit all remaining attempts?',
      'release-results':'Make results visible to students?',
      archive:'Archive this assessment?',cancel:'Cancel this assessment and submit any active attempts?',open:'Open this scheduled assessment now?'}[action];
    if (!window.confirm(prompt)) return;
    await perform(()=>api('/api/assessments/admin/'+id+(action==='delete'?'':'/'+action),{method:action==='delete'?'DELETE':'POST'}),action==='release-results'?'Results are now published.':'Assessment updated.');
    if(expanded===id) await openAttempts(id);
  }
  async function openAttempts(id) {
    setExpanded(current=>current===id?'':id);
    try {const data=await api('/api/assessments/admin/'+id+'/attempts');setAttempts(data.items);}catch(cause){setError(cause.message);}
  }
  return <DashboardShell section="Assessments">
    <PageHead eyebrow="ASSESSMENT MANAGEMENT" title="Assessments." text="Create question banks, publish tests, and control when results are released." action={canManage&&<Button onClick={startNew}><Plus size={16}/>New assessment</Button>}/>
    <div className="assessment-tabs" role="tablist" aria-label="Assessment sections">
      {[['assessments','All assessments'],['banks','Question banks'],['create',editAssessment?'Edit draft':'Create assessment']].filter(([,],index)=>canManage||index===0).map(([key,label])=>
        <button type="button" role="tab" aria-selected={tab===key} key={key} onClick={()=>setTab(key)}>{label}</button>)}
    </div>
    {message&&<div className="portal-banner is-success" role="status">{message}</div>}
    {error&&<StateMessage tone="error">{error}</StateMessage>}
    {loading&&<StateMessage>Loading assessment workspace...</StateMessage>}
    {!loading&&tab==='assessments'&&<div className="assessment-stack">
      <div className="dash-card assessment-filters"><label className="assessment-field"><span>Search</span><input value={filters.search} placeholder="Assessment title" onChange={e=>update(setFilters,'search',e.target.value)}/></label>
        <label className="assessment-field"><span>Type</span><select value={filters.kind} onChange={e=>update(setFilters,'kind',e.target.value)}><option value="">All types</option>{[...types,['mixed','Mixed']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        <label className="assessment-field"><span>Status</span><select value={filters.status} onChange={e=>update(setFilters,'status',e.target.value)}><option value="">All statuses</option>{['draft','published','scheduled','active','ended','unpublished','closed','archived'].map(s=><option key={s} value={s}>{s}</option>)}</select></label>
        <label className="assessment-field"><span>Year</span><select value={filters.year} onChange={e=>update(setFilters,'year',e.target.value)}><option value="">All years</option>{[1,2,3,4,5,6].map(y=><option key={y} value={y}>Year {y}</option>)}</select></label>
        <label className="assessment-field"><span>Batch</span><input value={filters.batch} placeholder="Batch" onChange={e=>update(setFilters,'batch',e.target.value)}/></label>
      </div>
      {!assessments.length&&<StateMessage>No assessments yet. Create a question bank first, then prepare an assessment.</StateMessage>}
      {assessments.length>0&&!filteredAssessments.length&&<StateMessage>No assessments match these filters.</StateMessage>}
      {filteredAssessments.map(a=><article className="dash-card assessment-list-card" key={a.id}>
        <div className="assessment-list-card__top"><div><div className="assessment-kicker">{a.kind.toUpperCase()} · {a.bankTitle||'Question bank unavailable'}</div>
          <h2>{a.title}</h2><p>{a.description||'No description provided.'}</p></div>{tag(displayStatus(a))}</div>
        <div className="assessment-facts"><span><strong>{a.questionCount}</strong> questions</span><span><strong>{a.totalPoints}</strong> points</span><span><strong>{a.durationMinutes}</strong> min</span><span><strong>{a.attemptCount}</strong> attempts</span><span><strong>{a.assignedCount}</strong> assigned</span><span><strong>{a.completedCount}</strong> completed</span><span><strong>{a.assignedCount-a.completedCount}</strong> pending</span></div>
        <div className="assessment-actions">
          {canManage&&a.status==='draft'&&<><Button secondary onClick={()=>editDraft(a)}>Edit draft</Button><Button disabled={busy} onClick={()=>operate(a.id,'publish')}><ShieldCheck size={15}/>Publish Assessment</Button></>}
          {canManage&&a.status==='unpublished'&&<Button disabled={busy} onClick={()=>operate(a.id,'publish')}><ShieldCheck size={15}/>Republish Assessment</Button>}
          {canManage&&a.status==='published'&&<>{displayStatus(a)==='scheduled'&&<Button disabled={busy} onClick={()=>operate(a.id,'open')}>Open now</Button>}<Button disabled={busy} secondary onClick={()=>operate(a.id,'close')}>Close assessment</Button><Button disabled={busy} secondary onClick={()=>operate(a.id,'cancel')}>Cancel assessment</Button><Button disabled={busy} secondary onClick={()=>operate(a.id,'unpublish')}>Unpublish Assessment</Button></>}
          {canManage&&<Button secondary onClick={()=>duplicate(a)}>Duplicate</Button>}
          {canManage&&a.status!=='published'&&!a.attemptCount&&<Button secondary disabled={busy} onClick={()=>operate(a.id,'delete')}>Delete</Button>}
          <Button secondary onClick={()=>roster?.id===a.id?setRoster(null):viewRoster(a.id)}>View assigned students</Button>
          {canRelease&&a.status==='closed'&&!a.resultsPublishedAt&&<Button disabled={busy} onClick={()=>operate(a.id,'release-results')}>Publish results</Button>}
          {a.resultsPublishedAt&&tag('results_published')}
          {canManage&&['draft','closed','cancelled'].includes(a.status)&&<Button disabled={busy} secondary onClick={()=>operate(a.id,'archive')}>Archive</Button>}
          <Link className="portal-secondary-button" to={'/admin/assessment-review?assessment='+a.id}>Review dashboard</Link>
          <Button secondary onClick={()=>openAttempts(a.id)}> {expanded===a.id?'Hide':'View'} submissions <ArrowRight size={15}/></Button>
        </div>
        {roster?.id===a.id&&<section className="assessment-attempts"><h3>Assigned students</h3><div className="assessment-table-wrap"><table className="dash-table"><thead><tr><th>Name / register</th><th>Department / year</th><th>Progress</th></tr></thead><tbody>{roster.items.map(s=><tr key={s.id}><td>{s.name}<small>{s.member_id}</small></td><td>{s.department||'-'} / {s.academic_year||'-'}</td><td>{tag(s.completion)}</td></tr>)}</tbody></table></div>{!roster.items.length&&<p>No students assigned.</p>}</section>}
        {expanded===a.id&&<section className="assessment-attempts"><h3>Student submissions</h3>
          {!attempts.length?<p>No attempts recorded.</p>:<div className="assessment-table-wrap"><table className="dash-table"><thead><tr><th>Member</th><th>Attempt</th><th>Status</th><th>Score</th><th>Review</th></tr></thead><tbody>
            {attempts.map(item=><tr key={item.id}><td>{item.studentName}<small>{item.memberId}</small></td><td>{item.attemptNumber}</td><td>{tag(item.status)}</td><td>{item.score??'Pending'}</td><td><Link className="portal-secondary-button" to={'/admin/assessment-review/attempt/'+item.id}>Details</Link></td></tr>)}
          </tbody></table></div>}
        </section>}
      </article>)}
    </div>}
    {!loading&&tab==='banks'&&<div className="assessment-grid">
      <section className="dash-card assessment-panel">
        <h2>Question banks</h2><p>Organize questions by academic year and student batch.</p>
        <div className="assessment-bank-list">{banks.map(item=><button key={item.id} type="button" className={item.id===activeBank?'active':''} onClick={()=>showBank(item.id)}>
          <BookOpen size={17}/><span><strong>{item.title}</strong><small>{item.academicYear?'Year '+item.academicYear:'All years'}{item.batch?' · '+item.batch:''} · {item.questionCount} questions</small></span><ArrowRight size={15}/></button>)}</div>
        {canManage&&<form onSubmit={saveBank} className="assessment-form">
          <h3>Create a question bank</h3><Field title="Bank name"><input required maxLength={120} value={bank.title} onChange={e=>update(setBank,'title',e.target.value)} placeholder="AI Fundamentals — 2026"/></Field>
          <Field title="Academic year"><select value={bank.academicYear} onChange={e=>update(setBank,'academicYear',e.target.value)}><option value="">All years</option>{[1,2,3,4,5,6].map(y=><option key={y} value={y}>Year {y}</option>)}</select></Field>
          <Field title="Student batch"><input value={bank.batch} maxLength={60} onChange={e=>update(setBank,'batch',e.target.value)} placeholder="2025–2029"/></Field>
          <Field title="Description"><textarea rows={2} value={bank.description} onChange={e=>update(setBank,'description',e.target.value)}/></Field>
          <Button type="submit" disabled={busy}><Plus size={16}/>Create bank</Button>
        </form>}
      </section>
      <section className="dash-card assessment-panel">
        {!activeBankData?<div className="assessment-placeholder"><BookOpen size={32}/><h2>Choose a question bank</h2><p>Select a bank to manage its MCQ and coding questions, or create a new bank.</p></div>:<>
          <div className="assessment-section-top"><div><span className="assessment-kicker">QUESTION LIBRARY</span><h2>{activeBankData.title}</h2><p>{questionMeta.total} questions · {approvedQuestions.length} approved · {activeBankData.batch||'No batch assigned'}</p></div></div>
          {canManage&&<div className="assessment-import">
            <div className="assessment-inline-head"><FileSpreadsheet size={19}/><strong>Import questions from Excel or CSV</strong></div>
            <p>Preview validation before importing. New rows enter Pending Review and cannot be used until approved.</p>
            <div className="assessment-actions"><Button secondary onClick={downloadTemplate} disabled={busy}>Download .xlsx template</Button><Button secondary onClick={downloadCsvTemplate} disabled={busy}>Download .csv template</Button>
              <label className="assessment-file">Choose .xlsx or .csv<input aria-label="Select question upload file" type="file" accept=".xlsx,.csv" onChange={e=>{setFile(e.target.files?.[0]||null);setPreview(null);}}/></label></div>
            {file&&<p className="assessment-file-name">{file.name}</p>}
            {file&&<div className="assessment-actions"><Button disabled={busy} onClick={()=>importFile(false)}><UploadCloud size={16}/>Validate & preview</Button>
              {preview&&preview.invalid===0&&preview.valid>0&&<Button disabled={busy} onClick={()=>importFile(true)}><CheckCircle2 size={16}/>Import {preview.valid} questions</Button>}</div>}
            {preview&&<div className="assessment-preview"><strong>{preview.total} rows · {preview.valid} valid · {preview.invalid} invalid · {preview.duplicates} duplicates</strong><p>Easy {preview.difficultyCounts?.EASY||0} · Medium {preview.difficultyCounts?.MEDIUM||0} · Hard {preview.difficultyCounts?.HARD||0}</p>{preview.issues?.length>0&&<ul>{preview.issues.map((item,index)=><li key={index}>Row {item.row}: {item.error}</li>)}</ul>}<ul>{(preview.items||[]).slice(0,4).map((item,index)=><li key={index}>{item.prompt} · {item.difficulty} · {item.points} marks · Correct answer {item.correctOption!=null?String.fromCharCode(65+item.correctOption):(item.correctOptions||[]).map(i=>String.fromCharCode(65+i)).join(',')||item.modelAnswer}</li>)}</ul></div>}
          </div>}
          {canManage&&<form className="assessment-form" onSubmit={saveQuestion}>
            <div className="assessment-section-top"><h3>{editQuestion?'Edit question':'Add a question'}</h3>{editQuestion&&<Button secondary onClick={resetQuestion}>Cancel edit</Button>}</div>
            <Field title="Question type"><select value={question.kind} onChange={e=>setQuestion(q=>({...q,kind:e.target.value,options:['','','',''],correctOption:0,correctOptions:[],modelAnswer:'',negativePoints:0}))}>{types.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></Field>
            <Field title="Difficulty"><select required value={question.difficulty} onChange={e=>update(setQuestion,'difficulty',e.target.value)}><option value="">Choose difficulty</option><option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option></select></Field>
            <Field title="Question"><textarea required maxLength={10000} rows={3} value={question.prompt} onChange={e=>update(setQuestion,'prompt',e.target.value)}/></Field>
            {['mcq','multiple_select'].includes(question.kind)&&<><div className="assessment-form-grid">{question.options.map((option,index)=><Field key={index} title={'Option '+String.fromCharCode(65+index)}><input required maxLength={1000} value={option} onChange={e=>setQuestion(old=>({...old,options:old.options.map((v,i)=>i===index?e.target.value:v)}))}/></Field>)}</div>
              {question.kind==='mcq'&&<Field title="Correct answer"><select value={question.correctOption} onChange={e=>update(setQuestion,'correctOption',Number(e.target.value))}>{['A','B','C','D'].map((letter,index)=><option value={index} key={letter}>Option {letter}</option>)}</select></Field>}{question.kind==='multiple_select'&&<div className="assessment-pick-list">{['A','B','C','D'].map((letter,index)=><label key={letter}><input type="checkbox" checked={question.correctOptions.includes(index)} onChange={e=>update(setQuestion,'correctOptions',e.target.checked?[...question.correctOptions,index]:question.correctOptions.filter(i=>i!==index))}/><span>Correct option {letter}</span></label>)}</div>}</>}
            {question.kind==='true_false'&&<Field title="Correct answer"><select value={question.correctOption} onChange={e=>update(setQuestion,'correctOption',Number(e.target.value))}><option value={0}>True</option><option value={1}>False</option></select></Field>}
            {['short_answer','descriptive','coding'].includes(question.kind)&&<Field title={question.kind==='short_answer'?'Expected answer (exact normalized match)':'Reference answer (optional)'}><textarea required={question.kind==='short_answer'} rows={3} value={question.modelAnswer} onChange={e=>update(setQuestion,'modelAnswer',e.target.value)}/></Field>}
            {!['coding','descriptive'].includes(question.kind)&&<Field title="Negative marks for incorrect answer (optional)"><input type="number" min="0" max={question.points} step="0.01" value={question.negativePoints} onChange={e=>update(setQuestion,'negativePoints',e.target.value)}/></Field>}
            {question.kind==='coding'&&<><Field title="Programming language"><input value={question.language} maxLength={60} onChange={e=>update(setQuestion,'language',e.target.value)} placeholder="Python, JavaScript, any"/></Field>
              <Field title="HackerRank link (optional)"><input type="url" value={question.externalUrl} onChange={e=>update(setQuestion,'externalUrl',e.target.value)} placeholder="https://www.hackerrank.com/..."/></Field></>}
            <Field title="Subject"><input maxLength={120} value={question.subject} onChange={e=>update(setQuestion,'subject',e.target.value)} placeholder="Artificial Intelligence"/></Field>
            <Field title="Topic"><input maxLength={120} value={question.topic} onChange={e=>update(setQuestion,'topic',e.target.value)} placeholder="Search algorithms"/></Field>
            <Field title="Answer explanation" wide><textarea rows={3} maxLength={10000} value={question.explanation} onChange={e=>update(setQuestion,'explanation',e.target.value)}/></Field>
            <Field title="Points"><input required type="number" step="0.01" min="0.01" max="10000" value={question.points} onChange={e=>update(setQuestion,'points',e.target.value)}/></Field>
            <Button type="submit" disabled={busy}>{editQuestion?'Save question (returns to review)':'Add question for review'}</Button>
          </form>}
          <div className="assessment-question-list"><h3>Questions in this bank</h3>
            <div className="assessment-form-grid"><Field title="Search"><input value={questionFilters.search} onChange={e=>{setQuestionPage(1);setQuestionFilters(v=>({...v,search:e.target.value}));}} placeholder="Question, subject, or topic"/></Field><Field title="Review status"><select value={questionFilters.reviewStatus} onChange={e=>{setQuestionPage(1);setQuestionFilters(v=>({...v,reviewStatus:e.target.value}));}}><option value="">All statuses</option>{[['pending','Pending review'],['approved','Approved'],['rejected','Rejected'],['archived','Archived']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></Field><Field title="Difficulty"><select value={questionFilters.difficulty} onChange={e=>{setQuestionPage(1);setQuestionFilters(v=>({...v,difficulty:e.target.value}));}}><option value="">All levels</option>{['EASY','MEDIUM','HARD'].map(level=><option key={level}>{level}</option>)}</select></Field><Field title="Subject"><input value={questionFilters.subject} onChange={e=>{setQuestionPage(1);setQuestionFilters(v=>({...v,subject:e.target.value}));}}/></Field><Field title="Topic"><input value={questionFilters.topic} onChange={e=>{setQuestionPage(1);setQuestionFilters(v=>({...v,topic:e.target.value}));}}/></Field></div>
            {canManage&&<div className="assessment-actions"><Button secondary disabled={!selectedReview.length||busy} onClick={()=>reviewSelected('approved')}>Approve selected ({selectedReview.length})</Button><Button secondary disabled={!selectedReview.length||busy} onClick={()=>reviewSelected('rejected')}>Reject selected</Button><span>{questionMeta.total} questions · page {questionPage} / {questionMeta.pages}</span></div>}
            {questions.map((q,index)=><div className="assessment-question-item" key={q.id}>{q.reviewStatus==='pending'&&canManage&&<input aria-label={'Select '+q.prompt} type="checkbox" checked={selectedReview.includes(q.id)} onChange={e=>setSelectedReview(ids=>e.target.checked?[...ids,q.id]:ids.filter(id=>id!==q.id))}/>}<span>{(questionPage-1)*25+index+1}</span><div><strong>{q.prompt}</strong><small>{q.kind.toUpperCase()} · {q.difficulty} · {q.subject||'No subject'}{q.topic?' / '+q.topic:''} · {q.points} marks · {q.reviewStatus.replaceAll('_',' ')}</small>{q.reviewReason&&<small>Review note: {q.reviewReason}</small>}</div>{canManage&&<div className="assessment-actions"><Button secondary onClick={()=>{setQuestion({...q});setEditQuestion(q.id);}}>Edit</Button>{q.reviewStatus==='pending'&&<><Button secondary disabled={busy} onClick={()=>reviewQuestion(q.id,'approved')}>Approve</Button><Button secondary disabled={busy} onClick={()=>reviewQuestion(q.id,'rejected')}>Reject</Button></>}{q.reviewStatus==='archived'?<Button secondary disabled={busy} onClick={()=>perform(()=>api('/api/assessments/admin/banks/'+activeBank+'/questions/'+q.id+'/restore',{method:'POST'}),'Question restored to pending review.')}>Restore</Button>:<Button secondary disabled={busy} onClick={()=>{if(window.confirm('Archive this bank question? Historical attempts will retain their snapshots.'))perform(async()=>{await api('/api/assessments/admin/banks/'+activeBank+'/questions/'+q.id,{method:'DELETE'});setQuestionRefresh(n=>n+1);},'Question archived.');}}>Archive</Button>}<Button secondary onClick={()=>showQuestionHistory(q.id)}>History</Button></div>}</div>)}
            {!questions.length&&<p>No questions match this search.</p>}
            {questionMeta.pages>1&&<div className="assessment-actions"><Button secondary disabled={questionPage<=1} onClick={()=>setQuestionPage(p=>p-1)}>Previous</Button><span>Page {questionPage} of {questionMeta.pages}</span><Button secondary disabled={questionPage>=questionMeta.pages} onClick={()=>setQuestionPage(p=>p+1)}>Next</Button></div>}
            {questionHistory&&<section className="assessment-history"><div className="assessment-section-top"><h4>Question audit history</h4><Button secondary onClick={()=>setQuestionHistory(null)}>Close</Button></div>{questionHistory.history.map((entry,index)=><p key={index}><strong>{entry.action}</strong> · {entry.actor||'System'} · {entry.created_at} · {entry.from_status||'new'} → {entry.to_status}{entry.reason?' · '+entry.reason:''}</p>)}</section>}
          </div>
        </>}
      </section>
    </div>}
    {!loading&&tab==='create'&&canManage&&<form onSubmit={saveAssessment} className="dash-card assessment-panel assessment-create">
      <div className="assessment-section-top"><div><span className="assessment-kicker">ASSESSMENT BUILDER</span><h2>{editAssessment?'Edit assessment draft':'Create a new assessment'}</h2><p>Five core settings, schedules and eligibility, with server-side validation.</p></div><Button secondary onClick={()=>setTab('assessments')}><ChevronLeft size={15}/>Back</Button></div>
      <div className="assessment-form-grid">
        <Field title="Title"><input required maxLength={160} value={form.title} onChange={e=>update(setForm,'title',e.target.value)} placeholder="AI Fundamentals Assessment"/></Field>
        <Field title="Assessment type"><select value={form.kind} onChange={e=>setForm(f=>({...f,kind:e.target.value,questionIds:[]}))}>{[...types,['mixed','Mixed question types']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></Field>
        <Field title="Category"><input value={form.category} maxLength={100} onChange={e=>update(setForm,'category',e.target.value)}/></Field>
        <Field title="Difficulty"><select value={form.difficulty} onChange={e=>update(setForm,'difficulty',e.target.value)}><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></Field>
        <Field title="Description"><textarea value={form.description} rows={2} onChange={e=>update(setForm,'description',e.target.value)}/></Field>
        <Field title="Instructions"><textarea value={form.instructions} rows={2} onChange={e=>update(setForm,'instructions',e.target.value)} placeholder="Read every question carefully..."/></Field>
      </div>
      <h3>Question selection and scoring</h3>
      <div className="assessment-form-grid">
        <Field title="Question bank"><select required value={form.bankId} onChange={e=>{setActiveBank(e.target.value);setForm(f=>({...f,bankId:e.target.value,questionIds:[]}));}}><option value="">Choose a question bank</option>{banks.map(b=><option key={b.id} value={b.id}>{b.title} ({b.questionCount} stored questions)</option>)}</select></Field>
        <Field title="Assessment type"><select value={form.kind} onChange={e=>setForm(f=>({...f,kind:e.target.value,questionIds:[]}))}>{[...types,['mixed','Mixed question types']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></Field>
        <Field title="Question selection mode"><select value={form.selectionMode} onChange={e=>setForm(f=>({...f,selectionMode:e.target.value,questionIds:[]}))}><option value="fixed">Fixed question set</option><option value="randomized">Randomized per student</option></select></Field>
        <Field title="Total questions"><input required type="number" min="1" max="200" value={form.questionCount} onChange={e=>update(setForm,'questionCount',e.target.value)}/></Field>
        <Field title="Easy questions"><input required type="number" min="0" max="200" value={form.easyCount} onChange={e=>update(setForm,'easyCount',e.target.value)}/></Field>
        <Field title="Medium questions"><input required type="number" min="0" max="200" value={form.mediumCount} onChange={e=>update(setForm,'mediumCount',e.target.value)}/></Field>
        <Field title="Hard questions"><input required type="number" min="0" max="200" value={form.hardCount} onChange={e=>update(setForm,'hardCount',e.target.value)}/></Field>
        <Field title="Subject filter"><input value={form.subject} maxLength="120" onChange={e=>update(setForm,'subject',e.target.value)} placeholder="Any approved subject"/></Field>
        <Field title="Topic filters"><input value={form.topics.join(', ')} maxLength="1000" onChange={e=>update(setForm,'topics',[...new Set(e.target.value.split(',').map(v=>v.trim()).filter(Boolean))])} placeholder="Comma-separated topic names"/></Field>
        <Field title="Marks per Easy question"><input type="number" min="0.01" step="0.01" value={form.marksEasy} onChange={e=>update(setForm,'marksEasy',e.target.value)}/></Field>
        <Field title="Marks per Medium question"><input type="number" min="0.01" step="0.01" value={form.marksMedium} onChange={e=>update(setForm,'marksMedium',e.target.value)}/></Field>
        <Field title="Marks per Hard question"><input type="number" min="0.01" step="0.01" value={form.marksHard} onChange={e=>update(setForm,'marksHard',e.target.value)}/></Field>
        <Field title="Mark calculation"><select value={form.pointsMode} onChange={e=>update(setForm,'pointsMode',e.target.value)}><option value="difficulty">Difficulty marks</option><option value="equal">Equal marks across questions</option><option value="custom">Question-bank marks</option></select></Field>
        <Field title="Total marks" help={form.pointsMode==='equal'?'Marks are divided evenly across all questions.':'Calculated from the configured difficulty marks or question marks.'}><input required type="number" step="0.01" min="0.01" value={totalPointsValue} readOnly={form.pointsMode!=='equal'} onChange={e=>update(setForm,'totalPoints',e.target.value)}/></Field>
        <Field title="Passing marks (optional)"><input type="number" min="0" step="0.01" max={totalPointsValue} value={form.passingMarks} onChange={e=>setForm(f=>({...f,passingMarks:e.target.value,passingPercentage:''}))}/></Field>
        <Field title="Passing percentage (optional)"><input type="number" min="0" max="100" step="0.01" value={form.passingPercentage} onChange={e=>setForm(f=>({...f,passingPercentage:e.target.value,passingMarks:''}))}/></Field>
        <div className="assessment-calculation"><span>Distribution check</span><strong>{form.easyCount} + {form.mediumCount} + {form.hardCount} = {Number(form.easyCount||0)+Number(form.mediumCount||0)+Number(form.hardCount||0)} / {form.questionCount}</strong><span>Approved pool</span><strong>{matchingQuestions.length} questions · Easy {matchingQuestions.filter(q=>q.difficulty==='EASY').length} · Medium {matchingQuestions.filter(q=>q.difficulty==='MEDIUM').length} · Hard {matchingQuestions.filter(q=>q.difficulty==='HARD').length}</strong><span>Fixed selection</span><strong>{chosenQuestions.length} questions · {Math.round(calculatedTotal*100)/100} marks</strong></div>
      </div>
      {!exactDistribution&&<div role="alert" className="portal-banner is-error">Publishing is blocked: Easy + Medium + Hard must equal the total question count.</div>}
      <div className="assessment-pick-list"><label><input type="checkbox" checked={form.allowBackward} onChange={e=>update(setForm,'allowBackward',e.target.checked)}/><span>Allow backward question navigation</span></label><label><input type="checkbox" checked={form.randomizeQuestions} onChange={e=>update(setForm,'randomizeQuestions',e.target.checked)}/><span>Randomize question order</span></label><label><input type="checkbox" checked={form.randomizeOptions} onChange={e=>update(setForm,'randomizeOptions',e.target.checked)}/><span>Randomize answer option order</span></label><label><input type="checkbox" checked={form.negativeMarkingEnabled} onChange={e=>update(setForm,'negativeMarkingEnabled',e.target.checked)}/><span>Enable question-bank negative marks (disabled by default)</span></label></div>
      {form.bankId&&<section className="assessment-picker"><h3>{form.selectionMode==='randomized'?'Approved randomized question pool':'Select fixed questions'}</h3><p>{form.selectionMode==='randomized'?'Each student will receive an exact per-difficulty selection from this frozen pool. Candidates within each difficulty must preserve the same marks.':'Choose exactly the requested number from each difficulty. Leave the selection empty to take the first approved questions by difficulty.'}</p>
        <div className="assessment-actions"><Button secondary disabled={!matchingQuestions.length||form.questionIds.length===matchingQuestions.length} onClick={()=>setForm(current=>({...current,questionIds:matchingQuestions.map(q=>q.id)}))}>Select all approved ({matchingQuestions.length})</Button><Button secondary disabled={!form.questionIds.length} onClick={()=>setForm(current=>({...current,questionIds:[]}))}>Clear selection</Button><span>{form.questionIds.length||'Automatic selection'} {form.selectionMode==='randomized'?'pool questions':'selected questions'}</span></div>
        <div className="assessment-pick-list">{matchingQuestions.map((q,index)=><label key={q.id}><input type="checkbox" checked={form.questionIds.includes(q.id)} onChange={e=>setForm(f=>({...f,questionIds:e.target.checked?[...f.questionIds,q.id]:f.questionIds.filter(id=>id!==q.id)}))}/><span>{index+1}. [{q.difficulty}] {q.prompt}<small>{q.subject||'No subject'}{q.topic?' · '+q.topic:''} · {q.points} bank marks</small></span><small>{form.questionMarkOverrides[q.id]??(form.pointsMode==='difficulty'?({EASY:form.marksEasy,MEDIUM:form.marksMedium,HARD:form.marksHard})[q.difficulty]:q.points)} marks</small></label>)}</div>
        {form.questionIds.length>0&&form.selectionMode==='fixed'&&<div className="assessment-form-grid">{chosenQuestions.map(q=><Field key={q.id} title={'Override marks · '+q.prompt.slice(0,50)}><input type="number" min="0.01" step="0.01" value={form.questionMarkOverrides[q.id]??''} placeholder="Use configured marks" onChange={e=>setForm(f=>{const next={...f.questionMarkOverrides};if(e.target.value==='')delete next[q.id];else next[q.id]=Number(e.target.value);return {...f,questionMarkOverrides:next};})}/></Field>)}</div>}
      </section>}
      {form.bankId&&<section className="assessment-picker"><div className="assessment-section-top"><div><h3>Review generated question set</h3><p>Preview the exact fixed set or a sample from the randomized pool, including answer keys and scoring.</p></div><Button secondary disabled={busy||!exactDistribution} onClick={previewAssessment}>Generate preview</Button></div>{assessmentPreview&&<><div className="assessment-calculation"><span>Total questions</span><strong>{assessmentPreview.totalQuestions}</strong><span>Total marks</span><strong>{assessmentPreview.totalMarks}</strong><span>Easy / Medium / Hard</span><strong>{assessmentPreview.distribution.EASY} / {assessmentPreview.distribution.MEDIUM} / {assessmentPreview.distribution.HARD}</strong></div>{assessmentPreview.items.map((q,index)=><article className="assessment-review-question" key={q.id}><span className="assessment-kicker">{index+1}. {q.difficulty} · {q.kind} · {q.points} marks · {q.sourceQuestionId}</span><h4>{q.prompt}</h4><ul>{q.options.map((option,i)=><li key={q.optionIds[i]}>{String.fromCharCode(65+i)}. {option}{q.correctOptions?.includes(i)||q.correctOption===i?' ✓':''}</li>)}</ul><p>Correct answer: {q.kind==='multiple_select'?q.correctOptions.map(i=>q.options[i]).join(', '):q.options[q.correctOption]||q.modelAnswer||'Manual review'}{q.explanation&&<> · {q.explanation}</>}</p></article>)}</>}</section>}
      <div className="assessment-form-grid"><Field title="Result visibility"><select value={form.resultVisibility} onChange={e=>update(setForm,'resultVisibility',e.target.value)}><option value="immediate">Immediately after grading</option><option value="after_closure">After assessment closure</option><option value="manual">After manual publication</option><option value="hidden">Hidden until further notice</option></select></Field>
        {Object.entries({marks:'Total marks',percentage:'Percentage',passFail:'Pass / fail',questionMarks:'Question marks',correctAnswers:'Correct answers',explanations:'Answer explanations',difficultyPerformance:'Difficulty performance'}).map(([key,label])=><label className="assessment-field" key={key}><span><input type="checkbox" checked={form.resultVisibilityRules[key]!==false} onChange={e=>setForm(f=>({...f,resultVisibilityRules:{...f.resultVisibilityRules,[key]:e.target.checked}}))}/> {label} visible to students</span></label>)}</div>
      <h3>Timing and eligibility</h3>
      <div className="assessment-form-grid">
        <Field title="Duration (minutes)"><input required type="number" min="1" max="360" value={form.durationMinutes} onChange={e=>update(setForm,'durationMinutes',e.target.value)}/></Field>
        <Field title="Attempt limit"><input required type="number" min="1" max="10" value={form.attemptLimit} onChange={e=>update(setForm,'attemptLimit',e.target.value)}/></Field>
        <Field title="Opens at (optional)"><input type="datetime-local" value={form.startAt} onChange={e=>update(setForm,'startAt',e.target.value)}/></Field>
        <Field title="Closes at (optional)"><input type="datetime-local" value={form.endAt} onChange={e=>update(setForm,'endAt',e.target.value)}/></Field>
        {form.assignment?.mode==='legacy'&&<Field title="Eligible academic year"><select value={form.eligibilityYear} onChange={e=>update(setForm,'eligibilityYear',e.target.value)}><option value="">All academic years</option>{[1,2,3,4,5,6].map(y=><option key={y} value={y}>Year {y}</option>)}</select></Field>}
      </div>
      <AssessmentStudentSelector value={form.assignment} onChange={value=>update(setForm,'assignment',value)}/>
      <div className="assessment-actions assessment-submit"><Button secondary onClick={()=>setTab('assessments')}>Cancel</Button><Button type="submit" disabled={busy}><ClipboardList size={16}/>{busy?'Saving...':'Save draft'}</Button></div>
    </form>}
  </DashboardShell>;
}
