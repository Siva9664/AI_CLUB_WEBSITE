import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { apiSession, credentials, expectNoHorizontalOverflow, expectTheme, settleAnimations, signIn, THEMES, useTheme } from './helpers';

// Technology reports on the real stack: a published category report on the public site (both themes, mobile and
// desktop, direct load and reload, accessibility), a draft that stays private, the student portal and the
// administrator screens. Articles are synthetic, created through the API in the disposable e2e database; no news
// source is enabled and no report provider is configured, so nothing leaves the machine.
const RUN = Date.now().toString(36);
const T = { lead: `E2E report lead story ${RUN}`, second: `E2E report second story ${RUN}` };
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const SHOTS = 'e2e/artifacts/news-reports';
const LAYOUTS = [{ name: 'mobile', viewport: { width: 390, height: 844 } }, { name: 'desktop', viewport: { width: 1280, height: 900 } }];
const state = {};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await apiSession(playwright, baseURL);
  for (const [key, title] of Object.entries(T)) {
    const item = await api.call('POST', '/admin/content/news/items', { title, summary: `${title}: a short synthetic summary.`, category: 'ai-news', tags: ['Reports'], source_url: `https://example.org/${key}-${RUN}` });
    await api.call('POST', `/admin/content/news/items/${item.id}/publish`);
    state[key] = item.id;
  }
  const body = { kind: 'category', categories: ['ai-news'], start_date: TODAY, end_date: TODAY };
  const published = await api.call('POST', '/admin/content/news/reports', { ...body, title: `E2E AI report ${RUN}` });
  await api.call('POST', `/admin/content/news/reports/${published.id}/publish`, { version: published.current_version });
  const draft = await api.call('POST', '/admin/content/news/reports', { ...body, title: `E2E draft report ${RUN}` });
  Object.assign(state, { published, draft });
  await api.dispose();
});

function watch(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/status of 404/.test(message.text())) errors.push(message.text()); });
  return errors;
}

for (const layout of LAYOUTS) {
  for (const theme of THEMES) {
    test(`a published report reads well on ${layout.name} in the ${theme} theme`, async ({ page }) => {
      await page.setViewportSize(layout.viewport);
      await useTheme(page, theme);
      const errors = watch(page);
      await page.goto('/news/reports');
      await expectTheme(page, theme);
      await expect(page.getByRole('heading', { level: 1, name: 'Technology reports' })).toBeVisible();
      await expect(page.getByRole('link', { name: `E2E draft report ${RUN}` })).toHaveCount(0);
      await page.getByRole('link', { name: `E2E AI report ${RUN}` }).click();
      await expect(page).toHaveURL(new RegExp(`/news/reports/${state.published.slug}$`));
      await expect(page.getByRole('heading', { level: 1, name: `E2E AI report ${RUN}` })).toBeVisible();
      const sources = page.getByRole('region', { name: 'Sources' });
      await expect(sources.getByText(T.lead)).toBeVisible();
      await expect(page.getByText(/Headline digest: assembled automatically/)).toBeVisible();
      await expect(page).toHaveTitle(new RegExp(`E2E AI report ${RUN}`));
      await expectNoHorizontalOverflow(page);
      await page.reload();  // a deep link survives a reload
      await expect(page.getByRole('heading', { level: 1, name: `E2E AI report ${RUN}` })).toBeVisible();
      await settleAnimations(page);
      const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(scan.violations.map((item) => `${item.id}: ${item.nodes.length}`)).toEqual([]);
      await page.screenshot({ path: `${SHOTS}/report-${layout.name}-${theme}.png`, fullPage: true });
      expect(errors).toEqual([]);
    });
  }
}

test('a citation leads to the article page, which links back to the report', async ({ page }) => {
  await page.goto(`/news/article/${encodeURIComponent(state.lead)}`);
  await expect(page.getByRole('heading', { level: 1, name: T.lead })).toBeVisible();
  await expect(page.getByRole('link', { name: `E2E AI report ${RUN}` })).toHaveAttribute('href', `/news/reports/${state.published.slug}`);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
});

test('the news page links to the reports and to article pages', async ({ page }) => {
  await page.goto('/news');
  const strip = page.getByRole('region', { name: 'Technology reports' });
  await expect(strip.getByRole('link', { name: 'All reports and archive' })).toHaveAttribute('href', '/news/reports');
  await page.getByRole('region', { name: 'Latest stories' }).getByRole('link', { name: T.second, exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: T.second })).toBeVisible();
});

test('a draft report stays private', async ({ page, request }) => {
  await page.goto(`/news/reports/${state.draft.slug}`);
  await expect(page.getByText('Report not found')).toBeVisible();
  expect((await request.get(`/api/v1/public/news/reports/${state.draft.slug}`)).status()).toBe(404);
  expect((await request.get(`/api/v1/student/news/reports/${state.published.slug}`)).status()).toBe(401);
});

test('a signed-in student reads reports in the portal', async ({ page }) => {
  await signIn(page, credentials('student'));
  await page.waitForURL(/\/student\//);
  await page.goto('/student/news/reports');
  await page.getByRole('link', { name: `E2E AI report ${RUN}` }).click();
  await expect(page).toHaveURL(new RegExp(`/student/news/reports/${state.published.slug}$`));
  await expect(page.getByRole('heading', { level: 1, name: `E2E AI report ${RUN}` })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: `E2E AI report ${RUN}` })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  await page.goto(`/student/news/reports/${state.draft.slug}`);
  await expect(page.getByText('Report not found')).toBeVisible();
});

test('an administrator reviews reports, analytics and schedules at their own addresses', async ({ page }) => {
  await signIn(page, credentials('admin'));
  await page.waitForURL(/\/admin\//);
  await page.goto('/admin/news/reports');
  await expect(page.getByRole('table', { name: 'News reports' })).toBeVisible();
  await page.getByRole('button', { name: `Open E2E draft report ${RUN}` }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Headline digest', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Publish' })).toBeVisible();  // a digest may be published directly
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await page.goto('/admin/news/analytics');
  await expect(page.getByRole('heading', { name: 'Published articles by category' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Published articles by category' })).toBeVisible();
  await page.goto('/admin/news/schedules');
  await expect(page.getByRole('button', { name: 'Save daily report schedule' })).toBeVisible();
});
