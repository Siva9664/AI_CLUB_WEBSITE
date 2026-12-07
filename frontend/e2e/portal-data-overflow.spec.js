import { expect, test } from '@playwright/test';
import { apiSession, createSyntheticAssessment, credentials, expectNoHorizontalOverflow, signIn } from './helpers';

// Sideways scrolling on the pages whose width depends on their data, checked with real records: a finished
// backup in the history, a student attempt in progress (live monitoring) and a submitted attempt (review).
// The empty pages are covered by portal-a11y.spec.js; these only overflowed once rows existed.
const WIDTHS = [320, 768, 1024];


let context;
let page;
let liveId;
let reviewId;

async function startAttempt(admin, student, assessmentId) {
  const { code } = await admin.call('GET', `/admin/assessments/${assessmentId}/access-code`);
  const started = await student.call('POST', `/student/assessments/${assessmentId}/start`, { access_code: code });
  return started.attempt_id;
}

test.beforeAll(async ({ browser, playwright, baseURL }) => {
  test.setTimeout(240_000);
  const admin = await apiSession(playwright, baseURL, 'admin');
  const student = await apiSession(playwright, baseURL, 'student');
  const stamp = Date.now();

  // A submitted attempt for the review page, and one left in progress for live monitoring.
  reviewId = (await createSyntheticAssessment(admin, `Overflow review with a deliberately long assessment title ${stamp}`)).id;
  const submitted = await startAttempt(admin, student, reviewId);
  await student.call('POST', `/student/attempts/${submitted}/submit`, {});
  liveId = (await createSyntheticAssessment(admin, `Overflow live monitoring with a deliberately long assessment title ${stamp}`)).id;
  await startAttempt(admin, student, liveId);

  // A finished backup, so the backup history and its callouts are populated.
  const { run } = await admin.call('POST', '/admin/backups', { kind: 'full', sync_sheets: false });
  await expect.poll(async () => (await admin.call('GET', `/admin/backups/runs/${run.id}`)).run?.status ?? 'unknown',
    { timeout: 180_000, intervals: [1_000] }).toMatch(/succeeded|failed/);
  await admin.dispose();
  await student.dispose();

  context = await browser.newContext({ baseURL });
  page = await context.newPage();
  await signIn(page, credentials('admin'));
  await expect(page).toHaveURL(/\/admin\//, { timeout: 20_000 });
});
test.afterAll(async () => { await context?.close(); });

const PAGES = [
  { name: 'backups', path: () => '/admin/backups', ready: () => page.locator('ul[aria-label="Backup history"] > li, table:has(caption:text-is("Backup history")) tbody tr').first() },
  { name: 'live monitoring', path: () => `/admin/live-monitoring/${liveId}`, ready: () => page.getByText('E2E Student').first() },
  { name: 'assessment review', path: () => `/admin/assessment-review/${reviewId}`, ready: () => page.getByText('E2E Student').first() },
];

for (const width of WIDTHS) {
  for (const entry of PAGES) {
    test(`${entry.name} with real data never scrolls sideways at ${width} px`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(entry.path());
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(entry.ready()).toBeAttached({ timeout: 20_000 });
      await page.waitForLoadState('networkidle');
      await expectNoHorizontalOverflow(page);
    });
  }
}
