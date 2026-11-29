import {statement,transaction,mapSequential,filterSequential,findSequential,forEachSequential,atomicHandler,json} from './assessment-store.js';
import {z} from 'zod';

const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const t=new Date(v+'T00:00:00Z');return Number.isFinite(t.getTime())&&t.toISOString().slice(0,10)===v;},'Invalid date').or(z.literal('')).default('');
export const analyticsFilters=z.object({department:z.string().max(120).default(''),year:z.string().regex(/^[1-6]?$/).default(''),batch:z.string().max(60).default(''),category:z.string().max(100).default(''),from:date,to:date,search:z.string().max(200).default('')}).refine(f=>!f.from||!f.to||f.from<=f.to,'End date must follow start date');
const round=n=>Math.round(n*100)/100;
const mean=arr=>arr.length?round(arr.reduce((a,b)=>a+b,0)/arr.length):null;
const rate=(n,d)=>d?round(n/d*100):null;
const stats=rows=>({averageMarks:mean(rows.map(r=>r.score)),averagePercentage:mean(rows.map(r=>r.percentage)),highestMarks:rows.length?Math.max(...rows.map(r=>r.score)):null,lowestMarks:rows.length?Math.min(...rows.map(r=>r.score)):null,passPercentage:rate(rows.filter(r=>r.percentage>=50).length,rows.length),publishedCount:rows.length});
const completion=pairs=>({assigned:pairs.length,attempted:pairs.filter(p=>p.attempts.length).length,completed:pairs.filter(p=>p.attempts.some(t=>t.status==='submitted')).length,pending:pairs.filter(p=>!p.attempts.some(t=>t.status==='submitted')).length,notAttempted:pairs.filter(p=>!p.attempts.length).length,completionRate:rate(pairs.filter(p=>p.attempts.some(t=>t.status==='submitted')).length,pairs.length)});
function published(t,a){
 if(t.status!=='submitted'||!a.results_published_at)return null;
 const s=json(t.published_evaluation,null);
 if(s){if(!s.completedAt||s.score==null)return null;return {score:s.score,feedback:s.feedback||''};}
 if(t.evaluation_version===0&&t.graded_at&&t.score!=null)return {score:t.score,feedback:t.evaluation_feedback||''};
 return null;
}
export async function buildAnalytics(f){
 const students=(await statement("SELECT u.id,u.name,u.member_id,u.status,p.department,p.academic_year FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id WHERE u.role='student' ORDER BY u.name,u.member_id").all());
 const assessments=(await statement('SELECT id,title,total_points,category,status,created_at,results_published_at,start_at,end_at,duration_minutes FROM assessments ORDER BY created_at,id').all());
 const memberships=(await statement("SELECT m.student_id,g.batch FROM assessment_group_members m JOIN assessment_student_groups g ON g.id=m.group_id WHERE g.batch<>''").all());
 const batches=new Map();for(const m of memberships){if(!batches.has(m.student_id))batches.set(m.student_id,new Set());batches.get(m.student_id).add(m.batch);}
 const eligible=students.filter(s=>(!f.department||s.department===f.department)&&(!f.year||String(s.academic_year)===f.year)&&(!f.batch||batches.get(s.id)?.has(f.batch))&&(!f.search||[s.name,s.member_id].some(v=>v.toLowerCase().includes(f.search.trim().toLowerCase()))));
 const selected=assessments.filter(a=>(!f.category||a.category===f.category)&&(!f.from||a.created_at.slice(0,10)>=f.from)&&(!f.to||a.created_at.slice(0,10)<=f.to));
 const sMap=new Map(eligible.map(s=>[s.id,s])),aMap=new Map(selected.map(a=>[a.id,a]));
 // One query for roster, one for attempts; legacy eligibility matches the original access rule.
 const roster=(await statement(`SELECT a.id assessment_id,u.id student_id FROM assessments a JOIN users u ON u.role='student' LEFT JOIN student_profiles p ON p.user_id=u.id WHERE (a.status IN ('published','closed','unpublished') OR (a.status='archived' AND EXISTS(SELECT 1 FROM assessment_questions q WHERE q.assessment_id=a.id))) AND a.assignment_mode='legacy' AND (a.eligibility_year IS NULL OR a.eligibility_year=p.academic_year)
 UNION SELECT a.id,m.student_id FROM assessment_assigned_students m JOIN assessments a ON a.id=m.assessment_id WHERE (a.status IN ('published','closed','unpublished') OR (a.status='archived' AND EXISTS(SELECT 1 FROM assessment_questions q WHERE q.assessment_id=a.id)))
 UNION SELECT assessment_id,student_id FROM assessment_attempts`).all());
 const allAttempts=(await statement('SELECT id,assessment_id,student_id,attempt_number,status,started_at,submitted_at,score,graded_at,evaluation_version,evaluation_feedback,evaluation_completed_at,published_evaluation FROM assessment_attempts ORDER BY attempt_number,id').all());
 const pairs=new Map(),byStudent=new Map(),byAssessment=new Map(),results=[],history=[],months=new Map();
 const month=(key)=>{if(!months.has(key))months.set(key,{label:key,created:0,submitted:0,publishedAssessments:0,percentages:[]});return months.get(key);};
 for(const a of selected){month(a.created_at.slice(0,7)).created++;if(a.results_published_at)month(a.results_published_at.slice(0,7)).publishedAssessments++;}
 for(const r of roster){if(!sMap.has(r.student_id)||!aMap.has(r.assessment_id))continue;const p={student:sMap.get(r.student_id),assessment:aMap.get(r.assessment_id),attempts:[]};pairs.set(r.assessment_id+':'+r.student_id,p);if(!byStudent.has(r.student_id))byStudent.set(r.student_id,[]);byStudent.get(r.student_id).push(p);if(!byAssessment.has(r.assessment_id))byAssessment.set(r.assessment_id,[]);byAssessment.get(r.assessment_id).push(p);}
 let awaiting=0;const awaitingAssessments=new Set();
 for(const t of allAttempts){const p=pairs.get(t.assessment_id+':'+t.student_id);if(!p)continue;p.attempts.push(t);if(t.status==='submitted'){month((t.submitted_at||t.started_at).slice(0,7)).submitted++;if(!t.evaluation_completed_at){awaiting++;awaitingAssessments.add(t.assessment_id);}}const pub=published(t,p.assessment);if(pub){const r={id:t.id,studentId:t.student_id,assessmentId:t.assessment_id,assessmentName:p.assessment.title,attemptNumber:t.attempt_number,submittedAt:t.submitted_at||t.started_at,totalPoints:p.assessment.total_points,score:pub.score,percentage:rate(pub.score,p.assessment.total_points),feedback:pub.feedback};history.push(r);p.latest=r;}}
 for(const p of pairs.values()){if(p.latest){results.push(p.latest);month(p.latest.submittedAt.slice(0,7)).percentages.push(p.latest.percentage);}}
 const perStudentResults=new Map(),perAssessmentResults=new Map();
 for(const r of results){if(!perStudentResults.has(r.studentId))perStudentResults.set(r.studentId,[]);perStudentResults.get(r.studentId).push(r);if(!perAssessmentResults.has(r.assessmentId))perAssessmentResults.set(r.assessmentId,[]);perAssessmentResults.get(r.assessmentId).push(r);}
 const studentRows=eligible.map(s=>{const rows=(perStudentResults.get(s.id)||[]).sort((a,b)=>a.submittedAt.localeCompare(b.submittedAt)||a.id.localeCompare(b.id));const c=completion(byStudent.get(s.id)||[]);return {id:s.id,name:s.name,memberId:s.member_id,department:s.department||'',academicYear:s.academic_year,status:s.status,...c,...stats(rows),trend:rows.length>1?round(rows.at(-1).percentage-rows[0].percentage):null};});
 const ranked=studentRows.filter(s=>s.averagePercentage!=null).sort((a,b)=>b.averagePercentage-a.averagePercentage||a.memberId.localeCompare(b.memberId));
 let prev=null,rank=0;ranked.forEach((s,i)=>{if(s.averagePercentage!==prev)rank=i+1;s.rank=rank;prev=s.averagePercentage;s.performance=s.averagePercentage>=75?'High performance':s.averagePercentage>=50?'On track':'Needs support';});
 const assessmentRows=selected.map(a=>({id:a.id,title:a.title,category:a.category,status:a.status,createdAt:a.created_at,startAt:a.start_at,endAt:a.end_at,durationMinutes:a.duration_minutes,totalPoints:a.total_points,...completion(byAssessment.get(a.id)||[]),...stats(perAssessmentResults.get(a.id)||[])}));
 async function groups(key){const groups=new Map();for(const s of studentRows){const k=String(s[key]||'Unspecified');if(!groups.has(k))groups.set(k,[]);groups.get(k).push(s);}return [...groups].map(([label,ss])=>{const ids=new Set(ss.map(s=>s.id));const groupPairs=ss.flatMap(s=>byStudent.get(s.id)||[]);return {label,students:ss.length,...completion(groupPairs),...stats(results.filter(r=>ids.has(r.studentId)))};}).sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true}));}
 const distribution=[{label:'0–19%',count:0},{label:'20–39%',count:0},{label:'40–59%',count:0},{label:'60–79%',count:0},{label:'80–100%',count:0}];
 for(const r of results)distribution[Math.max(0,Math.min(4,Math.floor(r.percentage/20)))].count++;
 const monthly=[...months.values()].sort((a,b)=>a.label.localeCompare(b.label)).map(m=>({label:m.label,created:m.created,submitted:m.submitted,publishedAssessments:m.publishedAssessments,averagePercentage:mean(m.percentages)}));
 history.sort((a,b)=>a.submittedAt.localeCompare(b.submittedAt)||a.attemptNumber-b.attemptNumber||a.id.localeCompare(b.id));
 return {summary:{registeredStudents:eligible.length,activeStudents:eligible.filter(s=>s.status==='active').length,totalAssessments:selected.length,...completion([...pairs.values()]),awaitingEvaluation:awaiting,assessmentsAwaitingEvaluation:awaitingAssessments.size,publishedResults:results.length,...stats(results)},students:studentRows,leaderboard:ranked,assessments:assessmentRows,departments:(await groups('department')),years:(await groups('academicYear')),monthly,distribution,options:{departments:[...new Set(students.map(s=>s.department).filter(Boolean))].sort(),batches:[...new Set(memberships.map(m=>m.batch))].sort(),categories:[...new Set(assessments.map(a=>a.category).filter(Boolean))].sort()},history,assignments:[...pairs.values()].map(p=>({studentId:p.student.id,studentName:p.student.name,memberId:p.student.member_id,department:p.student.department||'',academicYear:p.student.academic_year,assessmentId:p.assessment.id,assessmentName:p.assessment.title,status:p.attempts.some(t=>t.status==='submitted')?'Completed':p.attempts.length?'In progress':'Not attempted',score:p.latest?.score??null,percentage:p.latest?.percentage??null}))};
}
export async function adminActivity(f){
 const conditions=["(l.action LIKE 'assessment.%' OR l.action IN ('user.created','user.updated','user.deleted','user.password_reset'))","l.action NOT IN ('assessment.attempt_started','assessment.attempt_submitted')"];
 const args=[];if(f.from){conditions.push('l.created_at>=?');args.push(f.from+'T00:00:00Z');}if(f.to){conditions.push("to_char(l.created_at AT TIME ZONE 'UTC','YYYY-MM-DD')<=?");args.push(f.to);}
 return (await statement('SELECT l.id,l.action,l.created_at,l.entity_type,l.entity_id,coalesce(u.name,\'Former administrator / system\') administrator FROM activity_logs l LEFT JOIN users u ON u.id=l.actor_id WHERE '+conditions.join(' AND ')+' ORDER BY l.created_at DESC,l.id DESC LIMIT 200').all(...args));
}
