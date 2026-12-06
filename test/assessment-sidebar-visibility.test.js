// The student Assessments entry appears only while an eligible published assessment
// exists (server-authorized list); History stays reachable. Rendering is covered by
// frontend/src/portal/navigation.test.js and assessment-state.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hasEligibleAssessment } from '../frontend/src/portal/student/assessment-state.js';

const read = (file) => fs.readFileSync(new URL(`../frontend/src/${file}`, import.meta.url), 'utf8');

test('eligibility comes from the server listing: open, upcoming or in-progress only', () => {
  assert.equal(hasEligibleAssessment([]), false);
  assert.equal(hasEligibleAssessment([{ availability: 'closed', attempts_used: 1 }]), false);
  assert.equal(hasEligibleAssessment([{ availability: 'open', can_start: true }]), true);
  assert.equal(hasEligibleAssessment([{ availability: 'upcoming' }]), true);
  assert.equal(hasEligibleAssessment([{ availability: 'closed', active_attempt_id: 'a' }]), true);
});

test('the sidebar hides Assessments until eligible and keeps History', () => {
  const navigation = read('portal/navigation.js');
  const shell = read('portal/PortalShell.jsx');
  assert.match(navigation, /item\.to !== '\/student\/assessments' \|\| showAssessments/);
  assert.match(navigation, /to: '\/student\/account', label: 'My Account'/);
  assert.match(read('portal/student/StudentWorkspacePage.jsx'), /to: '\/student\/history', label: 'Assessment history'/);
  assert.match(shell, /showAssessments: hasEligibleAssessment\(assessments\.items\)/);
});

test('visibility refreshes without signing in again', () => {
  const hook = read('portal/student/useStudentAssessmentsV1.js');
  const resource = read('lib/useResource.js');
  assert.match(hook, /useResource\('\/student\/assessments', \{ enabled, revalidate: 60_000 \}\)/);
  assert.match(resource, /window\.addEventListener\('focus', kick\)/);
  assert.match(resource, /document\.addEventListener\('visibilitychange', kick\)/);
  assert.match(resource, /setInterval\(kick, revalidate\)/);
});
