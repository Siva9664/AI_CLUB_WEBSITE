import fs from 'node:fs';
import path from 'node:path';
import { queryRows,withTransaction,audit,closePool } from '../pg.js';

const apply=process.argv.includes('--apply');
const backupIndex=process.argv.indexOf('--backup');
const backupPath=backupIndex>=0?path.resolve(process.argv[backupIndex+1]||''):'';
const fixtures=[
  ['page-section','home','hero','Build with AI. Shape what comes next.','Learn, build, research and create with a student community exploring what artificial intelligence can become.'],
  ['page-section','home','discover','Curiosity becomes capability.','Workshops, paper discussions and hands-on sessions help members move from curiosity to practical understanding.'],
  ['page-section','home','create','Ideas become working systems.','Student teams experiment with models, agents, computer vision and generative AI.'],
  ['page-section','home','connect','Grow together. Build what comes next.','Projects, events, research and people come together as one open network.'],
  ['news','news','applied-ai-lab','Applied AI Lab announcement','The next Applied AI Lab session is now open for student registration.'],
  ['announcement','global','welcome','Applications are open','Complete the eight-level assessment pathway to apply for AI Club membership.'],
  ['page-section','about','faculty-coordinator','Faculty Coordinator','Official faculty profile details can be updated by the administrator.'],
  ['page-section','about','faculty-mentor','Faculty Mentor','Mentorship, approvals and academic guidance for club activities.'],
  ['page-section','about','team-computer-vision','Computer Vision','Vision systems, image models and real-time applications.'],
  ['page-section','about','team-nlp','NLP & GenAI','Language models, retrieval systems and agent experiments.'],
  ['page-section','about','team-machine-learning','Machine Learning','Applied ML, forecasting, tabular modelling and competitions.'],
  ['page-section','about','team-operations','Outreach & Operations','Events, collaborations, community and club operations.'],
];

async function main(){
  if(apply&&process.env.NODE_ENV==='production'){
    if(!backupPath)throw new Error('Production cleanup requires --backup PATH pointing to a verified database backup.');
    const stat=fs.statSync(backupPath,{throwIfNoEntry:false});
    if(!stat?.isFile()||stat.size<1)throw new Error('The required database backup is missing or empty.');
  }
  const matches=[];
  for(const [type,page,section,title,body] of fixtures){
    const rows=await queryRows(`SELECT id,title,type,page_key,section_key FROM content_entries
      WHERE type=$1 AND page_key=$2 AND section_key=$3 AND title=$4 AND body=$5`,[type,page,section,title,body]);
    matches.push(...rows);
  }
  console.log(JSON.stringify({mode:apply?'apply':'dry-run',matched:matches.length,items:matches},null,2));
  if(!apply)return;
  await withTransaction(async tx=>{
    let removed=0;
    for(const [type,page,section,title,body] of fixtures){
      const result=await tx.query(`DELETE FROM content_entries
        WHERE type=$1 AND page_key=$2 AND section_key=$3 AND title=$4 AND body=$5`,[type,page,section,title,body]);
      removed+=result.rowCount||0;
    }
    await audit(null,'mock_content.cleanup','content',null,{removedCount:removed,fixtureCount:fixtures.length},tx);
  });
}

try{await main();}
finally{await closePool();}
