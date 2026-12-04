import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read=path=>fs.readFileSync(new URL(path,import.meta.url),'utf8');
const sidebar=read('../src/components/DashboardShell.jsx');
const hook=read('../src/lib/useStudentAssessments.js');
const api=read('../server/routes/assessments.js');
const studentPage=read('../src/pages/StudentAssessmentsPage.jsx');

test('student sidebar hides assessments until a currently accessible item is fetched',()=>{

  assert.match(sidebar,/!assessmentsLoading&&!assessmentsError&&availableAssessments\.some/);
  assert.match(sidebar,/a\.status==='published'&&a\.availability==='active'&&a\.attemptsUsed<a\.attemptLimit/);
  assert.match(sidebar,/a\.latestAttempt\?\.status==='in_progress'\|\|Boolean\(a\.latestAttempt\?\.resultsAvailable\)/);
  assert.match(sidebar,/to!=='\/student\/assessments'\|\|showAssessments/);
  assert.match(sidebar,/assessmentsLoading&&<span className="dash-assessment-loading"/);
  assert.match(sidebar,/<SidebarContent \{\.\.\.sidebarProps\}\/>/);
  assert.match(hook,/if \(!enabled\) return;/);
  assert.match(hook,/\[refresh,enabled\]/);
});

test('visibility reflects the server-authorized listing and refreshes without signing in again',()=>{
  assert.match(hook,/api\('\/api\/assessments\/student'\)/);
  assert.match(hook,/window\.addEventListener\('focus',check\)/);
  assert.match(hook,/document\.addEventListener\('visibilitychange',check\)/);
  assert.match(hook,/setInterval\(check,45000\)/);
  assert.ok(api.includes("WHERE status IN ('published','closed','archived')"));
  assert.ok(api.includes('await studentVisible(a,req.user.id)'));
  assert.match(studentPage,/No assessments available yet\. New assessments will appear here once published\./);
  assert.match(studentPage,/a\.instructions&&/);
});
