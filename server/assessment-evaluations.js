import {statement,transaction,filterSequential,now,json,audit} from './assessment-store.js';
import {kindOf,manual,gradeObjective} from './assessment-question-types.js';
import {assignmentRoster} from './assessment-assignment.js';
import {z} from 'zod';
import ExcelJS from 'exceljs';
import {addNotification} from './notifications.js';
import {query} from './pg.js';

export const evaluationInput=z.object({
 version:z.number().int().nonnegative(),
 complete:z.boolean().default(false),
 feedback:z.string().trim().max(5000),
 reason:z.string().trim().max(1000).default(''),
 questions:z.array(z.object({id:z.string(),points:z.number().finite().nullable(),feedback:z.string().trim().max(2000),override:z.boolean().default(false)})).max(200)
});
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
export const percentage=(score,total)=>score==null||!total?null:round(score/total*100);
export async function reviewQuestions(attempt){
 const assigned=await statement(`SELECT tq.question_id,tq.position,tq.assigned_points,tq.snapshot_json,
   a.selected_option,a.selected_option_id,a.selected_options_json,a.selected_option_ids_json,a.code_answer,a.awarded_points,a.deducted_points,a.feedback,a.manual_override,a.flagged_for_review,a.updated_at answer_submitted_at
   FROM assessment_attempt_questions tq LEFT JOIN assessment_answers a ON a.question_id=tq.question_id AND a.attempt_id=tq.attempt_id
   WHERE tq.attempt_id=? ORDER BY tq.position`).all(attempt.id);
 if(assigned.length)return assigned.map(row=>{
  const snapshot=json(row.snapshot_json,{}),options=snapshot.options||[],ids=snapshot.optionIds||[];
  const answer={selected_option:row.selected_option,selected_option_id:row.selected_option_id,selected_options_json:row.selected_options_json||'[]',selected_option_ids_json:row.selected_option_ids_json||'[]',code_answer:row.code_answer||''};
  const grade=gradeObjective({question_type:snapshot.kind,correct_option:snapshot.correctOption,correct_option_id:snapshot.correctOptionId,
   correct_options_json:JSON.stringify(snapshot.correctOptions||[]),correct_option_ids_json:JSON.stringify(snapshot.correctOptionIds||[]),points:Number(row.assigned_points),negative_points:Number(snapshot.negativePoints||0)},answer);
  const answered=answer.selected_option_id!=null||answer.selected_option!=null||json(answer.selected_option_ids_json,[]).length>0||json(answer.selected_options_json,[]).length>0||Boolean(answer.code_answer.trim());
  const responseStatus=['descriptive','coding'].includes(snapshot.kind)?(answered?(row.awarded_points==null?'awaiting_evaluation':'evaluated'):'unanswered'):
   (answered?(grade.awarded>=Number(row.assigned_points)?'correct':'incorrect'):'unanswered');
  return {...snapshot,id:row.question_id,position:Number(row.position),points:Number(row.assigned_points),kind:['mcq','true_false'].includes(snapshot.kind)?'mcq':'coding',
   question_type:snapshot.kind,options_json:JSON.stringify(options),option_ids_json:JSON.stringify(ids),
   correct_option:snapshot.correctOption,correct_option_id:snapshot.correctOptionId,correct_options_json:JSON.stringify(snapshot.correctOptions||[]),
   correct_option_ids_json:JSON.stringify(snapshot.correctOptionIds||[]),model_answer:snapshot.modelAnswer||'',negative_points:Number(snapshot.negativePoints||0),
   selected_option:row.selected_option,selected_option_id:row.selected_option_id,selected_options_json:row.selected_options_json||'[]',selected_option_ids_json:row.selected_option_ids_json||'[]',
   code_answer:row.code_answer||'',answer_submitted_at:row.answer_submitted_at||null,response_status:responseStatus,flagged_for_review:Boolean(row.flagged_for_review),
   awarded_points:row.awarded_points,deducted_points:row.deducted_points||0,feedback:row.feedback||'',manual_override:row.manual_override||0};
 });
 // Compatibility for attempts created before per-attempt snapshots were introduced.
 return (await statement('SELECT q.*,a.selected_option,a.selected_option_id,a.selected_options_json,a.selected_option_ids_json,a.code_answer,a.awarded_points,a.deducted_points,a.feedback,a.manual_override FROM assessment_questions q LEFT JOIN assessment_answers a ON a.question_id=q.id AND a.attempt_id=? WHERE q.assessment_id=? ORDER BY q.position').all(attempt.id,attempt.assessment_id));
}
export async function evaluationState(attempt){
 return {version:attempt.evaluation_version,score:attempt.score,feedback:attempt.evaluation_feedback,completedAt:attempt.evaluation_completed_at,questions:(await reviewQuestions(attempt)).map(q=>({id:q.id,points:q.awarded_points,deducted:q.deducted_points||0,feedback:q.feedback||'',override:Boolean(q.manual_override)}))};
}
export function publishedState(attempt){
 return json(attempt.published_evaluation,null);
}
export async function recordEvaluation(attempt,actor,action,reason,before,after){
 (await statement('INSERT INTO assessment_evaluation_history(attempt_id,actor_id,action,version,reason,before_json,after_json,created_at) VALUES (?,?,?,?,?,?,?,?)').run(attempt.id,actor,action,after.version,reason,JSON.stringify(before),JSON.stringify(after),now()));
 (await audit(actor,'assessment.evaluation_'+action,'assessment-attempt',attempt.id,{version:after.version,reason}));
}
export function evaluationStatus(t,a){
 if(t.status!=='submitted')return 'in_progress';
 if(t.published_evaluation&&publishedState(t)?.version===t.evaluation_version)return 'published';
 if(a.results_published_at&&!t.published_evaluation&&t.evaluation_version===0)return 'published';
 if(t.evaluation_completed_at)return a.results_published_at?'awaiting_republication':'awaiting_publication';
 return 'awaiting_evaluation';
}
function problem(message,status=400){const e=new Error(message);e.status=status;throw e;}
export async function saveEvaluation(attempt,assessment,input,actor){
 return (await transaction(async ()=>{
  const t=(await statement('SELECT * FROM assessment_attempts WHERE id=?').get(attempt.id));
  if(t.evaluation_version!==input.version)problem('Evaluation changed. Reload before saving.',409);
  if(assessment.results_published_at&&!input.reason)problem('A correction reason is required for a published result.');
  const before=(await evaluationState(t)),rows=(await reviewQuestions(t)),byId=new Map(rows.map(q=>[q.id,q]));
  if(new Set(input.questions.map(q=>q.id)).size!==input.questions.length)problem('Duplicate question grades.');
  // Preserve the previously visible version before editing a legacy published result.
  if(assessment.results_published_at&&!t.published_evaluation)(await statement('UPDATE assessment_attempts SET published_evaluation=? WHERE id=?').run(JSON.stringify(before),t.id));
  const update=statement('INSERT INTO assessment_answers(attempt_id,question_id,awarded_points,deducted_points,feedback,manual_override,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(attempt_id,question_id) DO UPDATE SET awarded_points=excluded.awarded_points,deducted_points=excluded.deducted_points,feedback=excluded.feedback,manual_override=excluded.manual_override,updated_at=excluded.updated_at');
  for(const item of input.questions){
   const q=byId.get(item.id);if(!q)problem('Question does not belong to this attempt.');
   const editable=manual(q)||kindOf(q)==='short_answer';
   let points=q.awarded_points,deducted=q.deducted_points||0,override=Boolean(q.manual_override);
   if(q.awarded_points!=null&&item.points!==q.awarded_points&&!input.reason.trim())problem('A correction reason is required when changing previously awarded marks.');
   if(editable){
    if(item.points!==null&&(item.points<0||item.points>q.points||Math.abs(round(item.points)-item.points)>1e-8))problem('Marks must be between zero and the maximum, with at most two decimal places.');
    if(manual(q)){points=item.points;deducted=0;override=false;}
    else if(item.override){if(item.points===null)problem('Enter marks for a short-answer override.');if((!q.manual_override||item.points!==q.awarded_points)&&!input.reason)problem('A reason is required for changing automatic short-answer marks.');points=item.points;deducted=0;override=true;}
    else if(item.points!==q.awarded_points||override)problem('Select manual override and provide a reason to change short-answer marks.');
   }else if(item.points!==q.awarded_points||item.override)problem('Objective marks cannot be modified.');
   (await update.run(t.id,q.id,points,deducted,item.feedback,Number(override),now()));
  }
  const next=(await reviewQuestions(t));
  const pending=next.some(q=>q.awarded_points==null);
  if(input.complete&&pending)problem('Award marks to every manually graded question before completing evaluation.');
  const score=round(Math.max(0,next.reduce((sum,q)=>sum+(q.awarded_points||0)-(q.deducted_points||0),0)));
  const time=now();
  (await statement('UPDATE assessment_attempts SET score=?,graded_at=?,evaluation_completed_at=?,evaluation_updated_at=?,evaluation_feedback=?,evaluation_version=evaluation_version+1 WHERE id=?').run(score,input.complete?time:null,input.complete?time:null,time,input.feedback,t.id));
  const after=(await evaluationState((await statement('SELECT * FROM assessment_attempts WHERE id=?').get(t.id))));
  (await recordEvaluation(t,actor,input.complete?'completed':'draft_saved',input.reason,before,after));
  if(input.complete&&(assessment.result_visibility==='immediate'||(assessment.result_visibility==='after_closure'&&assessment.status==='closed'))){
   (await statement('UPDATE assessment_attempts SET published_evaluation=?,results_available_at=? WHERE id=?').run(JSON.stringify(after),time,t.id));
   await addNotification({query},{type:'assessment_update',title:'Assessment results released',body:assessment.title.slice(0,180),link:'/student/assessments',actorId:actor,recipientId:t.student_id});
  }
  return after;
 })());
}
export async function publishEvaluations(assessment,actor,reason=''){
 return (await transaction(async()=>{
  const attempts=(await statement("SELECT * FROM assessment_attempts WHERE assessment_id=? AND status='submitted'").all(assessment.id));
  if(attempts.some(t=>!t.evaluation_completed_at||!t.graded_at))problem('Complete all submitted evaluations before publishing results.');
  if((await statement("SELECT 1 FROM assessment_attempts WHERE assessment_id=? AND status='in_progress'").get(assessment.id)))problem('An assessment attempt is still in progress.',409);
  const republish=Boolean(assessment.results_published_at);
  if(republish&&!reason.trim())problem('A reason is required to republish corrected results.');
  let changed=0;
  for(const t of attempts){
   const before=publishedState(t),after=(await evaluationState(t));
   if(before?.version===after.version)continue;
   (await statement('UPDATE assessment_attempts SET published_evaluation=?,results_available_at=? WHERE id=?').run(JSON.stringify(after),now(),t.id));
   (await recordEvaluation(t,actor,republish?'republished':'published',reason,before||{},after));changed++;
   await addNotification({query},{type:'assessment_update',title:republish?'Assessment results corrected':'Assessment results released',body:assessment.title.slice(0,180),link:'/student/assessments',actorId:actor,recipientId:t.student_id});
  }
  if(republish&&!changed)problem('There are no completed corrections to republish.',409);
  (await statement('UPDATE assessments SET results_published_at=?,updated_at=? WHERE id=?').run(now(),now(),assessment.id));
  (await audit(actor,republish?'assessment.results_republished':'assessment.results_published','assessment',assessment.id,{reason,changed}));
  return {ok:true,changed};
 })());
}
export async function reviewOverview(filters={}){
 const assessments=(await statement("SELECT * FROM assessments ORDER BY created_at DESC").all());
 const active=(await filterSequential(assessments,async a=>a.status!=='draft'&&(a.status!=='archived'||a.results_published_at||(await statement('SELECT 1 FROM assessment_attempts WHERE assessment_id=?').get(a.id)))));
 const all=[];
 for(const a of active){
  const roster=(await assignmentRoster(a)),attempts=(await statement('SELECT t.*,u.name,u.member_id,p.department,p.academic_year,p.batch,p.section FROM assessment_attempts t JOIN users u ON u.id=t.student_id LEFT JOIN student_profiles p ON p.user_id=u.id WHERE t.assessment_id=? ORDER BY t.attempt_number DESC').all(a.id));
  const students=new Map(roster.map(s=>[s.id,s]));
  for(const t of attempts)if(!students.has(t.student_id))students.set(t.student_id,{id:t.student_id,name:t.name,member_id:t.member_id,department:t.department,academic_year:t.academic_year,batch:t.batch,section:t.section});
  for(const s of students.values()){
   const own=attempts.filter(t=>t.student_id===s.id),submitted=own.filter(t=>t.status==='submitted');
   const base={assessmentId:a.id,assessmentName:a.title,assessmentStatus:a.status,resultsPublishedAt:a.results_published_at,studentId:s.id,studentName:s.name,memberId:s.member_id,department:s.department||'',batch:s.batch||'',section:s.section||'',academicYear:s.academic_year,totalPoints:a.total_points,hasSubmitted:submitted.length>0};
   if(!own.length)all.push({...base,id:null,status:'not_submitted',score:null});
   else for(const t of own)all.push({...base,id:t.id,status:evaluationStatus(t,a),attemptNumber:t.attempt_number,submittedAt:t.submitted_at,startedAt:t.started_at,score:t.score,percentage:percentage(t.score,a.total_points),feedback:t.evaluation_feedback});
  }
 }
 const pairs=new Map(all.map(r=>[r.assessmentId+':'+r.studentId,r.hasSubmitted]));
 const counts={totalAssessments:assessments.length,assigned:pairs.size,submitted:[...pairs.values()].filter(Boolean).length,notSubmitted:[...pairs.values()].filter(v=>!v).length,awaitingEvaluation:new Set(all.filter(r=>r.status==='awaiting_evaluation').map(r=>r.assessmentId)).size,awaitingPublication:new Set(all.filter(r=>['awaiting_publication','awaiting_republication'].includes(r.status)).map(r=>r.assessmentId)).size};
 const contains=(v,s)=>String(v||'').toLowerCase().includes(String(s||'').toLowerCase().trim());
 const rows=all.filter(r=>(!filters.search||contains(r.studentName,filters.search)||contains(r.memberId,filters.search))&&(!filters.department||r.department===filters.department)&&(!filters.year||String(r.academicYear)===String(filters.year))&&(!filters.assessment||r.assessmentId===filters.assessment)&&(!filters.status||r.status===filters.status));
 return {counts,rows,assessments:active.map(a=>({id:a.id,title:a.title,status:a.status,resultsPublishedAt:a.results_published_at})),departments:[...new Set(all.map(r=>r.department).filter(Boolean))].sort()};
}
export async function studentHistory(id){
 const rows=(await statement("SELECT t.*,a.title,a.total_points,a.results_published_at FROM assessment_attempts t JOIN assessments a ON a.id=t.assessment_id WHERE t.student_id=? AND t.status='submitted' ORDER BY t.submitted_at,t.id").all(id));
 return rows.map(t=>({id:t.id,title:t.title,totalPoints:t.total_points,score:t.score,percentage:percentage(t.score,t.total_points),feedback:t.evaluation_feedback,submittedAt:t.submitted_at,status:evaluationStatus(t,t)}));
}
export async function exportReview(rows){
 const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('Assessment results');
 sheet.addRow(['Student name','Student ID','Register number','Assessment','Department','Batch','Section','Academic year','Attempt','Status','Maximum marks','Marks obtained','Percentage','Submission date','Evaluation status']);
 for(const r of rows)sheet.addRow([r.studentName,r.studentId,r.memberId,r.assessmentName,r.department,r.batch,r.section,r.academicYear,r.attemptNumber??null,r.status,r.totalPoints,r.score??null,r.percentage??null,r.submittedAt??null,r.status]);
 sheet.getRow(1).font={bold:true};sheet.columns.forEach(c=>c.width=23);sheet.getColumn(2).numFmt='@';sheet.getColumn(3).numFmt='@';sheet.views=[{state:'frozen',ySplit:1}];sheet.autoFilter='A1:O1';
 return Buffer.from(await workbook.xlsx.writeBuffer());
}
