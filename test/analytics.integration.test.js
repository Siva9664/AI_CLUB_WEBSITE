import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-analytics-'));
process.env.NODE_ENV='test';
const isolatedUrl = new URL(process.env.TEST_DATABASE_URL || 'http://invalid');
if (process.env.AI_CLUB_ISOLATED_TEST !== '1' || isolatedUrl.protocol !== 'postgresql:' || isolatedUrl.hostname !== '127.0.0.1' || !isolatedUrl.port || isolatedUrl.pathname !== '/aiclub_ephemeral') throw new Error('Run via the isolated test suite only.');
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
process.env.MIGRATION_BACKUP_DIR=path.join(root,'backups');
process.env.ALLOWED_ORIGINS='http://localhost:5174';
const {query,closePool}=await import('../server/pg.js');
const {statement,now,audit}=await import('../server/assessment-store.js');
await query('TRUNCATE users, assessments, assessment_banks, assessment_student_groups CASCADE');
const {hashPassword}=await import('../server/passwords.js');
const {PERMISSIONS}=await import('../server/permissions.js');
const {createApp}=await import('../server/app.js');
const password=randomBytes(24).toString('base64url'),hash=await hashPassword(password);
for(const [id,name,role,permission,dept,year,status] of [
 ['admin','QA Admin','admin',[PERMISSIONS.SUPER_ADMIN],null,null,'active'],
 ['limited','QA Limited','admin',[PERMISSIONS.GRADE_ASSESSMENTS],null,null,'active'],
 ['one','Asha QA','student',[],'AI',2,'active'],['two','Bala QA','student',[],'AI',2,'active'],['three','Chitra QA','student',[],'CS',3,'active'],['four','Deepa QA','student',[],'CS',3,'suspended']
]){
 await statement('INSERT INTO users(id,name,member_id,email,role,permissions,status,password_hash,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id,name,id.toUpperCase(),id+'@example.test',role,JSON.stringify(permission),status,hash,false,now(),now());
 if(role==='student')await statement('INSERT INTO student_profiles(user_id,department,academic_year,created_at,updated_at) VALUES (?,?,?,?,?)').run(id,dept,year,now(),now());
}
const createAssessment=async(id,title,points,category,status,published,created)=>{
 await statement("INSERT INTO assessments(id,title,kind,question_count,points_mode,total_points,duration_minutes,attempt_limit,status,results_published_at,created_at,updated_at,assignment_mode,category) VALUES (?,?,'mcq',1,'custom',?,30,3,?,?,?,?,'selected',?)").run(id,title,points,status,published,created,created,category);
};
const jan='2025-01-10T10:00:00.000Z',feb='2025-02-10T10:00:00.000Z';
await createAssessment('a','AI One',10,'AI','closed',jan,jan);
await createAssessment('b','AI Two',20,'AI','closed',feb,feb);
await createAssessment('c','Private evaluation',10,'CS','closed',null,feb);
await createAssessment('d','Draft assessment',10,'AI','draft',null,feb);
const assign=statement('INSERT INTO assessment_assigned_students(assessment_id,student_id) VALUES (?,?)');
for(const [a,s] of [['a','one'],['a','two'],['a','three'],['b','one'],['b','two'],['b','three'],['c','three'],['c','four'],['d','one']])await assign.run(a,s);
await statement("INSERT INTO assessment_student_groups(id,name,batch) VALUES ('g','Batch QA','2025')").run();
await statement("INSERT INTO assessment_group_members(group_id,student_id) VALUES ('g','one'),('g','two')").run();
async function attempt(id,a,s,n,score,date,published,working=score,version=0,completed=true){
 await statement("INSERT INTO assessment_attempts(id,assessment_id,student_id,attempt_number,started_at,expires_at,submitted_at,status,score,graded_at,evaluation_completed_at,evaluation_version,evaluation_feedback,published_evaluation) VALUES (?,?,?,?,?,?,?,'submitted',?,?,?,?,?,?)").run(id,a,s,n,date,date,date,working,completed?date:null,completed?date:null,version,'Private correction',published?JSON.stringify({version:1,score,completedAt:date,feedback:'Published QA feedback',questions:[]}):null);
}
await attempt('a1','a','one',1,4,jan,true);
await attempt('a2','a','one',2,8,jan,true,9,2,false); // Private correction must not leak.
await attempt('a3','a','two',1,8,jan,true);
await attempt('a4','a','three',1,2,jan,true);
await attempt('b1','b','one',1,16,feb,true);
await attempt('b2','b','two',1,16,feb,true);
await attempt('c1','c','three',1,10,feb,false,10,1,false);
await audit('admin','assessment.assigned','assessment','a',{count:3});await audit('admin','user.created','user','one');await audit('admin','assessment.results_published','assessment','a');
class Client{
 cookies=new Map();csrf='';
 async request(base,route,method='GET',body){
  const headers={cookie:[...this.cookies].map(([k,v])=>k+'='+v).join('; '),origin:'http://localhost:5174'};
  if(method!=='GET'&&this.csrf)headers['x-csrf-token']=this.csrf;
  if(body){headers['content-type']='application/json';body=JSON.stringify(body);}
  const r=await fetch(base+route,{method,headers,body});for(const c of r.headers.getSetCookie()){const pair=c.split(';')[0],i=pair.indexOf('=');this.cookies.set(pair.slice(0,i),pair.slice(i+1));}
  return {status:r.status,headers:r.headers,data:r.headers.get('content-type')?.includes('json')?await r.json():Buffer.from(await r.arrayBuffer())};
 }
 async login(base,id){this.csrf=(await this.request(base,'/api/auth/csrf')).data.csrfToken;assert.equal((await this.request(base,'/api/auth/login','POST',{identifier:id,password})).status,200);}
}
test('analytics: published snapshots, fair ties, filters, reports, activity and permissions',async()=>{
 const server=createApp().listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port,route='/api/analytics';
 try{
  const admin=new Client(),student=new Client(),limited=new Client(),anon=new Client();
  await admin.login(base,'ADMIN');await student.login(base,'ONE');await limited.login(base,'LIMITED');
  for(const r of ['', '/activity','/assessment/a','/student/one','/report/student/pdf?id=one']){assert.equal((await anon.request(base,route+r)).status,401);assert.equal((await student.request(base,route+r)).status,403);}
  const get=async suffix=>{const r=await admin.request(base,route+suffix);assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
  const d=await get('');
  assert.equal(d.summary.registeredStudents,4);assert.equal(d.summary.activeStudents,3);assert.equal(d.summary.totalAssessments,4);
  assert.equal(d.summary.assigned,8);assert.equal(d.summary.completed,6);assert.equal(d.summary.pending,2);assert.equal(d.summary.completionRate,75);
  assert.equal(d.summary.awaitingEvaluation,2);assert.equal(d.summary.assessmentsAwaitingEvaluation,2);assert.equal(d.summary.publishedResults,5);
  assert.equal(d.summary.averageMarks,10);assert.equal(d.summary.averagePercentage,68);
  assert.deepEqual(d.leaderboard.map(s=>[s.memberId,s.rank,s.averagePercentage]),[['ONE',1,80],['TWO',1,80],['THREE',3,20]]);
  const a=d.assessments.find(a=>a.id==='a');assert.equal(a.assigned,3);assert.equal(a.attempted,3);assert.equal(a.completed,3);assert.equal(a.passPercentage,66.67);assert.equal(a.averageMarks,6);assert.equal(a.highestMarks,8);assert.equal(a.lowestMarks,2);
  const b=d.assessments.find(a=>a.id==='b');assert.equal(b.notAttempted,1);assert.equal(b.completionRate,66.67);
  assert.deepEqual(d.departments.map(r=>[r.label,r.averagePercentage]),[['AI',80],['CS',20]]);
  assert.deepEqual(d.years.map(r=>[r.label,r.averagePercentage]),[['2',80],['3',20]]);
  assert.equal((await get('?department=AI&year=2&batch=2025&category=AI&from=2025-02-01&to=2025-02-28')).summary.publishedResults,2);
  assert.equal((await get('?search=ONE')).students.length,1);
  assert.equal((await admin.request(base,route+'?from=2025-02-30')).status,400);
  assert.equal((await admin.request(base,route+'?from=2025-03-01&to=2025-01-01')).status,400);
  assert.equal((await get('/assessment/a')).students.length,3);
  const detail=await get('/student/one');assert.equal(detail.history.length,3);assert.equal(detail.history[1].feedback,'Published QA feedback');assert.equal(detail.student.trend,0);
  assert.equal((await limited.request(base,route+'/activity')).status,403);
  assert.ok((await get('/activity')).items.some(r=>r.action==='assessment.assigned'&&r.administrator==='QA Admin'));
  for(const [type,id,expected] of [['student','one','Published history'],['assessment','a','Assigned students'],['department','AI','Top performers']]){
   const x=await admin.request(base,route+'/report/'+type+'/xlsx?id='+id);assert.equal(x.status,200);const book=new ExcelJS.Workbook();await book.xlsx.load(x.data);assert.ok(book.getWorksheet(expected));
   const p=await admin.request(base,route+'/report/'+type+'/pdf?id='+id);assert.equal(p.status,200);assert.match(p.headers.get('content-type'),/application\/pdf/);assert.equal(p.data.subarray(0,5).toString(),'%PDF-');assert.ok(p.data.length>1000);assert.ok(p.data.toString('latin1').includes('%%EOF'));
  }
  assert.equal((await get('/student/one')).student.averagePercentage,80);
  await statement("UPDATE assessment_attempts SET published_evaluation=?,evaluation_completed_at=?,graded_at=? WHERE id='a2'").run(JSON.stringify({version:2,score:9,completedAt:jan,feedback:'Republished',questions:[]}),jan,jan);
  assert.equal((await get('/student/one')).student.averagePercentage,85);assert.equal((await get('')).leaderboard[1].rank,2);
  assert.ok((await query('SELECT 1')).rows.length);
 }finally{await new Promise(r=>server.close(r));await closePool();fs.rmSync(root,{recursive:true,force:true});}
});
