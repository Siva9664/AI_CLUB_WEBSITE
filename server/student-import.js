import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { Router } from 'express';
import { queryRows, withTransaction, now, audit } from './pg.js';
import { requirePermission } from './auth.js';
import { PERMISSIONS } from './permissions.js';
import { hashPassword } from './passwords.js';
import { userCreateSchema } from './validation.js';
import { updateStudentProfile } from './profiles.js';

const router = Router();
const manage = requirePermission(PERMISSIONS.MANAGE_STUDENTS);
const upload = multer({storage:multer.memoryStorage(),limits:{fileSize:2*1024*1024,files:1}});
const headers = ['Student Name','Member ID','Academic Roll Number','Email ID','Department','Academic Year'];
const aliases = {
  name:['studentname','name','fullname'],
  memberId:['memberid','loginid','userid','registernumber','registerrollnumber','regno','rollno','rollnumber'],
  academicRollNumber:['academicrollnumber','universityrollnumber','academicregisternumber'],
  email:['emailid','email','emailaddress'],
  department:['department','dept'],
  academicYear:['academicyear','year'],
};
const key = value => String(value).toLowerCase().replace(/[^a-z0-9]/g,'');
function columnIndex(sheet, names, label) {
  const matches=[];
  sheet.getRow(1).eachCell((cell,index)=>{if(names.includes(key(cell.text)))matches.push(index);});
  if(matches.length>1)throw new Error(`Duplicate ${label} column header.`);
  return matches[0] || 0;
}
const cell = (row,index) => {
  if (!index) return '';
  const value = row.getCell(index).value;
  if (value == null) return '';
  if (typeof value === 'object') throw new Error('Use plain text or numeric cells, not formulas or hyperlinks.');
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('Use text format for register numbers and whole numbers for year.');
  return String(value).trim();
};
async function readRows(file) {
  if (!file) throw new Error('Choose an Excel or CSV file.');
  const workbook = new ExcelJS.Workbook();
  let sheet;
  if (/\.xlsx$/i.test(file.originalname)) {
    await workbook.xlsx.load(file.buffer);
    sheet = workbook.worksheets[0];
  } else if (/\.csv$/i.test(file.originalname)) {
    sheet = await workbook.csv.read(Readable.from([file.buffer.toString('utf8').replace(/^\uFEFF/,'')]),{map:value=>value});
  } else throw new Error('Only .xlsx and .csv files are supported.');
  if (!sheet || sheet.rowCount < 2 || sheet.rowCount > 501 || sheet.columnCount > 30) throw new Error('Upload 1 to 500 student rows and at most 30 columns.');
  const columns=Object.fromEntries(Object.entries(aliases).map(([field,names])=>[field,columnIndex(sheet,names,field)]));
  if(!columns.name||!columns.memberId||!columns.email)throw new Error('Required headers: Student Name, Member ID, Email ID. Academic Roll Number is optional.');
  const items=[],issues=[],ids=new Set(),emails=new Set(),rolls=new Set();
  const existing=await queryRows('SELECT lower(member_id) member_id, lower(email) email, lower(academic_roll_number) academic_roll_number FROM users LEFT JOIN student_profiles ON student_profiles.user_id=users.id');
  const existingIds=new Set(existing.map(u=>u.member_id)),existingEmails=new Set(existing.map(u=>u.email).filter(Boolean)),existingRolls=new Set(existing.map(u=>u.academic_roll_number).filter(Boolean));
  for(let n=2;n<=sheet.rowCount;n++){
    try {
      const row=sheet.getRow(n);
      const name=cell(row,columns.name),memberId=cell(row,columns.memberId),email=cell(row,columns.email);
      // Legacy Register Number/roll columns continue to seed both identifiers.
      const academicRollNumber=cell(row,columns.academicRollNumber||columns.memberId);
      const department=cell(row,columns.department),year=cell(row,columns.academicYear);
      if(![name,memberId,academicRollNumber,email,department,year].some(Boolean)) continue;
      if(!email) throw new Error('Email ID is required.');
      if(!memberId)throw new Error('Member ID is required.');
      const parsed=userCreateSchema.safeParse({name,memberId,email,academicRollNumber,role:'student',profile:{department,academicYear:year||null}});
      if(!parsed.success) throw new Error(parsed.error.issues.map(i=>i.path.join('.')+': '+i.message).join('; '));
      const input=parsed.data,id=input.memberId.toLowerCase();
      if(ids.has(id)||existingIds.has(id)) throw new Error('Duplicate member ID.');
      if(emails.has(input.email)||existingEmails.has(input.email.toLowerCase())) throw new Error('Duplicate email address.');
      const roll=input.academicRollNumber.toLowerCase();
      if(roll&&(rolls.has(roll)||existingRolls.has(roll)))throw new Error('Duplicate academic roll number.');
      ids.add(id);emails.add(input.email);if(roll)rolls.add(roll);items.push(input);
    } catch(error){issues.push({row:n,message:error.message});}
  }
  if(!items.length&&!issues.length) issues.push({row:2,message:'No student records found.'});
  return {items,issues};
}
function safeRows(items){return items.map(({memberId,academicRollNumber,name,email,profile})=>({memberId,academicRollNumber,name,email,department:profile.department,academicYear:profile.academicYear}));}
router.get('/students/import-template',manage,async(req,res,next)=>{
  try {
    const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Students');
    sheet.addRow(headers);sheet.getRow(1).font={bold:true};
    sheet.columns.forEach(c=>{c.width=24;c.numFmt='@';});
    res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition','attachment; filename="student-template.xlsx"');
    res.send(Buffer.from(await book.xlsx.writeBuffer()));
  }catch(error){next(error);}
});
router.post('/students/import/:mode',manage,upload.single('file'),async(req,res,next)=>{
  try {
    const mode=req.params.mode;
    if(!['preview','create'].includes(mode)) return res.sendStatus(404);
    let parsed;
    try{parsed=await readRows(req.file);}catch(error){return res.status(400).json({error:error.message});}
    const {items,issues}=parsed;
    if(issues.length) return res.status(400).json({error:'Fix the listed rows before importing.',issues});
    if(mode==='preview') return res.json({items:safeRows(items),count:items.length});
    const prepared=[];
    for(const input of items) {
      const temporaryPassword=crypto.randomBytes(24).toString('base64url');
      prepared.push({input,id:crypto.randomUUID(),temporaryPassword,hash:await hashPassword(temporaryPassword)});
    }
    const time=now();
    // Generate the credentials workbook before committing accounts.
    const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('New accounts');
    sheet.addRow([...headers,'User ID','Initial Password']);
    for (const { input, temporaryPassword } of prepared) {
      sheet.addRow([
        input.name,
        input.memberId,
        input.academicRollNumber || '',
        input.email,
        input.profile.department,
        input.profile.academicYear,
        input.memberId,
        temporaryPassword,
      ]);
    }
    sheet.getRow(1).font={bold:true};sheet.columns.forEach(c=>{c.width=24;c.numFmt='@';});
    const credentialsXlsx=Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
    await withTransaction(async tx=>{
    for(const {input,id,hash} of prepared){
        await tx.query("INSERT INTO users (id,member_id,email,name,password_hash,role,status,permissions,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,'student','active','[]',TRUE,?,?)",[id,input.memberId,input.email,input.name,hash,time,time]);
        await updateStudentProfile(id,input.profile,time,tx);
        await tx.query('UPDATE student_profiles SET academic_roll_number=$1 WHERE user_id=$2',[input.academicRollNumber||'',id]);
        await audit(req.user.id,'user.created','user',id,{memberId:input.memberId,role:'student',mustChangePassword:true},tx);
      }
    });
    res.setHeader('Cache-Control','private, no-store');
    res.json({count:items.length,credentialsXlsx});
  }catch(error){next(error);}
});
export default router;
