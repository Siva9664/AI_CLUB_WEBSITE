import { expect, test } from '@playwright/test';
import { credentials, expectNoHorizontalOverflow, signIn } from './helpers';

test('admin sign-in lands on the admin dashboard', async ({ page }) => {
  await signIn(page, credentials('admin'));
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  const sidebar = page.getByRole('complementary', { name: 'Workspace sidebar' });
  await expect(sidebar.getByRole('link', { name: 'Assessments', exact: true })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'Administration', exact: true })).toBeVisible();
});

test('student sign-in lands on the student dashboard and cannot open admin pages', async ({ page }) => {
  await signIn(page, credentials('student'));
  await expect(page).toHaveURL(/\/student\/dashboard$/);
  await page.goto('/admin/dashboard');
  await expect(page).toHaveURL(/\/unauthorized$/);
  await expect(page.getByRole('heading', { name: "You don't have access to this page" })).toBeVisible();
});

test('signed-out visitors are sent to login from the portal', async ({ page }) => {
  await page.goto('/student/dashboard');
  await expect(page).toHaveURL(/\/login$/);
});

test('wrong password shows an error and stays on login', async ({ page }) => {
  const { identifier } = credentials('student');
  await signIn(page, { identifier, password: 'definitely-not-the-password' });
  await expect(page.getByRole('alert').filter({ hasText: /./ }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('student portal fits a 360px screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, credentials('student'));
  await expect(page).toHaveURL(/\/student\/dashboard$/);
  await expectNoHorizontalOverflow(page);
});

test('a temporary password forces the change-password page', async ({ page }) => {
  await signIn(page, credentials('temporary'));
  await expect(page).toHaveURL(/\/change-password$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Set your password' })).toBeVisible();
  await page.goto('/student/dashboard');
  await expect(page).toHaveURL(/\/change-password$/);
});
