import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
const display=v=>v==null?'—':String(v);
const pct=v=>v==null?'—':v+'%';
const columns=(name,headers,rows)=>({name,headers,rows});
export function reportData(data,type,id,filters){
 const summary=[['Report type',type],['Date basis','Assessment creation date (UTC)'],['From',filters.from||'All'],['To',filters.to||'All'],['Department',filters.department||'All'],['Academic year',filters.year||'All'],['Batch',filters.batch||'All'],['Category',filters.category||'All'],['Scoring','Latest published evaluated attempt per student and assessment; equal weight'],['Pass threshold','50% (reporting convention)']];
 const sheets=[];
 if(type==='student'){
  const s=data.students.find(s=>s.id===id);if(!s)return null;
  summary.push(['Student',s.name],['Register number',s.memberId],['Department',s.department],['Year',s.academicYear],['Assigned',s.assigned],['Completed',s.completed],['Completion rate',pct(s.completionRate)],['Average percentage',pct(s.averagePercentage)],['Average marks',s.averageMarks],['Highest marks',s.highestMarks],['Lowest marks',s.lowestMarks],['First-to-latest change (pp)',s.trend]);
  sheets.push(columns('Published history',['Assessment','Attempt','Submitted UTC','Marks','Total','Percentage','Feedback'],data.history.filter(r=>r.studentId===id).map(r=>[r.assessmentName,r.attemptNumber,r.submittedAt,r.score,r.totalPoints,r.percentage,r.feedback])));
  sheets.push(columns('Assignments',['Assessment','Status','Published marks','Percentage'],data.assignments.filter(r=>r.studentId===id).map(r=>[r.assessmentName,r.status,r.score,r.percentage])));
 }else if(type==='assessment'){
  const a=data.assessments.find(a=>a.id===id);if(!a)return null;
  summary.push(['Assessment',a.title],['Category',a.category],['Status',a.status],['Total marks',a.totalPoints],['Duration (min)',a.durationMinutes],['Start',a.startAt],['Deadline',a.endAt],['Assigned',a.assigned],['Attempted',a.attempted],['Completed',a.completed],['Pending',a.pending],['Not attempted',a.notAttempted],['Completion rate',pct(a.completionRate)],['Average marks',a.averageMarks],['Highest marks',a.highestMarks],['Lowest marks',a.lowestMarks],['Average percentage',pct(a.averagePercentage)],['Pass percentage',pct(a.passPercentage)]);
  const roster=data.assignments.filter(r=>r.assessmentId===id);
  sheets.push(columns('Assigned students',['Student','Register number','Department','Year','Status','Published marks','Percentage'],roster.map(r=>[r.studentName,r.memberId,r.department,r.academicYear,r.status,r.score,r.percentage])));
  sheets.push(columns('Marks distribution',['Percentage band','Count'],data.distribution.map((d,i)=>[d.label,roster.filter(r=>r.percentage!=null&&Math.max(0,Math.min(4,Math.floor(r.percentage/20)))===i).length])));
 }else if(type==='department'){
  const d=data.departments.find(d=>d.label===id);if(!d)return null;
  summary.push(['Department',d.label],['Students',d.students],['Assignments',d.assigned],['Completed',d.completed],['Pending',d.pending],['Completion rate',pct(d.completionRate)],['Average marks',d.averageMarks],['Average percentage',pct(d.averagePercentage)]);
  sheets.push(columns('Top performers',['Rank within filters','Student','Register number','Year','Completed','Average marks','Average percentage','Completion rate'],data.leaderboard.filter(s=>(s.department||'Unspecified')===id).map(s=>[s.rank,s.name,s.memberId,s.academicYear,s.completed,s.averageMarks,s.averagePercentage,s.completionRate])));
  sheets.push(columns('Student progress',['Student','Register number','Year','Assigned','Completed','Pending','Average percentage'],data.students.filter(s=>(s.department||'Unspecified')===id).map(s=>[s.name,s.memberId,s.academicYear,s.assigned,s.completed,s.pending,s.averagePercentage])));
 }else return null;
 return {title:'AI CLUB | '+type.charAt(0).toUpperCase()+type.slice(1)+' performance report',sheets:[columns('Summary',['Metric','Value'],summary),...sheets]};
}
export async function excelReport(report){
 const book=new ExcelJS.Workbook();book.creator='AI CLUB';
 for(const table of report.sheets){
  const sheet=book.addWorksheet(table.name);sheet.addRow(table.headers);for(const row of table.rows)sheet.addRow(row);
  sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF5049E7'}};
  sheet.columns.forEach((c,i)=>{c.width=table.headers[i]==='Feedback'?55:Math.min(45,Math.max(18,table.headers[i].length+4));if(table.headers[i]==='Register number')c.numFmt='@';});
  sheet.views=[{state:'frozen',ySplit:1}];sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:table.headers.length}};
  sheet.eachRow((r,i)=>{if(i>1)r.alignment={vertical:'top',wrapText:true};});
 }
 return Buffer.from(await book.xlsx.writeBuffer());
}
export function pdfReport(report){
 return new Promise((resolve,reject)=>{
  const doc=new PDFDocument({size:'A4',margin:42,bufferPages:true,info:{Title:report.title,Author:'AI CLUB'}}),chunks=[];
  doc.on('data',c=>chunks.push(c));doc.on('error',reject);doc.on('end',()=>resolve(Buffer.concat(chunks)));
  doc.font('Helvetica-Bold').fontSize(20).fillColor('#5049e7').text('AI CLUB');doc.fontSize(16).fillColor('#111833').text(report.title.split(' | ')[1]);doc.font('Helvetica').fontSize(9).fillColor('#626d87').text('Generated '+new Date().toISOString()+' | Confidential administrator report');doc.moveDown();
  for(const table of report.sheets){
   if(doc.y>650)doc.addPage();doc.font('Helvetica-Bold').fontSize(14).fillColor('#111833').text(table.name);doc.moveDown(.4);
   if(!table.rows.length){doc.font('Helvetica').fontSize(10).text('No records match the selected filters.');doc.moveDown();continue;}
   for(const row of table.rows){
    if(doc.y>695)doc.addPage();
    if(table.name==='Summary'){doc.font('Helvetica-Bold').fontSize(10).fillColor('#111833').text(display(row[0])+': ',{continued:true});doc.font('Helvetica').text(display(row[1]));}
    else{doc.font('Helvetica-Bold').fontSize(11).fillColor('#5049e7').text(display(row[0]));for(let i=1;i<row.length;i++){doc.font('Helvetica').fontSize(9).fillColor('#111833').text(table.headers[i]+': '+display(row[i]));}doc.moveDown(.5);}
   }
   doc.moveDown();
  }
  const pages=doc.bufferedPageRange();for(let i=pages.start;i<pages.start+pages.count;i++){doc.switchToPage(i);const bottom=doc.page.margins.bottom;doc.page.margins.bottom=0;doc.font('Helvetica').fontSize(8).fillColor('#626d87').text('AI CLUB | '+(i+1)+' / '+pages.count,42,doc.page.height-25,{width:doc.page.width-84,align:'right',lineBreak:false});doc.page.margins.bottom=bottom;}
  doc.end();
 });
}
