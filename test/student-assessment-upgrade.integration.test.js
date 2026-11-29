import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-assessment-'));
process.env.NODE_ENV='test';
const isolatedUrl = new URL(process.env.TEST_DATABASE_URL || 'http://invalid');
if (process.env.AI_CLUB_ISOLATED_TEST !== '1' || isolatedUrl.protocol !== 'postgresql:' || isolatedUrl.hostname !== '127.0.0.1' || !isolatedUrl.port || isolatedUrl.pathname !== '/aiclub_ephemeral') throw new Error('Run via the isolated test suite only.');
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
process.env.MIGRATION_BACKUP_DIR=path.join(root,'backups');
process.env.ALLOWED_ORIGINS='http://localhost:5174';
const {query,closePool}=await import('../server/pg.js');
const {statement,now}=await import('../server/assessment-store.js');
await query('TRUNCATE users, assessments, assessment_banks, assessment_student_groups CASCADE');
const { createApp }=await import('../server/app.js');
const { hashPassword }=await import('../server/passwords.js');
const { PERMISSIONS }=await import('../server/permissions.js');
const password=randomBytes(24).toString('base64url');
for (const [id,member,email,role,permissions] of [
  ['admin','ADMIN-01','admin@assessment.test','admin',[PERMISSIONS.SUPER_ADMIN]],
  ['student','25AM087','student@assessment.test','student',[]],
  ['student-other','25AM088','other@assessment.test','student',[]],
  ['admin-restricted','ADMIN-02','restricted@assessment.test','admin',[]],
]) {
  const time=now();
  await statement('INSERT INTO users (id,member_id,email,name,password_hash,role,status,permissions,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id,member,email,id,await hashPassword(password),role,'active',JSON.stringify(permissions),false,time,time);
}
await statement('INSERT INTO student_profiles (user_id,academic_year,created_at,updated_at) VALUES (?,?,?,?)').run('student',2,now(),now());
await statement('INSERT INTO student_profiles (user_id,academic_year,created_at,updated_at) VALUES (?,?,?,?)').run('student-other',3,now(),now());

class Client {
  cookies=new Map();
  csrfToken='';
  cookieHeader() {return [...this.cookies].map(([key,value])=>key+'='+value).join('; ');}
  receive(response) {
    for(const value of response.headers.getSetCookie()) {
      const pair=value.split(';')[0],index=pair.indexOf('=');
      if(pair.slice(index+1))this.cookies.set(pair.slice(0,index),pair.slice(index+1));
      else this.cookies.delete(pair.slice(0,index));
    }
  }
  async request(base,route,{method='GET',body,form}={}) {
    const headers={cookie:this.cookieHeader(),origin:'http://localhost:5174'};
    if(body!==undefined)headers['content-type']='application/json';
    if(['POST','PUT','PATCH','DELETE'].includes(method)&&this.csrfToken)headers['x-csrf-token']=this.csrfToken;
    const response=await fetch(base+route,{method,headers,...(form?{body:form}:body===undefined?{}:{body:JSON.stringify(body)})});
    this.receive(response);
    const type=response.headers.get('content-type')||'';
    const data=type.includes('json')?await response.json():await response.arrayBuffer();
    return {status:response.status,data};
  }
  async login(base,identifier) {
    this.csrfToken=(await this.request(base,'/api/auth/csrf')).data.csrfToken;
    const result=await this.request(base,'/api/auth/login',{method:'POST',body:{identifier,password}});
    assert.equal(result.status,200);
  }
}
const admin=new Client(),student=new Client(),other=new Client(),restricted=new Client(),anon=new Client();
const bankPath='/api/assessments/admin/banks';
const adminPath='/api/assessments/admin';
const studentPath='/api/assessments/student';
function data(body){return {method:'POST',body};}
function assessmentBody(bankId,kind='mcq') {
  return {title:kind==='mcq'?'MCQ Test':'Coding Test',description:'QA test',instructions:'Test instructions',
    kind,bankId,questionCount:kind==='mcq'?2:1,easyCount:0,mediumCount:kind==='mcq'?2:0,hardCount:kind==='mcq'?0:1,questionIds:[],allowBackward:false,
    pointsMode:kind==='mcq'?'equal':'custom',totalPoints:kind==='mcq'?4:5,durationMinutes:30,
    startAt:null,endAt:null,attemptLimit:1,eligibilityYear:2};
}
test('MCQ assessment, Excel preview, role gates, immutable snapshots, attempts and hidden results',async()=>{
  const server=createApp().listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  try {
    await Promise.all([admin.login(base,'ADMIN-01'),student.login(base,'25AM087'),other.login(base,'25AM088'),restricted.login(base,'ADMIN-02')]);
    assert.equal((await anon.request(base,adminPath)).status,401);
    assert.equal((await student.request(base,adminPath)).status,403);
    assert.equal((await restricted.request(base,bankPath,data({title:'Unauthorized'}))).status,403);
    let result=await admin.request(base,bankPath,data({title:'Year 2 Bank',academicYear:2,batch:'2025-2029',description:''}));
    assert.equal(result.status,201);const bankId=result.data.id;
    const questionA={kind:'mcq',prompt:'What does AI mean?',options:['Artificial Intelligence','A','B','C'],correctOption:0,points:2,language:'',externalUrl:'',difficulty:'MEDIUM'};
    const questionB={kind:'mcq',prompt:'Which is Python?',options:['A snake only','A language','A browser','A laptop'],correctOption:1,points:2,language:'',externalUrl:'',difficulty:'MEDIUM'};
    assert.equal((await admin.request(base,bankPath+'/'+bankId+'/questions',data({...questionA,difficulty:undefined,prompt:'Missing difficulty rejected'}))).status,400);
    assert.equal((await admin.request(base,bankPath+'/'+bankId+'/questions',data({...questionA,difficulty:'VERY_EASY',prompt:'Invalid difficulty rejected'}))).status,400);
    for(const question of [questionA,questionB]) {
      result=await admin.request(base,bankPath+'/'+bankId+'/questions',data(question));
      assert.equal(result.status,201);
    }
    let questions=(await admin.request(base,bankPath+'/'+bankId+'/questions')).data.items;
    assert.equal(questions.length,2);
    // A real .xlsx buffer is parsed and previewed, without changing the question bank.
    const workbook=new ExcelJS.Workbook();
    const sheet=workbook.addWorksheet('Questions');
    sheet.addRow(['Question','Type','Difficulty','Option A','Option B','Option C','Option D','Correct Answer','Points','Negative Points','Subject','Topic','Explanation','Model Answer','Language','External URL']);
    sheet.addRow(['What is ML?','mcq','MEDIUM','Machine Learning','A','B','C','A',2,0,'AI','','','','','']);
    const form=new FormData();
    form.set('file',new Blob([await workbook.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'qa.xlsx');
    result=await admin.request(base,bankPath+'/'+bankId+'/import-preview',{method:'POST',form});
    assert.equal(result.status,200);assert.equal(result.data.valid,1);
    assert.equal((await admin.request(base,bankPath+'/'+bankId+'/questions')).data.items.length,2);
    result=await admin.request(base,bankPath+'/'+bankId+'/import',{method:'POST',form});
    assert.equal(result.status,201);
    assert.equal((await admin.request(base,bankPath+'/'+bankId+'/questions')).data.items.length,3);
    const csvForm=new FormData();csvForm.set('file',new Blob(['Question,Type,Difficulty,Option A,Option B,Option C,Option D,Correct Answer,Points,Negative Points,Subject,Topic,Explanation,Model Answer,Language,External URL\nWhat is a graph?,mcq,EASY,Network,Table,Tree,Line,A,1,0,Algorithms,Graphs,A graph is a set of nodes and edges.','','','\n'],{type:'text/csv'}),'questions.csv');
    const csvPreview=await admin.request(base,bankPath+'/'+bankId+'/import-preview',{method:'POST',form:csvForm});assert.equal(csvPreview.status,200);assert.equal(csvPreview.data.valid,1);assert.equal(csvPreview.data.difficultyCounts.EASY,1);
    assert.equal((await admin.request(base,bankPath+'/'+bankId+'/import',{method:'POST',form:csvForm})).status,201);
    const invalidCsv=new FormData();invalidCsv.set('file',new Blob(['Question,Type,Difficulty,Option A,Option B,Option C,Option D,Correct Answer,Points\nBad level,mcq,VERY_EASY,A,B,C,D,A,1\n'],{type:'text/csv'}),'invalid.csv');
    const invalidCsvPreview=await admin.request(base,bankPath+'/'+bankId+'/import-preview',{method:'POST',form:invalidCsv});assert.equal(invalidCsvPreview.status,400);assert.equal(invalidCsvPreview.data.issues[0].row,2);
    const pending=(await admin.request(base,bankPath+'/'+bankId+'/questions?reviewStatus=pending')).data.items;
    assert.equal(pending.length,4);
    const reviewId=questions.find(q=>q.prompt==='What does AI mean?').id;
    assert.equal((await admin.request(base,bankPath+'/'+bankId+'/questions/'+reviewId+'/review',{method:'POST',body:{decision:'rejected',reason:''}})).status,400,'rejection requires a reason');
    assert.equal((await admin.request(base,bankPath+'/'+bankId+'/questions/'+reviewId+'/review',{method:'POST',body:{decision:'rejected',reason:'Answer key needs a second check.'}})).status,200);
    assert.equal((await admin.request(base,bankPath+'/'+bankId+'/questions/'+reviewId+'/review',{method:'POST',body:{decision:'approved',reason:''}})).status,200);
    assert.equal((await admin.request(base,adminPath+'/questions/review-bulk',{method:'POST',body:{questionIds:pending.map(q=>q.id),decision:'approved',reason:''}})).status,200);
    const approved=(await admin.request(base,bankPath+'/'+bankId+'/approved-questions')).data.items;
    result=await admin.request(base,bankPath+'/'+bankId+'/import-preview',{method:'POST',form});
    assert.equal(result.status,400,'duplicate Excel questions are rejected');
    assert.equal(result.data.issues[0].row,2);
    const invalid={...assessmentBody(bankId),pointsMode:'custom',totalPoints:4};
    const invalidDraft=await admin.request(base,adminPath,data(invalid));assert.equal(invalidDraft.status,201);assert.equal((await admin.request(base,adminPath+'/'+invalidDraft.data.id+'/publish',{method:'POST'})).status,200,'Custom marks draft can be published when total points match');
    result=await admin.request(base,adminPath,data({...assessmentBody(bankId),questionIds:[approved.find(q=>q.prompt==='What does AI mean?').id,approved.find(q=>q.prompt==='Which is Python?').id]}));
    assert.equal(result.status,201);const assessmentId=result.data.id;
    assert.equal((await student.request(base,studentPath)).data.items.length,1,'the valid custom marks assessment was published');
    assert.equal((await admin.request(base,adminPath+'/'+assessmentId+'/publish',{method:'POST'})).status,200);
    await admin.request(base,bankPath+'/'+bankId+'/questions/'+approved.find(q=>q.prompt==='What does AI mean?').id,
      {method:'PUT',body:{...questionA,prompt:'Edited after publishing',correctOption:3}});
    const snapshot=(await admin.request(base,adminPath+'/'+assessmentId)).data.questions;
    assert.equal(snapshot[0].prompt,'What does AI mean?');
    assert.equal(snapshot[0].correctOption,0);
    assert.equal((await other.request(base,studentPath)).data.items.length,0,'year-based eligibility');
    assert.equal((await student.request(base,studentPath)).data.items.length,2);
    result=await student.request(base,studentPath+'/'+assessmentId+'/start',{method:'POST'});
    assert.equal(result.status,201);
    const attemptId=result.data.attempt.id;
    let current=(await student.request(base,studentPath+'/attempts/'+attemptId)).data;
    assert.equal(current.questions[0].prompt,'What does AI mean?');
    assert.equal(current.questions[1].locked,true);
    assert.equal('correctOption' in current.questions[0],false);
    assert.equal((await student.request(base,studentPath+'/attempts/'+attemptId+'/answers/'+current.questions[1].id,
      {method:'PUT',body:{selectedOption:0}})).status,403,'future question blocked');
    assert.equal((await student.request(base,studentPath+'/attempts/'+attemptId+'/answers/'+current.questions[0].id,
      {method:'PUT',body:{selectedOption:0}})).status,200);
    assert.equal((await student.request(base,studentPath+'/attempts/'+attemptId+'/advance',{method:'POST'})).status,200);
    assert.equal((await student.request(base,studentPath+'/attempts/'+attemptId+'/answers/'+current.questions[0].id,
      {method:'PUT',body:{selectedOption:3}})).status,403,'backtracking blocked');
    current=(await student.request(base,studentPath+'/attempts/'+attemptId)).data;
    assert.equal(current.questions[0].locked,true);
    assert.equal(current.questions[1].prompt,'Which is Python?');
    await student.request(base,studentPath+'/attempts/'+attemptId+'/answers/'+current.questions[1].id,{method:'PUT',body:{selectedOption:1}});
    result=await student.request(base,studentPath+'/attempts/'+attemptId+'/submit',{method:'POST'});
    assert.equal(result.status,200);assert.equal(result.data.attempt.score,null,'hidden before admin publication');
    assert.equal((await student.request(base,studentPath+'/attempts/'+attemptId)).data.attempt.score,null);
    assert.equal((await admin.request(base,adminPath+'/'+assessmentId+'/release-results',{method:'POST'})).status,409);
    assert.equal((await admin.request(base,adminPath+'/'+assessmentId+'/close',{method:'POST'})).status,200);
    assert.equal((await admin.request(base,adminPath+'/'+assessmentId+'/release-results',{method:'POST'})).status,200);
    assert.equal((await student.request(base,studentPath+'/attempts/'+attemptId)).data.attempt.score,4);
    assert.equal((await student.request(base,studentPath+'/'+assessmentId+'/start',{method:'POST'})).status,404);
    assert.equal(Number((await statement('SELECT count(*) n FROM assessment_attempts').get()).n),1);

    // Coding submissions require administrator marking before results can be released.
    result=await admin.request(base,bankPath,data({title:'Coding Bank',academicYear:2,batch:'2025-2029',description:''}));
    const codingBank=result.data.id;
    result=await admin.request(base,bankPath+'/'+codingBank+'/questions',data({
      kind:'coding',prompt:'Return the sum of two inputs',points:5,language:'Python',externalUrl:'https://www.hackerrank.com/challenges/simple-array-sum',difficulty:'HARD'
    }));
    assert.equal(result.status,201);
    assert.equal((await admin.request(base,bankPath+'/'+codingBank+'/questions/'+result.data.id+'/review',{method:'POST',body:{decision:'approved',reason:''}})).status,200);
    result=await admin.request(base,adminPath,data(assessmentBody(codingBank,'coding')));
    assert.equal(result.status,201);const codeAssessment=result.data.id;
    await admin.request(base,adminPath+'/'+codeAssessment+'/publish',{method:'POST'});
    const started=await student.request(base,studentPath+'/'+codeAssessment+'/start',{method:'POST'});
    const codeAttempt=started.data.attempt.id;
    const codeQuestion=(await student.request(base,studentPath+'/attempts/'+codeAttempt)).data.questions[0];
    await student.request(base,studentPath+'/attempts/'+codeAttempt+'/answers/'+codeQuestion.id,{method:'PUT',body:{codeAnswer:'def add(a,b): return a+b'}});
    await student.request(base,studentPath+'/attempts/'+codeAttempt+'/submit',{method:'POST'});
    await admin.request(base,adminPath+'/'+codeAssessment+'/close',{method:'POST'});
    assert.equal((await admin.request(base,adminPath+'/'+codeAssessment+'/release-results',{method:'POST'})).status,400,'ungraded coding cannot be released');
    assert.equal((await admin.request(base,adminPath+'/attempts/'+codeAttempt+'/questions/'+codeQuestion.id+'/grade',{method:'PATCH',body:{points:4,feedback:'Good work.'}})).status,200);
    assert.equal((await admin.request(base,adminPath+'/'+codeAssessment+'/release-results',{method:'POST'})).status,200);
    assert.equal((await student.request(base,studentPath+'/attempts/'+codeAttempt)).data.attempt.score,4);
    assert.equal((await admin.request(base,adminPath+'/attempts/'+codeAttempt+'/questions/'+codeQuestion.id+'/grade',{method:'PATCH',body:{points:3,feedback:'Changed after release'}})).status,409,'published grades are immutable');
    // Assignment isolation, combined filters and safe draft lifecycle.
    await statement("UPDATE student_profiles SET department='AI' WHERE user_id='student'").run();
    await statement("UPDATE student_profiles SET department='CS' WHERE user_id='student-other'").run();
    assert.equal((await student.request(base,adminPath+'/assignment-options')).status,403);
    assert.equal((await restricted.request(base,adminPath+'/assignment-options')).status,403);
    const options=await admin.request(base,adminPath+'/assignment-options');
    assert.equal(options.data.students.length,2);
    const make=async(assignment,extra={})=>{
      const result=await admin.request(base,adminPath,data({...assessmentBody(bankId),eligibilityYear:null,assignment,...extra}));
      assert.equal(result.status,201,JSON.stringify(result.data));return result.data.id;
    };
    const publish=async id=>assert.equal((await admin.request(base,adminPath+'/'+id+'/publish',{method:'POST'})).status,200);
    const canSee=async(client,id)=>(await client.request(base,studentPath)).data.items.some(a=>a.id===id);
    const roster=async id=>(await admin.request(base,adminPath+'/'+id+'/assigned-students')).data.items;
    const one=await make({mode:'selected',studentIds:['student-other','student-other']},{category:'AI',difficulty:'hard'});
    assert.equal((await roster(one)).length,1);
    await publish(one);
    assert.equal(await canSee(student,one),false);assert.equal(await canSee(other,one),true);
    assert.equal((await student.request(base,studentPath+'/'+one+'/start',{method:'POST'})).status,404);
    assert.equal((await student.request(base,studentPath+'/'+one+'/history')).status,404);
    const oneAttempt=(await other.request(base,studentPath+'/'+one+'/start',{method:'POST'})).data.attempt.id;
    assert.equal((await student.request(base,studentPath+'/attempts/'+oneAttempt)).status,404);
    assert.equal((await other.request(base,studentPath+'/attempts/'+oneAttempt+'/submit',{method:'POST'})).status,200);
    assert.equal((await roster(one))[0].completion,'completed');
    assert.equal((await admin.request(base,adminPath+'/'+one+'/unpublish',{method:'POST'})).status,200);assert.equal(await canSee(other,one),false);
    assert.equal((await admin.request(base,adminPath+'/'+one,{method:'DELETE'})).status,409);
    const many=await make({mode:'selected',studentIds:['student','student-other']});
    await publish(many);assert.equal(await canSee(student,many),true);assert.equal(await canSee(other,many),true);
    assert.equal((await admin.request(base,adminPath+'/'+many+'/unpublish',{method:'POST'})).status,200);
    assert.equal(await canSee(student,many),false);
    assert.equal((await admin.request(base,adminPath+'/'+many,{method:'PUT',body:{...assessmentBody(bankId),assignment:{mode:'selected',studentIds:['student']}}})).status,409);
    await publish(many);assert.equal(await canSee(other,many),true);
    const department=await make({mode:'filters',department:'AI',academicYear:2});
    await publish(department);assert.equal(await canSee(student,department),true);assert.equal(await canSee(other,department),false);
    const group=(await admin.request(base,adminPath+'/student-groups',data({name:'QA Batch',batch:'2026',studentIds:['student-other']}))).data.id;
    assert.ok(group);
    const batch=await make({mode:'filters',batch:'2026',groupIds:[group]});
    await publish(batch);assert.equal(await canSee(student,batch),false);assert.equal(await canSee(other,batch),true);
    const all=await make({mode:'all'},{startAt:new Date(Date.now()+3600000).toISOString()});
    await publish(all);assert.equal(await canSee(student,all),false,'scheduled assessment is hidden until it opens');assert.equal(await canSee(other,all),false);
    assert.equal((await student.request(base,studentPath+'/'+all+'/instructions')).status,404);
    assert.equal((await other.request(base,studentPath+'/'+all+'/start',{method:'POST'})).status,409);
    const ended=await make({mode:'all'},{endAt:new Date(Date.now()-3600000).toISOString()});
    await publish(ended);assert.equal((await student.request(base,studentPath+'/'+ended+'/start',{method:'POST'})).status,409);
    // Exact difficulty distribution, per-student random snapshots, option-order scoring and history immutability.
    const randomBank=(await admin.request(base,bankPath,data({title:'Randomized snapshot bank'}))).data.id;
    const randomQuestions=[];
    for(const [difficulty,points] of [['EASY',1],['MEDIUM',2],['HARD',3]])for(let i=0;i<3;i++){
      const q={kind:'mcq',prompt:`${difficulty} graph question ${i+1}`,options:[`Correct ${difficulty} ${i+1}`,'Distractor B','Distractor C','Distractor D'],correctOption:0,points,difficulty,subject:'Algorithms',topic:'Graphs',explanation:'The first option is correct.'};
      const created=await admin.request(base,bankPath+'/'+randomBank+'/questions',data(q));assert.equal(created.status,201);randomQuestions.push({...q,id:created.data.id});
    }
    assert.equal((await admin.request(base,adminPath+'/questions/review-bulk',{method:'POST',body:{questionIds:randomQuestions.map(q=>q.id),decision:'approved',reason:''}})).status,200);
    const randomAssessment=await make({mode:'selected',studentIds:['student','student-other']},{kind:'mcq',bankId:randomBank,questionCount:3,easyCount:1,mediumCount:1,hardCount:1,questionIds:randomQuestions.map(q=>q.id),selectionMode:'randomized',pointsMode:'difficulty',totalPoints:6,marksEasy:1,marksMedium:2,marksHard:3,allowBackward:true,randomizeQuestions:true,randomizeOptions:true,subject:'Algorithms',topics:['Graphs'],attemptLimit:1,resultVisibility:'immediate',resultVisibilityRules:{marks:false,percentage:false,passFail:false,questionMarks:false,correctAnswers:false,explanations:false,difficultyPerformance:false}});
    await publish(randomAssessment);
    const randomAttempt=(await student.request(base,studentPath+'/'+randomAssessment+'/start',{method:'POST'})).data.attempt.id;
    const otherRandomAttempt=(await other.request(base,studentPath+'/'+randomAssessment+'/start',{method:'POST'})).data.attempt.id;
    const firstRandom=(await student.request(base,studentPath+'/attempts/'+randomAttempt)).data;
    const secondRandom=(await other.request(base,studentPath+'/attempts/'+otherRandomAttempt)).data;
    const distribution=questions=>Object.fromEntries(['EASY','MEDIUM','HARD'].map(level=>[level,questions.filter(q=>q.difficulty===level).length]));
    assert.deepEqual(distribution(firstRandom.questions),{EASY:1,MEDIUM:1,HARD:1},JSON.stringify(firstRandom.questions));assert.deepEqual(distribution(secondRandom.questions),{EASY:1,MEDIUM:1,HARD:1});
    assert.equal((await other.request(base,studentPath+'/attempts/'+randomAttempt)).status,404);
    assert.equal(firstRandom.questions.some(q=>'correctOption'in q||'correct_option_id'in q||'correct_option_ids_json'in q),false);
    const frozenSet=firstRandom.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,optionIds:q.optionIds}));
    const refreshed=(await student.request(base,studentPath+'/attempts/'+randomAttempt)).data;
    assert.deepEqual(refreshed.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options,optionIds:q.optionIds})),frozenSet,'refresh does not regenerate questions or option order');
    const randomAdminReview=await admin.request(base,adminPath+'/attempts/'+randomAttempt);
    assert.deepEqual(randomAdminReview.data.questions.map(q=>q.id),firstRandom.questions.map(q=>q.id));
    const assignedQuestion=randomAdminReview.data.questions[0],source=randomQuestions.find(q=>q.id===assignedQuestion.sourceQuestionId);
    assert.equal(assignedQuestion.options[assignedQuestion.correctOption],source.options[source.correctOption],'randomized option order retains the correct answer');
    assert.equal((await student.request(base,studentPath+'/attempts/'+randomAttempt+'/submit',{method:'POST'})).status,200);
    const changed={...source,prompt:'Edited after the student attempt was assigned'};
    assert.equal((await admin.request(base,bankPath+'/'+randomBank+'/questions/'+source.id,{method:'PUT',body:changed})).status,200);
    assert.equal((await admin.request(base,bankPath+'/'+randomBank+'/questions/'+randomQuestions.find(q=>q.id!==source.id).id,{method:'DELETE'})).status,204);
    const historicalReview=await admin.request(base,adminPath+'/attempts/'+randomAttempt);
    assert.equal(historicalReview.data.questions.find(q=>q.id===assignedQuestion.id).prompt,assignedQuestion.prompt,'bank edits leave immutable attempt review intact');
    assert.equal(historicalReview.data.answerCounts.unanswered,3);
    const immediateResult=await student.request(base,studentPath+'/attempts/'+randomAttempt+'/results');
    assert.equal(immediateResult.status,200);assert.equal(immediateResult.data.score,null);assert.equal(immediateResult.data.questions[0].points,null);assert.equal('correctOption'in immediateResult.data.questions[0],false);
    const bad=await admin.request(base,adminPath,data({...assessmentBody(bankId),assignment:{mode:'selected',studentIds:['unknown']}}));
    assert.equal(bad.status,400);
    const removable=await make({mode:'all'});
    assert.equal((await admin.request(base,adminPath+'/'+removable,{method:'DELETE'})).status,204);
    // All six types in one assessment, penalties, manual review, answer secrecy and snapshot duplication.
    const mixBank=(await admin.request(base,bankPath,data({title:'Mixed QA bank'}))).data.id;
    const mixQuestions=[
      {kind:'mcq',prompt:'Single choice',options:['A','B','C','D'],correctOption:0,points:2,negativePoints:1,difficulty:'EASY'},
      {kind:'multiple_select',prompt:'Multiple choices',options:['A','B','C','D'],correctOptions:[0,2],points:3,negativePoints:1,difficulty:'MEDIUM'},
      {kind:'true_false',prompt:'True or false',correctOption:1,points:2,negativePoints:1,difficulty:'MEDIUM'},
      {kind:'short_answer',prompt:'Short answer',modelAnswer:'Machine Learning',points:2,negativePoints:1,difficulty:'MEDIUM'},
      {kind:'descriptive',prompt:'Explain a concept',modelAnswer:'Reference explanation',points:4,difficulty:'HARD'},
      {kind:'coding',prompt:'Write a program',language:'Python',points:5,difficulty:'HARD'}
    ];
    const mixIds=[];
    for(const q of mixQuestions){const r=await admin.request(base,bankPath+'/'+mixBank+'/questions',data(q));assert.equal(r.status,201,JSON.stringify(r.data));mixIds.push(r.data.id);}
    assert.equal((await admin.request(base,adminPath+'/questions/review-bulk',{method:'POST',body:{questionIds:mixIds,decision:'approved',reason:''}})).status,200);
    const mix=await make({mode:'selected',studentIds:['student']},{kind:'mixed',bankId:mixBank,questionCount:6,easyCount:1,mediumCount:3,hardCount:2,questionIds:mixIds,allowBackward:true,pointsMode:'custom',totalPoints:18,negativeMarkingEnabled:true});
    await publish(mix);
    const startedMix=await student.request(base,studentPath+'/'+mix+'/start',{method:'POST'});
    assert.equal(startedMix.status,201);
    const mixAttempt=startedMix.data.attempt.id;
    const mixView=(await student.request(base,studentPath+'/attempts/'+mixAttempt)).data;
    assert.deepEqual(mixView.questions.map(q=>q.kind),mixQuestions.map(q=>q.kind));
    for(const q of mixView.questions){assert.equal('correctOption' in q,false);assert.equal('correctOptions' in q,false);assert.equal('modelAnswer' in q,false);}
    const responses=[{selectedOption:1},{selectedOptions:[2,0]},{selectedOption:1},{codeAnswer:' machine   learning '},{codeAnswer:'Written explanation'},{codeAnswer:'print(1)'}];
    for(let i=0;i<responses.length;i++){const r=await student.request(base,studentPath+'/attempts/'+mixAttempt+'/answers/'+mixView.questions[i].id,{method:'PUT',body:responses[i]});assert.equal(r.status,200,JSON.stringify(r.data));}
    assert.equal((await student.request(base,studentPath+'/attempts/'+mixAttempt+'/submit',{method:'POST'})).status,200);
    const reviewMix=(await admin.request(base,adminPath+'/attempts/'+mixAttempt)).data;
    assert.deepEqual(reviewMix.questions.map(q=>q.awardedPoints),[-1,3,2,2,null,null],JSON.stringify(reviewMix.questions.map(q=>({kind:q.kind,type:q.question_type,answer:q.codeAnswer,model:q.modelAnswer,points:q.points,status:q.responseStatus}))));
    assert.equal(reviewMix.questions[4].modelAnswer,'Reference explanation');
    for(const [index,points] of [[4,3],[5,4]])assert.equal((await admin.request(base,adminPath+'/attempts/'+mixAttempt+'/questions/'+mixView.questions[index].id+'/grade',{method:'PATCH',body:{points,feedback:'Reviewed'}})).status,200);
    await admin.request(base,adminPath+'/'+mix+'/close',{method:'POST'});
    assert.equal((await admin.request(base,adminPath+'/'+mix+'/release-results',{method:'POST'})).status,200);
    assert.equal((await student.request(base,studentPath+'/attempts/'+mixAttempt)).data.attempt.score,13);
    const duplicate=(await admin.request(base,adminPath+'/'+mix+'/duplicate',{method:'POST'}));
    assert.equal(duplicate.status,201,JSON.stringify(duplicate.data));
    const copyId=duplicate.data.id;
    const copyDetails=(await admin.request(base,adminPath+'/'+copyId)).data.assessment;
    assert.equal(copyDetails.status,'draft');assert.equal(copyDetails.startAt,null);assert.equal(copyDetails.kind,'mixed');
    await publish(copyId);
    assert.deepEqual((await admin.request(base,adminPath+'/'+copyId)).data.questions.map(q=>q.kind),mixQuestions.map(q=>q.kind));
    // Step 3: instructions, server time, review flags, result secrecy and background expiry.
    const detail=await student.request(base,studentPath+'/'+copyId+'/instructions');
    assert.equal(detail.status,200);
    assert.equal(detail.data.assessment.negativeMarking.enabled,true);
    assert.equal(detail.data.assessment.negativeMarking.questionCount,4);
    assert.equal('questionIds' in detail.data.assessment,false);
    assert.equal('bankId' in detail.data.assessment,false);
    assert.equal((await other.request(base,studentPath+'/'+copyId+'/instructions')).status,404);
    const s3start=await student.request(base,studentPath+'/'+copyId+'/start',{method:'POST'});
    assert.equal(s3start.status,201);
    const s3id=s3start.data.attempt.id;
    const duplicateStart=await student.request(base,studentPath+'/'+copyId+'/start',{method:'POST'});
    assert.equal(duplicateStart.data.attempt.id,s3id);
    assert.equal(duplicateStart.data.attempt.expiresAt,s3start.data.attempt.expiresAt);
    const s3view=(await student.request(base,studentPath+'/attempts/'+s3id)).data;
    assert.ok(Number.isFinite(Date.parse(s3view.attempt.serverNow)));
    assert.equal((await student.request(base,studentPath+'/attempts/'+s3id+'/results')).status,403);
    assert.equal((await other.request(base,studentPath+'/attempts/'+s3id+'/status')).status,404);
    assert.equal((await other.request(base,studentPath+'/attempts/'+s3id+'/results')).status,404);
    const qid=s3view.questions[0].id;
    const savePath=studentPath+'/attempts/'+s3id+'/answers/'+qid;
    assert.equal((await student.request(base,savePath,{method:'PUT',body:{selectedOption:0,flaggedForReview:true}})).status,200);
    const recovery=(await student.request(base,studentPath+'/attempts/'+s3id)).data;
    assert.equal(recovery.answers.find(a=>a.questionId===qid).selectedOption,0);
    assert.equal(recovery.answers.find(a=>a.questionId===qid).flaggedForReview,true);
    assert.ok(recovery.flaggedPositions.includes(0));assert.ok(recovery.answeredPositions.includes(0));
    assert.equal((await student.request(base,savePath,{method:'PUT',body:{selectedOption:null,flaggedForReview:false}})).status,200);
    const cleared=(await student.request(base,studentPath+'/attempts/'+s3id)).data;
    assert.equal(cleared.answeredPositions.includes(0),false);assert.equal(cleared.flaggedPositions.includes(0),false);
    assert.equal((await student.request(base,savePath,{method:'PUT',body:{selectedOption:0}})).status,200);
    const expiry=new Date(Date.now()-1000).toISOString();
    await statement('UPDATE assessment_attempts SET expires_at=? WHERE id=?').run(expiry,s3id);
    const {expireDueAttempts}=await import('../server/routes/assessments.js');
    assert.ok((await expireDueAttempts())>=1);
    const settled=(await student.request(base,studentPath+'/attempts/'+s3id+'/status')).data.attempt;
    assert.equal(settled.status,'submitted');assert.equal(settled.submittedAt,expiry);
    assert.equal(settled.score,null);
    assert.equal((await student.request(base,savePath,{method:'PUT',body:{selectedOption:1}})).status,409);
    for(let i=0;i<2;i++)assert.equal((await student.request(base,studentPath+'/attempts/'+s3id+'/submit',{method:'POST'})).data.attempt.submittedAt,expiry);
    assert.equal(Number((await statement("SELECT count(*) n FROM activity_logs WHERE action='assessment.attempt_submitted' AND entity_id=?").get(s3id)).n),1);
    const published=await student.request(base,studentPath+'/attempts/'+mixAttempt+'/results');
    assert.equal(published.status,200);assert.equal(published.data.attempt.score,13);
    assert.equal(published.data.questions[1].correctOptions.join(','),'0,2');
    assert.equal(published.data.questions[4].feedback,'Reviewed');
    assert.equal((await other.request(base,studentPath+'/attempts/'+mixAttempt+'/results')).status,404);
    assert.equal((await student.request(base,studentPath+'/attempts/'+s3id+'/results')).status,403);
    // Step 4: role-gated draft evaluation, validation, publication snapshots and export.
    const reviewRoute=adminPath+'/attempts/'+s3id+'/evaluation';
    const review=await admin.request(base,adminPath+'/attempts/'+s3id);
    assert.equal(review.status,200);assert.equal(review.data.student.member_id,'25AM087');
    assert.equal(review.data.questions.length,6);
    const baseGrades=review.data.questions.map(q=>({id:q.id,points:q.rawPoints,feedback:'',override:false}));
    const save=(client,body)=>client.request(base,reviewRoute,{method:'PUT',body});
    const first={version:review.data.attempt.evaluation_version,complete:false,feedback:'Private draft feedback',reason:'',questions:baseGrades};
    assert.equal((await save(student,first)).status,403);assert.equal((await save(restricted,first)).status,403);
    assert.equal((await save(admin,{...first,questions:[baseGrades[0],baseGrades[0]]})).status,400);
    assert.equal((await save(admin,{...first,questions:[{...baseGrades[0],points:1}]})).status,400);
    assert.equal((await save(admin,{...first,questions:[{...baseGrades[4],points:999}]})).status,400);
    assert.equal((await save(admin,{...first,complete:true})).status,400);
    assert.equal((await save(admin,first)).status,200);
    assert.equal((await save(admin,first)).status,409);
    assert.equal((await admin.request(base,adminPath+'/'+copyId+'/close',{method:'POST'})).status,200);
    assert.equal((await admin.request(base,adminPath+'/'+copyId+'/release-results',{method:'POST'})).status,400);
    assert.equal((await student.request(base,studentPath+'/attempts/'+s3id+'/results')).status,403);
    const grades=baseGrades.map((q,i)=>i===4?{...q,points:3,feedback:'Description reviewed'}:i===5?{...q,points:4,feedback:'Coding reviewed'}:i===3?{...q,points:1,override:true,feedback:'Accepted equivalent answer'}:{...q,feedback:i===0?'Objective comment':''});
    const second={version:first.version+1,complete:true,feedback:'Final individual feedback',reason:'Short answer reviewed manually',questions:grades};
    const finished=await save(admin,second);
    assert.equal(finished.status,200,JSON.stringify(finished.data));assert.equal(finished.data.evaluation.score,10);
    assert.equal((await restricted.request(base,adminPath+'/'+copyId+'/release-results',{method:'POST'})).status,403);
    assert.equal((await admin.request(base,adminPath+'/'+copyId+'/release-results',{method:'POST'})).status,200);
    let view=(await student.request(base,studentPath+'/attempts/'+s3id+'/results')).data;
    assert.equal(view.attempt.score,10);assert.equal(view.feedback,'Final individual feedback');assert.equal(view.questions[3].awardedPoints,1);
    const correction={...second,version:second.version+1,complete:false,feedback:'Corrected feedback',reason:'Rubric correction',questions:grades.map((q,i)=>i===4?{...q,points:2}:q)};
    assert.equal((await save(admin,{...correction,reason:''})).status,400);
    assert.equal((await save(admin,correction)).status,200);
    view=(await student.request(base,studentPath+'/attempts/'+s3id+'/results')).data;
    assert.equal(view.attempt.score,10);assert.equal(view.feedback,'Final individual feedback');
    assert.equal((await student.request(base,studentPath+'/attempts/'+s3id+'/status')).data.attempt.score,10);
    assert.equal((await admin.request(base,adminPath+'/'+copyId+'/republish-results',data({reason:'Publish correction'}))).status,400);
    assert.equal((await save(admin,{...correction,version:correction.version+1,complete:true})).status,200);
    assert.equal((await admin.request(base,adminPath+'/'+copyId+'/republish-results',data({reason:'Publish correction'}))).status,200);
    view=(await student.request(base,studentPath+'/attempts/'+s3id+'/results')).data;
    assert.equal(view.attempt.score,9);assert.equal(view.feedback,'Corrected feedback');assert.equal(view.questions[4].awardedPoints,2);
    assert.equal((await admin.request(base,adminPath+'/'+copyId+'/republish-results',data({reason:'No changes'}))).status,409);
    const history=(await admin.request(base,adminPath+'/attempts/'+s3id)).data.history;
    assert.ok(history.some(h=>h.action==='draft_saved'));assert.ok(history.some(h=>h.action==='republished'&&h.reason==='Publish correction'));
    assert.equal((await student.request(base,adminPath+'/review')).status,403);assert.equal((await restricted.request(base,adminPath+'/review/export')).status,403);
    // A grader cannot release results; a publisher cannot edit grades.
    const permissions=statement('UPDATE users SET permissions=? WHERE id=?');
    await permissions.run(JSON.stringify([PERMISSIONS.GRADE_ASSESSMENTS]),'admin-restricted');
    assert.equal((await restricted.request(base,adminPath+'/review')).status,200);
    assert.equal((await restricted.request(base,adminPath+'/'+copyId+'/republish-results',data({reason:'Denied'}))).status,403);
    await permissions.run(JSON.stringify([PERMISSIONS.RELEASE_ASSESSMENTS]),'admin-restricted');
    assert.equal((await save(restricted,{...correction,version:correction.version+2,complete:true})).status,403);
    await permissions.run(JSON.stringify([]),'admin-restricted');
    const overview=await admin.request(base,adminPath+'/review?search=25AM087&department=AI&year=2&assessment='+copyId);
    assert.equal(overview.status,200);assert.equal(overview.data.rows.length,1);assert.equal(overview.data.rows[0].status,'published');
    const personal=await admin.request(base,adminPath+'/review/student/student');
    assert.ok(personal.data.items.some(t=>t.id===s3id&&t.score===9));
    const exportResult=await admin.request(base,adminPath+'/review/export?assessment='+copyId);
    assert.equal(exportResult.status,200);
    const exported=new ExcelJS.Workbook();await exported.xlsx.load(Buffer.from(exportResult.data));
    assert.equal(exported.worksheets[0].getCell('C2').value,'25AM087');assert.equal(exported.worksheets[0].getCell('L2').value,9);
    const attemptCsv=await admin.request(base,adminPath+'/attempts/'+s3id+'/export?format=csv');
    assert.equal(attemptCsv.status,200);assert.match(Buffer.from(attemptCsv.data).toString('utf8'),/Question number,|Question number/);
    assert.equal((await student.request(base,adminPath+'/attempts/'+s3id+'/export?format=csv')).status,403);
    const allCsv=await admin.request(base,adminPath+'/review/export?assessment='+copyId+'&format=csv');
    assert.equal(allCsv.status,200);assert.match(Buffer.from(allCsv.data).toString('utf8'),/25AM087/);
    const allPdf=await admin.request(base,adminPath+'/review/export?assessment='+copyId+'&format=pdf');
    assert.equal(allPdf.status,200);assert.equal(Buffer.from(allPdf.data).subarray(0,4).toString(),' %PDF'.trim());
    assert.ok((await query('SELECT 1')).rows.length);
  }finally {
    await new Promise(resolve=>server.close(resolve));
    await closePool();
    fs.rmSync(root,{recursive:true,force:true});
  }
});
