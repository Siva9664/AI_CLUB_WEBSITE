import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import {statement,transaction,mapSequential,filterSequential,findSequential,forEachSequential,atomicHandler,now, json, audit} from '../assessment-store.js';
import { requireUser, requirePasswordChanged } from '../auth.js';
import { hasPermission, PERMISSIONS } from '../permissions.js';
import { assignmentSchema, students, groups, saveGroup, resolveAssignment, storeAssignment, assignmentDetails, studentEligible, assignmentRoster } from '../assessment-assignment.js';
import { questionSchema, questionTypes, kindOf, storageKind, manual, gradeObjective, normalizeAnswer } from '../assessment-question-types.js';
import { evaluationInput, evaluationState, publishedState, recordEvaluation, reviewQuestions, evaluationStatus, saveEvaluation, publishEvaluations, reviewOverview, studentHistory, exportReview, percentage } from '../assessment-evaluations.js';

import {addNotification} from '../notifications.js';
import {query} from '../pg.js';
const router = Router();
router.use(requireUser,requirePasswordChanged);
const uuid = () => crypto.randomUUID();
const error = (res,message,status=400) => res.status(status).json({ error:message });
const manage = (req,res,next) => hasPermission(req.user,PERMISSIONS.MANAGE_ASSESSMENTS) ? next() : error(res,'Assessment management permission required.',403);
const grade = (req,res,next) => hasPermission(req.user,PERMISSIONS.GRADE_ASSESSMENTS) ? next() : error(res,'Assessment grading permission required.',403);
const release = (req,res,next) => hasPermission(req.user,PERMISSIONS.RELEASE_ASSESSMENTS) ? next() : error(res,'Assessment release permission required.',403);
const adminRead = (req,res,next) => ['MANAGE_ASSESSMENTS','GRADE_ASSESSMENTS','RELEASE_ASSESSMENTS'].some(key => hasPermission(req.user,PERMISSIONS[key])) ? next() : error(res,'Assessment administration permission required.',403);
const studentOnly = (req,res,next) => req.user.role === 'student' ? next() : error(res,'Student access required.',403);
const adminOnly = (req,res,next) => req.user.role === 'admin' ? next() : error(res,'Administrator access required.',403);

const text = (max=2000) => z.string().trim().min(1).max(max);
const optionalText = (max=2000) => z.string().trim().max(max).default('');
const bankSchema = z.object({
  title:text(120),description:optionalText(1200),academicYear:z.number().int().min(1).max(6).nullable().default(null),
  batch:optionalText(60)
});
const dateField = z.string().nullable().default(null).refine(value => value === null || (Number.isFinite(Date.parse(value)) && /(?:Z|[+-]\d\d:\d\d)$/.test(value)),'Use a timezone-aware ISO date.');
const assessmentSchema = z.object({
  title:text(160),description:optionalText(2500),instructions:optionalText(5000),
  kind:z.enum([...questionTypes,'mixed']),bankId:z.string().uuid(),
  questionCount:z.number().int().min(1).max(200),
  questionIds:z.array(z.string().uuid()).max(10000).default([]),
  allowBackward:z.boolean().default(true),
  pointsMode:z.enum(['equal','custom','difficulty']).default('equal'),totalPoints:z.number().positive().max(100000),
  selectionMode:z.enum(['fixed','randomized']).default('fixed'),
  easyCount:z.number().int().min(0).optional(),mediumCount:z.number().int().min(0).optional(),hardCount:z.number().int().min(0).optional(),
  marksEasy:z.number().positive().max(10000).default(1),marksMedium:z.number().positive().max(10000).default(2),marksHard:z.number().positive().max(10000).default(3),
  questionMarkOverrides:z.record(z.string(),z.number().positive().max(10000)).default({}),
  subject:optionalText(120),topics:z.array(z.string().trim().min(1).max(120)).max(30).default([]),
  passingMarks:z.number().nonnegative().nullable().default(null),passingPercentage:z.number().min(0).max(100).nullable().default(null),
  randomizeQuestions:z.boolean().default(false),randomizeOptions:z.boolean().default(false),negativeMarkingEnabled:z.boolean().default(false),
  resultVisibility:z.enum(['immediate','after_closure','manual','hidden']).default('manual'),
  resultVisibilityRules:z.object({marks:z.boolean().default(true),percentage:z.boolean().default(true),passFail:z.boolean().default(true),questionMarks:z.boolean().default(true),correctAnswers:z.boolean().default(true),explanations:z.boolean().default(true),difficultyPerformance:z.boolean().default(true)}).default({}),
  durationMinutes:z.number().int().min(1).max(360),startAt:dateField,endAt:dateField,
  attemptLimit:z.number().int().min(1).max(10).default(1),
  eligibilityYear:z.number().int().min(1).max(6).nullable().default(null),
  assignment:assignmentSchema.optional(),category:optionalText(100),difficulty:z.enum(['easy','medium','hard']).default('medium')
}).superRefine((value,ctx) => {
  if (value.startAt && value.endAt && Date.parse(value.endAt) <= Date.parse(value.startAt)) {
    ctx.addIssue({ code:'custom',message:'End date must come after start date.' });
  }
  if (new Set(value.questionIds).size !== value.questionIds.length) {
    ctx.addIssue({ code:'custom',message:'The question selection contains duplicates.' });
  }
  if (value.questionIds.length && value.questionIds.length !== value.questionCount) {
    if(value.selectionMode==='fixed')ctx.addIssue({ code:'custom',message:'Selected question count must match the assessment question count.' });
  }
  if(value.passingMarks!=null&&value.passingMarks>value.totalPoints)ctx.addIssue({code:'custom',message:'Passing marks cannot exceed total marks.'});
  if(value.passingMarks!=null&&value.passingPercentage!=null)ctx.addIssue({code:'custom',message:'Choose passing marks or passing percentage, not both.'});
}).transform(value=>({...value,
  easyCount:value.easyCount??0,
  mediumCount:value.mediumCount??(value.easyCount===undefined&&value.hardCount===undefined?value.questionCount:0),
  hardCount:value.hardCount??0,
}));
function parse(schema,body,res) {
  const result = schema.safeParse(body);
  if (!result.success) {
    error(res,result.error.issues.map(issue => issue.message).join(' '));
    return null;
  }
  return result.data;
}
function questionRow(row,includeAnswers=true) {
  const options=json(row.options_json,[]),storedIds=json(row.option_ids_json||'[]',[]);
  const optionIds=storedIds.length===options.length?storedIds:options.map((_,i)=>`${row.id}:option:${i+1}`);
  const result = { id:row.id,sourceQuestionId:row.source_question_id||row.sourceQuestionId||row.id,kind:kindOf(row),prompt:row.prompt,options,optionIds,
    points:Number(row.points),negativePoints:Number(row.negative_points||0),language:row.language||'',externalUrl:row.external_url||'',
    subject:row.subject||'',topic:row.topic||'',difficulty:row.difficulty||'MEDIUM',explanation:row.explanation||'',
    questionVersion:Number(row.version||row.question_version||1),reviewStatus:row.review_status||'approved',reviewReason:row.review_reason||'',
    createdBy:row.created_by||null,reviewedBy:row.reviewed_by||null,createdAt:row.created_at,updatedAt:row.updated_at };
  if (includeAnswers) {
    const correctOptions=json(row.correct_options_json||'[]',[]);
    Object.assign(result,{correctOption:row.correct_option,correctOptions,correctOptionId:row.correct_option_id||optionIds[row.correct_option]||null,
      correctOptionIds:json(row.correct_option_ids_json||'[]',[]).length?json(row.correct_option_ids_json,[]):correctOptions.map(index=>optionIds[index]).filter(Boolean),modelAnswer:row.model_answer||''});
  }
  return result;
}
function questionOptionIds(question){
  const options=json(question.options_json,[]),ids=json(question.option_ids_json||'[]',[]);
  return ids.length===options.length?ids:options.map((_,index)=>`${question.id}:option:${index+1}`);
}
function assignedPoints(input,question){
  if(input.questionMarkOverrides?.[question.id]!=null)return Number(input.questionMarkOverrides[question.id]);
  if(input.pointsMode==='equal')return Number(input.totalPoints)/Number(input.questionCount);
  if(input.pointsMode==='custom')return Number(question.points);
  return Number(({EASY:input.marksEasy,MEDIUM:input.marksMedium,HARD:input.marksHard})[question.difficulty]);
}
function attemptSnapshot(question,points,position,randomizeOptions){
  const originalOptions=json(question.options_json,[]),originalIds=questionOptionIds(question);
  const order=originalOptions.map((_,index)=>index);
  if(randomizeOptions)for(let i=order.length-1;i>0;i--){const j=crypto.randomInt(i+1);[order[i],order[j]]=[order[j],order[i]];}
  const optionIds=order.map(index=>originalIds[index]);
  const correctOptionId=question.correct_option==null?null:originalIds[question.correct_option]||null;
  const correctOptionIds=json(question.correct_options_json||'[]',[]).map(index=>originalIds[index]).filter(Boolean);
  return {
    sourceQuestionId:question.source_question_id||question.id,
    questionVersion:Number(question.version||question.question_version||1),
    position,kind:kindOf(question),prompt:question.prompt,subject:question.subject||'',topic:question.topic||'',difficulty:question.difficulty||'MEDIUM',
    options:order.map(index=>originalOptions[index]),optionIds,
    originalOptions,originalOptionIds:originalIds,
    correctOptionId,correctOptionIds,
    correctOption:correctOptionId?optionIds.indexOf(correctOptionId):null,
    correctOptions:correctOptionIds.map(id=>optionIds.indexOf(id)).filter(index=>index>=0),
    modelAnswer:question.model_answer||'',explanation:question.explanation||'',points:Number(points),negativePoints:Number(question.negative_points||0),
    language:question.language||'',externalUrl:question.external_url||''
  };
}
function attemptQuestionRow(row){
  const snapshot=json(row.snapshot_json,{});
  return {...snapshot,id:row.question_id,attemptQuestionId:row.id,position:Number(row.position),points:Number(row.assigned_points),
    options:snapshot.options||[],optionIds:snapshot.optionIds||[],negativePoints:Number(snapshot.negativePoints||0),
    correct_option_id:snapshot.correctOptionId,
    correct_options_json:JSON.stringify(snapshot.correctOptions||[]),option_ids_json:JSON.stringify(snapshot.optionIds||[]),
    correct_option_ids_json:JSON.stringify(snapshot.correctOptionIds||[]),model_answer:snapshot.modelAnswer||'',negative_points:Number(snapshot.negativePoints||0),
    correct_option:snapshot.correctOption,question_type:snapshot.kind,kind:snapshot.kind,
    options_json:JSON.stringify(snapshot.options||[]),selected_option_ids_json:'[]'};
}
async function getBank(id) { return (await statement('SELECT * FROM assessment_banks WHERE id=?').get(id)); }
async function getAssessment(id) { return (await statement('SELECT * FROM assessments WHERE id=?').get(id)); }
async function selectedQuestions(input) {
  const bank = (await getBank(input.bankId));
  if (!bank) throw new Error('Question bank not found.');
  const all = (await statement("SELECT * FROM assessment_bank_questions WHERE bank_id=? AND review_status='approved' ORDER BY created_at,id")
    .all(input.bankId)).filter(q=>(input.kind==='mixed'||kindOf(q)===input.kind)&&(!input.subject||(q.subject||'').toLowerCase()===input.subject.toLowerCase())&&(!input.topics?.length||input.topics.includes(q.topic)));
  const selectedPool=input.questionIds.length?input.questionIds.map(id=>all.find(question=>question.id===id)):all;
  if(selectedPool.some(question=>!question))throw new Error('A selected question is unavailable, unapproved, or outside the chosen subject and topic.');
  if(Object.keys(input.questionMarkOverrides||{}).some(id=>!selectedPool.some(question=>question.id===id)))throw new Error('A question mark override refers to a question outside the selected pool.');
  const target={EASY:input.easyCount,MEDIUM:input.mediumCount,HARD:input.hardCount};
  for(const difficulty of Object.keys(target)){
    const available=selectedPool.filter(q=> (q.difficulty||'MEDIUM')===difficulty).length;
    if(available<target[difficulty])throw new Error(`Not enough approved ${difficulty.toLowerCase()} questions: requested ${target[difficulty]}, available ${available}.`);
  }
  if(input.selectionMode==='randomized'){
    const perDifficulty={};
    for(const level of ['EASY','MEDIUM','HARD']){
      const points=selectedPool.filter(q=>q.difficulty===level).map(q=>assignedPoints(input,q));
      if(points.length&&points.some(value=>Math.abs(value-points[0])>0.001))throw new Error(`Randomized ${level.toLowerCase()} questions must all have the same marks.`);
      perDifficulty[level]=points[0]||0;
    }
    const expected=Object.keys(target).reduce((sum,level)=>sum+target[level]*perDifficulty[level],0);
    if(Math.abs(expected-input.totalPoints)>0.001)throw new Error('Randomized question pools must preserve the configured total marks for every selection.');
    return selectedPool;
  }
  const selected = input.questionIds.length ? selectedPool : Object.keys(target).flatMap(level => selectedPool.filter(q => (q.difficulty || 'MEDIUM') === level).slice(0, target[level]));
  if(selected.length!==input.questionCount||new Set(selected.map(q=>q.id)).size!==selected.length)throw new Error('The fixed question set must contain the exact requested distribution with no duplicates.');
  for(const level of Object.keys(target))if(selected.filter(q=>q.difficulty===level).length!==target[level])throw new Error(`The fixed question set does not contain exactly ${target[level]} ${level.toLowerCase()} questions.`);
  if(input.pointsMode==='custom'){
    const sum=selected.reduce((acc,q)=>acc+assignedPoints(input,q),0);
    if(Math.abs(sum-input.totalPoints)>0.001)throw new Error('Custom marks must add up to the configured total marks.');
  } else if(input.pointsMode==='difficulty') {
    const sum=selected.reduce((acc,q)=>acc+assignedPoints(input,q),0);
    if(Math.abs(sum-input.totalPoints)>0.001)throw new Error('Difficulty marks and question overrides must add up to the configured total marks.');
  } else {
    const each=assignedPoints(input,selected[0]||{});
    if(Math.abs(Math.round(each*100)/100-each)>0.0000001)throw new Error('Equal marks must be divisible to two decimal places.');
    const sum=selected.reduce((acc,q)=>acc+assignedPoints(input,q),0);
    if(Math.abs(sum-input.totalPoints)>0.001)throw new Error('Equal marks and question overrides must add up to the configured total marks.');
  }
  return selected;
}
function assessmentDetails(row) {
  return { id:row.id,title:row.title,description:row.description,instructions:row.instructions,kind:row.assessment_type||row.kind,
    bankId:row.bank_id,questionCount:row.question_count,questionIds:json(row.selected_question_ids,[]),
    allowBackward:Boolean(row.allow_backward),pointsMode:row.points_mode,totalPoints:row.total_points,
    selectionMode:row.selection_mode||'fixed',easyCount:Number(row.easy_count||0),mediumCount:Number(row.medium_count??row.question_count),hardCount:Number(row.hard_count||0),
    marksEasy:Number(row.marks_easy||1),marksMedium:Number(row.marks_medium||2),marksHard:Number(row.marks_hard||3),questionMarkOverrides:json(row.question_mark_overrides,{}),
    subject:row.subject||'',topics:json(row.topics,[]),passingMarks:row.passing_marks==null?null:Number(row.passing_marks),passingPercentage:row.passing_percentage==null?null:Number(row.passing_percentage),
    randomizeQuestions:Boolean(row.randomize_questions),randomizeOptions:Boolean(row.randomize_options),negativeMarkingEnabled:Boolean(row.negative_marking_enabled),
    resultVisibility:row.result_visibility||'manual',resultVisibilityRules:json(row.result_visibility_rules,{}),
    durationMinutes:row.duration_minutes,startAt:row.start_at,endAt:row.end_at,
    attemptLimit:row.attempt_limit,eligibilityYear:row.eligibility_year,status:row.status,category:row.category,difficulty:row.difficulty,
    resultsPublishedAt:row.results_published_at,createdAt:row.created_at,updatedAt:row.updated_at };
}
function withError(handler) {
  return async(req,res,next)=>{
    try{return await handler(req,res);}catch(cause){
      if(cause.status||cause.message==='Question bank not found.'||cause.message.startsWith('Choose enough valid questions')||cause.message.startsWith('Custom question')||cause.message.startsWith('Custom marks')||cause.message.startsWith('Equal points')||cause.message.startsWith('Equal marks')||cause.message.startsWith('Not enough approved')||cause.message.startsWith('The fixed question')||cause.message.startsWith('A selected question')||cause.message.startsWith('Difficulty marks'))return error(res,cause.message,cause.status||400);
      return next(cause);
    }
  };
}
const upload = multer({
  storage:multer.memoryStorage(),limits:{ fileSize:10*1024*1024,files:1,fields:20,parts:25 },
  fileFilter:(req,file,callback) => callback(null,/\.(xlsx|csv)$/i.test(file.originalname))
});

router.get('/admin/banks',adminOnly,adminRead,atomicHandler(async (req,res) => {
  const items = (await statement('SELECT b.*, (SELECT count(*) FROM assessment_bank_questions q WHERE q.bank_id=b.id) question_count FROM assessment_banks b ORDER BY b.updated_at DESC').all());
  res.json({ items:items.map(item => ({ id:item.id,title:item.title,academicYear:item.academic_year,batch:item.batch,description:item.description,questionCount:item.question_count })) });
}));
router.post('/admin/banks',adminOnly,manage,atomicHandler(withError(async (req,res) => {
  const input = parse(bankSchema,req.body,res);
  if (!input) return;
  const id=uuid(),time=now();
  (await statement('INSERT INTO assessment_banks (id,title,academic_year,batch,description,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id,input.title,input.academicYear,input.batch,input.description,req.user.id,time,time));
  (await audit(req.user.id,'assessment.bank_created','assessment-bank',id));
  res.status(201).json({ id });
})));
router.put('/admin/banks/:bankId',adminOnly,manage,atomicHandler(withError(async (req,res) => {
  if (!(await getBank(req.params.bankId))) return error(res,'Question bank not found.',404);
  const input=parse(bankSchema,req.body,res);
  if (!input) return;
  (await statement('UPDATE assessment_banks SET title=?,academic_year=?,batch=?,description=?,updated_at=? WHERE id=?')
    .run(input.title,input.academicYear,input.batch,input.description,now(),req.params.bankId));
  res.json({ ok:true });
})));
router.get('/admin/banks/:bankId/questions',adminOnly,adminRead,atomicHandler(async (req,res) => {
  if (!(await getBank(req.params.bankId))) return error(res,'Question bank not found.',404);
  const filter=parse(z.object({search:optionalText(200),difficulty:z.enum(['EASY','MEDIUM','HARD']).optional(),reviewStatus:z.enum(['pending','approved','rejected','archived']).optional(),subject:optionalText(120),topic:optionalText(120),page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25)}),req.query,res);
  if(!filter)return;
  const clauses=['bank_id=?'],values=[req.params.bankId];
  if(filter.reviewStatus){clauses.push('review_status=?');values.push(filter.reviewStatus);}
  if(filter.difficulty){clauses.push('difficulty=?');values.push(filter.difficulty);}
  if(filter.subject){clauses.push('lower(subject)=lower(?)');values.push(filter.subject);}
  if(filter.topic){clauses.push('lower(topic)=lower(?)');values.push(filter.topic);}
  if(filter.search){clauses.push('(lower(prompt) LIKE lower(?) OR lower(subject) LIKE lower(?) OR lower(topic) LIKE lower(?))');const q='%'+filter.search+'%';values.push(q,q,q);}
  const where=clauses.join(' AND '),total=(await statement(`SELECT count(*) count FROM assessment_bank_questions WHERE ${where}`).get(...values)).count;
  const items=(await statement(`SELECT * FROM assessment_bank_questions WHERE ${where} ORDER BY created_at DESC,id LIMIT ? OFFSET ?`).all(...values,filter.pageSize,(filter.page-1)*filter.pageSize));
  res.json({items:items.map(row=>questionRow(row)),total,page:filter.page,pageSize:filter.pageSize,pages:Math.max(1,Math.ceil(total/filter.pageSize))});
}));
router.get('/admin/banks/:bankId/approved-questions',adminOnly,adminRead,atomicHandler(async(req,res)=>{
  if(!(await getBank(req.params.bankId)))return error(res,'Question bank not found.',404);
  const items=await statement("SELECT * FROM assessment_bank_questions WHERE bank_id=? AND review_status='approved' ORDER BY difficulty,created_at,id LIMIT 10000").all(req.params.bankId);
  const counts={EASY:0,MEDIUM:0,HARD:0};for(const item of items)counts[item.difficulty]=(counts[item.difficulty]||0)+1;
  res.json({items:items.map(row=>questionRow(row)),counts,total:items.length});
}));
async function questionDuplicate(bankId,prompt,excludeId=null){
  const rows=await statement('SELECT id,prompt FROM assessment_bank_questions WHERE bank_id=? AND review_status<>?').all(bankId,'archived');
  const normalized=normalizeAnswer(prompt);
  return rows.find(row=>row.id!==excludeId&&normalizeAnswer(row.prompt)===normalized)||null;
}
function questionSnapshot(input,optionIds){return {...input,optionIds};}
async function recordQuestionVersion(id,version,input,actorId,action,fromStatus,toStatus,reason=''){
  const time=now();
  (await statement('INSERT INTO assessment_question_versions(question_id,version,snapshot,actor_id,created_at) VALUES (?,?,?,?,?)').run(id,version,JSON.stringify(questionSnapshot(input,input.optionIds||[])),actorId,time));
  (await statement('INSERT INTO assessment_question_review_history(question_id,actor_id,action,from_status,to_status,reason,version,created_at) VALUES (?,?,?,?,?,?,?,?)').run(id,actorId,action,fromStatus,toStatus,reason,version,time));
}
async function addQuestion(bankId,input,actorId,reviewStatus='pending',skipDuplicateCheck=false) {
  if(!skipDuplicateCheck&&await questionDuplicate(bankId,input.prompt))throw new Error('Duplicate question already exists in this bank.');
  const id=uuid(),time=now(),optionIds=(input.options||[]).map(()=>uuid());
  (await statement('INSERT INTO assessment_bank_questions (id,bank_id,kind,prompt,options_json,correct_option,points,language,external_url,created_at,updated_at,question_type,correct_options_json,model_answer,negative_points,subject,topic,difficulty,explanation,review_status,created_by,version,option_ids_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,bankId,storageKind(input.kind),input.prompt,JSON.stringify(input.options || []),input.correctOption??null,
      input.points,input.language,input.externalUrl,time,time,input.kind,JSON.stringify(input.correctOptions),input.modelAnswer,input.negativePoints,
      input.subject,input.topic,input.difficulty,input.explanation,reviewStatus,actorId,1,JSON.stringify(optionIds)));
  await recordQuestionVersion(id,1,{...input,optionIds},actorId,'created',null,reviewStatus);
  return id;
}
router.post('/admin/banks/:bankId/questions',adminOnly,manage,atomicHandler(withError(async (req,res) => {
  if (!(await getBank(req.params.bankId))) return error(res,'Question bank not found.',404);
  const input=parse(questionSchema,req.body,res);
  if (!input) return;
  let id;try{id=await addQuestion(req.params.bankId,input,req.user.id);}catch(cause){return error(res,cause.message,409);}
  (await audit(req.user.id,'assessment.question_created','assessment-question',id));
  res.status(201).json({ id });
})));
router.put('/admin/banks/:bankId/questions/:questionId',adminOnly,manage,atomicHandler(withError(async (req,res) => {
  const input=parse(questionSchema,req.body,res);
  if (!input) return;
  const old=(await statement('SELECT * FROM assessment_bank_questions WHERE id=? AND bank_id=?').get(req.params.questionId,req.params.bankId));
  if(!old)return error(res,'Question not found.',404);
  if(await questionDuplicate(req.params.bankId,input.prompt,old.id))return error(res,'Duplicate question already exists in this bank.',409);
  const oldOptions=json(old.options_json,[]),oldIds=json(old.option_ids_json||'[]',[]);
  const optionIds=(input.options||[]).map(value=>{const i=oldOptions.findIndex((item,index)=>item===value&&oldIds[index]);return i>=0?oldIds[i]:uuid();});
  const version=Number(old.version||1)+1,time=now();
  const result=(await statement("UPDATE assessment_bank_questions SET kind=?,prompt=?,options_json=?,correct_option=?,points=?,language=?,external_url=?,updated_at=?,question_type=?,correct_options_json=?,model_answer=?,negative_points=?,subject=?,topic=?,difficulty=?,explanation=?,review_status='pending',reviewed_by=NULL,reviewed_at=NULL,review_reason='',archived_at=NULL,version=?,option_ids_json=? WHERE id=? AND bank_id=?")
    .run(storageKind(input.kind),input.prompt,JSON.stringify(input.options || []),input.correctOption??null,
      input.points,input.language,input.externalUrl,time,input.kind,JSON.stringify(input.correctOptions),input.modelAnswer,input.negativePoints,
      input.subject,input.topic,input.difficulty,input.explanation,version,JSON.stringify(optionIds),req.params.questionId,req.params.bankId));
  if (!result.changes) return error(res,'Question not found.',404);
  await recordQuestionVersion(req.params.questionId,version,{...input,optionIds},req.user.id,'edited',old.review_status,'pending');
  res.json({ ok:true });
})));
router.delete('/admin/banks/:bankId/questions/:questionId',adminOnly,manage,atomicHandler(async (req,res) => {
  const old=(await statement('SELECT review_status,version FROM assessment_bank_questions WHERE id=? AND bank_id=?').get(req.params.questionId,req.params.bankId));
  if(!old)return error(res,'Question not found.',404);
  if(old.review_status==='archived')return res.status(204).end();
  const time=now();
  await statement("UPDATE assessment_bank_questions SET review_status='archived',archived_at=?,review_reason='',updated_at=? WHERE id=? AND bank_id=?").run(time,time,req.params.questionId,req.params.bankId);
  await statement('INSERT INTO assessment_question_review_history(question_id,actor_id,action,from_status,to_status,reason,version,created_at) VALUES (?,?,?,?,?,?,?,?)').run(req.params.questionId,req.user.id,'archived',old.review_status,'archived','',old.version,time);
  res.status(204).end();
}));

router.post('/admin/questions/review-bulk',adminOnly,manage,atomicHandler(async(req,res)=>{
  const input=parse(z.object({questionIds:z.array(z.string().min(1)).min(1).max(500),decision:z.enum(['approved','rejected']),reason:optionalText(1000)}),req.body,res);if(!input)return;
  if(input.decision==='rejected'&&!input.reason.trim())return error(res,'A rejection reason is required.');
  if(new Set(input.questionIds).size!==input.questionIds.length)return error(res,'Duplicate question IDs were supplied.');
  const rows=await statement(`SELECT id,review_status,version FROM assessment_bank_questions WHERE id IN (${input.questionIds.map(()=>'?').join(',')})`).all(...input.questionIds);
  if(rows.length!==input.questionIds.length)return error(res,'One or more questions do not exist.',404);
  const time=now();
  for(const row of rows){
    if(row.review_status==='archived')return error(res,'Archived questions must be restored before review.',409);
    await statement('UPDATE assessment_bank_questions SET review_status=?,reviewed_by=?,reviewed_at=?,review_reason=?,updated_at=? WHERE id=?').run(input.decision,req.user.id,time,input.reason,time,row.id);
    await statement('INSERT INTO assessment_question_review_history(question_id,actor_id,action,from_status,to_status,reason,version,created_at) VALUES (?,?,?,?,?,?,?,?)').run(row.id,req.user.id,input.decision,row.review_status,input.decision,input.reason,row.version,time);
  }
  await audit(req.user.id,'assessment.questions_reviewed','assessment-question',null,{count:rows.length,decision:input.decision});
  res.json({updated:rows.length,status:input.decision});
}));
router.post('/admin/banks/:bankId/questions/:questionId/review',adminOnly,manage,atomicHandler(async(req,res)=>{
  const input=parse(z.object({decision:z.enum(['approved','rejected']),reason:optionalText(1000)}),req.body,res);if(!input)return;
  if(input.decision==='rejected'&&!input.reason.trim())return error(res,'A rejection reason is required.');
  const q=await statement('SELECT id,review_status,version FROM assessment_bank_questions WHERE bank_id=? AND id=?').get(req.params.bankId,req.params.questionId);
  if(!q)return error(res,'Question not found.',404);if(q.review_status==='archived')return error(res,'Restore this archived question before reviewing it.',409);
  const time=now();await statement('UPDATE assessment_bank_questions SET review_status=?,reviewed_by=?,reviewed_at=?,review_reason=?,updated_at=? WHERE id=?').run(input.decision,req.user.id,time,input.reason,time,q.id);
  await statement('INSERT INTO assessment_question_review_history(question_id,actor_id,action,from_status,to_status,reason,version,created_at) VALUES (?,?,?,?,?,?,?,?)').run(q.id,req.user.id,input.decision,q.review_status,input.decision,input.reason,q.version,time);
  await audit(req.user.id,'assessment.question_'+input.decision,'assessment-question',q.id,{reason:input.reason});res.json({ok:true,status:input.decision});
}));
router.post('/admin/banks/:bankId/questions/:questionId/restore',adminOnly,manage,atomicHandler(async(req,res)=>{
  const q=await statement('SELECT id,review_status,version FROM assessment_bank_questions WHERE bank_id=? AND id=?').get(req.params.bankId,req.params.questionId);
  if(!q)return error(res,'Question not found.',404);if(q.review_status!=='archived')return error(res,'Question is not archived.',409);
  const time=now();await statement("UPDATE assessment_bank_questions SET review_status='pending',archived_at=NULL,reviewed_by=NULL,reviewed_at=NULL,review_reason='',updated_at=? WHERE id=?").run(time,q.id);
  await statement('INSERT INTO assessment_question_review_history(question_id,actor_id,action,from_status,to_status,reason,version,created_at) VALUES (?,?,?,?,?,?,?,?)').run(q.id,req.user.id,'restored','archived','pending','',q.version,time);res.json({ok:true,status:'pending'});
}));
router.get('/admin/banks/:bankId/questions/:questionId/history',adminOnly,adminRead,atomicHandler(async(req,res)=>{
  const q=await statement('SELECT * FROM assessment_bank_questions WHERE bank_id=? AND id=?').get(req.params.bankId,req.params.questionId);
  if(!q)return error(res,'Question not found.',404);
  const [versions,history]=await Promise.all([
    statement('SELECT v.version,v.snapshot,v.created_at,u.name actor FROM assessment_question_versions v LEFT JOIN users u ON u.id=v.actor_id WHERE v.question_id=? ORDER BY v.version DESC').all(q.id),
    statement('SELECT h.action,h.from_status,h.to_status,h.reason,h.version,h.created_at,u.name actor FROM assessment_question_review_history h LEFT JOIN users u ON u.id=h.actor_id WHERE h.question_id=? ORDER BY h.id DESC').all(q.id),
  ]);res.setHeader('Cache-Control','private, no-store');res.json({versions,history});
}));

function excelCell(row,index) {
  const raw=row.getCell(index).value;
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'object') throw new Error('Formulas, hyperlinks and embedded cell objects are not accepted.');
  return String(raw).trim();
}
function parseCsv(buffer){
  const text=buffer.toString('utf8').replace(/^\uFEFF/,'');if(text.includes('\0'))throw new Error('CSV contains invalid binary data.');
  const rows=[[]];let value='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'&&text[i+1]==='"'){value+='"';i++;}else if(c==='"')quoted=false;else value+=c;continue;}
    if(c==='"'&&value===''){quoted=true;continue;}
    if(c===','){rows.at(-1).push(value.trim());value='';continue;}
    if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;rows.at(-1).push(value.trim());rows.push([]);value='';continue;}
    value+=c;
  }
  if(quoted)throw new Error('CSV has an unterminated quoted field.');
  rows.at(-1).push(value.trim());
  if(rows.length>1&&!rows.at(-1).some(Boolean))rows.pop();
  if(rows.length>5001)throw new Error('Import up to 5,000 questions at a time.');
  return rows;
}
function normalizeHeading(value){return String(value||'').trim().toLowerCase().replace(/[\s_-]+/g,'');}
function correctIndexes(raw,type,options){
  const tokens=String(raw||'').split(/[;,|]/).map(v=>v.trim()).filter(Boolean);
  const indexOf=token=>{
    const upper=token.toUpperCase();if(/^[A-D]$/.test(upper))return 'ABCD'.indexOf(upper);
    if(/^[1-4]$/.test(token))return Number(token)-1;
    return options.findIndex(option=>option.toLowerCase()===token.toLowerCase());
  };
  if(type==='true_false'){
    const value=String(raw||'').trim().toLowerCase();return {correctOption:['false','f','0','2'].includes(value)?1:['true','t','1'].includes(value)?0:null,correctOptions:[]};
  }
  if(type==='multiple_select')return {correctOption:null,correctOptions:tokens.map(indexOf)};
  return {correctOption:tokens.length?indexOf(tokens[0]):null,correctOptions:[]};
}
function workbookCandidate(raw,rowNumber){
  const type=String(raw.type||'').trim().toLowerCase().replace(/[\s-]+/g,'_');
  const difficulty=String(raw.difficulty||'').trim().toUpperCase();
  const kind=questionTypes.includes(type)?type:null;
  const options=[raw.optiona||'',raw.optionb||'',raw.optionc||'',raw.optiond||''];
  const answer=correctIndexes(raw.correctanswer,kind,options);
  return {kind,difficulty,subject:raw.subject||'',topic:raw.topic||'',explanation:raw.explanation||'',prompt:raw.question||'',points:Number(raw.points),
    options,correctOption:answer.correctOption,correctOptions:answer.correctOptions,
    modelAnswer:raw.modelanswer||(['short_answer','descriptive','coding'].includes(kind)?raw.correctanswer||'':''),
    negativePoints:Number(raw.negativepoints||0),language:raw.language||'',externalUrl:raw.externalurl||'',sourceRow:rowNumber};
}
function workbookRows(rows){
  if(!rows.length)throw new Error('The uploaded file is empty.');
  const headings={};rows[0].forEach((value,index)=>{const key=normalizeHeading(value);if(key)headings[key]=index;});
  const required=['question','type','difficulty','points','optiona','optionb','optionc','optiond','correctanswer'];
  if(required.some(name=>headings[name]===undefined))throw new Error('Template columns must include Question, Type, Difficulty, Option A-D, Correct Answer and Points.');
  const items=[],issues=[];
  for(let i=1;i<rows.length;i++){
    const rowNumber=i+1,row=rows[i],raw=Object.fromEntries(Object.entries(headings).map(([key,index])=>[key,String(row[index]??'').trim()]));
    if(!Object.values(raw).some(Boolean)){issues.push({row:rowNumber,error:'Empty row. Remove it or enter a complete question.'});continue;}
    const candidate=workbookCandidate(raw,rowNumber),result=questionSchema.safeParse(candidate);
    if(result.success)items.push({...result.data,sourceRow:rowNumber});
    else issues.push({row:rowNumber,error:result.error.issues.map(issue=>issue.message).join(' ')});
  }
  if(!items.length&&!issues.length)issues.push({row:2,error:'No questions found.'});
  return {items,issues,total:rows.length-1};
}
async function parseWorkbook(buffer,extension) {
  if(extension==='.csv')return workbookRows(parseCsv(buffer));
  if(buffer.length<4||buffer[0]!==0x50||buffer[1]!==0x4b)throw new Error('The .xlsx upload is not a valid Excel workbook.');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const sheet = book.worksheets[0];
  if (!sheet) throw new Error('The workbook has no worksheet.');
  if (sheet.rowCount > 5001) throw new Error('Import up to 5,000 questions at a time.');
  const rows=[];
  for(let number=1;number<=sheet.rowCount;number++){
    const row=sheet.getRow(number),values=[];
    let max=0;row.eachCell({includeEmpty:false},(_cell,index)=>{max=Math.max(max,index);});
    for(let index=1;index<=max;index++)values.push(excelCell(row,index));
    rows.push(values);
  }
  return workbookRows(rows);
}
async function acceptExcel(req,res,persist) {
  if (!(await getBank(req.params.bankId))) return error(res,'Question bank not found.',404);
  if (!req.file) return error(res,'Choose a .xlsx or .csv file, maximum 10 MB.');
  try {
    const extension=req.file.originalname.toLowerCase().endsWith('.csv')?'.csv':'.xlsx';
    const { items,issues,total }=await parseWorkbook(req.file.buffer,extension);
    const known=new Set((await statement("SELECT prompt FROM assessment_bank_questions WHERE bank_id=? AND review_status<>'archived'").all(req.params.bankId)).map(q=>normalizeAnswer(q.prompt)));
    const duplicateRows=new Set();
    for (const question of items) {
      const key=normalizeAnswer(question.prompt);
      if (known.has(key)){issues.push({row:question.sourceRow,error:'Duplicate question in this workbook or bank.'});duplicateRows.add(question.sourceRow);}
      known.add(key);
    }
    const validItems=items.filter(item=>!duplicateRows.has(item.sourceRow)),difficultyCounts={EASY:0,MEDIUM:0,HARD:0};
    for(const item of validItems)difficultyCounts[item.difficulty]++;
    const summary={total,valid:validItems.length,invalid:issues.length,duplicates:duplicateRows.size,difficultyCounts,issues};
    if (issues.length) return res.status(400).json({ error:'Fix every rejected row before importing. No questions were imported.',...summary,items:validItems });
    if (persist) {
      (await transaction(async () => {
        for (const question of validItems) (await addQuestion(req.params.bankId,question,req.user.id,'pending',true));
        (await statement('UPDATE assessment_banks SET updated_at=? WHERE id=?').run(now(),req.params.bankId));
        (await audit(req.user.id,'assessment.questions_imported','assessment-bank',req.params.bankId,{ count:validItems.length }));
      })());
      return res.status(201).json({ count:validItems.length,status:'pending_review',...summary });
    }
    return res.json({...summary,items:validItems});
  } catch (cause) {
    return error(res,'Invalid question upload: '+cause.message);
  }
}
router.post('/admin/banks/:bankId/import-preview',adminOnly,manage,upload.single('file'),atomicHandler(async (req,res) => (await acceptExcel(req,res,false))));
router.post('/admin/banks/:bankId/import',adminOnly,manage,upload.single('file'),atomicHandler(async (req,res) => (await acceptExcel(req,res,true))));
router.get('/admin/banks/:bankId/csv-template',adminOnly,adminRead,atomicHandler(async(req,res)=>{
  if(!(await getBank(req.params.bankId)))return error(res,'Question bank not found.',404);
  res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition','attachment; filename="ai-club-question-template.csv"');res.setHeader('Cache-Control','private, no-store');
  res.send('Question,Type,Difficulty,Option A,Option B,Option C,Option D,Correct Answer,Points,Negative Points,Subject,Topic,Explanation,Model Answer,Language,External URL\r\n');
}));
router.get('/admin/excel-template',adminOnly,adminRead,atomicHandler(withError(async (req,res) => {
  const workbook=new ExcelJS.Workbook();
  const sheet=workbook.addWorksheet('Questions');
  sheet.addRow(['Question','Type','Difficulty','Option A','Option B','Option C','Option D','Correct Answer','Points','Negative Points','Subject','Topic','Explanation','Model Answer','Language','External URL']);
  sheet.addRow(['What does AI stand for?','mcq','EASY','Artificial Intelligence','Automatic Internet','Applied Input','None','A',1,0,'AI Fundamentals','AI','AI is the simulation of human intelligence.','','','']);
  sheet.addRow(['Write a function that returns the sum of two numbers.','coding','HARD','','','','','',3,0,'Programming','Functions','','','Python','']);
  sheet.getRow(1).font={ bold:true };
  const buffer=await workbook.xlsx.writeBuffer();
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition','attachment; filename="ai-club-question-template.xlsx"');
  res.setHeader('Cache-Control','private, no-store');
  res.send(Buffer.from(buffer));
})));

router.get('/admin/assignment-options',adminOnly,manage,atomicHandler(async (req,res)=>res.json({students:(await students()),groups:(await groups())})));
router.post('/admin/assignment-options/resolve',adminOnly,manage,atomicHandler(async(req,res)=>{
  const input=parse(z.object({identifiers:z.array(z.string().trim().min(1).max(160)).min(1).max(10000)}),req.body,res);if(!input)return;
  const directory=await students(),active=directory.filter(s=>s.status==='active'),index=new Map();
  for(const student of active)for(const value of [student.id,student.member_id,student.email])if(value)index.set(String(value).toLowerCase(),student);
  const ids=[],seen=new Set(),unknown=[],duplicates=[];
  for(const original of input.identifiers){const token=original.trim(),student=index.get(token.toLowerCase());if(!student){unknown.push(token);continue;}if(seen.has(student.id)){duplicates.push(token);continue;}seen.add(student.id);ids.push(student.id);}
  res.json({studentIds:ids,unknown,duplicates,activeCount:active.length});
}));
router.post('/admin/assignment-options/import',adminOnly,manage,upload.single('file'),atomicHandler(async(req,res)=>{
  if(!req.file)return error(res,'Choose a .csv or .xlsx file, maximum 10 MB.');
  const extension=req.file.originalname.toLowerCase().endsWith('.csv')?'.csv':'.xlsx';let rows;
  try{
    if(extension==='.csv')rows=parseCsv(req.file.buffer);
    else{
      if(req.file.buffer.length<4||req.file.buffer[0]!==0x50||req.file.buffer[1]!==0x4b)throw new Error('The .xlsx upload is not a valid Excel workbook.');
      const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(req.file.buffer);const sheet=workbook.worksheets[0];if(!sheet)throw new Error('The workbook has no worksheet.');if(sheet.rowCount>5001)throw new Error('Import up to 5,000 student IDs at a time.');
      rows=[];for(let i=1;i<=sheet.rowCount;i++){const row=sheet.getRow(i),values=[];let max=0;row.eachCell({includeEmpty:false},(_cell,index)=>{max=Math.max(max,index);});for(let col=1;col<=max;col++)values.push(excelCell(row,col));rows.push(values);}
    }
    const header=rows[0]?.map(normalizeHeading)||[],column=header.findIndex(value=>['studentid','memberid','registernumber','registerno','email','id'].includes(value));
    const start=column>=0?1:0,index=column>=0?column:0,identifiers=[];
    for(let i=start;i<rows.length;i++){const value=String(rows[i]?.[index]||'').trim();if(value)identifiers.push(value);}
    if(!identifiers.length)return error(res,'The file contains no student IDs or register numbers.');
    if(identifiers.length>5000)return error(res,'Import up to 5,000 student IDs at a time.');
    const directory=await students(),active=directory.filter(s=>s.status==='active'),lookup=new Map();
    for(const student of active)for(const value of [student.id,student.member_id,student.email])if(value)lookup.set(String(value).toLowerCase(),student);
    const studentIds=[],unknown=[],duplicates=[],seen=new Set();
    for(const identifier of identifiers){const student=lookup.get(identifier.toLowerCase());if(!student){unknown.push(identifier);continue;}if(seen.has(student.id)){duplicates.push(identifier);continue;}seen.add(student.id);studentIds.push(student.id);}
    res.json({studentIds,unknown,duplicates,total:identifiers.length});
  }catch(cause){return error(res,'Invalid student import file: '+cause.message);}
}));
router.post('/admin/student-groups',adminOnly,manage,atomicHandler(async (req,res)=>{
  const input=parse(z.object({name:text(100),batch:optionalText(60),studentIds:z.array(z.string()).min(1).max(10000)}),req.body,res);
  if(!input)return;
  try{res.status(201).json({id:(await saveGroup(input))});}catch(cause){return error(res,cause.code==='23505'?'Group name already exists.':cause.message);}
}));
router.get('/admin/:id/assigned-students',adminOnly,adminRead,atomicHandler(async (req,res)=>{
  const a=(await getAssessment(req.params.id));if(!a)return error(res,'Assessment not found.',404);
  for(const attempt of (await statement("SELECT * FROM assessment_attempts WHERE assessment_id=? AND status='in_progress'").all(a.id)))(await maybeExpire(attempt));
  res.json({items:(await assignmentRoster(a))});
}));
const reviewFilterSchema=z.object({search:optionalText(200),department:optionalText(120),year:optionalText(2),assessment:optionalText(100),status:optionalText(50),format:z.enum(['xlsx','csv','pdf']).optional()});
router.get('/admin/review',adminOnly,adminRead,atomicHandler(async (req,res)=>{
  const filters=parse(reviewFilterSchema,req.query,res);if(!filters)return;
  (await expireDueAttempts());res.setHeader('Cache-Control','private, no-store');res.json((await reviewOverview(filters)));
}));
router.get('/admin/review/export',adminOnly,adminRead,atomicHandler(withError(async(req,res)=>{
  const filters=parse(reviewFilterSchema,req.query,res);if(!filters)return;
  (await expireDueAttempts());const rows=(await reviewOverview(filters)).rows;
  if(rows.length>20000)return error(res,'Narrow your filters before exporting (maximum 20,000 rows).');
  const format=filters.format||'xlsx';
  const headers=['Student name','Student ID','Register number','Assessment','Department','Batch','Section','Academic year','Attempt','Status','Maximum marks','Marks obtained','Percentage','Submission date','Evaluation status'];
  if(format==='csv'){
    const csvCell=value=>'"'+String(value??'').replaceAll('"','""')+'"';
    const content=[headers,...rows.map(row=>[row.studentName,row.studentId,row.memberId,row.assessmentName,row.department,row.batch,row.section,row.academicYear,row.attemptNumber,row.status,row.totalPoints,row.score,row.percentage,row.submittedAt,row.status])].map(row=>row.map(csvCell).join(',')).join('\r\n');
    res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition','attachment; filename="assessment-results.csv"');res.setHeader('Cache-Control','private, no-store');return res.send('\uFEFF'+content);
  }
  if(format==='pdf'){
    const doc=new PDFDocument({margin:36,size:'A4',layout:'landscape'}),chunks=[];doc.on('data',chunk=>chunks.push(chunk));
    const done=new Promise((resolve,reject)=>{doc.on('end',resolve);doc.on('error',reject);});
    doc.fontSize(16).text('Assessment results report');doc.moveDown(.5).fontSize(8);
    for(const row of rows)doc.text(`${row.studentName||''} | ${row.memberId||''} | ${row.assessmentName||''} | ${row.status||''} | ${row.score??'Pending'} / ${row.totalPoints} | ${row.percentage??'—'}% | ${row.submittedAt||'—'}`);
    doc.end();await done;res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="assessment-results.pdf"');res.setHeader('Cache-Control','private, no-store');return res.send(Buffer.concat(chunks));
  }
  const file=await exportReview(rows);res.setHeader('Cache-Control','private, no-store');res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition','attachment; filename="assessment-results.xlsx"');res.send(file);
})));
router.get('/admin/review/student/:studentId',adminOnly,adminRead,atomicHandler(async (req,res)=>{
  const student=(await statement("SELECT u.id,u.name,u.member_id,p.department,p.academic_year FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id WHERE u.id=? AND u.role='student'").get(req.params.studentId));
  if(!student)return error(res,'Student not found.',404);
  (await expireDueAttempts());res.setHeader('Cache-Control','private, no-store');res.json({student,items:(await studentHistory(student.id))});
}));
router.get('/admin',adminOnly,adminRead,atomicHandler(async (req,res) => {
  for(const attempt of (await statement("SELECT * FROM assessment_attempts WHERE status='in_progress'").all()))(await maybeExpire(attempt));
  const items=(await statement('SELECT a.*,b.title bank_title,b.academic_year bank_year,b.batch bank_batch,(SELECT count(*) FROM assessment_attempts t WHERE t.assessment_id=a.id) attempt_count FROM assessments a LEFT JOIN assessment_banks b ON b.id=a.bank_id ORDER BY a.created_at DESC').all());
  res.json({ items:(await mapSequential(items,async row => ({ ...assessmentDetails(row),assignment:assignmentDetails(row),category:row.category,difficulty:row.difficulty,assignedCount:(await assignmentRoster(row)).length,completedCount:(await assignmentRoster(row)).filter(s=>s.completion==='completed').length,bankTitle:row.bank_title,bankYear:row.bank_year,bankBatch:row.bank_batch,attemptCount:row.attempt_count }))) });
}));
router.get('/admin/:id',adminOnly,adminRead,atomicHandler(async (req,res) => {
  const row=(await getAssessment(req.params.id));
  if (!row) return error(res,'Assessment not found.',404);
  const questions=(await statement('SELECT * FROM assessment_questions WHERE assessment_id=? ORDER BY position').all(row.id)).map(q=>questionRow(q));
  res.json({ assessment:{...assessmentDetails(row),assignment:assignmentDetails(row),category:row.category,difficulty:row.difficulty},questions });
}));
async function saveAssessment(req,res,isUpdate) {
  const input=parse(assessmentSchema,req.body,res);
  if (!input) return;
  const old=isUpdate ? (await getAssessment(req.params.id)) : null;
  if (isUpdate && !old) return error(res,'Assessment not found.',404);
  if (old && old.status !== 'draft') return error(res,'Only drafts may be edited.',409);
  if(!(await getBank(input.bankId)))return error(res,'Question bank not found.');
  const assignment=input.assignment || (old?assignmentDetails(old):assignmentSchema.parse({}));
  let ids;try{ids=(await resolveAssignment(assignment,input.eligibilityYear));}catch(cause){return error(res,cause.message);}
  const id=old?.id || uuid(),time=now();
  const values=[input.title,input.description,input.instructions,input.kind==='mixed'?'mcq':storageKind(input.kind),input.bankId,input.questionCount,
    input.allowBackward,input.pointsMode,input.totalPoints,input.durationMinutes,input.startAt,input.endAt,
    input.attemptLimit,input.eligibilityYear,JSON.stringify(input.questionIds),time];
  (await transaction(async ()=>{
  if (old) {
    (await statement('UPDATE assessments SET title=?,description=?,instructions=?,kind=?,bank_id=?,question_count=?,allow_backward=?,points_mode=?,total_points=?,duration_minutes=?,start_at=?,end_at=?,attempt_limit=?,eligibility_year=?,selected_question_ids=?,updated_at=? WHERE id=?')
      .run(...values,id));
  } else {
    (await statement('INSERT INTO assessments (id,title,description,instructions,kind,bank_id,question_count,allow_backward,points_mode,total_points,duration_minutes,start_at,end_at,attempt_limit,eligibility_year,selected_question_ids,updated_at,created_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id,...values,time,req.user.id));
  }
  await statement(`UPDATE assessments SET selection_mode=?,easy_count=?,medium_count=?,hard_count=?,marks_easy=?,marks_medium=?,marks_hard=?,
    question_mark_overrides=?,subject=?,topics=?,passing_marks=?,passing_percentage=?,randomize_questions=?,randomize_options=?,
    negative_marking_enabled=?,result_visibility=?,result_visibility_rules=? WHERE id=?`).run(
    input.selectionMode,input.easyCount,input.mediumCount,input.hardCount,input.marksEasy,input.marksMedium,input.marksHard,
    JSON.stringify(input.questionMarkOverrides),input.subject,JSON.stringify(input.topics),input.passingMarks,input.passingPercentage,
    input.randomizeQuestions,input.randomizeOptions,input.negativeMarkingEnabled,input.resultVisibility,JSON.stringify(input.resultVisibilityRules),id);
  (await storeAssignment(id,assignment,ids));
  (await statement('UPDATE assessments SET category=?,difficulty=?,assessment_type=? WHERE id=?').run(input.category,input.difficulty,input.kind,id));
  (await audit(req.user.id,old?'assessment.updated':'assessment.created','assessment',id));
  })());
  return res.status(old?200:201).json({ id });
}
router.post('/admin',adminOnly,manage,atomicHandler(withError(async (req,res) => (await saveAssessment(req,res,false)))));
router.put('/admin/:id',adminOnly,manage,atomicHandler(withError(async (req,res) => (await saveAssessment(req,res,true)))));
router.post('/admin/preview',adminOnly,manage,atomicHandler(withError(async(req,res)=>{
  const input=parse(assessmentSchema,req.body,res);if(!input)return;
  const pool=await selectedQuestions(input);let questions=pool;
  if(input.selectionMode==='randomized')questions=['EASY','MEDIUM','HARD'].flatMap(level=>shuffle(pool.filter(q=>q.difficulty===level)).slice(0,input[{EASY:'easyCount',MEDIUM:'mediumCount',HARD:'hardCount'}[level]]));
  if(input.randomizeQuestions)questions=shuffle(questions);
  const items=questions.map((question,position)=>({...questionRow(question),position,points:assignedPoints(input,question)}));
  res.setHeader('Cache-Control','private, no-store');res.json({items,totalQuestions:items.length,totalMarks:items.reduce((sum,q)=>sum+q.points,0),distribution:Object.fromEntries(['EASY','MEDIUM','HARD'].map(level=>[level,items.filter(q=>q.difficulty===level).length]))});
})));
router.post('/admin/:id/publish',adminOnly,manage,atomicHandler(withError(async (req,res) => {
  const assessment=(await getAssessment(req.params.id));
  if (!assessment) return error(res,'Assessment not found.',404);
  if (!['draft','unpublished'].includes(assessment.status)) return error(res,'Only draft or unpublished assessments may be published.',409);
  const input={ bankId:assessment.bank_id,kind:assessment.assessment_type||assessment.kind,questionCount:assessment.question_count,
    questionIds:json(assessment.selected_question_ids,[]),pointsMode:assessment.points_mode,totalPoints:Number(assessment.total_points),
    selectionMode:assessment.selection_mode||'fixed',easyCount:Number(assessment.easy_count||0),mediumCount:Number(assessment.medium_count||0),hardCount:Number(assessment.hard_count||0),
    marksEasy:Number(assessment.marks_easy||1),marksMedium:Number(assessment.marks_medium||2),marksHard:Number(assessment.marks_hard||3),
    questionMarkOverrides:json(assessment.question_mark_overrides,{}),subject:assessment.subject||'',topics:json(assessment.topics,[]),
    randomizeOptions:Boolean(assessment.randomize_options),negativeMarkingEnabled:Boolean(assessment.negative_marking_enabled)};
  const distribution=input.easyCount+input.mediumCount+input.hardCount;
  if(distribution!==input.questionCount)return error(res,`Difficulty distribution must total ${input.questionCount} questions (Easy ${input.easyCount} + Medium ${input.mediumCount} + Hard ${input.hardCount} = ${distribution}).`);
  if(assessment.passing_marks!=null&&Number(assessment.passing_marks)>Number(assessment.total_points))return error(res,'Passing marks cannot exceed total marks.');
  const selected=assessment.status==='draft'?(await selectedQuestions(input)):[];
  if(assessment.status==='unpublished'){
    const frozen=await statement('SELECT difficulty,points FROM assessment_questions WHERE assessment_id=? ORDER BY position').all(assessment.id),counts={EASY:0,MEDIUM:0,HARD:0};
    for(const q of frozen)counts[q.difficulty||'MEDIUM']++;
    for(const level of ['EASY','MEDIUM','HARD'])if(counts[level]<input[{EASY:'easyCount',MEDIUM:'mediumCount',HARD:'hardCount'}[level]])return error(res,`The frozen ${level.toLowerCase()} question pool is incomplete.`,409);
    if(input.selectionMode==='fixed'&&(frozen.length!==input.questionCount||Object.keys(counts).some(level=>counts[level]!==input[{EASY:'easyCount',MEDIUM:'mediumCount',HARD:'hardCount'}[level]])))return error(res,'The frozen fixed question set no longer matches the required difficulty distribution.',409);
    if(input.selectionMode==='randomized')for(const level of ['EASY','MEDIUM','HARD']){
      const points=frozen.filter(q=>q.difficulty===level).map(q=>Number(q.points));
      if(points.length&&points.some(value=>Math.abs(value-points[0])>0.001))return error(res,`The frozen randomized ${level.toLowerCase()} pool has inconsistent marks.`,409);
    }
    const marks=input.selectionMode==='randomized'?['EASY','MEDIUM','HARD'].reduce((sum,level)=>sum+input[{EASY:'easyCount',MEDIUM:'mediumCount',HARD:'hardCount'}[level]]*Number(frozen.find(q=>q.difficulty===level)?.points||0),0):frozen.reduce((sum,q)=>sum+Number(q.points),0);
    if(Math.abs(marks-input.totalPoints)>0.001)return error(res,'The frozen question set no longer matches the configured total marks.',409);
  }
  const assignment=assignmentDetails(assessment);
  let ids;try{ids=assessment.status==='unpublished'&&assignment.mode!=='legacy'?(await statement('SELECT student_id FROM assessment_assigned_students WHERE assessment_id=?').pluck().all(assessment.id)):(await resolveAssignment(assignment,assessment.eligibility_year));}catch(cause){return error(res,cause.message);}
  if(assignment.mode!=='legacy'&&!ids.length)return error(res,'No active students to assign.');
  (await transaction(async () => {
    if(assessment.status==='draft')(await storeAssignment(assessment.id,assignment,ids));
    (await forEachSequential(selected,async (question,index) => {
      const points=assignedPoints(input,question);
      const optionIds=questionOptionIds(question);
      const correctOptionId=question.correct_option==null?null:optionIds[question.correct_option]||null;
      const correctOptionIds=json(question.correct_options_json||'[]',[]).map(i=>optionIds[i]).filter(Boolean);
      (await statement('INSERT INTO assessment_questions (id,assessment_id,source_question_id,position,kind,prompt,options_json,correct_option,points,language,external_url,question_type,correct_options_json,model_answer,negative_points,subject,topic,difficulty,explanation,question_version,option_ids_json,correct_option_id,correct_option_ids_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(uuid(),assessment.id,question.id,index,question.kind,question.prompt,question.options_json,
          question.correct_option,points,question.language,question.external_url,kindOf(question),question.correct_options_json,question.model_answer,
          input.negativeMarkingEnabled?Math.min(points,question.negative_points||0):0,question.subject||'',question.topic||'',question.difficulty||'MEDIUM',question.explanation||'',
          Number(question.version||1),JSON.stringify(optionIds),correctOptionId,JSON.stringify(correctOptionIds)));
    }));
    (await statement("UPDATE assessments SET status='published',updated_at=? WHERE id=?").run(now(),assessment.id));
    (await audit(req.user.id,'assessment.assigned','assessment',assessment.id,{mode:assignment.mode,count:ids.length}));
    (await audit(req.user.id,'assessment.published','assessment',assessment.id));
    const active=(await students()).filter(s=>s.status==='active');
    for(const recipient of active.filter(s=>ids.includes(s.id)))await addNotification({query},{type:'assessment_update',title:'New assessment available',body:assessment.title.slice(0,180),link:'/student/assessments',actorId:req.user.id,recipientId:recipient.id});
  })());
  res.json({ ok:true });
})));
router.post('/admin/:id/duplicate',adminOnly,manage,atomicHandler(async (req,res)=>{
  const a=(await getAssessment(req.params.id));if(!a)return error(res,'Assessment not found.',404);
  const id=uuid(),time=now(),title=(a.title.slice(0,153)+' (copy)'),assignment=assignmentDetails(a);
  let ids;try{ids=(await resolveAssignment(assignment,a.eligibility_year));}catch(cause){return error(res,cause.message);}
  try{(await transaction(async ()=>{
    let bankId=a.bank_id,questionIds=json(a.selected_question_ids,[]);
    const snapshot=(await statement('SELECT * FROM assessment_questions WHERE assessment_id=? ORDER BY position').all(a.id)),idMap={};
    if(snapshot.length){
      bankId=uuid();(await statement('INSERT INTO assessment_banks(id,title,description,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(bankId,title.slice(0,120),'Copied from immutable assessment snapshot',req.user.id,time,time));
      questionIds=(await mapSequential(snapshot,async q=>{const copied=await addQuestion(bankId,{...questionRow(q),points:q.points},req.user.id,'approved');idMap[q.source_question_id||q.id]=copied;return copied;}));
    }
    if(!(await getBank(bankId)))throw new Error('The source question bank is unavailable.');
    const oldOverrides=json(a.question_mark_overrides,{}),questionMarkOverrides=Object.fromEntries(Object.entries(oldOverrides).filter(([oldId])=>idMap[oldId]).map(([oldId,marks])=>[idMap[oldId],marks]));
    (await statement(`INSERT INTO assessments (id,title,description,instructions,kind,bank_id,question_count,allow_backward,points_mode,total_points,duration_minutes,attempt_limit,eligibility_year,selected_question_ids,created_at,updated_at,created_by,category,difficulty,assessment_type,
      selection_mode,easy_count,medium_count,hard_count,marks_easy,marks_medium,marks_hard,question_mark_overrides,subject,topics,passing_marks,passing_percentage,randomize_questions,randomize_options,negative_marking_enabled,result_visibility,result_visibility_rules)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,title,a.description,a.instructions,a.kind,bankId,a.question_count,a.allow_backward,a.points_mode,a.total_points,a.duration_minutes,a.attempt_limit,a.eligibility_year,JSON.stringify(questionIds),time,time,req.user.id,a.category,a.difficulty,a.assessment_type,
      a.selection_mode,a.easy_count,a.medium_count,a.hard_count,a.marks_easy,a.marks_medium,a.marks_hard,JSON.stringify(questionMarkOverrides),a.subject,a.topics,a.passing_marks,a.passing_percentage,a.randomize_questions,a.randomize_options,a.negative_marking_enabled,a.result_visibility,a.result_visibility_rules));
    (await storeAssignment(id,assignment,ids));(await audit(req.user.id,'assessment.duplicated','assessment',id,{sourceId:a.id}));
  })());res.status(201).json({id});}catch(cause){return error(res,cause.message);}
}));
router.post('/admin/:id/unpublish',adminOnly,manage,atomicHandler(async (req,res)=>{
  const a=(await getAssessment(req.params.id));if(!a||a.status!=='published')return error(res,'Only published assessments can be unpublished.',409);
  (await transaction(async ()=>{
    for(const attempt of (await statement("SELECT * FROM assessment_attempts WHERE assessment_id=? AND status='in_progress'").all(a.id)))(await finishAttempt(attempt));
    (await statement("UPDATE assessments SET status='unpublished',updated_at=? WHERE id=?").run(now(),a.id));
    (await audit(req.user.id,'assessment.unpublished','assessment',a.id));
  })());res.json({ok:true});
}));
router.delete('/admin/:id',adminOnly,manage,atomicHandler(async (req,res)=>{
  const a=(await getAssessment(req.params.id));if(!a)return error(res,'Assessment not found.',404);
  if(a.status==='published'||(await statement('SELECT 1 FROM assessment_attempts WHERE assessment_id=? LIMIT 1').get(a.id)))return error(res,'Unpublish first, or archive if attempts exist.',409);
  (await transaction(async ()=>{(await statement('DELETE FROM assessments WHERE id=?').run(a.id));(await audit(req.user.id,'assessment.deleted','assessment',a.id));})());res.status(204).end();
}));
router.post('/admin/:id/close',adminOnly,manage,atomicHandler(async (req,res) => {
  const assessment=(await getAssessment(req.params.id));
  if (!assessment) return error(res,'Assessment not found.',404);
  if (assessment.status!=='published') return error(res,'Only published assessments can be closed.',409);
  (await transaction(async () => {
    (await statement("UPDATE assessments SET status='closed',updated_at=? WHERE id=?").run(now(),assessment.id));
    for (const attempt of (await statement("SELECT * FROM assessment_attempts WHERE assessment_id=? AND status='in_progress'").all(assessment.id))) (await finishAttempt(attempt));
    if(assessment.result_visibility==='after_closure'){
      const pending=await statement("SELECT count(*) count FROM assessment_attempts WHERE assessment_id=? AND status='submitted' AND (evaluation_completed_at IS NULL OR graded_at IS NULL)").get(assessment.id);
      if(!Number(pending.count))await publishEvaluations(await getAssessment(assessment.id),req.user.id);
    }
    (await audit(req.user.id,'assessment.closed','assessment',assessment.id));
  })());
  res.json({ ok:true });
}));
router.post('/admin/:id/open',adminOnly,manage,atomicHandler(async(req,res)=>{
  const assessment=await getAssessment(req.params.id);if(!assessment||assessment.status!=='published')return error(res,'Only published assessments can be opened manually.',409);
  if(assessment.end_at&&Date.parse(assessment.end_at)<=Date.now())return error(res,'The configured end time has passed; edit a draft or duplicate this assessment to reopen it.',409);
  await statement('UPDATE assessments SET start_at=NULL,updated_at=? WHERE id=?').run(now(),assessment.id);
  await audit(req.user.id,'assessment.opened_manually','assessment',assessment.id);res.json({ok:true});
}));
router.post('/admin/:id/cancel',adminOnly,manage,atomicHandler(async(req,res)=>{
  const assessment=await getAssessment(req.params.id);if(!assessment||['archived','cancelled'].includes(assessment.status))return error(res,'This assessment cannot be cancelled.',409);
  await transaction(async()=>{
    await statement("UPDATE assessments SET status='cancelled',updated_at=? WHERE id=?").run(now(),assessment.id);
    for(const attempt of await statement("SELECT * FROM assessment_attempts WHERE assessment_id=? AND status='in_progress'").all(assessment.id))await finishAttempt(attempt,now(),'cancelled_by_admin');
    await audit(req.user.id,'assessment.cancelled','assessment',assessment.id);
  });res.json({ok:true});
}));
router.post('/admin/:id/archive',adminOnly,manage,atomicHandler(async (req,res) => {
  const assessment=(await getAssessment(req.params.id));
  if (!assessment || !['closed','draft','cancelled'].includes(assessment.status)) return error(res,'Only draft, closed or cancelled assessments can be archived.',409);
  (await statement("UPDATE assessments SET status='archived',updated_at=? WHERE id=?").run(now(),assessment.id));
  res.json({ ok:true });
}));
router.get('/admin/:id/attempts',adminOnly,adminRead,atomicHandler(async (req,res) => {
  const assessment=(await getAssessment(req.params.id));
  if (!assessment) return error(res,'Assessment not found.',404);
  const items=(await statement('SELECT t.*,u.member_id,u.name FROM assessment_attempts t JOIN users u ON u.id=t.student_id WHERE t.assessment_id=? ORDER BY t.started_at DESC').all(assessment.id));
  res.json({ assessment:assessmentDetails(assessment),items:items.map(t => ({
    id:t.id,studentId:t.student_id,memberId:t.member_id,studentName:t.name,attemptNumber:t.attempt_number,
    startedAt:t.started_at,submittedAt:t.submitted_at,status:t.status,score:t.score,gradedAt:t.graded_at
  })) });
}));
router.get('/admin/attempts/:attemptId',adminOnly,adminRead,atomicHandler(async (req,res) => {
  const attempt=(await statement('SELECT * FROM assessment_attempts WHERE id=?').get(req.params.attemptId));
  if (!attempt) return error(res,'Attempt not found.',404);
  const settled=(await maybeExpire(attempt)),assessment=(await getAssessment(settled.assessment_id));
  const student=(await statement('SELECT u.id,u.name,u.member_id,p.department,p.academic_year,p.batch,p.section,p.team FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id WHERE u.id=?').get(settled.student_id));
  const questions=(await reviewQuestions(settled));
  const history=(await statement('SELECT h.id,h.action,h.version,h.reason,h.created_at,u.name actor FROM assessment_evaluation_history h LEFT JOIN users u ON u.id=h.actor_id WHERE h.attempt_id=? ORDER BY h.id DESC').all(settled.id));
  const {published_evaluation:_publishedEvaluation,...safeAttempt}=settled;
  const difficultyPerformance=Object.fromEntries(['EASY','MEDIUM','HARD'].map(level=>{
    const group=questions.filter(q=>q.difficulty===level);
    return [level,{assigned:group.length,correct:group.filter(q=>q.response_status==='correct').length,maxMarks:group.reduce((sum,q)=>sum+Number(q.points),0),obtainedMarks:group.reduce((sum,q)=>sum+Number(q.awarded_points||0)-Number(q.deducted_points||0),0)}];
  }));
  res.setHeader('Cache-Control','private, no-store');
  res.json({attempt:safeAttempt,assessment:assessmentDetails(assessment),student,history,publication:publishedState(settled)?{version:publishedState(settled).version,score:publishedState(settled).score}:null,evaluationStatus:evaluationStatus(settled,assessment),percentage:percentage(settled.score,assessment.total_points),passed:settled.score==null?null:(assessment.passing_marks!=null?settled.score>=Number(assessment.passing_marks):assessment.passing_percentage!=null?percentage(settled.score,assessment.total_points)>=Number(assessment.passing_percentage):null),timeTakenSeconds:settled.submitted_at?Math.max(0,Math.round((Date.parse(settled.submitted_at)-Date.parse(settled.started_at))/1000)):null,answerCounts:{total:questions.length,correct:questions.filter(q=>q.response_status==='correct').length,incorrect:questions.filter(q=>q.response_status==='incorrect').length,unanswered:questions.filter(q=>q.response_status==='unanswered').length},difficultyPerformance,questions:questions.map(q=>({...questionRow(q),position:q.position,selectedOption:q.selected_option,selectedOptions:json(q.selected_options_json||'[]',[]),selectedOptionIds:json(q.selected_option_ids_json||'[]',[]),codeAnswer:q.code_answer||'',answerSubmittedAt:q.answer_submitted_at,responseStatus:q.response_status,rawPoints:q.awarded_points,deductedPoints:q.deducted_points||0,awardedPoints:q.awarded_points==null?null:q.awarded_points-(q.deducted_points||0),manualOverride:Boolean(q.manual_override),grading:manual(q)||q.manual_override?'manual':'automatic',feedback:q.feedback||''}))});
}));
router.get('/admin/attempts/:attemptId/export',adminOnly,adminRead,atomicHandler(async(req,res)=>{
  const format=String(req.query.format||'xlsx').toLowerCase();if(!['xlsx','csv','pdf'].includes(format))return error(res,'Choose xlsx, csv or pdf format.');
  const attempt=await statement('SELECT * FROM assessment_attempts WHERE id=?').get(req.params.attemptId);if(!attempt)return error(res,'Attempt not found.',404);
  const assessment=await getAssessment(attempt.assessment_id),student=await statement('SELECT u.id,u.name,u.member_id,u.email,p.department,p.batch,p.section,p.academic_year FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id WHERE u.id=?').get(attempt.student_id);
  const questions=await reviewQuestions(attempt),headers=['Question number','Question ID','Version','Question','Type','Subject','Topic','Difficulty','Options in displayed order','Student answer','Correct answer','Answer status','Maximum marks','Marks awarded','Negative marks','Answer submitted at','Explanation','Feedback'];
  const rows=questions.map(q=>{
    const correct=['mcq','true_false'].includes(q.question_type)?(q.correct_option==null?'':q.options?.[q.correct_option]):q.question_type==='multiple_select'?json(q.correct_options_json||'[]',[]).map(index=>q.options?.[index]).filter(Boolean).join(' | '):q.model_answer||'';
    const selected=['mcq','true_false'].includes(q.question_type)?(q.selected_option==null?'':q.options?.[q.selected_option]):q.question_type==='multiple_select'?json(q.selected_options_json||'[]',[]).map(index=>q.options?.[index]).filter(Boolean).join(' | '):q.code_answer||'';
    return [q.position+1,q.id,q.questionVersion||1,q.prompt,q.question_type,q.subject,q.topic,q.difficulty,(q.options||[]).map((option,index)=>`${String.fromCharCode(65+index)}. ${option}`).join('\n'),selected,correct,q.response_status,q.points,q.awarded_points==null?'':Number(q.awarded_points)-Number(q.deducted_points||0),q.deducted_points||0,q.answer_submitted_at||'',q.explanation||'',q.feedback||''];
  });
  res.setHeader('Cache-Control','private, no-store');
  if(format==='csv'){
    const quote=value=>'"'+String(value??'').replaceAll('"','""')+'"',content=[headers,...rows].map(row=>row.map(quote).join(',')).join('\r\n');
    res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition',`attachment; filename="assessment-attempt-${attempt.id}.csv"`);return res.send('\uFEFF'+content);
  }
  if(format==='pdf'){
    const doc=new PDFDocument({margin:42,size:'A4'}),chunks=[];doc.on('data',chunk=>chunks.push(chunk));const done=new Promise((resolve,reject)=>{doc.on('end',resolve);doc.on('error',reject);});
    doc.fontSize(18).text('Individual assessment report').moveDown(.5).fontSize(10).text(`Student: ${student.name} · ${student.member_id}`).text(`Department: ${student.department||'—'} · Batch: ${student.batch||'—'} · Section: ${student.section||'—'}`).text(`Assessment: ${assessment.title} · Attempt ${attempt.attempt_number} · Status: ${attempt.status}`).text(`Started: ${attempt.started_at} · Submitted: ${attempt.submitted_at||'In progress'}`).text(`Score: ${attempt.score??'Pending'} / ${assessment.total_points}`).moveDown();
    for(let index=0;index<questions.length;index++){
      const q=questions[index],optionLines=(q.options||[]).map((option,i)=>`${String.fromCharCode(65+i)}. ${option}`).join('\n');
      doc.fontSize(11).fillColor('#17324d').text(`${index+1}. ${q.prompt}`,{continued:false}).fillColor('#111').fontSize(9).text(`${q.question_type} · ${q.subject||'—'} / ${q.topic||'—'} · ${q.difficulty} · ${q.points} marks`).text(optionLines||'No options').text(`Student answer: ${rows[index][9]||'Unanswered'}`).text(`Correct answer: ${rows[index][10]||'—'} · ${q.response_status}`).text(`Marks: ${rows[index][13]||0} / ${q.points} · Penalty: ${q.deducted_points||0}`).text(`Explanation: ${q.explanation||'—'}`).moveDown(.7);
    }
    doc.end();await done;res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`attachment; filename="assessment-attempt-${attempt.id}.pdf"`);return res.send(Buffer.concat(chunks));
  }
  const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('Attempt review');sheet.addRow(['Student',student.name,'Register',student.member_id,'Assessment',assessment.title,'Attempt',attempt.attempt_number]);sheet.addRow(headers);for(const row of rows)sheet.addRow(row);sheet.getRow(2).font={bold:true};sheet.columns.forEach(column=>column.width=24);sheet.getColumn(2).width=18;sheet.getColumn(4).width=70;sheet.getColumn(9).width=55;sheet.views=[{state:'frozen',ySplit:2}];sheet.autoFilter=`A2:R${rows.length+2}`;
  const file=Buffer.from(await workbook.xlsx.writeBuffer());res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition',`attachment; filename="assessment-attempt-${attempt.id}.xlsx"`);res.send(file);
}));
router.put('/admin/attempts/:attemptId/evaluation',adminOnly,grade,atomicHandler(async (req,res)=>{
  const t=(await statement("SELECT * FROM assessment_attempts WHERE id=? AND status='submitted'").get(req.params.attemptId));if(!t)return error(res,'Submitted attempt not found.',404);
  const a=(await getAssessment(t.assessment_id)),input=parse(evaluationInput,req.body,res);if(!input)return;
  try{
    const evaluation=await saveEvaluation(t,a,input,req.user.id);
    if(input.complete&&a.result_visibility==='after_closure'&&a.status==='closed'){
      const pending=await statement("SELECT count(*) count FROM assessment_attempts WHERE assessment_id=? AND status='submitted' AND (evaluation_completed_at IS NULL OR graded_at IS NULL)").get(a.id);
      if(!Number(pending.count))await publishEvaluations(await getAssessment(a.id),req.user.id);
    }
    res.json({evaluation});
  }catch(cause){if(cause.status)return error(res,cause.message,cause.status);throw cause;}
}));
router.patch('/admin/attempts/:attemptId/questions/:questionId/grade',adminOnly,grade,atomicHandler(async (req,res) => {
  const attempt=(await statement('SELECT * FROM assessment_attempts WHERE id=?').get(req.params.attemptId));
  if (!attempt || attempt.status !== 'submitted') return error(res,'Submitted attempt not found.',404);
  if ((await getAssessment(attempt.assessment_id))?.results_published_at) return error(res,'Use the evaluation workspace to correct published results.',409);
  if(attempt.evaluation_updated_at)return error(res,'Use the evaluation workspace to edit this evaluation.',409);
  const q=(await statement('SELECT * FROM assessment_questions WHERE id=? AND assessment_id=?')
    .get(req.params.questionId,attempt.assessment_id));
  if (!q||!manual(q)) return error(res,'Manually graded question not found.',404);
  const input=parse(z.object({ points:z.number().min(0).max(q.points).refine(v=>Math.abs(Math.round(v*100)/100-v)<1e-8,"Use at most two decimal places."),feedback:optionalText(2000),reason:optionalText(1000) }),req.body,res);
  if (!input) return;
  const previous=await statement('SELECT awarded_points FROM assessment_answers WHERE attempt_id=? AND question_id=?').get(attempt.id,q.id);
  if(previous?.awarded_points!=null&&Number(previous.awarded_points)!==input.points&&!input.reason.trim())return error(res,'A correction reason is required when changing previously awarded marks.');
  (await transaction(async () => {
    const before=(await evaluationState(attempt));
    (await statement('INSERT INTO assessment_answers (attempt_id,question_id,awarded_points,feedback,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(attempt_id,question_id) DO UPDATE SET awarded_points=excluded.awarded_points,feedback=excluded.feedback,updated_at=excluded.updated_at')
      .run(attempt.id,q.id,input.points,input.feedback,now()));
    const pending=(await statement("SELECT count(*) count FROM assessment_questions q LEFT JOIN assessment_answers a ON a.question_id=q.id AND a.attempt_id=? WHERE q.assessment_id=? AND COALESCE(NULLIF(q.question_type,''),q.kind) IN ('coding','descriptive') AND a.awarded_points IS NULL")
      .get(attempt.id,attempt.assessment_id)).count;
    const score=(await statement('SELECT greatest(0,coalesce(sum(awarded_points-deducted_points),0)) score FROM assessment_answers WHERE attempt_id=?').get(attempt.id)).score;
    const completed=pending?null:now();
    (await statement('UPDATE assessment_attempts SET score=?,graded_at=?,evaluation_completed_at=?,evaluation_version=evaluation_version+1 WHERE id=?')
      .run(pending?null:Math.round(score*100)/100,completed,completed,attempt.id));
    (await recordEvaluation(attempt,req.user.id,pending?'draft_saved':'completed',input.reason,before,(await evaluationState((await statement('SELECT * FROM assessment_attempts WHERE id=?').get(attempt.id))))));
  })());
  res.json({ ok:true });
}));
router.post('/admin/:id/release-results',adminOnly,release,atomicHandler(async (req,res) => {
  const assessment=(await getAssessment(req.params.id));
  if (!assessment || assessment.status !== 'closed') return error(res,'Close the assessment before releasing results.',409);
  if(assessment.results_published_at)return error(res,'Use republish to release corrected results.',409);
  try{res.json((await publishEvaluations(assessment,req.user.id)));}catch(cause){if(cause.status)return error(res,cause.message,cause.status);throw cause;}
}));
router.post('/admin/:id/republish-results',adminOnly,release,atomicHandler(async (req,res)=>{
  const a=(await getAssessment(req.params.id));if(!a||!['closed','archived'].includes(a.status)||!a.results_published_at)return error(res,'Publish the original results first.',409);
  const input=parse(z.object({reason:text(1000)}),req.body,res);if(!input)return;
  try{res.json((await publishEvaluations(a,req.user.id,input.reason)));}catch(cause){if(cause.status)return error(res,cause.message,cause.status);throw cause;}
}));

function clockAvailability(assessment) {
  const time=Date.now();
  if (assessment.status!=='published') return 'closed';
  if (assessment.start_at && Date.parse(assessment.start_at)>time) return 'upcoming';
  if (assessment.end_at && Date.parse(assessment.end_at)<=time) return 'closed';
  return 'active';
}
function shuffle(values){
  const result=[...values];for(let i=result.length-1;i>0;i--){const j=crypto.randomInt(i+1);[result[i],result[j]]=[result[j],result[i]];}return result;
}
async function ensureAttemptQuestionSet(attempt,assessment){
  const current=await statement('SELECT id FROM assessment_attempt_questions WHERE attempt_id=?').all(attempt.id);
  if(current.length)return;
  const pool=await statement('SELECT * FROM assessment_questions WHERE assessment_id=? ORDER BY position').all(assessment.id);
  if(!pool.length)throw new Error('Published assessment has no frozen question set.');
  let selected=[];
  if((assessment.selection_mode||'fixed')==='randomized'){
    for(const [level,count] of [['EASY',assessment.easy_count],['MEDIUM',assessment.medium_count],['HARD',assessment.hard_count]]){
      const available=shuffle(pool.filter(q=>(q.difficulty||'MEDIUM')===level));
      if(available.length<Number(count))throw new Error(`Published ${level.toLowerCase()} question pool is incomplete.`);
      selected.push(...available.slice(0,Number(count)));
    }
  }else selected=pool;
  if(selected.length!==Number(assessment.question_count))throw new Error('Published question distribution does not match the configured total.');
  if(assessment.randomize_questions||assessment.selection_mode==='randomized')selected=shuffle(selected);
  for(let position=0;position<selected.length;position++){
    const question=selected[position],snapshot=attemptSnapshot(question,question.points,position,Boolean(assessment.randomize_options));
    await statement('INSERT INTO assessment_attempt_questions(id,attempt_id,question_id,position,assigned_points,snapshot_json,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(uuid(),attempt.id,question.id,position,Number(question.points),JSON.stringify(snapshot),now());
  }
}
async function finishAttempt(attempt,submittedAt=now(),submissionReason='student') {
  attempt=(await statement('SELECT * FROM assessment_attempts WHERE id=?').get(attempt.id));
  if (attempt.status!=='in_progress') return attempt;
  const assessment=(await getAssessment(attempt.assessment_id));
  await ensureAttemptQuestionSet(attempt,assessment);
  const questions=(await statement('SELECT * FROM assessment_attempt_questions WHERE attempt_id=? ORDER BY position').all(attempt.id)).map(attemptQuestionRow);
  const answers=(await statement('SELECT * FROM assessment_answers WHERE attempt_id=?').all(attempt.id));
  const answerByQuestion=new Map(answers.map(answer => [answer.question_id,answer]));
  let score=0,hasCoding=false;
  for (const q of questions) {
    if (manual(q)) { hasCoding=true;continue; }
    const answer=answerByQuestion.get(q.id);
    const {awarded,deducted}=gradeObjective(q,answer);
    const appliedDeduction=assessment.negative_marking_enabled?deducted:0;
    score+=awarded-appliedDeduction;
    (await statement('INSERT INTO assessment_answers (attempt_id,question_id,awarded_points,deducted_points,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(attempt_id,question_id) DO UPDATE SET awarded_points=excluded.awarded_points,deducted_points=excluded.deducted_points,updated_at=excluded.updated_at')
      .run(attempt.id,q.id,awarded,appliedDeduction,now()));
  }
  const completed=hasCoding?null:now();
  (await statement("UPDATE assessment_attempts SET status='submitted',submitted_at=?,score=?,graded_at=?,evaluation_completed_at=?,submission_reason=? WHERE id=?")
    .run(submittedAt,hasCoding ? null : Math.max(0,Math.round(score*100)/100),completed,completed,submissionReason,attempt.id));
  (await audit(attempt.student_id,'assessment.attempt_submitted','assessment-attempt',attempt.id));
  let final=(await statement('SELECT * FROM assessment_attempts WHERE id=?').get(attempt.id));
  if(final.evaluation_completed_at&&(assessment.result_visibility==='immediate'||(assessment.result_visibility==='after_closure'&&assessment.status==='closed'))){
    const snapshot=await evaluationState(final),time=now();
    await statement('UPDATE assessment_attempts SET published_evaluation=?,results_available_at=? WHERE id=?').run(JSON.stringify(snapshot),time,final.id);
    await addNotification({query},{type:'assessment_update',title:'Assessment results released',body:assessment.title.slice(0,180),link:'/student/assessments',actorId:assessment.created_by,recipientId:final.student_id});
    final=(await statement('SELECT * FROM assessment_attempts WHERE id=?').get(attempt.id));
  }
  return final;
}
async function maybeExpire(attempt) {
  if(attempt.status!=='in_progress')return attempt;
  const assessment=(await getAssessment(attempt.assessment_id));
  const deadline=Math.min(Date.parse(attempt.expires_at),assessment.end_at?Date.parse(assessment.end_at):Infinity);
  if(deadline<=Date.now())return (await transaction(async ()=>(await finishAttempt(attempt,new Date(deadline).toISOString(),'time_expired')))());
  if(assessment.status!=='published')return (await transaction(async ()=>(await finishAttempt(attempt,now(),'closed_by_admin')))());
  return attempt;
}
export async function expireDueAttempts(){return transaction(async()=>{
  const due=(await statement("SELECT t.* FROM assessment_attempts t JOIN assessments a ON a.id=t.assessment_id WHERE t.status='in_progress' AND (t.expires_at<=? OR a.status!='published' OR (a.end_at IS NOT NULL AND a.end_at<=?))").all(now(),now()));
  for(const attempt of due)(await maybeExpire(attempt));
  return due.length;
})();}
function attemptView(attempt,assessment) {
  const submitted=attempt.status==='submitted';
  const published=submitted&&Boolean(attempt.results_available_at||assessment.results_published_at),snapshot=publishedState(attempt),rules=json(assessment.result_visibility_rules,{});
  return { id:attempt.id,assessmentId:attempt.assessment_id,attemptNumber:attempt.attempt_number,
    status:attempt.status,startedAt:attempt.started_at,expiresAt:attempt.expires_at,serverNow:now(),
    submittedAt:attempt.submitted_at,furthestPosition:attempt.furthest_position,
    score:published&&rules.marks!==false?(snapshot?snapshot.score:attempt.score):null,
    graded:published && Boolean(snapshot?snapshot.completedAt:attempt.graded_at),resultsAvailable:published };
}
async function studentVisible(a,id){
  if(!a||!(await studentEligible(a,id)))return false;
  const attempts=await statement('SELECT * FROM assessment_attempts WHERE assessment_id=? AND student_id=? ORDER BY attempt_number DESC').all(a.id,id);
  for(const attempt of attempts)if(attempt.status==='in_progress'&&['published','closed'].includes(a.status))return true;
  if(attempts.some(attempt=>attempt.status==='submitted'&&(attempt.results_available_at||a.results_published_at)))return true;
  return a.status==='published'&&clockAvailability(a)==='active'&&attempts.length<a.attempt_limit;
}
async function studentDetails(a){
  const {bankId:_bankId,questionIds:_questionIds,eligibilityYear:_eligibilityYear,...safe}=assessmentDetails(a);
  const penalties=(await statement('SELECT count(*) count,coalesce(max(negative_points),0) maximum FROM assessment_questions WHERE assessment_id=? AND negative_points>0').get(a.id));
  return {...safe,negativeMarking:{enabled:penalties.count>0,questionCount:penalties.count,maxPenalty:penalties.maximum}};
}
async function studentAssessment(a,id){
  const attempts=(await mapSequential(await statement('SELECT * FROM assessment_attempts WHERE assessment_id=? AND student_id=? ORDER BY attempt_number DESC').all(a.id,id),maybeExpire));
  const latest=attempts[0]||null;
  return {...(await studentDetails(a)),availability:clockAvailability(a),attemptsUsed:attempts.length,completedAttempts:attempts.filter(t=>t.status==='submitted').length,latestAttempt:latest?attemptView(latest,a):null};
}
router.get('/student',studentOnly,atomicHandler(async (req,res) => {
  const rows=(await statement("SELECT * FROM assessments WHERE status IN ('published','closed','archived') ORDER BY created_at DESC").all());
  const items=(await mapSequential(await filterSequential(rows,async a=>(await studentVisible(a,req.user.id))),async a=>(await studentAssessment(a,req.user.id))));
  res.json({items,serverNow:now()});
}));
router.get('/student/:id/instructions',studentOnly,atomicHandler(async (req,res)=>{
  const a=(await getAssessment(req.params.id));if(!(await studentVisible(a,req.user.id)))return error(res,'Assessment not available.',404);
  res.json({assessment:(await studentAssessment(a,req.user.id)),serverNow:now()});
}));
router.post('/student/:id/start',studentOnly,atomicHandler(async (req,res) => {
  const assessment=(await getAssessment(req.params.id));
  if (!assessment || assessment.status!=='published' || !(await studentEligible(assessment,req.user.id))) return error(res,'Assessment not available.',404);
  if (clockAvailability(assessment)!=='active') return error(res,'This assessment is not currently open.',409);
  const attempt=(await transaction(async () => {
    const existing=(await statement('SELECT * FROM assessment_attempts WHERE assessment_id=? AND student_id=? ORDER BY attempt_number DESC')
      .all(assessment.id,req.user.id));
    const active=(await findSequential(existing,async item => (await maybeExpire(item)).status==='in_progress'));
    if (active) { await ensureAttemptQuestionSet(active,assessment); return active; }
    if (existing.length>=assessment.attempt_limit) return null;
    const start=Date.now();
    const expiry=Math.min(start + assessment.duration_minutes*60000,assessment.end_at ? Date.parse(assessment.end_at) : Infinity);
    const newAttempt={ id:uuid(),assessment_id:assessment.id,attempt_number:existing.length+1 };
    (await statement('INSERT INTO assessment_attempts (id,assessment_id,student_id,attempt_number,started_at,expires_at) VALUES (?,?,?,?,?,?)')
      .run(newAttempt.id,assessment.id,req.user.id,newAttempt.attempt_number,new Date(start).toISOString(),new Date(expiry).toISOString()));
    const created=(await statement('SELECT * FROM assessment_attempts WHERE id=?').get(newAttempt.id));
    await ensureAttemptQuestionSet(created,assessment);
    (await audit(req.user.id,'assessment.attempt_started','assessment-attempt',newAttempt.id));
    return created;
  })());
  if (!attempt) return error(res,'You have used all allowed attempts.',409);
  res.status(201).json({ attempt:attemptView(attempt,assessment) });
}));
async function ownedAttempt(req,res) {
  const attempt=(await statement('SELECT * FROM assessment_attempts WHERE id=? AND student_id=?').get(req.params.attemptId,req.user.id));
  if (!attempt) { error(res,'Attempt not found.',404);return null; }
  const assessment=(await getAssessment(attempt.assessment_id));
  if(!assessment||!['published','closed','archived','unpublished'].includes(assessment.status)||!(await studentEligible(assessment,req.user.id))||assessment.status==='unpublished'&&!(attempt.status==='submitted'&&(attempt.results_available_at||assessment.results_published_at))){error(res,'Attempt not found.',404);return null;}
  const settled=(await maybeExpire(attempt));await ensureAttemptQuestionSet(settled,assessment);
  return { attempt:settled,assessment };
}
router.get('/student/attempts/:attemptId/status',studentOnly,atomicHandler(async (req,res)=>{
  const owned=(await ownedAttempt(req,res));if(!owned)return;
  res.json({attempt:attemptView(owned.attempt,owned.assessment)});
}));
router.get('/student/attempts/:attemptId/results',studentOnly,atomicHandler(async (req,res)=>{
  const owned=(await ownedAttempt(req,res));if(!owned)return;
  const {attempt,assessment}=owned;
  if(attempt.status!=='submitted'||!(attempt.results_available_at||assessment.results_published_at))return error(res,'Results are not published.',403);
  const rows=(await reviewQuestions(attempt)),snapshot=publishedState(attempt)||(await evaluationState(attempt)),marks=new Map(snapshot.questions.map(q=>[q.id,q]));
  const rules=json(assessment.result_visibility_rules,{}),score=snapshot.score??attempt.score;
  res.setHeader('Cache-Control','private, no-store');
  res.json({assessment:(await studentDetails(assessment)),attempt:attemptView(attempt,assessment),score:rules.marks===false?null:score,percentage:rules.percentage===false?null:percentage(score,assessment.total_points),passed:rules.passFail===false||score==null?null:(assessment.passing_marks!=null?score>=Number(assessment.passing_marks):assessment.passing_percentage!=null?percentage(score,assessment.total_points)>=Number(assessment.passing_percentage):null),feedback:rules.marks===false?'':snapshot.feedback,questions:rows.map(q=>{const mark=marks.get(q.id),result=questionRow(q);if(rules.correctAnswers===false){delete result.correctOption;delete result.correctOptions;delete result.correctOptionId;delete result.correctOptionIds;delete result.modelAnswer;}if(rules.explanations===false)delete result.explanation;return {...result,position:q.position,points:rules.questionMarks===false?null:Number(q.points),selectedOption:q.selected_option,selectedOptions:json(q.selected_options_json||'[]',[]),codeAnswer:q.code_answer||'',responseStatus:rules.correctAnswers===false?undefined:q.response_status,awardedPoints:rules.questionMarks===false||mark?.points==null?null:mark.points-mark.deducted,deductedPoints:rules.questionMarks===false?null:mark?.deducted,feedback:rules.questionMarks===false?'':mark?.feedback||''};})});
}));
router.get('/student/attempts/:attemptId',studentOnly,atomicHandler(async (req,res) => {
  const owned=(await ownedAttempt(req,res));
  if (!owned) return;
  const { attempt,assessment }=owned;
  const released=Boolean(attempt.results_available_at||assessment.results_published_at);
  if(attempt.status==='submitted'&&!released){
    return res.json({answeredPositions:[],flaggedPositions:[],assessment:{id:assessment.id,title:assessment.title,totalPoints:assessment.total_points,questionCount:assessment.question_count,durationMinutes:assessment.duration_minutes},attempt:attemptView(attempt,assessment),questions:[],answers:[]});
  }
  const assigned=(await statement('SELECT * FROM assessment_attempt_questions WHERE attempt_id=? ORDER BY position').all(attempt.id));
  const questions=assigned.map(attemptQuestionRow);
  const answers=(await statement('SELECT * FROM assessment_answers WHERE attempt_id=?').all(attempt.id));
  const visible=questions.map(q => {
    const accessible=assessment.allow_backward || (attempt.status==='in_progress' && q.position===attempt.furthest_position);
    if (!accessible) return { id:q.id,position:q.position,points:q.points,locked:true };
    return {id:q.id,position:q.position,prompt:q.prompt,kind:q.kind,question_type:q.question_type,options:q.options,optionIds:q.optionIds,points:q.points,subject:q.subject,topic:q.topic,difficulty:q.difficulty,language:q.language,externalUrl:q.externalUrl,locked:false};
  });
  const answerMap=answers.filter(answer => assessment.allow_backward || (attempt.status==='in_progress' &&
    questions.find(q => q.id===answer.question_id)?.position===attempt.furthest_position))
    .map(answer => ({ questionId:answer.question_id,selectedOption:answer.selected_option,selectedOptions:json(answer.selected_options_json||'[]',[]),codeAnswer:answer.code_answer,flaggedForReview:Boolean(answer.flagged_for_review) }));
  const answeredPositions=questions.filter(q=>{
    const answer=answers.find(a=>a.question_id===q.id);
    return answer && (answer.selected_option!==null || json(answer.selected_options_json||'[]',[]).length>0 || Boolean(answer.code_answer.trim()));
  }).map(q=>q.position);
  res.json({ answeredPositions,flaggedPositions:questions.filter(q=>answers.some(a=>a.question_id===q.id&&a.flagged_for_review)).map(q=>q.position),assessment:{ id:assessment.id,title:assessment.title,description:assessment.description,
    instructions:assessment.instructions,kind:assessment.assessment_type||assessment.kind,totalPoints:assessment.total_points,
    allowBackward:Boolean(assessment.allow_backward),questionCount:assessment.question_count,
    durationMinutes:assessment.duration_minutes,resultsPublishedAt:assessment.results_published_at },
    attempt:attemptView(attempt,assessment),questions:visible,answers:answerMap });
}));
router.put('/student/attempts/:attemptId/answers/:questionId',studentOnly,atomicHandler(async (req,res) => {
  const owned=(await ownedAttempt(req,res));
  if (!owned) return;
  const { attempt,assessment }=owned;
  if (attempt.status!=='in_progress') return error(res,'This attempt is already submitted.',409);
  const assigned=(await statement('SELECT * FROM assessment_attempt_questions WHERE attempt_id=? AND question_id=?').get(attempt.id,req.params.questionId));
  if (!assigned) return error(res,'Question not assigned to this attempt.',404);
  const snapshot=json(assigned.snapshot_json,{}),question=attemptQuestionRow(assigned);
  if (!assessment.allow_backward && question.position!==attempt.furthest_position) return error(res,'Backward navigation is disabled.',403);
  const flag=parse(z.object({flaggedForReview:z.boolean().optional()}),req.body,res);
  if(!flag)return;
  const review=flag.flaggedForReview===undefined?null:Number(flag.flaggedForReview);
  let selectedOption=null,selectedOptions=[],codeAnswer='';
  let selectedOptionId=null,selectedOptionIds=[];
  const type=kindOf(question);
  if (['mcq','true_false'].includes(type)) {
    const data=parse(z.object({ selectedOption:z.number().int().min(0).max(Math.max(0,(snapshot.options||[]).length-1)).nullable() }),req.body,res);
    if (!data) return;
    selectedOption=data.selectedOption;
    selectedOptionId=selectedOption==null?null:snapshot.optionIds?.[selectedOption]||null;
  } else if(type==='multiple_select') {
    const data=parse(z.object({selectedOptions:z.array(z.number().int().min(0).max(Math.max(0,(snapshot.options||[]).length-1))).max(4).refine(v=>new Set(v).size===v.length)}),req.body,res);
    if(!data)return;selectedOptions=data.selectedOptions;selectedOptionIds=selectedOptions.map(index=>snapshot.optionIds?.[index]).filter(Boolean);
  } else {
    const data=parse(z.object({ codeAnswer:z.string().max(50000) }),req.body,res);
    if (!data) return;
    codeAnswer=data.codeAnswer;
  }
  (await statement('INSERT INTO assessment_answers (attempt_id,question_id,selected_option,selected_option_id,selected_options_json,selected_option_ids_json,code_answer,updated_at,flagged_for_review) VALUES (?,?,?,?,?,?,?,?,coalesce(?,0)) ON CONFLICT(attempt_id,question_id) DO UPDATE SET selected_option=excluded.selected_option,selected_option_id=excluded.selected_option_id,selected_options_json=excluded.selected_options_json,selected_option_ids_json=excluded.selected_option_ids_json,code_answer=excluded.code_answer,updated_at=excluded.updated_at,flagged_for_review=coalesce(?,assessment_answers.flagged_for_review)')
    .run(attempt.id,question.id,selectedOption,selectedOptionId,JSON.stringify(selectedOptions),JSON.stringify(selectedOptionIds),codeAnswer,now(),review,review));
  res.json({ saved:true });
}));
router.post('/student/attempts/:attemptId/advance',studentOnly,atomicHandler(async (req,res) => {
  const owned=(await ownedAttempt(req,res));
  if (!owned) return;
  const { attempt,assessment }=owned;
  if (attempt.status!=='in_progress') return error(res,'This attempt is already submitted.',409);
  if (assessment.allow_backward) return res.json({ nextPosition:attempt.furthest_position });
  const input=parse(z.object({expectedPosition:z.number().int().min(0).max(199).optional()}),req.body||{},res);
  if(!input)return;
  if(input.expectedPosition!==undefined&&input.expectedPosition!==attempt.furthest_position){
    if(input.expectedPosition+1===attempt.furthest_position)return res.json({nextPosition:attempt.furthest_position});
    return error(res,'Question position changed. Refresh the attempt.',409);
  }
  if (attempt.furthest_position>=assessment.question_count-1) return error(res,'Submit the assessment after the final question.',409);
  const nextPosition=attempt.furthest_position+1;
  (await statement('UPDATE assessment_attempts SET furthest_position=? WHERE id=?').run(nextPosition,attempt.id));
  res.json({ nextPosition });
}));
router.post('/student/attempts/:attemptId/submit',studentOnly,atomicHandler(async (req,res) => {
  const owned=(await ownedAttempt(req,res));
  if (!owned) return;
  const { attempt,assessment }=owned;
  const final=attempt.status==='submitted' ? attempt : (await transaction(async () => (await finishAttempt(attempt)))());
  res.json({ attempt:attemptView(final,assessment) });
}));
router.get('/student/:id/history',studentOnly,atomicHandler(async (req,res) => {
  const assessment=(await getAssessment(req.params.id));
  if (!(await studentVisible(assessment,req.user.id))) return error(res,'Assessment not found.',404);
  const attempts=(await mapSequential(await statement('SELECT * FROM assessment_attempts WHERE assessment_id=? AND student_id=? ORDER BY attempt_number DESC')
    .all(assessment.id,req.user.id),maybeExpire));
  res.json({ assessment:(await studentDetails(assessment)),items:attempts.map(attempt => attemptView(attempt,assessment)) });
}));
router.use((cause,req,res,next) => {
  if (cause instanceof multer.MulterError) return error(res,'Question files must be 10 MB or smaller and contain at most 5,000 rows.');
  next(cause);
});
export default router;
