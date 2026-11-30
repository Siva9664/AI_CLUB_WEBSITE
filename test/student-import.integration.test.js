import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'ai-club-student-import-'));
process.env.NODE_ENV='test';
const isolatedUrl = new URL(process.env.TEST_DATABASE_URL || 'http://invalid');
if (process.env.AI_CLUB_ISOLATED_TEST !== '1' || isolatedUrl.protocol !== 'postgresql:' || isolatedUrl.hostname !== '127.0.0.1' || !isolatedUrl.port || isolatedUrl.pathname !== '/aiclub_ephemeral') throw new Error('Run via the isolated test suite only.');
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
process.env.MIGRATION_BACKUP_DIR=path.join(root,'backups');
process.env.UPLOAD_DIR=path.join(root,'uploads');
process.env.ALLOWED_ORIGINS='http://localhost:5174';
const {query,queryOne,now,closePool}=await import('../server/pg.js');
const {hashPassword,verifyPassword}=await import('../server/passwords.js');
const {PERMISSIONS}=await import('../server/permissions.js');
const {createApp}=await import('../server/app.js');
await query('TRUNCATE users CASCADE');
const adminPass=randomBytes(24).toString('base64url');
const fixtureName='QA'+randomBytes(5).toString('hex');
const manualName='QB'+randomBytes(5).toString('hex');
const shortNew=randomBytes(4).toString('hex');
const strongNew=randomBytes(24).toString('base64url');
for(const [id,role,permissions] of [['admin','admin',[PERMISSIONS.SUPER_ADMIN]],['limited','admin',[]]]){
  await query('INSERT INTO users (id,member_id,email,name,password_hash,role,status,permissions,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',[id,id.toUpperCase(),id+'@example.test',id,await hashPassword(adminPass),role,'active',JSON.stringify(permissions),false,now(),now()]);
}
class Client{
  cookies=new Map();csrf='';
  async request(base,route,method='GET',body){
    const headers={cookie:[...this.cookies].map(([k,v])=>k+'='+v).join('; '),origin:'http://localhost:5174'};
    if(method!=='GET'&&this.csrf)headers['x-csrf-token']=this.csrf;
    if(body&&!(body instanceof FormData)){headers['content-type']='application/json';body=JSON.stringify(body);}
    const r=await fetch(base+route,{method,headers,body});
    for(const c of r.headers.getSetCookie()){const pair=c.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))this.cookies.set(pair.slice(0,i),pair.slice(i+1));else this.cookies.delete(pair.slice(0,i));}
    return {status:r.status,headers:r.headers,data:r.status===204?null:r.headers.get('content-type')?.includes('json')?await r.json():await r.arrayBuffer()};
  }
  async token(base){this.csrf=(await this.request(base,'/api/auth/csrf')).data.csrfToken;}
  async login(base,identifier,password){await this.token(base);return this.request(base,'/api/auth/login','POST',{identifier,password});}
}
const endpoint='/api/admin/students/import/';
const csvHeader='Student Name,Register Number,Email ID,Department,Academic Year\n';
function upload(name,body){const form=new FormData();form.append('file',new Blob([body]),name);return form;}
const csv=rows=>upload('students.csv',csvHeader+rows);
const count=async()=>Number((await queryOne("SELECT count(*) count FROM users WHERE role='student'")).count);
test('bulk account creation: CSV and Excel, atomic validation, credentials, access and first-login change',async()=>{
  const server=createApp().listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  try{
    const admin=new Client(),limited=new Client(),student=new Client(),anon=new Client();
    assert.equal((await anon.request(base,'/api/admin/students/import-template')).status,401);
    assert.equal((await admin.login(base,'ADMIN',adminPass)).status,200);
    assert.equal((await limited.login(base,'LIMITED',adminPass)).status,200);
    assert.equal((await limited.request(base,'/api/admin/students/import-template')).status,403);
    assert.equal((await limited.request(base,endpoint+'create','POST',csv('Test,00001,test@example.test,AI,2'))).status,403);
    const template=await admin.request(base,'/api/admin/students/import-template');
    assert.equal(template.status,200);
    const templateBook=new ExcelJS.Workbook();await templateBook.xlsx.load(Buffer.from(template.data));
    assert.equal(templateBook.worksheets[0].getCell('B1').value,'Member ID');
    assert.equal(templateBook.worksheets[0].getCell('C1').value,'Academic Roll Number');
    let result=await admin.request(base,endpoint+'preview','POST',csv(''+fixtureName+',00001,anu@example.test,AI,2\n"Test, Student",23AI002,test@example.test,AI,3'));
    assert.equal(result.status,200,JSON.stringify(result.data));
    assert.equal(result.data.count,2);assert.equal(result.data.items[0].memberId,'00001');assert.equal(await count(),0);
    result=await admin.request(base,endpoint+'create','POST',csv(''+fixtureName+',00001,anu@example.test,AI,2\nOther,00001,other@example.test,AI,3'));
    assert.equal(result.status,400);assert.equal(await count(),0);
    result=await admin.request(base,endpoint+'create','POST',csv(''+fixtureName+',00001,anu@example.test,AI,2\nOther,23AI002,ANU@example.test,AI,3'));
    assert.equal(result.status,400);assert.equal(await count(),0);
    result=await admin.request(base,endpoint+'create','POST',csv(''+fixtureName+',00001,anu@example.test,AI,2\n"Test, Student",23AI002,test@example.test,AI,3'));
    assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(await count(),2);
    assert.match(result.headers.get('cache-control'),/no-store/);
    const credentials=new ExcelJS.Workbook();await credentials.xlsx.load(Buffer.from(result.data.credentialsXlsx,'base64'));
    assert.equal(credentials.worksheets[0].getCell('G2').value,'00001');
    assert.equal(credentials.worksheets[0].getCell('C2').value,'00001');
    const bulkPassword=credentials.worksheets[0].getCell('H2').value;
    assert.equal(typeof bulkPassword,'string');assert.ok(bulkPassword.length>=24);assert.notEqual(bulkPassword,fixtureName);
    const record=await queryOne('SELECT users.*,student_profiles.academic_roll_number FROM users JOIN student_profiles ON student_profiles.user_id=users.id WHERE member_id=?',['00001']);
    assert.notEqual(record.password_hash,bulkPassword);assert.equal(await verifyPassword(fixtureName,record.password_hash),false);assert.ok(await verifyPassword(bulkPassword,record.password_hash));
    assert.equal(record.must_change_password,true);
    assert.equal(record.academic_roll_number,'00001');
    assert.equal((await queryOne('SELECT academic_year FROM student_profiles WHERE user_id=?',[record.id])).academic_year,2);
    result=await admin.request(base,endpoint+'create','POST',csv('New,23ai002,new@example.test,AI,2'));
    assert.equal(result.status,400);assert.equal(await count(),2);
    result=await admin.request(base,endpoint+'create','POST',csv('New,23AI003,ANU@example.test,AI,2'));
    assert.equal(result.status,400);assert.equal(await count(),2);
    const book=new ExcelJS.Workbook();const sheet=book.addWorksheet('Students');
    sheet.addRow(['Name','Roll Number','Email','Department','Year']);sheet.addRow(['Ravi','00003','ravi@example.test','AI',1]);
    result=await admin.request(base,endpoint+'create','POST',upload('students.xlsx',Buffer.from(await book.xlsx.writeBuffer())));
    assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(await count(),3);
    result=await student.login(base,'00001',bulkPassword);
    assert.equal(result.status,200);assert.equal(result.data.user.must_change_password,true);
    assert.equal((await student.request(base,'/api/students/me/profile')).status,403);
    assert.equal((await student.request(base,'/api/admin/students/import-template')).status,403);
    result=await student.request(base,'/api/auth/change-password','POST',{currentPassword:bulkPassword,newPassword:shortNew});
    assert.equal(result.status,400);
    result=await student.request(base,'/api/auth/change-password','POST',{currentPassword:bulkPassword,newPassword:strongNew});
    assert.equal(result.status,200,JSON.stringify(result.data));
    assert.equal((await student.request(base,'/api/students/me/profile')).status,200);
    assert.equal((await new Client().login(base,'00001',bulkPassword)).status,401);
    assert.equal((await new Client().login(base,'00001',strongNew)).status,200);
    assert.equal((await student.request(base,endpoint+'create','POST',csv('New,23AI004,new@example.test,AI,2'))).status,403);
    result=await admin.request(base,'/api/admin/users','POST',{memberId:'SINGLE01',name:manualName,email:'single@example.test',role:'student'});
    assert.equal(result.status,201);assert.notEqual(result.data.temporaryPassword,manualName);
    assert.equal((await new Client().login(base,'SINGLE01',result.data.temporaryPassword)).status,200);
  }finally{await new Promise(resolve=>server.close(resolve));await closePool();fs.rmSync(root,{recursive:true,force:true});}
});
