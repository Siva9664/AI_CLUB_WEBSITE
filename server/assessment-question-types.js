import { z } from 'zod';
import { json } from './pg.js';
export const questionTypes=['mcq','multiple_select','true_false','short_answer','descriptive','coding'];
export const kindOf=q=>q.question_type||q.kind;
export const storageKind=type=>['mcq','true_false'].includes(type)?'mcq':'coding';
export const manual=q=>['descriptive','coding'].includes(kindOf(q));
export const normalizeAnswer=value=>String(value||'').trim().replace(/\s+/g,' ').toLowerCase();
export const questionSchema=z.object({
 kind:z.enum(questionTypes).default('mcq'),
 prompt:z.string().trim().min(1).max(10000),
 difficulty:z.enum(['EASY','MEDIUM','HARD']),
 subject:z.string().trim().max(120).default(''),
 topic:z.string().trim().max(120).default(''),
 explanation:z.string().trim().max(10000).default(''),
 options:z.array(z.string().trim().max(1000)).max(4).optional(),
 correctOption:z.number().int().min(0).max(3).nullable().optional(),
 correctOptions:z.array(z.number().int().min(0).max(3)).max(4).default([]),
 modelAnswer:z.string().trim().max(10000).default(''),
 points:z.number().positive().max(10000),
 negativePoints:z.number().min(0).max(10000).default(0),
 language:z.string().trim().max(60).default(''),
 externalUrl:z.string().trim().max(500).default('')
}).superRefine((v,ctx)=>{
 const issue=message=>ctx.addIssue({code:'custom',message});
 if(['mcq','multiple_select'].includes(v.kind)&&(!v.options||v.options.length!==4||v.options.some(o=>!o)||new Set(v.options.map(o=>o.toLowerCase())).size!==4))issue('Provide four distinct, nonempty options.');
 if(['mcq','true_false'].includes(v.kind)&&(v.correctOption==null||(v.kind==='true_false'&&v.correctOption>1)))issue('Choose a valid correct answer.');
 if(v.kind==='multiple_select'&&(!v.correctOptions.length||new Set(v.correctOptions).size!==v.correctOptions.length))issue('Choose one or more distinct correct options.');
 if(v.kind==='short_answer'&&!v.modelAnswer)issue('Enter the expected short answer.');
 if(v.negativePoints>v.points)issue('Negative marks cannot exceed question points.');
 if(['descriptive','coding'].includes(v.kind)&&v.negativePoints)issue('Negative marks are only supported for objective questions.');
 if(v.externalUrl&&!/^https:\/\/(www\.)?hackerrank\.com\//i.test(v.externalUrl))issue('Only HTTPS HackerRank links are supported.');
}).transform(v=>({...v,options:v.kind==='true_false'?['True','False']:['mcq','multiple_select'].includes(v.kind)?v.options:[],correctOption:['mcq','true_false'].includes(v.kind)?v.correctOption:null,correctOptions:v.kind==='multiple_select'?v.correctOptions:[],modelAnswer:['short_answer','descriptive','coding'].includes(v.kind)?v.modelAnswer:'',language:v.kind==='coding'?v.language:'',externalUrl:v.kind==='coding'?v.externalUrl:''}));
export function gradeObjective(q,a){
 const type=kindOf(q);
 let answered=false,correct=false;
 if(['mcq','true_false'].includes(type)){
  answered=a?.selected_option_id!=null||a?.selected_option!=null;
  correct=answered&&(q.correct_option_id
   ?a?.selected_option_id===q.correct_option_id
   :a?.selected_option===q.correct_option);
 }
 else if(type==='multiple_select'){
  const actualIds=json(a?.selected_option_ids_json||'[]',[]).sort(),expectedIds=json(q.correct_option_ids_json||'[]',[]).sort();
  const actual=json(a?.selected_options_json||'[]',[]).sort((x,y)=>x-y),expected=json(q.correct_options_json||'[]',[]).sort((x,y)=>x-y);
  answered=actualIds.length>0||actual.length>0;
  correct=answered&&(expectedIds.length?JSON.stringify(actualIds)===JSON.stringify(expectedIds):JSON.stringify(actual)===JSON.stringify(expected));
 } else if(type==='short_answer'){answered=Boolean(normalizeAnswer(a?.code_answer));correct=answered&&normalizeAnswer(a.code_answer)===normalizeAnswer(q.model_answer);}
 return {awarded:correct?q.points:0,deducted:answered&&!correct?Math.min(q.negative_points||0,q.points):0};
}
