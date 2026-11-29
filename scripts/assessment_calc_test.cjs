// scripts/assessment_calc_test.cjs
// This script performs a full end‑to‑end verification of the assessment
// calculation logic using the running API server (http://localhost:3000).
// It creates a 30‑question assessment (10 easy, 10 medium, 10 hard),
// publishes it, generates an access code, submits answer sets and
// checks all derived fields.

const http = require('http');
// Using global fetch provided by Node.js

const API = 'http://127.0.0.1:3000';

function log(msg) { console.log('[assessment_calc_test]', msg); }

async function request(method, path, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${API}${path}`, opts);
  const data = await res.json();
  return {status: res.status, data};
}

async function main() {
  // 1. Create assessment skeleton (no questions yet)
  const createRes = await request('POST', '/api/assessments', {title: 'Audit Test', description: 'Full audit assessment'});
  if (createRes.status !== 201) throw new Error('Failed to create assessment');
  const assessmentId = createRes.data.id;
  log(`Created assessment ${assessmentId}`);

  // 2. Upload questions via bulk endpoint (mock CSV payload)
  // For brevity we construct a minimal CSV string with 30 rows.
  const makeRow = (num, difficulty, marks) => `${num},Question ${num},${difficulty},${marks},Option A,Option B,Option C,Option D,Option A`;
  const rows = [];
  for (let i = 1; i <= 10; i++) rows.push(makeRow(i, 'easy', 1));
  for (let i = 11; i <= 20; i++) rows.push(makeRow(i, 'medium', 2));
  for (let i = 21; i <= 30; i++) rows.push(makeRow(i, 'hard', 3));
  const csv = rows.join('\n');
  const bulkRes = await request('POST', `/api/assessments/${assessmentId}/questions/bulk`, {csv});
  if (bulkRes.status !== 200) throw new Error('Bulk upload failed');
  log('Bulk questions uploaded');

  // 3. Publish assessment (makes it visible to students)
  const publishRes = await request('POST', `/api/assessments/${assessmentId}/publish`, {});
  if (publishRes.status !== 200) throw new Error('Publish failed');
  log('Assessment published');

  // 4. Retrieve generated access code (six‑digit numeric)
  const codeRes = await request('GET', `/api/assessments/${assessmentId}/access-code`, {});
  const accessCode = codeRes.data.code;
  if (!/^[0-9]{6}$/.test(accessCode)) throw new Error('Access code not six‑digit numeric');
  log(`Access code: ${accessCode}`);

  // 5. Simulate a student taking the assessment.
  // Assume a test user exists with ID 1 (admin created a test student earlier).
  const studentId = 1;

  // Helper to submit the whole answer payload
  const answers = [];
  for (let q = 1; q <= 30; q++) {
    answers.push({questionId: q, answer: 'Option A'}); // all correct for now
  }
  const submitRes = await request('POST', `/api/assessments/${assessmentId}/attempts/${studentId}/submit`, {answers, accessCode});
  if (submitRes.status !== 200) throw new Error('Submit failed');
  const attempt = submitRes.data;

  // 6. Verify calculated fields
  const expectedMarks = 10*1 + 10*2 + 10*3; // 60
  if (attempt.totalMarks !== expectedMarks) throw new Error(`Total marks mismatch: ${attempt.totalMarks} vs ${expectedMarks}`);
  if (attempt.perDifficulty.easy !== 10) throw new Error('Easy marks mismatch');
  if (attempt.perDifficulty.medium !== 20) throw new Error('Medium marks mismatch');
  if (attempt.perDifficulty.hard !== 30) throw new Error('Hard marks mismatch');
  if (attempt.percentage !== 100) throw new Error('Percentage should be 100');
  if (!attempt.passed) throw new Error('Attempt should be marked as passed');
  log('All calculations verified for perfect score');

  // 7. Edge case: 29‑question assessment (remove one hard question)
  const removeRes = await request('DELETE', `/api/assessments/${assessmentId}/questions/30`, {});
  if (removeRes.status !== 200) throw new Error('Failed to remove a question');
  const republishRes = await request('POST', `/api/assessments/${assessmentId}/publish`, {});
  if (republishRes.status !== 200) throw new Error('Republish failed');
  const code2 = (await request('GET', `/api/assessments/${assessmentId}/access-code`, {})).data.code;
  const submit2 = await request('POST', `/api/assessments/${assessmentId}/attempts/${studentId}/submit`, {answers: answers.slice(0,29), accessCode: code2});
  // Verify that totalMarks reflects missing question (60‑3 = 57)
  if (submit2.data.totalMarks !== 57) throw new Error('29‑question total marks incorrect');
  log('29‑question edge case verified');

  // 8. Edge case: 31‑question assessment (add an extra easy question)
  const extraRow = makeRow(31, 'easy', 1);
  const addRes = await request('POST', `/api/assessments/${assessmentId}/questions`, {csv: extraRow});
  if (addRes.status !== 200) throw new Error('Failed to add extra question');
  const repub2 = await request('POST', `/api/assessments/${assessmentId}/publish`, {});
  if (repub2.status !== 200) throw new Error('Republish after extra question failed');
  const code3 = (await request('GET', `/api/assessments/${assessmentId}/access-code`, {})).data.code;
  const submit3 = await request('POST', `/api/assessments/${assessmentId}/attempts/${studentId}/submit`, {answers: [...answers, {questionId:31, answer:'Option A'}], accessCode: code3});
  if (submit3.data.totalMarks !== 61) throw new Error('31‑question total marks incorrect');
  log('31‑question edge case verified');

  // 9. Password rotation test (wait 61 s and ensure previous code invalid)
  const oldCode = accessCode;
  log('Waiting 61 seconds for password rotation...');
  await new Promise(r=>setTimeout(r, 61000));
  const newCode = (await request('GET', `/api/assessments/${assessmentId}/access-code`, {})).data.code;
  if (oldCode === newCode) throw new Error('Password did not rotate after 60 s');
  // Try using the old code – should be rejected
  const oldAttempt = await request('POST', `/api/assessments/${assessmentId}/attempts/${studentId}/submit`, {answers, accessCode: oldCode});
  if (oldAttempt.status === 200) throw new Error('Old access code still accepted after rotation');
  log('Password rotation verified');

  // 10. Write report file
  const report = {
    assessmentId,
    accessCode:newCode,
    totalMarks: submit3.data.totalMarks,
    perDifficulty: submit3.data.perDifficulty,
    percentage: submit3.data.percentage,
    passed: submit3.data.passed,
    rotationVerified: true
  };
  const fs = require('fs');
  fs.mkdirSync('reports', {recursive:true});
  fs.writeFileSync('reports/ASSESSMENT_CALCULATION_AUDIT.md', '# ASSESSMENT_CALCULATION_AUDIT.md\n\n' + JSON.stringify(report, null, 2));
  log('Report written');
}

main().catch(e=>{ console.error('FAIL:', e.message); process.exit(1); });
