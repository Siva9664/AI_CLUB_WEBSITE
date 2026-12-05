import {useCallback,useEffect,useRef,useState} from 'react';
import {Link,useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {ArrowLeft,ArrowRight,BarChart3,Download,RefreshCw} from 'lucide-react';
import DashboardShell from '../components/DashboardShell';
import {useAuth} from '../context/useAuth';
import {hasPermission,PERMISSIONS} from '../../../shared/permissions';
import {api} from '../lib/api';
import { scheduleAfterEffect } from '../lib/scheduleAfterEffect';
import {PageHead,StateMessage} from './StudentDashboardPage';
import {prettyDate} from '../lib/student-assessments';
import './Analytics.css';

const base='/api/analytics',path='/admin/analytics';
import {analyticsAllowed} from '../lib/analytics-access';
const number=v=>v==null?'—':Number(v).toLocaleString(undefined,{maximumFractionDigits:2});
const percent=v=>v==null?'—':number(v)+'%';
const blank={department:'',year:'',batch:'',category:'',from:'',to:'',search:''};
const paramsFor=f=>new URLSearchParams(Object.entries(f).filter(([,v])=>v)).toString();
const urlFor=(route,q)=>route+(q?'?'+q:'');
const prettyAction=v=>v.replaceAll('.',' · ').replaceAll('_',' ');
function Stat({title,value}){return <div className="student-assessment-stat"><span>{title}</span><strong>{value}</strong></div>;}
function Field({label,children}){return <label className="assessment-field"><span>{label}</span>{children}</label>;}
function useAnalytics(route,refresh=false){
 const [snapshot,setSnapshot]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const data=snapshot?.route===route?snapshot.data:null;
 const seq=useRef(0);
 const load=useCallback(async(effectIsActive)=>{const isActive=typeof effectIsActive==='function'?effectIsActive:()=>true;const n=++seq.current;setLoading(true);try{const result=await api(route);if(isActive()&&n===seq.current){setSnapshot({route,data:result});setError('');}}catch(e){if(isActive()&&n===seq.current)setError(e.message);}finally{if(isActive()&&n===seq.current)setLoading(false);}},[route]);
 useEffect(()=>{let active=true;const refreshData=()=>load(()=>active);const cancelInitial=scheduleAfterEffect(refreshData);if(!refresh)return()=>{active=false;cancelInitial();};const t=setInterval(refreshData,30000);const focus=()=>refreshData();window.addEventListener('focus',focus);return()=>{active=false;cancelInitial();clearInterval(t);window.removeEventListener('focus',focus);};},[load,refresh]);
 return {data,error,loading:loading||snapshot?.route!==route,load};
}
function Summary({s}){return <div className="analytics-stats">
 {[
 ['Total registered students',s.registeredStudents],['Active students',s.activeStudents],['Total assessments created',s.totalAssessments],['Total assessment assignments',s.assigned],['Completed assignments',s.completed],['Pending assignments',s.pending],['Assessments awaiting evaluation',s.assessmentsAwaitingEvaluation],['Published results',s.publishedResults],['Average student marks',number(s.averageMarks)],['Overall completion',percent(s.completionRate)]
 ].map(([title,value])=><Stat key={title} title={title} value={value}/>)}
 </div>;}
export function AdminAnalyticsOverview(){
 const {data,error,loading,load}=useAnalytics(base,true);
 return <section className="dash-card assessment-panel analytics-overview"><div className="assessment-section-top"><div><span className="assessment-kicker">LIVE DATABASE METRICS</span><h2>Student and assessment analytics</h2></div><Link className="dash-action" to={path}><BarChart3 size={16}/>Open analytics</Link></div>
 {error&&<StateMessage tone="error">{error} <button className="portal-secondary-button" onClick={load}>Retry</button></StateMessage>}
 {loading&&!data&&<p>Loading analytics…</p>}{data&&<><Summary s={data.summary}/><p className="analytics-note">Completion and pending count student–assessment pairs. Marks use published evaluated results only. No published marks are shown as an em dash.</p></>}
 </section>;
}
function Bars({title,rows,suffix='',onPick,maximum}){
 const [chosen,setChosen]=useState(null);
 const visible=rows.filter(r=>r.value!=null),max=maximum||Math.max(1,...visible.map(r=>r.value));
 const selected=visible.find(r=>r.id===chosen);
 return <section className="dash-card assessment-panel analytics-chart"><h3>{title}</h3>{!visible.length?<p>No data for selected filters.</p>:<>
 <div className="analytics-bars">{visible.map(r=><button key={r.id} type="button" className={'analytics-bar-row'+(chosen===r.id?' is-selected':'')} onClick={()=>setChosen(r.id)} aria-pressed={chosen===r.id} aria-label={r.label+': '+number(r.value)+suffix}><span className="analytics-bar-label">{r.label}</span><span className="analytics-bar-track"><span style={{width:Math.max(0,Math.min(100,r.value/max*100))+'%',background:r.color||undefined}}/></span><strong>{number(r.value)}{suffix}</strong></button>)}</div>
 {selected&&<div className="analytics-chart-detail" role="status"><span>{selected.label}: <strong>{number(selected.value)}{suffix}</strong></span>{onPick&&<button className="portal-secondary-button" onClick={()=>onPick(selected.id)}>View details <ArrowRight size={14}/></button>}</div>}</>}
 </section>;
}
function Trend({rows}){
 const [chosen,setChosen]=useState(null);
 const data=rows.filter(r=>r.averagePercentage!=null).slice(-18);
 const selected=data.find(r=>r.label===chosen);
 return <section className="dash-card assessment-panel analytics-chart"><h3>Overall performance trend</h3>{!data.length?<p>No published results yet.</p>:<>
 <svg role="img" aria-label="Monthly average published percentage" viewBox="0 0 600 210" className="analytics-trend">
 {[0,25,50,75,100].map(y=><g key={y}><line x1="42" x2="578" y1={182-y*1.5} y2={182-y*1.5} stroke="#e5e9f5"/><text x="30" y={185-y*1.5} textAnchor="end" fontSize="11" fill="#626d87">{y}%</text></g>)}
 <polyline points={data.map((r,i)=>(42+(data.length===1?268:i*536/(data.length-1)))+','+(182-r.averagePercentage*1.5)).join(' ')} fill="none" stroke="#5049e7" strokeWidth="3"/>
 {data.map((r,i)=><circle key={r.label} cx={42+(data.length===1?268:i*536/(data.length-1))} cy={182-r.averagePercentage*1.5} r={chosen===r.label?7:4} fill="#5049e7"><title>{r.label}: {r.averagePercentage}%</title></circle>)}
 </svg><div className="analytics-months">{data.map(r=><button key={r.label} type="button" aria-pressed={chosen===r.label} onClick={()=>setChosen(r.label)}>{r.label}</button>)}</div>
 {selected&&<p role="status">{selected.label}: {percent(selected.averagePercentage)} average published percentage</p>}</>}
 </section>;
}
function ReportButtons({type,id,query}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function download(format){
  if(!id||busy)return;setBusy(true);setError('');
  try{const p=new URLSearchParams(query);p.set('id',id);const r=await fetch(base+'/report/'+type+'/'+format+'?'+p,{credentials:'include',cache:'no-store'});if(!r.ok)throw new Error((await r.json().catch(()=>null))?.error||'Report download failed.');const url=URL.createObjectURL(await r.blob());const link=document.createElement('a');link.href=url;link.download='ai-club-'+type+'-report.'+format;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){setError(e.message);}finally{setBusy(false);}
 }
 return <><div className="assessment-actions"><button className="portal-secondary-button" disabled={!id||busy} onClick={()=>download('xlsx')}><Download size={15}/>Excel report</button><button className="portal-secondary-button" disabled={!id||busy} onClick={()=>download('pdf')}><Download size={15}/>PDF report</button></div>{error&&<p role="alert">{error}</p>}</>;
}
function FilterPanel({f,setF,apply,clear,options}){
 const change=(k,v)=>setF(old=>({...old,[k]:v}));
 return <form className="analytics-filters" onSubmit={e=>{e.preventDefault();apply();}}>
 <Field label="Search student name or register number"><input aria-label="Search student name or register number" value={f.search} onChange={e=>change('search',e.target.value)} placeholder="Name or register number"/></Field>
 <Field label="Department"><select aria-label="Department" value={f.department} onChange={e=>change('department',e.target.value)}><option value="">All departments</option>{options.departments.map(v=><option key={v}>{v}</option>)}</select></Field>
 <Field label="Academic year"><select aria-label="Academic year" value={f.year} onChange={e=>change('year',e.target.value)}><option value="">All years</option>{[1,2,3,4,5,6].map(v=><option key={v} value={v}>Year {v}</option>)}</select></Field>
 <Field label="Batch"><select aria-label="Batch" value={f.batch} onChange={e=>change('batch',e.target.value)}><option value="">All batches</option>{options.batches.map(v=><option key={v}>{v}</option>)}</select></Field>
 <Field label="Assessment category"><select aria-label="Assessment category" value={f.category} onChange={e=>change('category',e.target.value)}><option value="">All categories</option>{options.categories.map(v=><option key={v}>{v}</option>)}</select></Field>
 <Field label="Created from (UTC)"><input aria-label="Created from (UTC)" type="date" value={f.from} onChange={e=>change('from',e.target.value)}/></Field><Field label="Created through (UTC)"><input aria-label="Created through (UTC)" type="date" min={f.from||undefined} value={f.to} onChange={e=>change('to',e.target.value)}/></Field>
 <div className="assessment-actions"><button className="dash-action" type="submit">Apply filters</button><button className="portal-secondary-button" type="button" onClick={clear}>Clear</button></div>
 </form>;
}
function DataTable({headers,rows,empty='No matching records.'}){
 const [page,setPage]=useState(1),pages=Math.max(1,Math.ceil(rows.length/25)),p=Math.min(page,pages);
 return <><div className="assessment-table-wrap"><table className="dash-table analytics-table"><thead><tr>{headers.map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{rows.slice((p-1)*25,p*25).map((r,i)=><tr key={r.id||i}>{r.cells.map((v,j)=><td key={j}>{v??'—'}</td>)}</tr>)}</tbody></table></div>{!rows.length&&<p>{empty}</p>}{pages>1&&<div className="assessment-actions review-pagination"><button className="portal-secondary-button" disabled={p===1} onClick={()=>setPage(p-1)}>Previous</button><span>Page {p} / {pages}</span><button className="portal-secondary-button" disabled={p===pages} onClick={()=>setPage(p+1)}>Next</button></div>}</>;
}
export default function AdminAnalyticsPage(){
 const {session}=useAuth();return analyticsAllowed(session)?<Analytics canAudit={hasPermission(session,PERMISSIONS.READ_AUDIT)}/>:<DashboardShell section="Analytics"><StateMessage tone="error">Assessment administration permission required.</StateMessage></DashboardShell>;
}
function Analytics({canAudit}){
 const navigate=useNavigate();
 const [params,setParams]=useSearchParams(),query=paramsFor(Object.fromEntries(Object.keys(blank).map(k=>[k,params.get(k)||''])));
 const [f,setF]=useState({...blank,...Object.fromEntries(params)}),[tab,setTab]=useState('overview'),[monthlyMetric,setMonthlyMetric]=useState('submitted'),[department,setDepartment]=useState('');
 const {data,error,loading,load}=useAnalytics(urlFor(base,query),true);
 const link=(kind,id)=>urlFor(path+'/'+kind+'/'+encodeURIComponent(id),query);
 const filter=(key,value)=>{const next={...Object.fromEntries(new URLSearchParams(query)),[key]:value};setF({...blank,...next});setParams(paramsFor(next));};
 return <DashboardShell section="Analytics and reports"><PageHead eyebrow="PERFORMANCE ANALYTICS" title="Analytics & reports." text="Monitor participation, published performance, rankings and administrative activity." action={<button className="portal-secondary-button" onClick={load}><RefreshCw size={15}/>Refresh analytics</button>}/>
 {error&&<StateMessage tone="error">{error}</StateMessage>}{loading&&!data&&<StateMessage>Loading analytics…</StateMessage>}
 {data&&<>
 <section className="dash-card assessment-panel analytics-overview"><h2>Analytics filters</h2><FilterPanel f={f} setF={setF} apply={()=>setParams(paramsFor(f))} clear={()=>{setF(blank);setParams({});}} options={data.options}/><p className="analytics-note">Dates filter assessments by creation date (UTC). Student filters use current profiles and group batch memberships. Activity dates filter log timestamps. Refreshes every 30 seconds and on window focus.</p></section>
 <div className="assessment-tabs" role="tablist" aria-label="Analytics sections">{[['overview','Overview'],['students','Student performance'],['assessments','Assessment analytics'],['departments','Departments & years'],['reports','Reports'],...(canAudit?[['activity','Admin activity']]:[])].map(([id,name])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>setTab(id)}>{name}</button>)}</div>
 <p className="analytics-note">Scores use the latest published evaluated attempt for each student–assessment pair; each pair counts equally. Rankings use average percentage rounded to 2 decimals; equal scores share competition ranks (1, 1, 3). Pass: at least 50%. No published result is not a zero.</p>
 {tab==='overview'&&<><section className="dash-card assessment-panel analytics-overview"><h2>Overview</h2><Summary s={data.summary}/></section><div className="analytics-charts">
 <Bars title="Student performance · top 10" rows={data.leaderboard.slice(0,10).map(s=>({id:s.id,label:s.name+' · '+s.memberId,value:s.averagePercentage}))} suffix="%" maximum={100} onPick={id=>{navigate(link('student',id));}}/>
 <Bars title="Assessment-wise average marks · latest 10" rows={data.assessments.filter(a=>a.averageMarks!=null).slice(-10).map(a=>({id:a.id,label:a.title,value:a.averageMarks}))} onPick={id=>navigate(link('assessment',id))}/>
 <Bars title="Completion versus pending" rows={[{id:'completed',label:'Completed',value:data.summary.completed,color:'#18794e'},{id:'pending',label:'Pending',value:data.summary.pending,color:'#a16207'}]}/>
 <Bars title="Department-wise performance" rows={data.departments.map(d=>({id:d.label,label:d.label,value:d.averagePercentage}))} suffix="%" maximum={100} onPick={id=>filter('department',id==='Unspecified'?'':id)}/>
 <Bars title="Academic-year performance" rows={data.years.map(d=>({id:d.label,label:d.label==='Unspecified'?d.label:'Year '+d.label,value:d.averagePercentage}))} suffix="%" maximum={100} onPick={id=>filter('year',id==='Unspecified'?'':id)}/>
 <div><label className="assessment-field analytics-month-select"><span>Monthly assessment activity metric</span><select aria-label="Monthly assessment activity metric" value={monthlyMetric} onChange={e=>setMonthlyMetric(e.target.value)}><option value="submitted">Submissions</option><option value="created">Assessments created</option><option value="publishedAssessments">Assessments with latest result release</option></select></label><Bars title="Monthly assessment activity · latest 12 recorded months" rows={data.monthly.slice(-12).map(m=>({id:m.label,label:m.label,value:m[monthlyMetric]}))}/></div>
 <Bars title="Marks distribution · percentage bands" rows={data.distribution.map(d=>({id:d.label,label:d.label,value:d.count}))}/>
 <Trend rows={data.monthly}/>
 </div></>}
 {tab==='students'&&<><section className="dash-card assessment-panel analytics-overview"><h2>Leaderboard</h2><DataTable key={query+'rank'} headers={['Rank','Student / register','Department / year','Average %','Completed','Performance']} rows={data.leaderboard.map(s=>({id:s.id,cells:[s.rank,<Link key={s.id} to={link('student',s.id)}>{s.name}<small>{s.memberId}</small></Link>,s.department+' / '+(s.academicYear||'—'),percent(s.averagePercentage),s.completed,s.performance]}))}/></section>
 <section className="dash-card assessment-panel analytics-overview"><h2>Student progress</h2><DataTable key={query+'students'} headers={['Student','Average marks','High / low','Completed / assigned','Completion %','Change (pp)']} rows={data.students.map(s=>({id:s.id,cells:[<Link key={s.id} to={link('student',s.id)}>{s.name}<small>{s.memberId}</small></Link>,number(s.averageMarks),number(s.highestMarks)+' / '+number(s.lowestMarks),s.completed+' / '+s.assigned,percent(s.completionRate),s.trend==null?'—':(s.trend>0?'+':'')+number(s.trend)]}))}/></section></>}
 {tab==='assessments'&&<section className="dash-card assessment-panel analytics-overview"><h2>Assessment analytics</h2><DataTable key={query} headers={['Assessment','Assigned','Attempted','Completed','Not attempted','Avg marks','High / low','Avg %','Pass %','Completion %']} rows={data.assessments.map(a=>({id:a.id,cells:[<Link key={a.id} to={link('assessment',a.id)}>{a.title}<small>{a.status}</small></Link>,a.assigned,a.attempted,a.completed,a.notAttempted,number(a.averageMarks),number(a.highestMarks)+' / '+number(a.lowestMarks),percent(a.averagePercentage),percent(a.passPercentage),percent(a.completionRate)]}))}/></section>}
 {tab==='departments'&&<>{[['Departments',data.departments],['Academic years',data.years]].map(([title,rows])=><section className="dash-card assessment-panel analytics-overview" key={title}><h2>{title}</h2><DataTable headers={['Group','Students','Assigned','Completed','Pending','Average marks','Average %','Completion %']} rows={rows.map(r=>({id:r.label,cells:[r.label,r.students,r.assigned,r.completed,r.pending,number(r.averageMarks),percent(r.averagePercentage),percent(r.completionRate)]}))}/></section>)}</>}
 {tab==='reports'&&<section className="dash-card assessment-panel analytics-overview"><h2>Download reports</h2><p>Select an entity after applying the filters above. Reports include published performance and current assignment progress.</p><ReportPicker data={data} query={query}/><Field label="Department report"><select aria-label="Department report" value={department} onChange={e=>setDepartment(e.target.value)}><option value="">Choose department</option>{data.departments.map(d=><option key={d.label}>{d.label}</option>)}</select></Field><ReportButtons type="department" id={data.departments.some(d=>d.label===department)?department:''} query={query}/></section>}
 {tab==='activity'&&canAudit&&<Activity query={query}/>}
 </>}
 </DashboardShell>;
}
function ReportPicker({data,query}){
 const [student,setStudent]=useState(''),[assessment,setAssessment]=useState('');
 return <><Field label="Student performance report"><select aria-label="Student performance report" value={student} onChange={e=>setStudent(e.target.value)}><option value="">Choose student</option>{data.students.map(s=><option key={s.id} value={s.id}>{s.name} · {s.memberId}</option>)}</select></Field><ReportButtons type="student" id={data.students.some(s=>s.id===student)?student:''} query={query}/><Field label="Assessment report"><select aria-label="Assessment report" value={assessment} onChange={e=>setAssessment(e.target.value)}><option value="">Choose assessment</option>{data.assessments.map(a=><option key={a.id} value={a.id}>{a.title}</option>)}</select></Field><ReportButtons type="assessment" id={data.assessments.some(a=>a.id===assessment)?assessment:''} query={query}/></>;
}
function Activity({query}){
 const {data,error,loading}=useAnalytics(urlFor(base+'/activity',query),true);
 return <section className="dash-card assessment-panel analytics-overview"><h2>Admin activity log</h2><p>Latest 200 relevant audit events. Only the date filters apply to activity records.</p>{error&&<StateMessage tone="error">{error}</StateMessage>}{loading&&!data&&<p>Loading activity…</p>}{data&&<DataTable headers={['Administrator','Action','Entity','Timestamp']} rows={data.items.map(r=>({id:r.id,cells:[r.administrator,prettyAction(r.action),r.entity_type+' · '+(r.entity_id||'—'),prettyDate(r.created_at)]}))}/>}</section>;
}
export function AdminAnalyticsDetailPage(){
 const {session}=useAuth(),{kind,id}=useParams(),[params]=useSearchParams();
 if(!analyticsAllowed(session)||!['student','assessment'].includes(kind))return <DashboardShell section="Analytics"><StateMessage tone="error">Analytics page unavailable.</StateMessage></DashboardShell>;
 return <Detail key={kind+':'+id} kind={kind} id={id} query={params.toString()}/>;
}
function Detail({kind,id,query}){
 const {data,error,loading}=useAnalytics(urlFor(base+'/'+kind+'/'+encodeURIComponent(id),query),true);
 const s=data?.student,a=data?.assessment;
 return <DashboardShell section="Analytics detail"><PageHead eyebrow="DETAILED PERFORMANCE" title={s?.name||a?.title||'Analytics detail'} text={s?s.memberId+' · '+s.department+' · Year '+(s.academicYear||'—'):'Published performance and assignment progress.'} action={<Link className="portal-secondary-button" to={urlFor(path,query)}><ArrowLeft size={16}/>Analytics</Link>}/>
 {error&&<StateMessage tone="error">{error}</StateMessage>}{loading&&!data&&<p>Loading detail…</p>}{data&&<>
 <section className="dash-card assessment-panel analytics-overview"><div className="analytics-stats">{[['Assigned',(s||a).assigned],['Attempted',(s||a).attempted],['Completed',(s||a).completed],['Pending',(s||a).pending],['Not attempted',(s||a).notAttempted],['Average marks',number((s||a).averageMarks)],['Highest marks',number((s||a).highestMarks)],['Lowest marks',number((s||a).lowestMarks)],['Average percentage',percent((s||a).averagePercentage)],['Completion rate',percent((s||a).completionRate)],...(a?[['Pass percentage',percent(a.passPercentage)],['Total marks',a.totalPoints]]:[['Change (pp)',number(s.trend)]])].map(([title,value])=><Stat key={title} title={title} value={value}/>)}</div><ReportButtons type={kind} id={id} query={query}/></section>
 {a&&<><Bars title="Marks distribution" rows={['0–19%','20–39%','40–59%','60–79%','80–100%'].map((label,i)=>({id:label,label,value:data.students.filter(r=>r.percentage!=null&&Math.max(0,Math.min(4,Math.floor(r.percentage/20)))===i).length}))}/><section className="dash-card assessment-panel analytics-overview"><h2>Assigned students</h2><DataTable headers={['Student','Department / year','Status','Marks','Percentage']} rows={data.students.map(r=>({id:r.studentId,cells:[r.studentName+' · '+r.memberId,r.department+' / '+(r.academicYear||'—'),r.status,number(r.score),percent(r.percentage)]}))}/></section></>}
 {s&&<><section className="dash-card assessment-panel analytics-overview"><h2>Published assessment history</h2><DataTable headers={['Assessment / attempt','Marks / total','Percentage','Submitted','Feedback']} rows={data.history.map(r=>({id:r.id,cells:[r.assessmentName+' · '+r.attemptNumber,number(r.score)+' / '+r.totalPoints,percent(r.percentage),prettyDate(r.submittedAt),r.feedback||'—']}))}/></section><section className="dash-card assessment-panel analytics-overview"><h2>Assignment progress</h2><DataTable headers={['Assessment','Status','Marks','Percentage']} rows={data.assignments.map(r=>({id:r.assessmentId,cells:[r.assessmentName,r.status,number(r.score),percent(r.percentage)]}))}/></section></>}
 </>}</DashboardShell>;
}
