import { expect } from '@playwright/test';

export const THEMES = ['dark', 'light'];

/** Sets the saved theme before any page script runs (the same key theme-init.js reads). */
export async function useTheme(page, theme) {
  await page.addInitScript((value) => { window.localStorage.setItem('aiclub-theme', value); }, theme);
}

export async function expectTheme(page, theme) {
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

export function credentials(kind) {
  const prefix = kind === 'admin' ? 'E2E_ADMIN' : kind === 'student' ? 'E2E_STUDENT' : 'E2E_TEMP';
  const identifier = process.env[`${prefix}_ID`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!identifier || !password) throw new Error(`${prefix}_ID and ${prefix}_PASSWORD must name a synthetic ${kind} account in a disposable database.`);
  return { identifier, password };
}

export async function signIn(page, { identifier, password }) {
  await page.goto('/login');
  await page.locator('#portal-identifier').fill(identifier);
  await page.locator('#portal-password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Waits for the page's finite, time-based animations (such as the 0.32 s route fade-in) to finish, so that an
 *  accessibility scan measures the settled page rather than half-transparent text. Infinite animations (shimmer,
 *  aurora) and scroll-driven ones never finish and are ignored. */
export async function settleAnimations(page) {
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((animation) => animation.timeline instanceof DocumentTimeline && animation.effect?.getComputedTiming().iterations !== Infinity)
    .map((animation) => animation.finished.catch(() => null))));
}

/** No horizontal scrolling at the current viewport. */
export async function expectNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'page must not scroll horizontally').toBeLessThanOrEqual(0);
}

/** An API session (through the dev-server proxy) for arranging synthetic test data. */
export async function apiSession(playwright, baseURL, kind = 'admin') {
  const context = await playwright.request.newContext({ baseURL });
  const csrf = async () => (await (await context.get('/api/v1/auth/csrf')).json()).csrfToken;
  const { identifier, password } = credentials(kind);
  const login = await context.post('/api/v1/auth/login', { data: { identifier, password }, headers: { 'X-CSRF-Token': await csrf() } });
  if (!login.ok()) throw new Error(`API sign-in failed: ${login.status()}`);
  const token = await csrf();
  const call = async (method, path, data) => {
    const response = await context.fetch(`/api/v1${path}`, { method, data, headers: method === 'GET' ? {} : { 'X-CSRF-Token': token } });
    const body = await response.json().catch(() => null);
    if (!response.ok()) throw new Error(`${method} ${path} → ${response.status()} ${JSON.stringify(body)}`);
    return body;
  };
  return { call, dispose: () => context.dispose() };
}

/** Creates and publishes a synthetic assessment open to all students. Returns its id and title. */
export async function createSyntheticAssessment(api, title) {
  const bank = await api.call('POST', '/admin/question-banks', { title: `${title} bank`, description: 'Synthetic test data' });
  const bankId = bank.id || bank.bank?.id;
  const questions = [
    { type: 'mcq_single', difficulty: 'easy', prompt: `${title}: choose option A.`, options: ['Option A', 'Option B', 'Option C'], correct_options: [0] },
    { type: 'true_false', difficulty: 'easy', prompt: `${title}: this statement is true.`, correct_options: [0] },
    { type: 'short_answer', difficulty: 'easy', prompt: `${title}: type the word test.`, accepted_answers: ['test'] },
    { type: 'coding', difficulty: 'easy', prompt: `${title}: print the sum of two integers. ${'A long unbroken explanation '.repeat(6)}${'x'.repeat(80)}`,
      coding: { input_format: 'Two integers a b', output_format: 'a+b', constraints: '0 <= a, b <= 10^9', samples: [{ input: '1 2', output: '3' }], language: 'Python' } },
  ];
  const ids = [];
  for (const question of questions) ids.push((await api.call('POST', `/admin/question-banks/${bankId}/questions?submit=true`, question)).id);
  await api.call('POST', `/admin/question-banks/${bankId}/questions/bulk`, { action: 'approve', question_ids: ids, reason: '' });
  const now = Date.now();
  const assessment = await api.call('POST', '/admin/assessments', {
    title, description: 'Synthetic assessment for automated browser tests.', instructions: 'Answer every question. Synthetic test data.', category: 'Test',
    opens_at: new Date(now - 5 * 60_000).toISOString(), closes_at: new Date(now + 2 * 86_400_000).toISOString(), duration_minutes: 30,
    bank_ids: [bankId], selection_mode: 'randomized', difficulty_mode: 'per_difficulty', counts: { easy: questions.length, medium: 0, hard: 0 },
    attempt_limit: 1, eligibility: { all_students: true },
  });
  const id = assessment.id || assessment.assessment?.id;
  await api.call('POST', `/admin/assessments/${id}/publish`, {});
  return { id, title };
}

/** The value a datetime-local input expects, in the browser's local time. */
export function localInputValue(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Reads a Playwright download fully as UTF-8 text. */
export async function readDownload(download) {
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

/** Opens the page in a new, isolated browser context (its own cookies) and signs in. */
export async function signedInPage(browser, kind, baseURL) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await signIn(page, credentials(kind));
  return { context, page };
}
