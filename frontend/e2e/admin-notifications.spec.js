import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { credentials, expectNoHorizontalOverflow, signIn } from './helpers';

test('administrator sends a notification that reaches the student inbox, then recalls it', async ({ page, browser }) => {
  const title = `E2E notice ${Date.now()}`;
  await signIn(page, credentials('admin'));
  await expect(page).toHaveURL(/\/admin\//);
  await page.goto('/admin/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Notifications and email' })).toBeVisible();

  const form = page.getByRole('form', { name: 'Send a notification' });
  await form.getByLabel(/^Title/).fill(title);
  await form.getByLabel(/^Message/).fill('Synthetic notification sent by the browser test.');
  await form.getByLabel('Audience').selectOption('all_students');
  await form.getByRole('button', { name: 'Review recipients' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send this notification?' });
  await expect(dialog).toContainText('All students');
  await dialog.getByRole('button', { name: 'Send notification' }).click();
  await expect(page.getByText('Notification sent').first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Sent notifications' })).toContainText(title);

  // The student sees it in their inbox.
  const studentContext = await browser.newContext();
  const student = await studentContext.newPage();
  await signIn(student, credentials('student'));
  await expect(student).toHaveURL(/\/student\/dashboard$/);
  await student.goto('/student/notifications');
  await expect(student.getByText(title).first()).toBeVisible();

  // Recalling removes it from the inbox.
  await page.getByRole('button', { name: `Recall ${title}` }).first().click();
  await page.getByRole('dialog', { name: 'Recall this notification?' }).getByRole('button', { name: 'Recall notification' }).click();
  await expect(page.getByText('Notification recalled').first()).toBeVisible();
  await student.reload();
  await expect(student.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(student.getByText(title)).toHaveCount(0);
  await studentContext.close();
});

test('both tabs pass an accessibility scan and do not overflow horizontally', async ({ page }) => {
  await signIn(page, credentials('admin'));
  await expect(page).toHaveURL(/\/admin\//);
  await page.goto('/admin/notifications');
  const scan = async () => {
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
  };
  await expect(page.getByRole('form', { name: 'Send a notification' })).toBeVisible();
  await scan();
  await page.getByRole('tab', { name: 'Email' }).click();
  await expect(page.getByRole('heading', { name: 'Email delivery' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Email queue' })).toBeVisible();
  await scan();
  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);
  }
});
