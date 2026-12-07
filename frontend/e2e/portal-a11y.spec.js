import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { credentials, expectNoHorizontalOverflow, signIn, THEMES } from './helpers';

// Every portal page without a record id in its address, checked with axe (WCAG 2.1 A/AA, including
// colour contrast) in both themes, and for sideways scrolling from 320 px to 1920 px.
const ADMIN_PAGES = [
  '/admin/dashboard', '/admin/assessment-center', '/admin/website-management', '/admin/communications', '/admin/administration',
  '/admin/system-health', '/admin/content', '/admin/events', '/admin/projects', '/admin/gallery', '/admin/achievements', '/admin/news',
  '/admin/announcements', '/admin/contact-enquiries', '/admin/students', '/admin/question-banks', '/admin/assessments', '/admin/assessments/new',
  '/admin/live-monitoring', '/admin/assessment-review', '/admin/analytics', '/admin/moderation', '/admin/community', '/admin/notifications',
  '/admin/inbox', '/admin/accounts', '/admin/roles', '/admin/audit-logs', '/admin/media', '/admin/settings', '/admin/backups',
];
const STUDENT_PAGES = [
  '/student/dashboard', '/student/explore', '/student/account', '/student/profile', '/student/assessments', '/student/history',
  '/student/community', '/student/news', '/student/gallery', '/student/achievements', '/student/notifications', '/student/settings',
];
const WIDTHS = [320, 1920];

async function settle(page, path) {
  await page.goto(path);
  await expect(page.getByRole('main').first()).toBeVisible();
  await expect(page.getByRole('heading').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  // Skeletons and fade-ins finish before contrast is measured.
  await expect(page.locator('.animate-pulse, [aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
  await page.waitForTimeout(400);
}

async function violations(page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return results.violations.map((violation) => `${violation.id} (${violation.impact}): ${violation.nodes.slice(0, 6).map((node) => node.target.join(' ')).join(' | ')}`);
}

for (const [role, pages] of [['admin', ADMIN_PAGES], ['student', STUDENT_PAGES]]) {
  test.describe(`${role} portal accessibility`, () => {
    test.describe.configure({ mode: 'serial' });
    let context;
    let page;

    test.beforeAll(async ({ browser }) => {
      context = await browser.newContext();
      page = await context.newPage();
      await signIn(page, credentials(role));
      await expect(page).toHaveURL(new RegExp(`/${role}/`), { timeout: 20_000 });
    });
    test.afterAll(async () => { await context?.close(); });

    for (const theme of THEMES) {
      test(`${role} pages pass axe in the ${theme} theme`, async () => {
        test.setTimeout(240_000);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.evaluate((value) => window.localStorage.setItem('aiclub-theme', value), theme);
        const failures = {};
        for (const path of pages) {
          await settle(page, path);
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          const found = await violations(page);
          if (found.length) failures[path] = found;
        }
        expect(failures).toEqual({});
      });
    }

    for (const width of WIDTHS) {
      // One test per width: each gets its own time budget (all pages at two widths in one test could exceed it
      // on a loaded machine).
      test(`${role} pages never scroll sideways at ${width} px`, async () => {
        test.setTimeout(240_000);
        await page.setViewportSize({ width, height: 900 });
        for (const path of pages) {
          await settle(page, path);
          await test.step(`${path} at ${width}px`, () => expectNoHorizontalOverflow(page));
        }
      });
    }
  });
}
