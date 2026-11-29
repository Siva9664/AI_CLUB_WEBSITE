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
const headers = ['Student Name','Register Number','Email ID','Department','Academic Year'];
const aliases = [['studentname','name','fullname'],['registernumber','rollnumber','registerrollnumber','regno','rollno','userid','memberid'],['emailid','email','emailaddress'],['department','dept'],['academicyear','year']];
const key = value => String(value).toLowerCase().replace(/[^a-z0-9]/g,'');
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
  const columns = aliases.map(names => {
    const matches = [];
    sheet.getRow(1).eachCell((c,i)=>{if(names.includes(key(c.text))) matches.push(i);});
    if(matches.length>1) throw new Error('Duplicate column header.');
    return matches[0];
  });
  if(columns.slice(0,3).some(i=>!i)) throw new Error('Required headers: Student Name, Register Number, Email ID.');
  const items=[],issues=[],ids=new Set(),emails=new Set();
  const existing=await queryRows('SELECT lower(member_id) member_id, lower(email) email FROM users');
  const existingIds=new Set(existing.map(u=>u.member_id)),existingEmails=new Set(existing.map(u=>u.email).filter(Boolean));
  for(let n=2;n<=sheet.rowCount;n++){
    try {
      const [name,memberId,email,department,year]=columns.map(i=>cell(sheet.getRow(n),i));
      if(![name,memberId,email,department,year].some(Boolean)) continue;
      if(!email) throw new Error('Email ID is required.');
      const parsed=userCreateSchema.safeParse({name,memberId,email,role:'student',profile:{department,academicYear:year||null}});
      if(!parsed.success) throw new Error(parsed.error.issues.map(i=>i.path.join('.')+': '+i.message).join('; '));
      const input=parsed.data,id=input.memberId.toLowerCase();
      if(ids.has(id)||existingIds.has(id)) throw new Error('Duplicate register number.');
      if(emails.has(input.email)||existingEmails.has(input.email.toLowerCase())) throw new Error('Duplicate email address.');
      ids.add(id);emails.add(input.email);items.push(input);
    } catch(error){issues.push({row:n,message:error.message});}
  }
  if(!items.length&&!issues.length) issues.push({row:2,message:'No student records found.'});
  return {items,issues};
}
function safeRows(items){return items.map(({memberId,name,email,profile})=>({memberId,name,email,department:profile.department,academicYear:profile.academicYear}));}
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
    for(const input of items) prepared.push({input,id:crypto.randomUUID(),hash:await hashPassword(input.name)});
    const time=now();
    // Generate the credentials workbook before committing accounts.
    const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('New accounts');
    sheet.addRow([...headers,'User ID','Initial Password']);
    for(const input of items) sheet.addRow([input.name,input.memberId,input.email,input.profile.department,input.profile.academicYear,input.memberId,input.name]);
    sheet.getRow(1).font={bold:true};sheet.columns.forEach(c=>{c.width=24;c.numFmt='@';});
    const credentialsXlsx=Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
    await withTransaction(async tx=>{
      for(const {input,id,hash} of prepared){
        await tx.query("INSERT INTO users (id,member_id,email,name,password_hash,role,status,permissions,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,'student','active','[]',TRUE,?,?)",[id,input.memberId,input.email,input.name,hash,time,time]);
        await updateStudentProfile(id,input.profile,time,tx);
        await audit(req.user.id,'user.created','user',id,{memberId:input.memberId,role:'student',mustChangePassword:true},tx);
      }
    });
    res.setHeader('Cache-Control','private, no-store');
    res.json({count:items.length,credentialsXlsx});
  }catch(error){next(error);}
});
export default router;
