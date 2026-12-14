import { expect, test } from '@playwright/test';
import { credentials, expectNoHorizontalOverflow, localInputValue, readDownload, signedInPage, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

const stamp = Date.now();
const BANK = `E2E admin bank ${stamp}`;
const TITLE = `E2E admin assessment ${stamp}`;
const MCQ = `MCQ-ALPHA ${stamp}: which option is correct?`;
const TRUE_FALSE = `TF-BETA ${stamp}: this statement is true.`;
const SHORT = `SHORT-GAMMA ${stamp}: type the word test.`;
const DESCRIPTIVE = `DESC-DELTA ${stamp}: explain overfitting in two sentences.`;
const CSV = [
  'type,difficulty,prompt,option_a,option_b,option_c,correct,accepted_answers,rubric,default_marks',
  `mcq_single,easy,${MCQ},Correct A,Wrong B,Wrong C,A,,,`,
  `true_false,easy,${TRUE_FALSE},,,,true,,,`,
  `short_answer,medium,${SHORT},,,,,test|Test,,`,
  `descriptive,hard,${DESCRIPTIVE},,,,,,Two accurate sentences earn full marks,`,
  `mcq_single,extreme,INVALID-ROW ${stamp}: unsupported difficulty,Yes,No,,A,,,`,
  `mcq_single,easy,${MCQ},Correct A,Wrong B,Wrong C,A,,,`,
].join('\n');

const ids = { bank: '', assessment: '', attempt: '' };
let studentSession;

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, credentials('admin'));
  await expect(page).toHaveURL(/\/admin\//);
});

test.afterAll(async () => { await studentSession?.context.close(); });

async function readAccessCode(page) {
  const panel = page.getByRole('region', { name: 'Current access code' });
  const timer = panel.getByRole('timer');
  await expect(timer).toContainText(/Changes in \d+ seconds/);
  // Let a code that is about to rotate change first, so the one read here is still valid when used.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const seconds = Number((await timer.innerText()).match(/(\d+)/)[1]);
    if (seconds >= 10) break;
    await page.waitForTimeout((seconds + 1.5) * 1000);
  }
  const code = (await panel.getByLabel(/^Access code \d/).innerText()).replace(/\s/g, '');
  expect(code).toMatch(/^\d{6}$/);
  return code;
}

test('creates a question bank', async ({ page }) => {
  await page.goto('/admin/question-banks');
  await expect(page.getByRole('heading', { level: 1, name: 'Question banks' })).toBeVisible();
  await page.getByRole('button', { name: 'New bank' }).click();
  const dialog = page.getByRole('dialog', { name: 'New question bank' });
  await dialog.getByLabel('Title').fill(BANK);
  await dialog.getByLabel('Description').fill('Synthetic bank for automated browser tests.');
  await dialog.getByRole('button', { name: 'Create bank' }).click();
  await page.getByRole('link', { name: BANK }).click();
  await expect(page).toHaveURL(/\/admin\/question-banks\/[^/]+$/);
  ids.bank = page.url().split('/').pop();
  await expect(page.getByRole('heading', { level: 1, name: BANK })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('downloads the CSV template, previews an import with valid, invalid and duplicate rows, and commits it', async ({ page }) => {
  await page.goto(`/admin/question-banks/${ids.bank}`);
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import questions' });

  const [template] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'CSV template' }).click()]);
  expect(template.suggestedFilename()).toBe('question-import-template.csv');
  const header = (await readDownload(template)).replace(/^\uFEFF/, '').split(/\r?\n/)[0];
  expect(header.split(',').slice(0, 3)).toEqual(['type', 'difficulty', 'prompt']);

  await dialog.getByLabel('File (.csv or .xlsx)').setInputFiles({ name: 'questions.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await dialog.getByRole('button', { name: 'Preview file' }).click();
  const preview = dialog.getByRole('region', { name: 'Import preview' });
  const counts = preview.getByRole('status');
  await expect(counts).toContainText('6 rows');
  await expect(counts).toContainText('4 valid');
  // Every row is counted once: the duplicate is not also counted as invalid.
  await expect(counts).toContainText('1 invalid');
  await expect(counts).toContainText('1 duplicates');
  const problems = preview.getByRole('table', { name: 'Rows with problems' });
  await expect(problems.getByRole('row').filter({ hasText: 'INVALID-ROW' }).getByText('Invalid', { exact: true })).toBeVisible();
  await expect(problems.getByRole('row').filter({ hasText: 'Duplicate of row 2' })).toBeVisible();

  // Invalid rows block the import until the administrator chooses to skip them.
  await expect(dialog.getByRole('button', { name: /^Import \d+ questions$/ })).toBeDisabled();
  await dialog.getByLabel('If rows are invalid').selectOption({ label: 'Skip invalid and duplicate rows, import the rest' });
  await expect(dialog.getByText('4 questions will be imported; 2 rows will be skipped.')).toBeVisible();
  await dialog.getByLabel('Imported questions start as').selectOption({ label: 'Submitted for review' });
  await dialog.getByRole('button', { name: 'Import 4 questions' }).click();
  await expect(page.getByRole('dialog', { name: 'Import questions' })).toBeHidden();
  await expect(page.getByLabel('Questions by status')).toContainText('pending 4');
  await expect(page.getByRole('table', { name: 'Questions' }).getByRole('row')).toHaveCount(5);
});

test('approves the imported questions', async ({ page }) => {
  await page.goto(`/admin/question-banks/${ids.bank}`);
  const boxes = page.getByRole('checkbox', { name: /^Select question:/ });
  await expect(boxes).toHaveCount(4);
  const bulk = page.getByRole('group', { name: 'Selection and bulk actions' });
  await bulk.getByRole('checkbox', { name: /^Select all/ }).check();
  for (let index = 0; index < 4; index += 1) await expect(boxes.nth(index)).toBeChecked();
  await expect(bulk).toContainText('4 selected');
  // Preview opens the full question and steps through the questions on the page.
  await page.getByRole('button', { name: /^Preview question:/ }).first().click();
  const preview = page.getByRole('dialog', { name: 'Question preview' });
  await expect(preview).toContainText('Question 1 of 4 on this page');
  await preview.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(preview).toContainText('Question 2 of 4 on this page');
  await preview.getByRole('button', { name: 'Close', exact: true }).click();
  await bulk.getByRole('button', { name: 'Approve 4', exact: true }).click();
  await expect(page.getByLabel('Questions by status')).toContainText('approved 4');
  await expect(page.getByLabel('Approved questions by difficulty').first()).toContainText('easy 2');
  await expectNoHorizontalOverflow(page);
});

test('creates an assessment in the wizard, checks the preview and publishes it', async ({ page }) => {
  await page.goto('/admin/assessments');
  await page.getByRole('link', { name: 'New assessment' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'New assessment' })).toBeVisible();
  const next = page.getByRole('button', { name: 'Next' });

  await page.getByLabel('Title').fill(TITLE);
  await page.getByLabel('Description').fill('Synthetic assessment for the administrator browser test.');
  await page.getByLabel('Instructions').fill('Answer every question. Synthetic test data.');
  await page.getByLabel('Category').fill('Test');
  await page.getByLabel(/^Duration/).fill('30');
  const opensAt = new Date(Date.now() - 5 * 60_000);
  await page.getByLabel(/^Opens at/).fill(localInputValue(opensAt));
  // The closing time is calculated as opening time + duration; a longer window can still be set by hand.
  await expect(page.getByLabel(/^Closes at/)).toHaveValue(localInputValue(new Date(opensAt.getTime() + 30 * 60_000)));
  await page.getByLabel(/^Closes at/).fill(localInputValue(new Date(Date.now() + 2 * 86_400_000)));
  await next.click();

  // This flow keeps covering the single-pool mode used by assessments created before per-bank allocation.
  await page.getByRole('radio', { name: /One pool from all banks/ }).check();
  await page.getByRole('checkbox', { name: new RegExp(BANK) }).check();
  await expect(page.getByText(/Available in the chosen banks/)).toContainText('2 easy, 1 medium, 1 hard');
  await next.click();

  await page.getByRole('radio', { name: /Easy, medium and hard/ }).check();
  await page.getByLabel(/^Easy questions/).fill('2');
  await page.getByLabel(/^Medium questions/).fill('1');
  await page.getByLabel(/^Hard questions/).fill('1');
  await expect(page.getByText(/Each student receives exactly/)).toContainText('4 questions (2 easy + 1 medium + 1 hard)');
  await next.click();

  await page.getByRole('radio', { name: /By difficulty/ }).first().check();
  await page.getByLabel('Marks for easy').fill('1');
  await page.getByLabel('Marks for medium').fill('2');
  await page.getByLabel('Marks for hard').fill('3');
  await expect(page.getByText(/^Maximum marks:/)).toContainText('7');
  await next.click();

  await expect(page.getByRole('radio', { name: /All active students/ })).toBeChecked();
  await next.click();

  const visibility = page.getByRole('switch', { name: /Let students see their marks after release/ });
  await expect(visibility).toHaveAttribute('aria-checked', 'false');
  await next.click();

  await expect(page.getByText('Ready to publish')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Example of what one student receives' })).toBeVisible();
  const requested = page.getByRole('table', { name: 'Requested and available questions' });
  await expect(requested.getByRole('row', { name: /easy 2 2/ })).toBeVisible();
  await expect(page.getByText('Questions per student').locator('..')).toContainText('4');
  await expect(page.getByText('Maximum marks', { exact: true }).locator('..')).toContainText('7');
  await next.click();

  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
  await expect(page.getByText('Marks visible to students', { exact: true }).locator('..')).toContainText('No');
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await page.getByRole('dialog', { name: 'Publish this assessment?' }).getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/assessments$/);
  await expect(page.getByRole('table', { name: 'Assessments' }).getByRole('row').filter({ hasText: TITLE }).getByText('Open', { exact: true })).toBeVisible();
});

test('live monitoring shows the rotating code, the student sits the exam with it, and the attempt appears', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  await page.goto('/admin/live-monitoring');
  await page.getByRole('listitem').filter({ hasText: TITLE }).getByRole('link', { name: 'Monitor' }).click();
  await expect(page).toHaveURL(/\/admin\/live-monitoring\/[^/]+$/);
  ids.assessment = page.url().split('/').pop();
  await expectNoHorizontalOverflow(page);
  const code = await readAccessCode(page);

  studentSession = await signedInPage(browser, 'student', baseURL);
  const student = studentSession.page;
  await expect(student).toHaveURL(/\/student\//);
  await student.goto(`/student/assessments/${ids.assessment}`);
  await expect(student.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  await student.getByLabel(/^Access code/).fill(code);
  await student.getByRole('button', { name: 'Start assessment' }).click();
  await expect(student).toHaveURL(/\/student\/attempts\/[^/]+$/);
  ids.attempt = student.url().split('/').pop();

  for (let position = 1; position <= 4; position += 1) {
    await expect(student.getByRole('heading', { name: `Question ${position} of 4` })).toBeVisible();
    const shown = await student.getByRole('main').innerText();
    if (shown.includes('MCQ-ALPHA')) await student.getByRole('radio', { name: 'Correct A' }).check();
    else if (shown.includes('TF-BETA')) await student.getByRole('radio', { name: 'True', exact: true }).check();
    else if (shown.includes('SHORT-GAMMA')) await student.getByLabel('Your answer').fill('test');
    else if (shown.includes('DESC-DELTA')) await student.getByLabel('Your answer').fill('Overfitting is memorising noise. It fails to generalise to new data.');
    else throw new Error(`Unexpected question: ${shown.slice(0, 200)}`);
    await expect(student.getByText('All answers saved')).toBeVisible();
    if (position < 4) await student.getByRole('button', { name: 'Next' }).click();
  }
  await student.getByRole('button', { name: 'Submit', exact: true }).click();
  const dialog = student.getByRole('dialog', { name: 'Submit this attempt?' });
  await dialog.getByRole('button', { name: 'Submit now' }).click();
  await expect(student).toHaveURL(/\/result$/);
  await expect(student.getByText('Results are not available yet')).toBeVisible();

  await page.reload();
  const attempts = page.getByRole('table', { name: 'Attempts' });
  await expect(attempts.getByRole('row').filter({ hasText: 'E2E Student' }).getByText('Submitted', { exact: true })).toBeVisible({ timeout: 20_000 });
});

test('review shows the exact snapshot, grading completes the marks, and releasing shows only obtained / max to the student', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/admin/assessments');
  await page.getByRole('button', { name: `More actions for ${TITLE}`, exact: true }).first().click();
  await page.getByRole('menu', { name: `Actions for ${TITLE}` }).getByRole('menuitem', { name: 'Close', exact: true }).click();
  await page.getByRole('dialog', { name: 'Close this assessment now?' }).getByRole('button', { name: 'Close assessment' }).click();
  await expect(page.getByRole('table', { name: 'Assessments' }).getByRole('row').filter({ hasText: TITLE }).getByText('Closed', { exact: true })).toBeVisible();

  await page.goto(`/admin/assessment-review/${ids.assessment}`);
  // Release is refused while a descriptive answer is ungraded.
  await expect(page.getByRole('region', { name: 'Results and student visibility' })).toContainText('Not released');
  const row = page.getByRole('table', { name: 'Attempts' }).getByRole('row').filter({ hasText: 'E2E Student' });
  await expect(row.getByText('1 to grade')).toBeVisible();
  await row.getByRole('link', { name: /Open attempt 1 of E2E Student/ }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/assessment-review/attempt/${ids.attempt}$`));
  await expectNoHorizontalOverflow(page);

  const served = page.getByRole('heading', { name: 'Questions as served to the student' });
  await expect(served).toBeVisible();
  const questions = page.getByRole('listitem').filter({ hasText: /^Question \d/ });
  await expect(questions).toHaveCount(4);
  const mcq = questions.filter({ hasText: MCQ }).first();
  await expect(mcq).toContainText('1 marks');
  await expect(mcq.getByRole('listitem').filter({ hasText: 'Correct A' })).toContainText('Student chose this');
  await expect(mcq.getByRole('listitem').filter({ hasText: 'Correct A' })).toContainText('Correct');
  await expect(mcq.getByRole('listitem').filter({ hasText: 'Wrong B' })).not.toContainText('Student chose this');
  await expect(questions.filter({ hasText: TRUE_FALSE }).first()).toContainText('Awarded 1 / 1');
  await expect(questions.filter({ hasText: SHORT }).first()).toContainText('Awarded 2 / 2');
  const descriptive = questions.filter({ hasText: DESCRIPTIVE }).first();
  await expect(descriptive).toContainText('Awaiting grading');
  await expect(descriptive.getByLabel('Student answer')).toContainText('Overfitting is memorising noise.');

  const form = descriptive.getByRole('form', { name: /^Grade question/ });
  await form.getByLabel(/^Marks \(max 3\)/).fill('2');
  await form.getByLabel('Feedback to record').fill('Good, but name a remedy next time.');
  await form.getByRole('button', { name: 'Save grade' }).click();
  await expect(page.getByText('Grade saved')).toBeVisible();
  await expect(page.getByText('6 / 7', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Complete', { exact: true }).first()).toBeVisible();

  await page.goto(`/admin/assessment-review/${ids.assessment}`);
  const controls = page.getByRole('region', { name: 'Results and student visibility' });
  await expect(controls).toContainText('Marks hidden from students');
  await controls.getByRole('switch', { name: 'Marks visible to students' }).click();
  await expect(controls).toContainText('Marks visible to students');
  await controls.getByRole('button', { name: 'Release results' }).click();
  await expect(controls.getByText(/^Released /)).toBeVisible();

  const student = studentSession.page;
  const resultResponse = student.waitForResponse((response) => /\/student\/attempts\/[^/]+\/result$/.test(response.url()) && response.request().method() === 'GET');
  await student.goto(`/student/attempts/${ids.attempt}/result`);
  const result = await (await resultResponse).text();
  await expect(student.getByText('6 / 7', { exact: true })).toBeVisible();
  const visible = await student.getByRole('main').innerText();
  expect(visible).not.toMatch(/%|\bpass(ed)?\b|\bfail(ed)?\b|percentage|rank|correct answer|answer key/i);
  expect(result).not.toMatch(/percent|passed|pass_|accepted_answers|correct_option|rank/i);
  await expectNoHorizontalOverflow(student);
});

test('exports the results summary CSV from analytics', async ({ page }) => {
  await page.goto('/admin/analytics');
  await page.getByRole('listitem').filter({ hasText: TITLE }).getByRole('link', { name: 'Open analytics' }).click();
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  const summary = page.getByRole('group', { name: 'Summary' });
  await expect(summary.getByText('Submitted', { exact: true }).locator('..')).toContainText('1');
  await expect(summary.getByText('Highest', { exact: true }).locator('..')).toContainText('6');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('group', { name: 'Download results report' }).getByRole('button', { name: 'CSV' }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const text = await readDownload(download);
  const lines = text.trim().split(/\r?\n/);
  expect(lines.length).toBeGreaterThanOrEqual(2);
  expect(lines[0].replace(/^\uFEFF/, '')).toBe('S.No,Student Name,Register Number,Marks Obtained,Total Marks,Percentage,Status');
  expect(lines[1]).toMatch(/,6,7,85\.71%,Submitted$/);
  expect(text).not.toContain(credentials('student').identifier);
});

const PAGES = {
  'inbox': () => '/admin/inbox',
  'question banks': () => '/admin/question-banks',
  'question bank detail': () => `/admin/question-banks/${ids.bank}`,
  'assessments': () => '/admin/assessments',
  'assessment wizard': () => '/admin/assessments/new',
  'live monitoring list': () => '/admin/live-monitoring',
  'live monitoring detail': () => `/admin/live-monitoring/${ids.assessment}`,
  'review list': () => '/admin/assessment-review',
  'review attempts': () => `/admin/assessment-review/${ids.assessment}`,
  'review attempt': () => `/admin/assessment-review/attempt/${ids.attempt}`,
  'analytics list': () => '/admin/analytics',
  'analytics detail': () => `/admin/analytics/${ids.assessment}`,
};

for (const width of [360, 1440]) {
  for (const [name, path] of Object.entries(PAGES)) {
    test(`${name} has no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path());
      await expect(page.getByRole('heading').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('main').first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });
  }
}
