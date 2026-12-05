// PostgreSQL-native async store for the integrated assessment engine.
// Only this module owns the advisory lock. Nested operations use savepoints so
// validation errors never leave a partially applied evaluation or publication.
import {AsyncLocalStorage} from 'node:async_hooks';
import {query,withTransaction,now,json} from './pg.js';
import crypto from 'node:crypto';
export {now,json};
const scope=new AsyncLocalStorage();
function normalize(row){
 if(!row)return row;
 return Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v instanceof Date?v.toISOString():typeof v==='string'&&['count','attempt_count','question_count'].includes(k)&&/^\d+$/.test(v)?Number(v):v]));
}
function parameters(values){return values.map(v=>v===undefined?null:Array.isArray(v)||v&&typeof v==='object'&&!(v instanceof Date)?JSON.stringify(v):v);}
export function statement(sql){
 const exec=async(values)=>query(sql,parameters(values));
 const all=async(...values)=>(await exec(values)).rows.map(normalize);
 return {all,get:async(...values)=>(await all(...values))[0],run:async(...values)=>({changes:(await exec(values)).rowCount}),pluck:()=>({all:async(...values)=>(await all(...values)).map(r=>Object.values(r)[0]),get:async(...values)=>{const r=(await all(...values))[0];return r&&Object.values(r)[0];}})};
}
export function transaction(fn){return async()=>{
 const existing=scope.getStore();
 if(existing){
  const name='assessment_sp_'+(++existing.serial);
  await query('SAVEPOINT '+name);
  try{const value=await fn();await query('RELEASE SAVEPOINT '+name);return value;}catch(e){await query('ROLLBACK TO SAVEPOINT '+name);await query('RELEASE SAVEPOINT '+name);throw e;}
 }
 return withTransaction(async()=>scope.run({serial:0},async()=>{await query('SELECT pg_advisory_xact_lock(742918472)');return fn();}));
};}
export async function audit(actor,action,entityType,entityId=null,details={}){
 await query('INSERT INTO activity_logs (id,actor_id,action,entity_type,entity_id,details,created_at) VALUES (?,?,?,?,?,?,?)',[crypto.randomUUID(),actor||null,action,entityType,entityId,JSON.stringify(details),now()]);
}
export async function mapSequential(values,fn){const result=[];for(let i=0;i<values.length;i++)result.push(await fn(values[i],i,values));return result;}
export async function filterSequential(values,fn){const result=[];for(let i=0;i<values.length;i++)if(await fn(values[i],i,values))result.push(values[i]);return result;}
export async function findSequential(values,fn){for(let i=0;i<values.length;i++)if(await fn(values[i],i,values))return values[i];}
export async function forEachSequential(values,fn){await mapSequential(values,fn);}
// Do not send success until COMMIT succeeds. All assessment mutations acquire
// the same transaction lock as the expiry sweep. Failure responses roll back.
export function atomicHandler(handler){return async(req,res,next)=>{
 const originals={json:res.json,send:res.send,end:res.end};
 let output,rollback=false;
 for(const method of Object.keys(originals))res[method]=function(...args){output={method,args};if(res.statusCode>=400)rollback=true;return res;};
 try{
  try{await transaction(async()=>{await handler(req,res,e=>{if(e)throw e;});if(rollback)throw new Error('assessment-response-rollback');})();}catch(e){if(!rollback||e.message!=='assessment-response-rollback')throw e;}
 }catch(e){Object.assign(res,originals);return next(e);}
 Object.assign(res,originals);
 if(output)return res[output.method](...output.args);
 return next(new Error('Assessment mutation returned no response.'));
};}

export async function getBankStats(bankId) {
 return (await statement('SELECT * FROM assessment_bank_stats WHERE id=?').get(bankId));
}
export async function getBanksWithStats() {
 return (await statement('SELECT b.*, s.total_questions,s.approved_count,s.pending_count,s.rejected_count,s.archived_count,s.easy_count,s.medium_count,s.hard_count FROM assessment_banks b LEFT JOIN assessment_bank_stats s ON b.id = s.id ORDER BY b.updated_at DESC').all());
}