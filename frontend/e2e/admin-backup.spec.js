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
  await expect(page.getByText(/nothing is scheduled/)).toBeVisible();
});

test('takes a full then an incremental backup and restores the chain in isolation', async ({ page }) => {
  test.setTimeout(300_000);
  // First backup: incremental requested, a full backup is taken because none exists yet.
  await page.getByRole('button', { name: 'Take Backup' }).click();
  const progress = page.getByRole('status', { name: 'Backup progress' });
  await expect(progress).toContainText('succeeded', { timeout: 150_000 });
  await expect(progress).toContainText('Full backup');
  await expect(progress).toContainText('No earlier successful backup exists');
  await expect(progress).toContainText('Google Sheets:');
  await expect(progress).toContainText('skipped', { timeout: 30_000 });

  // Second backup: incremental, only what changed since the first.
  await page.reload();
  await page.getByRole('button', { name: 'Take Backup' }).click();
  await expect(progress).toContainText('Incremental backup', { timeout: 30_000 });
  await expect(progress).toContainText('succeeded', { timeout: 150_000 });

  const history = page.getByRole('table', { name: 'Backup history' });
  await expect(history.getByRole('row')).toHaveCount(3, { timeout: 30_000 });
  const latest = history.getByRole('row').nth(1);
  await expect(latest).toContainText('Incremental');
  await latest.getByRole('button', { name: /Test restore/ }).click();
  await expect(page.getByText('Restore test passed')).toBeVisible({ timeout: 150_000 });
  await expect(latest).toContainText('passed');
  await expect(latest).toContainText(/Restored \d+ rows in \d+ tables/);
});

test('Google Sheets panel shows it is not configured and that it only syncs with backups', async ({ page }) => {
  const panel = page.getByRole('region', { name: 'Google Sheets sync' });
  await expect(panel.getByText('Turned off', { exact: true })).toBeVisible();
  const checklist = panel.getByRole('group', { name: 'Setup checklist' });
  await expect(checklist.getByText('Spreadsheet ID')).toBeVisible();
  await expect(checklist.getByText('Service-account credentials file')).toBeVisible();
  await expect(panel.getByText(/only as part of/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Sync changes now' })).toHaveCount(0);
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
