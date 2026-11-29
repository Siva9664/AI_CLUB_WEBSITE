import crypto from 'node:crypto';
import { z } from 'zod';
import {statement,transaction,mapSequential,filterSequential,json} from './assessment-store.js';

export const assignmentSchema=z.object({
 mode:z.enum(['legacy','all','selected','filters']).default('legacy'),
 studentIds:z.array(z.string().min(1).max(100)).max(10000).default([]),
 department:z.string().trim().max(120).default(''),
 academicYear:z.number().int().min(1).max(6).nullable().default(null),
 section:z.string().trim().max(80).default(''),
  team:z.string().trim().max(120).default(''),
 batch:z.string().trim().max(60).default(''),
 groupIds:z.array(z.string().min(1).max(100)).max(200).default([])
});
export async function students(){
 return (await statement("SELECT u.id,u.name,u.member_id,u.email,u.status,p.department,p.academic_year,p.batch,p.section,p.team FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id WHERE u.role='student' ORDER BY u.name,u.member_id").all());
}
export async function groups(){
 return (await mapSequential(await statement('SELECT * FROM assessment_student_groups ORDER BY name').all(),async g=>({...g,studentIds:(await statement('SELECT student_id FROM assessment_group_members WHERE group_id=?').pluck().all(g.id))})));
}
export async function saveGroup(input){
 const id=crypto.randomUUID(), known=new Set((await students()).map(s=>s.id));
 if(input.studentIds.some(id=>!known.has(id)))throw new Error('Unknown student in group.');
 (await transaction(async ()=>{
  (await statement('INSERT INTO assessment_student_groups(id,name,batch) VALUES (?,?,?)').run(id,input.name,input.batch));
  const insert=statement('INSERT INTO assessment_group_members(group_id,student_id) VALUES (?,?)');
  for(const student of new Set(input.studentIds))(await insert.run(id,student));
 })());
 return id;
}
export async function resolveAssignment(input,legacyYear){
 const all=(await students()),active=all.filter(s=>s.status==='active'),known=new Set(all.map(s=>s.id));
 if(input.mode==='legacy')return active.filter(s=>!legacyYear||s.academic_year===legacyYear).map(s=>s.id);
 if(input.mode==='all')return active.map(s=>s.id);
 if(input.mode==='selected'){
  if(!input.studentIds.length||input.studentIds.some(id=>!known.has(id)||!active.some(s=>s.id===id)))throw new Error('Select at least one valid active student.');
  return [...new Set(input.studentIds)];
 }
 const available=(await groups());
 if(input.groupIds.some(id=>!available.some(g=>g.id===id)))throw new Error('Unknown student group.');
 if(!input.department&&!input.academicYear&&!input.section&&!input.team&&!input.batch&&!input.groupIds.length)throw new Error('Choose at least one assignment filter.');
 const selectedGroups=available.filter(g=>!input.groupIds.length||input.groupIds.includes(g.id));
 const selectedMembers=new Set(selectedGroups.flatMap(g=>g.studentIds));
 const batchMembers=new Set(available.filter(g=>g.batch.toLowerCase()===input.batch.toLowerCase()).flatMap(g=>g.studentIds));
 const ids=active.filter(s=>(!input.department||(s.department||'').toLowerCase()===input.department.toLowerCase())&&(!input.academicYear||s.academic_year===input.academicYear)&&(!input.section||(s.section||'').toLowerCase()===input.section.toLowerCase())&&(!input.team||(s.team||'').toLowerCase()===input.team.toLowerCase())&&(!input.batch||(s.batch||'').toLowerCase()===input.batch.toLowerCase()||batchMembers.has(s.id))&&(!input.groupIds.length||selectedMembers.has(s.id))).map(s=>s.id);
 if(!ids.length)throw new Error('No active students match the assignment filters.');
 return ids;
}
export async function storeAssignment(id,input,ids){
 (await statement('UPDATE assessments SET assignment_mode=?,assignment_filters=? WHERE id=?').run(input.mode,JSON.stringify(input),id));
 (await statement('DELETE FROM assessment_assigned_students WHERE assessment_id=?').run(id));
 if(input.mode==='legacy')return;
 const insert=statement('INSERT INTO assessment_assigned_students (assessment_id,student_id) VALUES (?,?)');
 for(const student of ids)(await insert.run(id,student));
}
export function assignmentDetails(a){return {...assignmentSchema.parse(json(a.assignment_filters,{})),mode:a.assignment_mode};}
export async function studentEligible(a,id){
 if(a.assignment_mode!=='legacy')return Boolean((await statement('SELECT 1 FROM assessment_assigned_students WHERE assessment_id=? AND student_id=?').get(a.id,id)));
 if(!a.eligibility_year)return true;
 return (await statement('SELECT academic_year FROM student_profiles WHERE user_id=?').get(id))?.academic_year===a.eligibility_year;
}
export async function assignmentRoster(a){
 const submitted=new Set((await statement("SELECT DISTINCT student_id FROM assessment_attempts WHERE assessment_id=? AND status='submitted'").pluck().all(a.id)));
 const started=new Set((await statement("SELECT DISTINCT student_id FROM assessment_attempts WHERE assessment_id=? AND status='in_progress'").pluck().all(a.id)));
 return (await filterSequential(await students(),async s=>(await studentEligible(a,s.id)))).map(s=>({...s,completion:submitted.has(s.id)?'completed':started.has(s.id)?'in_progress':'pending'}));
}
