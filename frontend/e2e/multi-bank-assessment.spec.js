import { inflateRawSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { apiSession, credentials, expectNoHorizontalOverflow, localInputValue, signIn } from './helpers';

// The complete multi-bank workflow on a disposable database (scripts/dev/e2e.sh): two question banks, an assessment
// drawing exactly 20 + 10 questions, a student created without a Member ID, the attempt, review and the Excel report.
test.describe.configure({ mode: 'serial' });

const stamp = Date.now();
const PY = { title: `Python Programming ${stamp}`, tag: `PY-${stamp}`, counts: { easy: 12, medium: 8, hard: 7 } };
const DB = { title: `Database Management ${stamp}`, tag: `DB-${stamp}`, counts: { easy: 7, medium: 5, hard: 4 } };
const TITLE = `Multi-bank assessment ${stamp}`;
const STUDENT = { name: `Kavin Multibank ${stamp}`, register: `0${String(stamp).slice(-7)}`, email: `kavin.${stamp}@example.test` };
const NEW_PASSWORD = `Qv!${Math.random().toString(36).slice(2, 10)}-Tr7#Lm`;
const MARKS = { easy: 1, medium: 2, hard: 3 };
const state = { temporaryPassword: '', assessmentId: '', attemptId: '', served: [], expected: 0 };

function prompt(bank, level, index) {
  return `${bank.tag} [${level}] item ${index}: which option is correct?`;
}

/** Reads the entries of a small .xlsx (a ZIP archive) from its central directory with Node's zlib. */
function unzip(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buffer.readUInt16LE(end + 10);
  let pointer = buffer.readUInt32LE(end + 16);
  const entries = {};
  for (let index = 0; index < count; index += 1) {
    const method = buffer.readUInt16LE(pointer + 10);
    const size = buffer.readUInt32LE(pointer + 20);
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const name = buffer.toString('utf8', pointer + 46, pointer + 46 + nameLength);
    const local = buffer.readUInt32LE(pointer + 42);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + size);
    entries[name] = (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    pointer += 46 + nameLength + buffer.readUInt16LE(pointer + 30) + buffer.readUInt16LE(pointer + 32);
  }
  return entries;
}

const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Rows of the first worksheet as arrays of cell values (shared strings resolved, numbers as numbers). */
function worksheetRows(entries) {
  const shared = [...(entries['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) => unescape([...match[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const sheet = entries['xl/worksheets/sheet1.xml'];
  return [...sheet.matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)].map((row) => {
    const cells = [];
    for (const cell of row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const column = cell[1].split('').reduce((sum, ch) => sum * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const type = /t="(\w+)"/.exec(cell[2])?.[1];
      const raw = /<v>([\s\S]*?)<\/v>/.exec(cell[3] || '')?.[1];
      const inline = /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/.exec(cell[3] || '')?.[1];
      cells[column] = type === 's' ? shared[Number(raw)] : type === 'inlineStr' ? unescape(inline) : raw === undefined ? null : Number(raw);
    }
    return cells;
  });
}

async function signInAdmin(page) {
  await signIn(page, credentials('admin'));
  await expect(page).toHaveURL(/\/admin\//);
}

async function readAccessCode(page) {
  const panel = page.getByRole('region', { name: 'Current access code' });
  const timer = panel.getByRole('timer');
  await expect(timer).toContainText(/Changes in \d+ seconds/);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const seconds = Number((await timer.innerText()).match(/(\d+)/)[1]);
    if (seconds >= 15) break;
    await page.waitForTimeout((seconds + 1.5) * 1000);
  }
  const code = (await panel.getByLabel(/^Access code \d/).innerText()).replace(/\s/g, '');
  expect(code).toMatch(/^\d{6}$/);
  return code;
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('steps 1-3: the administrator arranges two question banks with approved questions', async ({ playwright, baseURL }) => {
  const api = await apiSession(playwright, baseURL, 'admin');
  for (const bank of [PY, DB]) {
    const created = await api.call('POST', '/admin/question-banks', { title: bank.title, description: 'Synthetic bank for the multi-bank browser test.' });
    bank.id = created.id || created.bank?.id;
    const ids = [];
    for (const [level, count] of Object.entries(bank.counts)) {
      for (let index = 1; index <= count; index += 1) {
        const question = { type: 'mcq_single', difficulty: level, prompt: prompt(bank, level, index), options: ['Correct choice', 'Wrong choice', 'Another wrong choice'], correct_options: [0] };
        ids.push((await api.call('POST', `/admin/question-banks/${bank.id}/questions?submit=true`, question)).id);
      }
    }
    await api.call('POST', `/admin/question-banks/${bank.id}/questions/bulk`, { action: 'approve', question_ids: ids, reason: '' });
  }
  await api.dispose();
});

test('steps 1 and 8: the administrator creates a student without a Member ID', async ({ page }) => {
  await signInAdmin(page);
  await page.goto('/admin/students');
  await page.getByRole('button', { name: 'Add student' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add student' });
  await expect(dialog.getByLabel(/Member ID/)).toHaveCount(0);
  await dialog.getByLabel(/^Register number/).fill(STUDENT.register);
  await dialog.getByLabel(/^Full name/).fill(STUDENT.name);
  await dialog.getByLabel(/^Email/).fill(STUDENT.email);
  await dialog.getByLabel(/^Department/).fill('AI&ML');
  await dialog.getByRole('button', { name: 'Create student' }).click();
  const secret = page.getByRole('dialog', { name: 'Temporary password' }).locator('code');
  await expect(secret).toBeVisible();
  state.temporaryPassword = (await secret.innerText()).trim();
  expect(state.temporaryPassword.length).toBeGreaterThanOrEqual(12);
  await page.getByRole('button', { name: 'I have saved it' }).click();
  await page.getByLabel('Search students').fill(STUDENT.register);
  const row = page.getByRole('row').filter({ hasText: STUDENT.name });
  await expect(row).toContainText(STUDENT.register);
  await expect(page.getByRole('columnheader', { name: 'Member ID' })).toHaveCount(0);
});

test('steps 4-7, 9-10: the wizard takes 20 questions from Bank 1 and 10 from Bank 2, assigns the student and publishes', async ({ page }) => {
  await signInAdmin(page);
  await page.goto('/admin/assessments/new');
  await expect(page.getByRole('heading', { level: 1, name: 'New assessment' })).toBeVisible();
  const next = page.getByRole('button', { name: 'Next' });
  await page.getByLabel('Title').fill(TITLE);
  await page.getByLabel(/^Duration/).fill('45');
  await page.getByLabel(/^Opens at/).fill(localInputValue(new Date(Date.now() - 5 * 60_000)));
  await page.getByLabel(/^Closes at/).fill(localInputValue(new Date(Date.now() + 2 * 86_400_000)));
  await next.click();

  await expect(page.getByRole('radio', { name: /Set questions per bank/ })).toBeChecked();
  for (const bank of [PY, DB]) {
    await page.getByLabel('Search question banks').fill(String(stamp));
    await page.getByLabel('Question bank', { exact: true }).selectOption({ label: `${bank.title} (${bank.counts.easy + bank.counts.medium + bank.counts.hard} approved)` });
    await page.getByRole('button', { name: 'Add question bank' }).click();
  }
  // A bank that was added is not offered again.
  await expect(page.getByLabel('Question bank', { exact: true }).getByRole('option', { name: new RegExp(PY.title) })).toHaveCount(0);
  const plan = { [PY.title]: { easy: 10, medium: 5, hard: 5 }, [DB.title]: { easy: 5, medium: 3, hard: 2 } };
  for (const [title, counts] of Object.entries(plan)) {
    for (const [level, value] of Object.entries(counts)) await page.getByLabel(new RegExp(`^${level[0].toUpperCase()}${level.slice(1)} from ${title}`)).fill(String(value));
  }
  const summary = page.getByRole('table', { name: /from each bank/ });
  await expect(summary.getByRole('row', { name: new RegExp(`${PY.title} 10 5 5 20`) })).toBeVisible();
  await expect(summary.getByRole('row', { name: new RegExp(`${DB.title} 5 3 2 10`) })).toBeVisible();
  await expect(summary.getByRole('row', { name: /^Total 15 8 7 30$/ })).toBeVisible();
  await expect(page.getByText(/Each student receives exactly/)).toContainText('exactly 30 questions from 2 banks');
  await expectNoHorizontalOverflow(page);
  await next.click();

  await expect(page.getByText(/set for each bank on the Question banks step/)).toBeVisible();
  await next.click();

  await page.getByRole('radio', { name: /By difficulty/ }).first().check();
  for (const [level, value] of Object.entries(MARKS)) await page.getByLabel(`Marks for ${level}`).fill(String(value));
  await expect(page.getByText(/^Maximum marks:/)).toContainText('52');
  await next.click();

  await page.getByRole('radio', { name: /Selected students/ }).check();
  await page.getByLabel('Register numbers').fill(STUDENT.register);
  await next.click();
  await next.click();

  await expect(page.getByText('Ready to publish')).toBeVisible();
  const perBank = page.getByRole('region', { name: 'Requested and available questions per bank' });
  await expect(perBank).toContainText(`${PY.title}10 easy, 5 medium, 5 hard`);
  await expect(perBank).toContainText(`${DB.title}5 easy, 3 medium, 2 hard`);
  await expect(page.getByText('Questions per student').locator('..')).toContainText('30');
  await expect(page.getByText('Maximum marks', { exact: true }).locator('..')).toContainText('52');
  await expect(page.getByText('Eligible students').locator('..')).toContainText('1');
  await next.click();

  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await page.getByRole('dialog', { name: 'Publish this assessment?' }).getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/assessments$/);
  await expect(page.getByRole('table', { name: 'Assessments' }).getByRole('row').filter({ hasText: TITLE }).getByText('Open', { exact: true })).toBeVisible();
});

test('steps 11-20: the new student signs in, sits exactly 30 questions (20 + 10), resumes after a refresh and submits', async ({ page, browser, baseURL }) => {
  test.setTimeout(240_000);
  await signInAdmin(page);
  await page.goto('/admin/live-monitoring');
  await page.getByRole('listitem').filter({ hasText: TITLE }).getByRole('link', { name: 'Monitor' }).click();
  await expect(page).toHaveURL(/\/admin\/live-monitoring\/[^/]+$/);
  state.assessmentId = page.url().split('/').pop();

  const context = await browser.newContext({ baseURL });
  const student = await context.newPage();
  await student.setViewportSize({ width: 1280, height: 900 });
  await signIn(student, { identifier: STUDENT.register, password: state.temporaryPassword });
  await expect(student).toHaveURL(/\/change-password/);
  await student.locator('input[name="current-password"]').fill(state.temporaryPassword);
  await student.locator('input[name="new-password"]').fill(NEW_PASSWORD);
  await student.locator('input[name="confirm-password"]').fill(NEW_PASSWORD);
  await student.getByRole('button', { name: 'Set password and continue' }).click();
  await expect(student).toHaveURL(/\/student\//);

  await student.goto('/student/assessments');
  await expect(student.getByText(TITLE)).toBeVisible();
  await student.goto(`/student/assessments/${state.assessmentId}`);
  await expect(student.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  await student.getByLabel(/^Access code/).fill(await readAccessCode(page));
  await student.getByRole('button', { name: 'Start assessment' }).click();
  await expect(student).toHaveURL(/\/student\/attempts\/[^/]+$/);
  state.attemptId = student.url().split('/').pop();

  const pattern = new RegExp(`(${PY.tag}|${DB.tag}) \\[(easy|medium|hard)\\] item (\\d+)`);
  const readQuestion = async (position) => {
    await expect(student.getByRole('heading', { name: `Question ${position} of 30` })).toBeVisible();
    const match = pattern.exec(await student.getByRole('main').innerText());
    expect(match, `question ${position} names its bank`).not.toBeNull();
    return { bank: match[1] === PY.tag ? 'PY' : 'DB', level: match[2], text: match[0] };
  };

  for (let position = 1; position <= 30; position += 1) {
    const question = await readQuestion(position);
    const correct = position % 6 !== 0; // every sixth answer is deliberately wrong
    await student.getByRole('radio', { name: correct ? 'Correct choice' : 'Wrong choice', exact: true }).check();
    await expect(student.getByText('All answers saved')).toBeVisible();
    state.served.push({ ...question, correct });
    if (correct) state.expected += MARKS[question.level];
    if (position === 8) {
      // Refresh mid-attempt: same questions, same order, answers kept.
      await student.reload();
      const palette = student.getByRole('navigation', { name: 'Question palette' });
      await expect(palette.getByRole('button', { name: /^Question \d+, answered/ })).toHaveCount(8);
      await expect(palette.getByRole('button')).toHaveCount(30);
      await palette.getByRole('button', { name: 'Question 1, answered' }).click();
      expect((await readQuestion(1)).text).toBe(state.served[0].text);
      await expect(student.getByRole('radio', { name: state.served[0].correct ? 'Correct choice' : 'Wrong choice', exact: true })).toBeChecked();
      await palette.getByRole('button', { name: 'Question 8, answered' }).click();
      expect((await readQuestion(8)).text).toBe(state.served[7].text);
    }
    if (position < 30) await student.getByRole('button', { name: 'Next' }).click();
  }
  expect(new Set(state.served.map((item) => item.text)).size).toBe(30);
  const split = state.served.reduce((counts, item) => ({ ...counts, [`${item.bank}-${item.level}`]: (counts[`${item.bank}-${item.level}`] || 0) + 1 }), {});
  expect(split).toEqual({ 'PY-easy': 10, 'PY-medium': 5, 'PY-hard': 5, 'DB-easy': 5, 'DB-medium': 3, 'DB-hard': 2 });

  await student.getByRole('button', { name: 'Submit', exact: true }).click();
  await student.getByRole('dialog', { name: 'Submit this attempt?' }).getByRole('button', { name: 'Submit now' }).click();
  await expect(student).toHaveURL(/\/result$/);
  await expect(student.getByText('Your attempt was submitted.')).toBeVisible();
  await context.close();
});

test('steps 20-22: the administrator reviews the exact served questions, answers and marks', async ({ page, playwright, baseURL }) => {
  const api = await apiSession(playwright, baseURL, 'admin');
  const review = await api.call('GET', `/admin/attempts/${state.attemptId}`);
  await api.dispose();
  expect(review.questions).toHaveLength(30);
  expect(Number(review.attempt.obtained)).toBe(state.expected);
  expect(Number(review.attempt.max)).toBe(52);
  expect(review.questions.map((question) => pattern(question.prompt))).toEqual(state.served.map((item) => item.text));

  await signInAdmin(page);
  await page.goto(`/admin/assessment-review/attempt/${state.attemptId}`);
  await expect(page.getByText(state.served[0].text, { exact: false }).first()).toBeVisible();
  await expect(page.getByText(`${state.expected} / 52`).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);

  function pattern(text) { return new RegExp(`(${PY.tag}|${DB.tag}) \\[(easy|medium|hard)\\] item (\\d+)`).exec(text)?.[0]; }
});

test('steps 23-25: the Excel report holds only the summary columns and the official marks', async ({ page }) => {
  await signInAdmin(page);
  await page.goto(`/admin/analytics/${state.assessmentId}`);
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('group', { name: 'Download results report' }).getByRole('button', { name: 'Excel' }).click()]);
  expect(download.suggestedFilename()).toMatch(new RegExp(`^Multi_bank_assessment_${stamp}_Results_\\d{4}-\\d{2}-\\d{2}\\.xlsx$`));
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  const entries = unzip(Buffer.concat(chunks));
  expect(Object.keys(entries).filter((name) => name.startsWith('xl/worksheets/'))).toEqual(['xl/worksheets/sheet1.xml']);
  const rows = worksheetRows(entries);
  expect(rows[0]).toEqual(['S.No', 'Student Name', 'Register Number', 'Marks Obtained', 'Total Marks', 'Percentage', 'Status']);
  expect(rows).toHaveLength(2);
  const [serial, name, register, obtained, total, percentage, status] = rows[1];
  expect([serial, name, register, obtained, total, status]).toEqual([1, STUDENT.name, STUDENT.register, state.expected, 52, 'Submitted']);
  expect(percentage).toBeCloseTo(state.expected / 52, 5);
  const xml = Object.values(entries).join('\n');
  for (const forbidden of [PY.tag, DB.tag, 'Correct choice', state.attemptId, state.assessmentId, credentials('admin').identifier]) expect(xml).not.toContain(forbidden);
});
