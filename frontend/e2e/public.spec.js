import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, expectTheme, THEMES, useTheme } from './helpers';

const PAGES = [
  { path: '/', heading: /SIET AI Club/i },
  { path: '/gallery', heading: 'Club gallery' },
  { path: '/news', heading: 'Technology news' },
  { path: '/contact', heading: 'Get in touch' },
  { path: '/login', heading: 'Login' },
];

for (const theme of THEMES) {
  test.describe(`public pages (${theme})`, () => {
    test.beforeEach(async ({ page }) => { await useTheme(page, theme); });

    for (const entry of PAGES) {
      test(`${entry.path} renders, is accessible and fits`, async ({ page }) => {
        await page.goto(entry.path);
        await expectTheme(page, theme);
        await expect(page.getByRole('heading', { level: 1, name: entry.heading })).toBeVisible();
        await page.waitForLoadState('networkidle');
        const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
        expect(results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
        await expectNoHorizontalOverflow(page);
      });
    }
  });
}

test('home page renders its heading with motion allowed (3D hero loads) and raises no page errors', async ({ page }) => {
  // The production build once threw "require_with_selector is not a function" here and left #root empty for
  // every visitor who allows motion; run against the built site with scripts/dev/e2e.sh --dist.
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: /SIET AI Club/i })).toBeVisible();
  const hero = page.locator('.hero-visual');
  await expect(hero).toHaveCount(1);
  await page.waitForLoadState('networkidle');
  // Give the idle-time 3D import (and the scene's first frames) time to run.
  await page.waitForTimeout(3_000);
  await expect(page.getByRole('heading', { level: 1, name: /SIET AI Club/i })).toBeVisible();
  expect(await page.locator('#root').evaluate((node) => node.childElementCount)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
  test.info().annotations.push({ type: 'hero mode', description: (await hero.getAttribute('data-mode')) || '' });
});

test('navbar has exactly Home, Gallery, News, Contact Us, the theme switch and Login', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const header = page.getByRole('banner');
  await expect(header.getByRole('navigation', { name: 'Primary' }).getByRole('link')).toHaveText(['Home', 'Gallery', 'News', 'Contact Us']);
  await expect(header.getByRole('switch', { name: 'Dark theme' })).toHaveCount(1);
  await expect(header.getByRole('link', { name: 'Login' })).toHaveAttribute('href', '/login');
});

test('theme choice persists across reloads and pages', async ({ page }) => {
  // Seed the starting theme once (an init script would re-apply it on every reload).
  await page.goto('/');
  await page.evaluate(() => window.localStorage.setItem('aiclub-theme', 'dark'));
  await page.reload();
  await expectTheme(page, 'dark');
  await page.getByRole('banner').getByRole('switch', { name: 'Dark theme' }).first().click();
  await expectTheme(page, 'light');
  await page.reload();
  await expectTheme(page, 'light');
  await page.goto('/news');
  await expectTheme(page, 'light');
});

test('mobile drawer navigates and closes', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Open menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Menu' });
  await expect(drawer.getByRole('link')).toHaveText(['Home', 'Gallery', 'News', 'Contact Us', 'Login']);
  await drawer.getByRole('link', { name: 'Gallery' }).click();
  await expect(page).toHaveURL(/\/gallery$/);
  await expect(drawer).toBeHidden();
});

test('unknown pages show the 404 page', async ({ page }) => {
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});

for (const [from, to] of [['/about', '/#about'], ['/events', '/#events'], ['/team', '/#team'], ['/research', '/#domains'], ['/contact-us', '/contact']]) {
  test(`legacy ${from} redirects to ${to}`, async ({ page }) => {
    await page.goto(from);
    await expect(page).toHaveURL(new RegExp(`${to.replace(/[/#]/g, (char) => `\\${char}`)}$`));
  });
}

test('chatbot answers (or clearly falls back) from published information', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open club assistant' }).click();
  const dialog = page.getByRole('dialog', { name: 'Club assistant' });
  await dialog.getByLabel('Your question').fill('What is the SIET AI Club?');
  await dialog.getByRole('button', { name: 'Send question' }).click();
  const reply = dialog.locator('.chat-msg--bot').last();
  await expect(reply).not.toHaveText(/Thinking/, { timeout: 30_000 });
  await expect(reply).not.toHaveClass(/chat-msg--error/);
  await expect(reply.locator('p')).not.toBeEmpty();
});

test('contact form validates before sending', async ({ page }) => {
  let posted = false;
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/v1/public/contact')) posted = true; });
  await page.goto('/contact');
  await page.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(page.getByText('Please correct the highlighted fields.')).toBeVisible();
  await expect(page.getByText('Enter your name.')).toBeVisible();
  await page.getByLabel(/^Email/).fill('not-an-email');
  await page.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(page.getByText('Enter a valid email address, like name@example.com.')).toBeVisible();
  await expect(page.getByLabel(/^Name/)).toBeFocused();
  expect(posted).toBe(false);
});
