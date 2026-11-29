import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const webBase = process.env.QA_WEB_BASE || 'http://127.0.0.1:5175';
const screenshotDir = path.join(root, 'docs', 'qa-evidence', 'screenshots');
const reportFile = path.join(root, 'docs', 'qa-evidence', 'browser-results.json');
const credentialFile = path.join(root, 'server', 'data', 'qa-demo-credentials.json');
let storedCredentials = {};
if (fs.existsSync(credentialFile)) {
  try { storedCredentials = JSON.parse(fs.readFileSync(credentialFile, 'utf8')); }
  catch { /* Use credentials supplied by the current demo process. */ }
}
const adminIdentifier = process.env.QA_ADMIN_IDENTIFIER || storedCredentials.adminIdentifier || 'DEMO-ADMIN';
const studentIdentifier = process.env.QA_STUDENT_IDENTIFIER || storedCredentials.studentIdentifier || 'DEMO-STUDENT';
const studentPassword = process.env.DEMO_STUDENT_PASSWORD || storedCredentials.studentPassword;
const viewportSizes = [
  [360, 800], [390, 844], [768, 1024],
  [1024, 768], [1366, 768], [1920, 1080],
];

if (!fs.existsSync(process.env.CHROME_PATH || '/usr/bin/google-chrome-stable')) {
  throw new Error('Chrome was not found. Set CHROME_PATH to a local Chrome or Chromium executable.');
}
if (!studentPassword || studentPassword.length < 8) {
  throw new Error('Set DEMO_STUDENT_PASSWORD to the password used by the running isolated demo.');
}

fs.mkdirSync(screenshotDir, { recursive: true });
fs.mkdirSync(path.dirname(credentialFile), { recursive: true });

let adminPassword = process.env.DEMO_ADMIN_PASSWORD;
adminPassword = storedCredentials.adminPassword || adminPassword;
if (!adminPassword || adminPassword.length < 8) {
  throw new Error('Set DEMO_ADMIN_PASSWORD to the password used by the running isolated demo.');
}

const results = [];
const responsive = [];
const browserErrors = [];
const screenshots = [];
const viewports = viewportSizes.map(([width, height]) => ({ width, height }));
const check = (name, passed, detail = '') => {
  results.push({ name, status: passed ? 'PASS' : 'FAIL', detail });
  if (!passed) console.error(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
};

async function api(page, method, url, body) {
  return page.evaluate(async ({ method, url, body }) => {
    const csrf = document.cookie.split('; ').find(value => value.startsWith('aiclub_csrf='))?.slice('aiclub_csrf='.length);
    const headers = { 'Content-Type': 'application/json' };
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) headers['X-CSRF-Token'] = decodeURIComponent(csrf || '');
    const response = await fetch(url, {
      method,
      credentials: 'include',
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = response.status === 204 ? null : await response.json().catch(() => null);
    return { status: response.status, data };
  }, { method, url, body });
}

function watchErrors(page, label) {
  page.on('pageerror', error => browserErrors.push({ page: label, type: 'pageerror', message: error.message }));
  page.on('console', message => {
    if (message.type() === 'error' && !/401\s*\(Unauthorized\)/i.test(message.text())) {
      browserErrors.push({ page: label, type: 'console', message: message.text() });
    }
  });
  page.on('response', response => {
    if (response.status() >= 500) browserErrors.push({ page: label, type: 'http', message: `${response.status()} ${response.url()}` });
  });
}

async function screenshotRoutes(page, routes, role) {
  for (const route of routes) {
    let response = null;
    let navigationError = '';
    try {
      response = await page.goto(`${webBase}${route.path}`, { waitUntil: 'commit', timeout: 10000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 10000 });
    } catch (error) {
      navigationError = error.message;
    }
    await page.waitForTimeout(350);
    await page.evaluate(() => {
      for (const animation of document.getAnimations()) {
        const endTime = animation.effect?.getComputedTiming().endTime;
        if (Number.isFinite(endTime)) {
          try { animation.finish(); } catch { /* Ignore animations that cannot be finished. */ }
        }
      }
    }).catch(() => {});
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(100);
      const pathNow = new URL(page.url()).pathname;
      const reached = route.expectedPath ? pathNow.startsWith(route.expectedPath) : pathNow === route.path;
      check(`${role} route ${route.path} at ${viewport.width}x${viewport.height}`, Boolean(response?.ok()) && reached,
        `HTTP ${response?.status() ?? 'no response'}; landed on ${pathNow}${navigationError ? `; ${navigationError}` : ''}`);
      const layout = await page.evaluate(() => ({
        width: window.innerWidth,
        documentWidth: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0),
        height: window.innerHeight,
        documentHeight: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0),
      }));
      const horizontalOverflow = layout.documentWidth > layout.width + 1;
      responsive.push({ role, route: route.path, viewport, ...layout, horizontalOverflow });
      check(`${role} no horizontal overflow at ${viewport.width}x${viewport.height} on ${route.path}`,
        !horizontalOverflow, `document width ${layout.documentWidth}px; viewport ${layout.width}px`);
      const filename = `${role}-${route.name}-${viewport.width}x${viewport.height}.jpg`;
      const target = path.join(screenshotDir, filename);
      await page.screenshot({ path: target, type: 'jpeg', quality: 68, animations: 'disabled' });
      screenshots.push(path.relative(root, target));
    }
  }
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome-stable',
  headless: true,
  args: ['--no-sandbox'],
});

try {
  const guest = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const guestPage = await guest.newPage();
  watchErrors(guestPage, 'guest');

  await guestPage.goto(`${webBase}/admin/dashboard`, { waitUntil: 'domcontentloaded' });
  await guestPage.waitForURL('**/login', { timeout: 10000 });
  check('direct protected route redirects guests to login', new URL(guestPage.url()).pathname === '/login', guestPage.url());
  const unauthenticatedApi = await api(guestPage, 'GET', '/api/admin/overview');
  check('unauthorized admin API request is rejected', unauthenticatedApi.status === 401, `HTTP ${unauthenticatedApi.status}`);

  await guestPage.goto(`${webBase}/login`, { waitUntil: 'domcontentloaded' });
  const identifier = guestPage.locator('#portal-identifier');
  const password = guestPage.locator('#portal-password');
  check('empty login fields use browser required validation',
    await identifier.evaluate(input => input.validity.valueMissing) && await password.evaluate(input => input.validity.valueMissing));
  await identifier.fill('QA-INVALID-IDENTITY');
  await password.fill('incorrect-password');
  await guestPage.getByRole('button', { name: 'Sign in' }).click();
  await guestPage.locator('.admin-login__message.is-error').waitFor({ timeout: 10000 });
  check('invalid login is rejected without creating a session',
    (await guestPage.locator('.admin-login__message').innerText()).toLowerCase().includes('incorrect'));
  await screenshotRoutes(guestPage, [
    { path: '/', name: 'home' },
    { path: '/login', name: 'login' },
  ], 'public');
  await guest.close();

  const adminContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const adminPage = await adminContext.newPage();
  watchErrors(adminPage, 'admin');
  await adminPage.goto(`${webBase}/login`, { waitUntil: 'domcontentloaded' });
  await adminPage.locator('#portal-identifier').fill(adminIdentifier);
  await adminPage.locator('#portal-password').fill(adminPassword);
  await adminPage.getByRole('button', { name: 'Sign in' }).click();
  await adminPage.waitForURL(/\/admin\/dashboard|\/change-password/, { timeout: 15000 });
  if (new URL(adminPage.url()).pathname === '/change-password') {
    const changedPassword = crypto.randomBytes(32).toString('base64url');
    await adminPage.locator('#current-password').fill(adminPassword);
    await adminPage.locator('#new-password').fill(changedPassword);
    await adminPage.locator('#confirm-password').fill(changedPassword);
    await adminPage.getByRole('button', { name: /Set password and continue/ }).click();
    await adminPage.waitForURL('**/admin/dashboard', { timeout: 15000 });
    adminPassword = changedPassword;
  }
  fs.writeFileSync(credentialFile, JSON.stringify({
    adminIdentifier,
    adminPassword,
    studentIdentifier,
    studentPassword,
    note: 'Local isolated demo credentials only. Keep this ignored file private; do not deploy it.',
  }, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(credentialFile, 0o600);
  check('admin login and required first-password setup work', new URL(adminPage.url()).pathname === '/admin/dashboard');

  const overview = await api(adminPage, 'GET', '/api/admin/overview');
  const users = await api(adminPage, 'GET', '/api/admin/users');
  const assessments = await api(adminPage, 'GET', '/api/assessments/admin');
  const moderation = await api(adminPage, 'GET', '/api/admin/community/posts');
  const analytics = await api(adminPage, 'GET', '/api/analytics/');
  check('admin overview API returns dashboard data', overview.status === 200, `HTTP ${overview.status}`);
  check('admin member management API is available', users.status === 200, `HTTP ${users.status}`);
  check('admin assessment API is available', assessments.status === 200, `HTTP ${assessments.status}`);
  check('admin community moderation API is available', moderation.status === 200, `HTTP ${moderation.status}`);
  check('admin analytics API is available', analytics.status === 200, `HTTP ${analytics.status}`);

  const memberId = `QA-${Date.now()}`;
  const created = await api(adminPage, 'POST', '/api/admin/users', {
    memberId, name: 'QA Temporary Student', role: 'student', status: 'active', permissions: [],
    profile: { department: 'QA', academicYear: 2 },
  });
  check('admin can create isolated student test data', created.status === 201, `HTTP ${created.status}`);
  if (created.status === 201 && created.data?.id) {
    const updated = await api(adminPage, 'PUT', `/api/admin/users/${created.data.id}`, {
      memberId, name: 'QA Updated Student', role: 'student', status: 'active', permissions: [],
    });
    check('admin can update isolated student test data', updated.status === 200, `HTTP ${updated.status}`);
    const deleted = await api(adminPage, 'DELETE', `/api/admin/users/${created.data.id}`);
    check('admin can delete isolated student test data', deleted.status === 204, `HTTP ${deleted.status}`);
  }

  await screenshotRoutes(adminPage, [
    { path: '/admin/dashboard', name: 'dashboard' },
    { path: '/admin/students', name: 'students' },
    { path: '/admin/assessments', name: 'assessments' },
    { path: '/admin/moderation', name: 'moderation' },
    { path: '/admin/analytics', name: 'analytics' },
  ], 'admin');
  await adminContext.close();

  const studentContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const studentPage = await studentContext.newPage();
  watchErrors(studentPage, 'student');
  await studentPage.goto(`${webBase}/login`, { waitUntil: 'domcontentloaded' });
  await studentPage.locator('#portal-identifier').fill(studentIdentifier);
  await studentPage.locator('#portal-password').fill(studentPassword);
  await studentPage.getByRole('button', { name: 'Sign in' }).click();
  await studentPage.waitForURL('**/student/**', { timeout: 15000 });
  check('student login selects the student workspace', new URL(studentPage.url()).pathname.startsWith('/student/'), studentPage.url());

  const profile = await api(studentPage, 'GET', '/api/students/me/profile');
  const assessmentList = await api(studentPage, 'GET', '/api/assessments/student');
  const community = await api(studentPage, 'GET', '/api/community/posts');
  const directory = await api(studentPage, 'GET', '/api/members');
  check('student profile API is available', profile.status === 200, `HTTP ${profile.status}`);
  check('student member directory API is available', directory.status === 200, `HTTP ${directory.status}`);
  check('student community API is available', community.status === 200, `HTTP ${community.status}`);
  check('student assessment listing API is available', assessmentList.status === 200, `HTTP ${assessmentList.status}`);

  const sampleAssessment = assessmentList.data?.items?.find(item => item.title?.includes('Demo AI Fundamentals Quiz'));
  if (sampleAssessment) {
    if (sampleAssessment.attemptsUsed >= sampleAssessment.attemptLimit && sampleAssessment.latestAttempt?.status === 'submitted') {
      check('student assessment submission remains persisted', true, 'All isolated demo attempts are already submitted.');
    } else {
      const start = await api(studentPage, 'POST', `/api/assessments/student/${sampleAssessment.id}/start`, {});
      const attemptId = start.data?.attempt?.id;
      check('student can start the sample assessment', start.status === 201 && Boolean(attemptId), `HTTP ${start.status}`);
      if (attemptId) {
        const attempt = await api(studentPage, 'GET', `/api/assessments/student/attempts/${attemptId}`);
        const questionId = attempt.data?.questions?.[0]?.id;
        check('student receives an authorized assessment question', attempt.status === 200 && Boolean(questionId), `HTTP ${attempt.status}`);
        if (questionId) {
          const answer = await api(studentPage, 'PUT', `/api/assessments/student/attempts/${attemptId}/answers/${questionId}`, { selectedOption: 0 });
          const submitted = await api(studentPage, 'POST', `/api/assessments/student/attempts/${attemptId}/submit`, {});
          check('student answer persists and attempt submits', answer.status === 200 && submitted.status === 200 && submitted.data?.attempt?.status === 'submitted',
            `answer HTTP ${answer.status}; submit HTTP ${submitted.status}`);
        }
      }
    }
  } else {
    check('demo sample assessment is available to its eligible student', false, 'No matching published assessment in the isolated demo database.');
  }

  await screenshotRoutes(studentPage, [
    { path: '/student/dashboard', name: 'dashboard' },
    { path: '/student/profile', name: 'profile' },
    { path: '/student/members', name: 'members' },
    { path: '/student/assessments', name: 'assessments' },
    { path: '/student/community', name: 'community' },
  ], 'student');

  const logout = await api(studentPage, 'POST', '/api/auth/logout', {});
  const expired = await api(studentPage, 'GET', '/api/auth/me');
  check('logout revokes the session', logout.status === 204 && expired.status === 401,
    `logout HTTP ${logout.status}; subsequent session HTTP ${expired.status}`);
  await studentContext.close();
} finally {
  await browser.close();
}

const report = {
  generatedAt: new Date().toISOString(),
  webBase,
  viewports,
  summary: {
    total: results.length,
    passed: results.filter(result => result.status === 'PASS').length,
    failed: results.filter(result => result.status === 'FAIL').length,
    horizontalOverflows: responsive.filter(item => item.horizontalOverflow),
    browserErrorCount: browserErrors.length,
  },
  checks: results,
  responsive,
  browserErrors,
  screenshots,
  localCredentialsFile: path.relative(root, credentialFile),
};
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
console.log(`Browser QA: ${report.summary.passed}/${report.summary.total} checks passed; ${report.summary.failed} failed.`);
console.log(`Responsive checks: ${responsive.length}; horizontal overflows: ${report.summary.horizontalOverflows.length}.`);
console.log(`Browser errors: ${browserErrors.length}; screenshots: ${screenshots.length}.`);
console.log(`Results: ${path.relative(root, reportFile)}`);
if (report.summary.failed) process.exitCode = 1;
