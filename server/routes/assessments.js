import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import {statement,transaction,mapSequential,filterSequential,findSequential,forEachSequential,atomicHandler,now, json, audit} from '../assessment-store.js';
import { requireUser, requirePasswordChanged } from '../auth.js';
import { hasPermission, PERMISSIONS } from '../permissions.js';
import { assignmentSchema, students, groups, saveGroup, resolveAssignment, storeAssignment, assignmentDetails, studentEligible, assignmentRoster } from '../assessment-assignment.js';
import { questionSchema, questionTypes, kindOf, storageKind, manual, gradeObjective } from '../assessment-question-types.js';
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
  questionIds:z.array(z.string().uuid()).max(200).default([]),
  allowBackward:z.boolean().default(true),
  pointsMode:z.enum(['equal','custom']),totalPoints:z.number().positive().max(100000),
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
    ctx.addIssue({ code:'custom',message:'Selected question count must match the assessment question count.' });
  }
});
function parse(schema,body,res) {
  const result = schema.safeParse(body);
  if (!result.success) {
    error(res,result.error.issues.map(issue => issue.message).join(' '));
    return null;
  }
  return result.data;
}
function questionRow(row,includeAnswers=true) {
  const result = { id:row.id,kind:kindOf(row),prompt:row.prompt,options:json(row.options_json,[]),
    points:row.points,negativePoints:row.negative_points||0,language:row.language,externalUrl:row.external_url };
  if (includeAnswers) Object.assign(result,{correctOption:row.correct_option,correctOptions:json(row.correct_options_json||'[]',[]),modelAnswer:row.model_answer||''});
  return result;
}
async function getBank(id) { return (await statement('SELECT * FROM assessment_banks WHERE id=?').get(id)); }
async function getAssessment(id) { return (await statement('SELECT * FROM assessments WHERE id=?').get(id)); }
async function selectedQuestions(input) {
  const bank = (await getBank(input.bankId));
  if (!bank) throw new Error('Question bank not found.');
  const all = (await statement('SELECT * FROM assessment_bank_questions WHERE bank_id=? ORDER BY created_at,id')
    .all(input.bankId)).filter(q=>input.kind==='mixed'||kindOf(q)===input.kind);
  const selected = input.questionIds.length
    ? input.questionIds.map(id => all.find(question => question.id === id))
    : all.slice(0,input.questionCount);
  if (selected.length !== input.questionCount || selected.some(question => !question)) throw new Error('Choose enough valid questions from the selected bank.');
  if (input.pointsMode === 'custom') {
    const sum = selected.reduce((acc,question) => acc + question.points,0);
    if (Math.abs(sum - input.totalPoints) > 0.001) throw new Error('Custom question points must add up to Total Points.');
  } else {
    const each = input.totalPoints / input.questionCount;
    if (Math.round(each*100) / 100 !== each && Math.abs(Math.round(each*100)/100-each) > 0.0000001) {
      throw new Error('Equal points must be divisible across questions to two decimal places.');
    }
  }
  return selected;
}
function assessmentDetails(row) {
  return { id:row.id,title:row.title,description:row.description,instructions:row.instructions,kind:row.assessment_type||row.kind,
    bankId:row.bank_id,questionCount:row.question_count,questionIds:json(row.selected_question_ids,[]),
    allowBackward:Boolean(row.allow_backward),pointsMode:row.points_mode,totalPoints:row.total_points,
    durationMinutes:row.duration_minutes,startAt:row.start_at,endAt:row.end_at,
    attemptLimit:row.attempt_limit,eligibilityYear:row.eligibility_year,status:row.status,category:row.category,difficulty:row.difficulty,
    resultsPublishedAt:row.results_published_at,createdAt:row.created_at,updatedAt:row.updated_at };
}
function withError(handler) {
  return async(req,res,next)=>{
    try{return await handler(req,res);}catch(cause){
      if(cause.message==='Question bank not found.'||cause.message.startsWith('Choose enough valid questions')||cause.message.startsWith('Custom question')||cause.message.startsWith('Equal points'))return error(res,cause.message);
      return next(cause);
    }
  };
}
const upload = multer({
  storage:multer.memoryStorage(),limits:{ fileSize:1024*1024,files:1 },
  fileFilter:(req,file,callback) => callback(null,/\.xlsx$/i.test(file.originalname))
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
  const items=(await statement('SELECT * FROM assessment_bank_questions WHERE bank_id=? ORDER BY created_at,id').all(req.params.bankId));
  res.json({ items:items.map(row => questionRow(row)) });
}));
async function addQuestion(bankId,input) {
  const id=uuid(),time=now();
  (await statement('INSERT INTO assessment_bank_questions (id,bank_id,kind,prompt,options_json,correct_option,points,language,external_url,created_at,updated_at,question_type,correct_options_json,model_answer,negative_points) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,bankId,storageKind(input.kind),input.prompt,JSON.stringify(input.options || []),input.correctOption??null,
      input.points,input.language,input.externalUrl,time,time,input.kind,JSON.stringify(input.correctOptions),input.modelAnswer,input.negativePoints));
  return id;
}
router.post('/admin/banks/:bankId/questions',adminOnly,manage,atomicHandler(withError(async (req,res) => {
  if (!(await getBank(req.params.bankId))) return error(res,'Question bank not found.',404);
  const input=parse(questionSchema,req.body,res);
  if (!input) return;
  const id=(await addQuestion(req.params.bankId,input));
  (await audit(req.user.id,'assessment.question_created','assessment-question',id));
  res.status(201).json({ id });
})));
router.put('/admin/banks/:bankId/questions/:questionId',adminOnly,manage,atomicHandler(withError(async (req,res) => {
  const input=parse(questionSchema,req.body,res);
  if (!input) return;
  const result=(await statement('UPDATE assessment_bank_questions SET kind=?,prompt=?,options_json=?,correct_option=?,points=?,language=?,external_url=?,updated_at=?,question_type=?,correct_options_json=?,model_answer=?,negative_points=? WHERE id=? AND bank_id=?')
    .run(storageKind(input.kind),input.prompt,JSON.stringify(input.options || []),input.correctOption??null,
      input.points,input.language,input.externalUrl,now(),input.kind,JSON.stringify(input.correctOptions),input.modelAnswer,input.negativePoints,req.params.questionId,req.params.bankId));
  if (!result.changes) return error(res,'Question not found.',404);
  res.json({ ok:true });
})));
router.delete('/admin/banks/:bankId/questions/:questionId',adminOnly,manage,atomicHandler(async (req,res) => {
  const result=(await statement('DELETE FROM assessment_bank_questions WHERE id=? AND bank_id=?').run(req.params.questionId,req.params.bankId));
  if (!result.changes) return error(res,'Question not found.',404);
  res.status(204).end();
}));

function excelCell(row,index) {
  const raw=row.getCell(index).value;
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'object') throw new Error('Formulas, hyperlinks and embedded cell objects are not accepted.');
  return String(raw).trim();
}
async function parseWorkbook(buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const sheet = book.worksheets[0];
  if (!sheet) throw new Error('The workbook has no worksheet.');
  if (sheet.rowCount > 501) throw new Error('Import up to 500 questions at a time.');
  const headings={};
  sheet.getRow(1).eachCell((cell,index) => {
    const name=String(cell.value || '').trim().toLowerCase().replace(/[\s_-]+/g,'');
    headings[name]=index;
  });
  const required=['question','optiona','optionb','optionc','optiond','correctanswer','points'];
  if (required.some(name => !headings[name])) throw new Error('Excel headings must include Question, Option A-D, Correct Answer and Points.');
  const items=[],issues=[];
  for (let number=2;number<=sheet.rowCount;number++) {
    const row=sheet.getRow(number);
    let raw;
    try {
      raw=Object.fromEntries(Object.entries(headings).map(([name,index]) => [name,excelCell(row,index)]));
    } catch (cause) {
      issues.push({ row:number,error:cause.message }); continue;
    }
    if (!Object.values(raw).some(Boolean)) continue;
    const kind=(raw.type || 'mcq').toLowerCase() === 'coding' ? 'coding' : 'mcq';
    const letter=(raw.correctanswer || '').toUpperCase();
    const correctOption=kind==='coding' ? undefined : letter.length===1 ? 'ABCD'.indexOf(letter) : Number(letter)-1;
    const candidate={ kind,prompt:raw.question || '',points:Number(raw.points),
      options:[raw.optiona || '',raw.optionb || '',raw.optionc || '',raw.optiond || ''],
      correctOption,language:raw.language || '',externalUrl:raw.externalurl || '' };
    const result=questionSchema.safeParse(candidate);
    if (result.success) items.push({ ...result.data,sourceRow:number });
    else issues.push({ row:number,error:result.error.issues.map(issue => issue.message).join(' ') });
  }
  if (!items.length && !issues.length) issues.push({ row:2,error:'No questions found.' });
  return { items,issues };
}
async function acceptExcel(req,res,persist) {
  if (!(await getBank(req.params.bankId))) return error(res,'Question bank not found.',404);
  if (!req.file) return error(res,'Choose an .xlsx file, maximum 1 MB.');
  try {
    const { items,issues }=await parseWorkbook(req.file.buffer);
    const known=new Set((await statement('SELECT kind,question_type,prompt FROM assessment_bank_questions WHERE bank_id=?').all(req.params.bankId))
      .map(q=>kindOf(q)+'|'+q.prompt.trim().toLowerCase()));
    for (const question of items) {
      const key=question.kind+'|'+question.prompt.trim().toLowerCase();
      if (known.has(key)) issues.push({ row:question.sourceRow,error:'Duplicate question in this workbook or bank.' });
      known.add(key);
    }
    if (issues.length) return res.status(400).json({ error:'Fix Excel validation issues before importing.',issues,validCount:items.length });
    if (persist) {
      (await transaction(async () => {
        for (const question of items) (await addQuestion(req.params.bankId,question));
        (await statement('UPDATE assessment_banks SET updated_at=? WHERE id=?').run(now(),req.params.bankId));
        (await audit(req.user.id,'assessment.questions_imported','assessment-bank',req.params.bankId,{ count:items.length }));
      })());
      return res.status(201).json({ count:items.length });
    }
    return res.json({ count:items.length,items });
  } catch (cause) {
    return error(res,'Invalid Excel workbook: '+cause.message);
  }
}
router.post('/admin/banks/:bankId/import-preview',adminOnly,manage,upload.single('file'),atomicHandler(async (req,res) => (await acceptExcel(req,res,false))));
router.post('/admin/banks/:bankId/import',adminOnly,manage,upload.single('file'),atomicHandler(async (req,res) => (await acceptExcel(req,res,true))));
router.get('/admin/excel-template',adminOnly,adminRead,atomicHandler(withError(async (req,res) => {
  const workbook=new ExcelJS.Workbook();
  const sheet=workbook.addWorksheet('Questions');
  sheet.addRow(['Question','Option A','Option B','Option C','Option D','Correct Answer','Points','Type','Language','External URL']);
  sheet.addRow(['What does AI stand for?','Artificial Intelligence','Automatic Internet','Applied Input','None','A',2,'mcq','','']);
  sheet.addRow(['Write a function that returns the sum of two numbers.','','','','','',5,'coding','Python','']);
  sheet.getRow(1).font={ bold:true };
  const buffer=await workbook.xlsx.writeBuffer();
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition','attachment; filename="ai-club-assessment-template.xlsx"');
  res.setHeader('Cache-Control','private, no-store');
  res.send(Buffer.from(buffer));
})));

router.get('/admin/assignment-options',adminOnly,manage,atomicHandler(async (req,res)=>res.json({students:(await students()),groups:(await groups())})));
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
const reviewFilterSchema=z.object({search:optionalText(200),department:optionalText(120),year:optionalText(2),assessment:optionalText(100),status:optionalText(50)});
router.get('/admin/review',adminOnly,adminRead,atomicHandler(async (req,res)=>{
  const filters=parse(reviewFilterSchema,req.query,res);if(!filters)return;
  (await expireDueAttempts());res.setHeader('Cache-Control','private, no-store');res.json((await reviewOverview(filters)));
}));
router.get('/admin/review/export',adminOnly,adminRead,atomicHandler(withError(async(req,res)=>{
  const filters=parse(reviewFilterSchema,req.query,res);if(!filters)return;
  (await expireDueAttempts());const rows=(await reviewOverview(filters)).rows;
  if(rows.length>20000)return error(res,'Narrow your filters before exporting (maximum 20,000 rows).');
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
  (await storeAssignment(id,assignment,ids));
  (await statement('UPDATE assessments SET category=?,difficulty=?,assessment_type=? WHERE id=?').run(input.category,input.difficulty,input.kind,id));
  (await audit(req.user.id,old?'assessment.updated':'assessment.created','assessment',id));
  })());
  return res.status(old?200:201).json({ id });
}
router.post('/admin',adminOnly,manage,atomicHandler(withError(async (req,res) => (await saveAssessment(req,res,false)))));
router.put('/admin/:id',adminOnly,manage,atomicHandler(withError(async (req,res) => (await saveAssessment(req,res,true)))));
router.post('/admin/:id/publish',adminOnly,manage,atomicHandler(withError(async (req,res) => {
  const assessment=(await getAssessment(req.params.id));
  if (!assessment) return error(res,'Assessment not found.',404);
  if (!['draft','unpublished'].includes(assessment.status)) return error(res,'Only draft or unpublished assessments may be published.',409);
  const input={ bankId:assessment.bank_id,kind:assessment.assessment_type||assessment.kind,questionCount:assessment.question_count,
    questionIds:json(assessment.selected_question_ids,[]),pointsMode:assessment.points_mode,totalPoints:assessment.total_points };
  const selected=assessment.status==='draft'?(await selectedQuestions(input)):[];
  if(assessment.status==='unpublished'&&(await statement('SELECT id FROM assessment_questions WHERE assessment_id=?').all(assessment.id)).length!==assessment.question_count)return error(res,'The published question snapshot is incomplete.',409);
  const assignment=assignmentDetails(assessment);
  let ids;try{ids=assessment.status==='unpublished'&&assignment.mode!=='legacy'?(await statement('SELECT student_id FROM assessment_assigned_students WHERE assessment_id=?').pluck().all(assessment.id)):(await resolveAssignment(assignment,assessment.eligibility_year));}catch(cause){return error(res,cause.message);}
  if(assignment.mode!=='legacy'&&!ids.length)return error(res,'No active students to assign.');
  (await transaction(async () => {
    if(assessment.status==='draft')(await storeAssignment(assessment.id,assignment,ids));
    (await forEachSequential(selected,async (question,index) => {
      const points=assessment.points_mode==='equal' ? assessment.total_points/assessment.question_count : question.points;
      (await statement('INSERT INTO assessment_questions (id,assessment_id,source_question_id,position,kind,prompt,options_json,correct_option,points,language,external_url,question_type,correct_options_json,model_answer,negative_points) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(uuid(),assessment.id,question.id,index,question.kind,question.prompt,question.options_json,
          question.correct_option,points,question.language,question.external_url,kindOf(question),question.correct_options_json,question.model_answer,Math.min(points,question.negative_points)));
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
    const snapshot=(await statement('SELECT * FROM assessment_questions WHERE assessment_id=? ORDER BY position').all(a.id));
    if(snapshot.length){
      bankId=uuid();(await statement('INSERT INTO assessment_banks(id,title,description,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(bankId,title.slice(0,120),'Copied from immutable assessment snapshot',req.user.id,time,time));
      questionIds=(await mapSequential(snapshot,async q=>(await addQuestion(bankId,{...questionRow(q),points:q.points}))));
    }
    if(!(await getBank(bankId)))throw new Error('The source question bank is unavailable.');
    (await statement('INSERT INTO assessments (id,title,description,instructions,kind,bank_id,question_count,allow_backward,points_mode,total_points,duration_minutes,attempt_limit,eligibility_year,selected_question_ids,created_at,updated_at,created_by,category,difficulty,assessment_type) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,title,a.description,a.instructions,a.kind,bankId,a.question_count,a.allow_backward,a.points_mode,a.total_points,a.duration_minutes,a.attempt_limit,a.eligibility_year,JSON.stringify(questionIds),time,time,req.user.id,a.category,a.difficulty,a.assessment_type));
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
    for (const attempt of (await statement("SELECT * FROM assessment_attempts WHERE assessment_id=? AND status='in_progress'").all(assessment.id))) (await finishAttempt(attempt));
    (await statement("UPDATE assessments SET status='closed',updated_at=? WHERE id=?").run(now(),assessment.id));
    (await audit(req.user.id,'assessment.closed','assessment',assessment.id));
  })());
  res.json({ ok:true });
}));
router.post('/admin/:id/archive',adminOnly,manage,atomicHandler(async (req,res) => {
  const assessment=(await getAssessment(req.params.id));
  if (!assessment || !['closed','draft'].includes(assessment.status)) return error(res,'Only draft or closed assessments can be archived.',409);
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
  const student=(await statement('SELECT u.id,u.name,u.member_id,p.department,p.academic_year FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id WHERE u.id=?').get(settled.student_id));
  const questions=(await reviewQuestions(settled));
  const history=(await statement('SELECT h.id,h.action,h.version,h.reason,h.created_at,u.name actor FROM assessment_evaluation_history h LEFT JOIN users u ON u.id=h.actor_id WHERE h.attempt_id=? ORDER BY h.id DESC').all(settled.id));
  const {published_evaluation,...safeAttempt}=settled;
  res.setHeader('Cache-Control','private, no-store');
  res.json({attempt:safeAttempt,assessment:assessmentDetails(assessment),student,history,publication:publishedState(settled)?{version:publishedState(settled).version,score:publishedState(settled).score}:null,evaluationStatus:evaluationStatus(settled,assessment),percentage:percentage(settled.score,assessment.total_points),timeTakenSeconds:settled.submitted_at?Math.max(0,Math.round((Date.parse(settled.submitted_at)-Date.parse(settled.started_at))/1000)):null,questions:questions.map(q=>({...questionRow(q),position:q.position,selectedOption:q.selected_option,selectedOptions:json(q.selected_options_json||'[]',[]),codeAnswer:q.code_answer||'',rawPoints:q.awarded_points,deductedPoints:q.deducted_points||0,awardedPoints:q.awarded_points==null?null:q.awarded_points-(q.deducted_points||0),manualOverride:Boolean(q.manual_override),grading:manual(q)||q.manual_override?'manual':'automatic',feedback:q.feedback||''}))});
}));
router.put('/admin/attempts/:attemptId/evaluation',adminOnly,grade,atomicHandler(async (req,res)=>{
  const t=(await statement("SELECT * FROM assessment_attempts WHERE id=? AND status='submitted'").get(req.params.attemptId));if(!t)return error(res,'Submitted attempt not found.',404);
  const a=(await getAssessment(t.assessment_id)),input=parse(evaluationInput,req.body,res);if(!input)return;
  try{res.json({evaluation:(await saveEvaluation(t,a,input,req.user.id))});}catch(cause){if(cause.status)return error(res,cause.message,cause.status);throw cause;}
}));
router.patch('/admin/attempts/:attemptId/questions/:questionId/grade',adminOnly,grade,atomicHandler(async (req,res) => {
  const attempt=(await statement('SELECT * FROM assessment_attempts WHERE id=?').get(req.params.attemptId));
  if (!attempt || attempt.status !== 'submitted') return error(res,'Submitted attempt not found.',404);
  if ((await getAssessment(attempt.assessment_id))?.results_published_at) return error(res,'Use the evaluation workspace to correct published results.',409);
  if(attempt.evaluation_updated_at)return error(res,'Use the evaluation workspace to edit this evaluation.',409);
  const q=(await statement('SELECT * FROM assessment_questions WHERE id=? AND assessment_id=?')
    .get(req.params.questionId,attempt.assessment_id));
  if (!q||!manual(q)) return error(res,'Manually graded question not found.',404);
  const input=parse(z.object({ points:z.number().min(0).max(q.points).refine(v=>Math.abs(Math.round(v*100)/100-v)<1e-8,"Use at most two decimal places."),feedback:optionalText(2000) }),req.body,res);
  if (!input) return;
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
    (await recordEvaluation(attempt,req.user.id,pending?'draft_saved':'completed','Legacy question grading',before,(await evaluationState((await statement('SELECT * FROM assessment_attempts WHERE id=?').get(attempt.id))))));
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
async function finishAttempt(attempt,submittedAt=now()) {
  attempt=(await statement('SELECT * FROM assessment_attempts WHERE id=?').get(attempt.id));
  if (attempt.status!=='in_progress') return attempt;
  const questions=(await statement('SELECT * FROM assessment_questions WHERE assessment_id=?').all(attempt.assessment_id));
  const answers=(await statement('SELECT * FROM assessment_answers WHERE attempt_id=?').all(attempt.id));
  const answerByQuestion=new Map(answers.map(answer => [answer.question_id,answer]));
  let score=0,hasCoding=false;
  for (const q of questions) {
    if (manual(q)) { hasCoding=true;continue; }
    const answer=answerByQuestion.get(q.id);
    const {awarded,deducted}=gradeObjective(q,answer);
    score+=awarded-deducted;
    (await statement('INSERT INTO assessment_answers (attempt_id,question_id,awarded_points,deducted_points,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(attempt_id,question_id) DO UPDATE SET awarded_points=excluded.awarded_points,deducted_points=excluded.deducted_points,updated_at=excluded.updated_at')
      .run(attempt.id,q.id,awarded,deducted,now()));
  }
  const completed=hasCoding?null:now();
  (await statement("UPDATE assessment_attempts SET status='submitted',submitted_at=?,score=?,graded_at=?,evaluation_completed_at=? WHERE id=?")
    .run(submittedAt,hasCoding ? null : Math.max(0,Math.round(score*100)/100),completed,completed,attempt.id));
  (await audit(attempt.student_id,'assessment.attempt_submitted','assessment-attempt',attempt.id));
  return (await statement('SELECT * FROM assessment_attempts WHERE id=?').get(attempt.id));
}
async function maybeExpire(attempt) {
  if(attempt.status!=='in_progress')return attempt;
  const assessment=(await getAssessment(attempt.assessment_id));
  const deadline=Math.min(Date.parse(attempt.expires_at),assessment.end_at?Date.parse(assessment.end_at):Infinity);
  if(deadline<=Date.now())return (await transaction(async ()=>(await finishAttempt(attempt,new Date(deadline).toISOString())))());
  if(assessment.status!=='published')return (await transaction(async ()=>(await finishAttempt(attempt)))());
  return attempt;
}
export async function expireDueAttempts(){return transaction(async()=>{
  const due=(await statement("SELECT t.* FROM assessment_attempts t JOIN assessments a ON a.id=t.assessment_id WHERE t.status='in_progress' AND (t.expires_at<=? OR a.status!='published' OR (a.end_at IS NOT NULL AND a.end_at<=?))").all(now(),now()));
  for(const attempt of due)(await maybeExpire(attempt));
  return due.length;
})();}
function attemptView(attempt,assessment) {
  const submitted=attempt.status==='submitted';
  const published=Boolean(assessment.results_published_at),snapshot=publishedState(attempt);
  return { id:attempt.id,assessmentId:attempt.assessment_id,attemptNumber:attempt.attempt_number,
    status:attempt.status,startedAt:attempt.started_at,expiresAt:attempt.expires_at,serverNow:now(),
    submittedAt:attempt.submitted_at,furthestPosition:attempt.furthest_position,
    score:submitted && published ? (snapshot?snapshot.score:attempt.score) : null,
    graded:submitted && published && Boolean(snapshot?snapshot.completedAt:attempt.graded_at),resultsAvailable:submitted && published };
}
async function studentVisible(a,id){return Boolean(a&&(await studentEligible(a,id))&&(a.status==='published'||a.status==='closed'||(a.status==='archived'&&(await statement("SELECT 1 FROM assessment_attempts WHERE assessment_id=? AND student_id=? AND status='submitted'").get(a.id,id)))));}
async function studentDetails(a){
  const {bankId,questionIds,eligibilityYear,...safe}=assessmentDetails(a);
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
    if (active) return active;
    if (existing.length>=assessment.attempt_limit) return null;
    const start=Date.now();
    const expiry=Math.min(start + assessment.duration_minutes*60000,assessment.end_at ? Date.parse(assessment.end_at) : Infinity);
    const newAttempt={ id:uuid(),assessment_id:assessment.id,attempt_number:existing.length+1 };
    (await statement('INSERT INTO assessment_attempts (id,assessment_id,student_id,attempt_number,started_at,expires_at) VALUES (?,?,?,?,?,?)')
      .run(newAttempt.id,assessment.id,req.user.id,newAttempt.attempt_number,new Date(start).toISOString(),new Date(expiry).toISOString()));
    (await audit(req.user.id,'assessment.attempt_started','assessment-attempt',newAttempt.id));
    return (await statement('SELECT * FROM assessment_attempts WHERE id=?').get(newAttempt.id));
  })());
  if (!attempt) return error(res,'You have used all allowed attempts.',409);
  res.status(201).json({ attempt:attemptView(attempt,assessment) });
}));
async function ownedAttempt(req,res) {
  const attempt=(await statement('SELECT * FROM assessment_attempts WHERE id=? AND student_id=?').get(req.params.attemptId,req.user.id));
  if (!attempt) { error(res,'Attempt not found.',404);return null; }
  const assessment=(await getAssessment(attempt.assessment_id));
  if(!assessment||!['published','closed','archived'].includes(assessment.status)||!(await studentEligible(assessment,req.user.id))){error(res,'Attempt not found.',404);return null;}
  const settled=(await maybeExpire(attempt));
  return { attempt:settled,assessment };
}
router.get('/student/attempts/:attemptId/status',studentOnly,atomicHandler(async (req,res)=>{
  const owned=(await ownedAttempt(req,res));if(!owned)return;
  res.json({attempt:attemptView(owned.attempt,owned.assessment)});
}));
router.get('/student/attempts/:attemptId/results',studentOnly,atomicHandler(async (req,res)=>{
  const owned=(await ownedAttempt(req,res));if(!owned)return;
  const {attempt,assessment}=owned;
  if(attempt.status!=='submitted'||!assessment.results_published_at)return error(res,'Results are not published.',403);
  const rows=(await reviewQuestions(attempt)),snapshot=publishedState(attempt)||(await evaluationState(attempt)),marks=new Map(snapshot.questions.map(q=>[q.id,q]));
  res.setHeader('Cache-Control','private, no-store');
  res.json({assessment:(await studentDetails(assessment)),attempt:attemptView(attempt,assessment),feedback:snapshot.feedback,questions:rows.map(q=>{const mark=marks.get(q.id);return {...questionRow(q),position:q.position,selectedOption:q.selected_option,selectedOptions:json(q.selected_options_json||'[]',[]),codeAnswer:q.code_answer||'',awardedPoints:mark?.points==null?null:mark.points-mark.deducted,feedback:mark?.feedback||''};})});
}));
router.get('/student/attempts/:attemptId',studentOnly,atomicHandler(async (req,res) => {
  const owned=(await ownedAttempt(req,res));
  if (!owned) return;
  const { attempt,assessment }=owned;
  const questions=(await statement('SELECT * FROM assessment_questions WHERE assessment_id=? ORDER BY position').all(assessment.id));
  const answers=(await statement('SELECT * FROM assessment_answers WHERE attempt_id=?').all(attempt.id));
  const visible=questions.map(q => {
    const accessible=assessment.allow_backward || (attempt.status==='in_progress' && q.position===attempt.furthest_position);
    if (!accessible) return { id:q.id,position:q.position,points:q.points,locked:true };
    return { ...questionRow(q,false),position:q.position,locked:false };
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
  const question=(await statement('SELECT * FROM assessment_questions WHERE id=? AND assessment_id=?').get(req.params.questionId,assessment.id));
  if (!question) return error(res,'Question not found.',404);
  if (!assessment.allow_backward && question.position!==attempt.furthest_position) return error(res,'Backward navigation is disabled.',403);
  const flag=parse(z.object({flaggedForReview:z.boolean().optional()}),req.body,res);
  if(!flag)return;
  const review=flag.flaggedForReview===undefined?null:Number(flag.flaggedForReview);
  let selectedOption=null,selectedOptions=[],codeAnswer='';
  const type=kindOf(question);
  if (['mcq','true_false'].includes(type)) {
    const data=parse(z.object({ selectedOption:z.number().int().min(0).max(type==='true_false'?1:3).nullable() }),req.body,res);
    if (!data) return;
    selectedOption=data.selectedOption;
  } else if(type==='multiple_select') {
    const data=parse(z.object({selectedOptions:z.array(z.number().int().min(0).max(3)).max(4).refine(v=>new Set(v).size===v.length)}),req.body,res);
    if(!data)return;selectedOptions=data.selectedOptions;
  } else {
    const data=parse(z.object({ codeAnswer:z.string().max(50000) }),req.body,res);
    if (!data) return;
    codeAnswer=data.codeAnswer;
  }
  (await statement('INSERT INTO assessment_answers (attempt_id,question_id,selected_option,selected_options_json,code_answer,updated_at,flagged_for_review) VALUES (?,?,?,?,?,?,coalesce(?,0)) ON CONFLICT(attempt_id,question_id) DO UPDATE SET selected_option=excluded.selected_option,selected_options_json=excluded.selected_options_json,code_answer=excluded.code_answer,updated_at=excluded.updated_at,flagged_for_review=coalesce(?,assessment_answers.flagged_for_review)')
    .run(attempt.id,question.id,selectedOption,JSON.stringify(selectedOptions),codeAnswer,now(),review,review));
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
  if (cause instanceof multer.MulterError) return error(res,'Excel files must be 1 MB or smaller.');
  next(cause);
});
export default router;
