import { expect, test } from '@playwright/test';
import { credentials, expectNoHorizontalOverflow, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await signIn(page, credentials('admin'));
  await expect(page).toHaveURL(/\/admin\//);
  await page.goto('/admin/backups');
  await expect(page.getByRole('heading', { level: 1, name: 'Backup/Restore' })).toBeVisible();
});

test('states plainly that a live restore is not possible from the page', async ({ page }) => {
  const note = page.getByRole('note');
  await expect(note).toContainText('Restoring over the live database is not possible from this screen');
  await expect(note).toContainText('The live database is never touched');
});

test('creates a backup, lists it, and verifies it with an isolated restore', async ({ page }) => {
  test.setTimeout(240_000);
  await page.getByLabel('Backup label').fill('e2e-check');
  await page.getByRole('button', { name: 'Create backup' }).click();

  // The run starts, is polled, and finishes with the created backup named.
  const status = page.getByRole('status', { name: 'Latest operation' });
  await expect(status).toBeVisible();
  await expect(status).toContainText('succeeded', { timeout: 150_000 });
  const created = (await status.locator('code').innerText()).trim();
  expect(created).toMatch(/^aiclub-\d{8}-\d{6}-e2e-check$/);

  const table = page.getByRole('table', { name: 'Backups' });
  const row = table.getByRole('row').filter({ hasText: created });
  await expect(row).toBeVisible();
  await expect(row.getByText('SHA-256 sums present')).toBeVisible();
  await expect(row.getByText('Complete', { exact: true })).toBeVisible();

  await row.getByRole('button', { name: `Verify ${created} (isolated restore)` }).click();
  const verification = page.getByRole('status', { name: 'Latest operation' });
  await expect(verification).toContainText('succeeded', { timeout: 150_000 });
  await expect(verification).toContainText('Isolated restore check passed');
  await verification.getByText('Script output').click();
  await expect(verification).toContainText('Isolated restore check PASSED');
  await expect(page.getByRole('table', { name: 'Recent backup operations' })).toBeVisible();
});

test('Google Sheets panel shows it is not configured, lists what is missing, and disables syncing', async ({ page }) => {
  const panel = page.getByRole('region', { name: 'Google Sheets sync' });
  await expect(panel.getByText('Not configured', { exact: true })).toBeVisible();
  const checklist = panel.getByRole('group', { name: 'Setup checklist' });
  await expect(checklist.getByText('Spreadsheet ID')).toBeVisible();
  await expect(checklist.getByText('Service-account credentials file')).toBeVisible();
  expect(await checklist.getByText('Missing', { exact: true }).count()).toBeGreaterThan(0);
  await expect(panel.getByRole('button', { name: 'Sync changes now' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Full reconcile' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Load from Google Sheet' })).toBeDisabled();
});

for (const width of [360, 1440]) {
  test(`backup page has no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/admin/backups');
    await expect(page.getByRole('heading', { name: 'Recover users' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Google Sheets sync' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
}
