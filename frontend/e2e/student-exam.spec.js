import { expect, test } from '@playwright/test';
import { apiSession, createSyntheticAssessment, credentials, expectNoHorizontalOverflow, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

test('student takes an assessment: access code, autosave, review mark, resume after reload, submit', async ({ page, playwright, baseURL }) => {
  const api = await apiSession(playwright, baseURL, 'admin');
  const title = `E2E exam ${Date.now()}`;
  const { id } = await createSyntheticAssessment(api, title);

  await page.setViewportSize({ width: 360, height: 760 });
  await signIn(page, credentials('student'));
  await expect(page).toHaveURL(/\/student\/dashboard$/);
  await page.getByRole('button', { name: 'Open workspace menu' }).click();
  await page.getByRole('dialog', { name: 'Student portal' }).getByRole('link', { name: 'Assessments' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your assessments' })).toBeVisible();
  await page.goto(`/student/assessments/${id}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByLabel(/^Access code/).fill('000000');
  await page.getByRole('button', { name: 'Start assessment' }).click();
  await expect(page.getByText(/access code is incorrect or has expired/i)).toBeVisible();

  const { code } = await api.call('GET', `/admin/assessments/${id}/access-code`);
  await page.getByLabel(/^Access code/).fill(code);
  await page.getByRole('button', { name: 'Start assessment' }).click();
  await expect(page).toHaveURL(/\/student\/attempts\/[^/]+$/);
  await expect(page.getByRole('timer', { name: 'Time remaining' })).toHaveText(/^(30:00|29:\d\d)$/);
  await expectNoHorizontalOverflow(page);

  const palette = page.getByRole('navigation', { name: 'Question palette' });
  // Answer whatever question is first (order is randomized).
  const heading = page.getByRole('heading', { name: /^Question 1 of 4$/ });
  await expect(heading).toBeVisible();
  const choices = page.locator('input[type="radio"], input[type="checkbox"]');
  if (await choices.count()) await choices.first().check();
  else await page.getByLabel(/^Your (answer|code)/).fill('test');
  await page.getByRole('button', { name: 'Mark for review' }).click();
  await expect(palette.getByRole('button', { name: 'Question 1, answered, marked for review' })).toBeVisible();
  await expect(page.getByText('All answers saved')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Visit every question, including the long coding prompt, at 360px.
  for (let index = 2; index <= 4; index += 1) {
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByRole('heading', { name: `Question ${index} of 4` })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }

  // Resume after a refresh keeps the saved answer and review mark.
  await page.reload();
  await expect(palette.getByRole('button', { name: 'Question 1, answered, marked for review' })).toBeVisible();

  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Submit this attempt?' });
  await expect(dialog.getByText('Answered', { exact: true }).locator('..')).toContainText('1');
  await dialog.getByRole('button', { name: 'Submit now' }).click();
  await expect(page).toHaveURL(/\/result$/);
  await expect(page.getByText('Your attempt was submitted.')).toBeVisible();
  await expect(page.getByText('Results are not available yet')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.goto('/student/history');
  await expect(page.getByText(title)).toBeVisible();
  await api.dispose();
});
