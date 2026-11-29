import {Router} from 'express';
import {requireAdmin} from '../auth.js';
import {hasPermission,PERMISSIONS} from '../permissions.js';
import {expireDueAttempts} from './assessments.js';
import {analyticsFilters,buildAnalytics,adminActivity} from '../assessment-analytics.js';
import {reportData,excelReport,pdfReport} from '../analytics-reports.js';
import {atomicHandler} from '../assessment-store.js';
const router=Router();
router.use(requireAdmin,(req,res,next)=>[PERMISSIONS.MANAGE_ASSESSMENTS,PERMISSIONS.GRADE_ASSESSMENTS,PERMISSIONS.RELEASE_ASSESSMENTS].some(p=>hasPermission(req.user,p))?next():res.status(403).json({error:'Assessment administration permission required.'}));
function filters(req,res){const r=analyticsFilters.safeParse(req.query);if(!r.success){res.status(400).json({error:r.error.issues.map(i=>i.message).join(' ')});return null;}return r.data;}
router.get('/',atomicHandler(async (req,res)=>{const f=filters(req,res);if(!f)return;(await expireDueAttempts());const {history:_history,assignments:_assignments,...data}=(await buildAnalytics(f));res.json(data);}));
router.get('/activity',atomicHandler(async (req,res)=>{if(!hasPermission(req.user,PERMISSIONS.READ_AUDIT))return res.status(403).json({error:'Audit permission required.'});const f=filters(req,res);if(!f)return;res.json({items:(await adminActivity(f))});}));
router.get('/assessment/:id',atomicHandler(async (req,res)=>{const f=filters(req,res);if(!f)return;(await expireDueAttempts());const d=(await buildAnalytics(f)),assessment=d.assessments.find(a=>a.id===req.params.id);if(!assessment)return res.status(404).json({error:'Assessment not found in selected filters.'});res.json({assessment,students:d.assignments.filter(a=>a.assessmentId===assessment.id)});}));
router.get('/student/:id',atomicHandler(async (req,res)=>{const f=filters(req,res);if(!f)return;(await expireDueAttempts());const d=(await buildAnalytics(f)),student=d.students.find(s=>s.id===req.params.id);if(!student)return res.status(404).json({error:'Student not found in selected filters.'});res.json({student,history:d.history.filter(r=>r.studentId===student.id),assignments:d.assignments.filter(r=>r.studentId===student.id)});}));
router.get('/report/:type/:format',atomicHandler(async(req,res)=>{
 const f=filters(req,res);if(!f)return;
 const {type,format}=req.params;if(!['student','assessment','department'].includes(type)||!['xlsx','pdf'].includes(format)||typeof req.query.id!=='string'||req.query.id.length>200)return res.status(400).json({error:'Choose a report type, entity and format.'});
 (await expireDueAttempts());const report=reportData((await buildAnalytics(f)),type,req.query.id,f);if(!report)return res.status(404).json({error:'Report not found in selected filters.'});
 const count=report.sheets.reduce((n,s)=>n+s.rows.length,0);if(count>(format==='pdf'?1000:20000))return res.status(400).json({error:'Narrow the report filters before exporting.'});
 const buffer=await (format==='pdf'?pdfReport(report):excelReport(report));
 res.setHeader('Content-Type',format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition','attachment; filename="ai-club-'+type+'-report.'+format+'"');res.send(buffer);
}));
export default router;
