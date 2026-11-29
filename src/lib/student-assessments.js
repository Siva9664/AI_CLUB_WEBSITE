export const assessmentFilters=[
 ['all','All'],['new','New assessments'],['upcoming','Upcoming'],['active','Active'],['pending','Pending'],['completed','Completed'],['results','Results published']
];
export const hasCompleted=a=>Boolean(a.completedAttempts||a.latestAttempt?.status==='submitted');
export const hasResults=a=>Boolean(a.resultsPublishedAt&&hasCompleted(a));
export const canStart=a=>a.availability==='active'&&a.attemptsUsed<a.attemptLimit&&a.latestAttempt?.status!=='in_progress';
export function matchesAssessment(a,filter){
 switch(filter){
  case 'new':return !a.attemptsUsed&&a.availability!=='closed';
  case 'upcoming':return a.availability==='upcoming';
  case 'active':return a.availability==='active'&&(canStart(a)||a.latestAttempt?.status==='in_progress');
  case 'pending':return !hasCompleted(a)||a.latestAttempt?.status==='in_progress';
  case 'completed':return hasCompleted(a);
  case 'results':return hasResults(a);
  default:return true;
 }
}
export function assessmentStatus(a){
 if(hasResults(a))return 'results_published';
 if(a.latestAttempt?.status==='in_progress')return 'in_progress';
 if(hasCompleted(a))return 'completed';
 if(a.availability==='closed')return 'missed';
 if(a.availability==='upcoming')return 'upcoming';
 return a.attemptsUsed?'pending':'new';
}
export const prettyDate=value=>value?new Date(value).toLocaleString():'No deadline';
export function answerPresent(a){
 return a?.selectedOption!=null||Boolean(a?.selectedOptions?.length)||Boolean(a?.codeAnswer?.trim());
}
export function answerBody(q,value={}){
 const flag={flaggedForReview:Boolean(value.flaggedForReview)};
 if(['mcq','true_false'].includes(q.kind))return {...flag,selectedOption:value.selectedOption??null};
 if(q.kind==='multiple_select')return {...flag,selectedOptions:value.selectedOptions||[]};
 return {...flag,codeAnswer:value.codeAnswer||''};
}
