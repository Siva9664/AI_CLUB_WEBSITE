import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { apiSession, expectNoHorizontalOverflow, expectTheme, settleAnimations, signIn, credentials, THEMES, useTheme } from './helpers';

// News: public page (featured, latest, trending, topics, tag filter, preview, archive), the student portal page and
// the administrator controls (categories, archive, sources, history). All articles are synthetic and created through
// the API in the disposable e2e database; no news source is enabled, so nothing is fetched from the Internet.
const RUN = Date.now().toString(36);
const T = {
  star: `E2E featured robotics lab story ${RUN}`,
  plain: `E2E campus compiler release ${RUN}`,
  old: `E2E archived club notice ${RUN}`,
};
const SHOTS = 'e2e/artifacts/news';
const LAYOUTS = [{ name: 'mobile', viewport: { width: 390, height: 844 } }, { name: 'desktop', viewport: { width: 1280, height: 900 } }];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await apiSession(playwright, baseURL);
  const make = async (title, extra) => {
    const item = await api.call('POST', '/admin/content/news/items', { title, summary: `${title}: a short synthetic summary.`, category: 'ai-news', ...extra });
    await api.call('POST', `/admin/content/news/items/${item.id}/publish`);
    return item;
  };
  await make(T.star, { featured: true, tags: ['Robotics', 'Research'], source_url: `https://example.org/e2e-star-${RUN}` });
  await make(T.plain, { tags: ['Open Source'], source_url: `https://example.org/e2e-plain-${RUN}` });
  const old = await make(T.old, { tags: ['Campus'] });
  await api.call('POST', `/admin/content/news/items/${old.id}/archive`);
  await api.dispose();
});

function watch(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}

for (const layout of LAYOUTS) {
  for (const theme of THEMES) {
    test(`public news page works on ${layout.name} in the ${theme} theme`, async ({ page }) => {
      await page.setViewportSize(layout.viewport);
      await useTheme(page, theme);
      const errors = watch(page);
      await page.goto('/news');
      await expectTheme(page, theme);
      await expect(page.getByRole('heading', { level: 1, name: 'Technology news' })).toBeVisible();
      await expect(page.getByText('Updated every 30 minutes, with a full refresh daily at 6:00 AM IST.')).toBeVisible();
      const featured = page.locator('section', { has: page.getByRole('heading', { name: 'Featured', exact: true }) });
      await expect(featured.getByRole('heading', { name: T.star })).toBeVisible();
      const latest = page.locator('section', { has: page.getByRole('heading', { name: 'Latest articles' }) });
      await expect(latest.getByRole('heading', { name: T.plain })).toBeVisible();
      await expect(latest.getByRole('heading', { name: T.star })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: T.old })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Topics' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.screenshot({ path: `${SHOTS}/news-${layout.name}-${theme}.png`, fullPage: true });

      // Preview: opens, shows the publisher note and the original link, closes with Escape and returns focus.
      const preview = featured.getByRole('button', { name: new RegExp(`^Preview.*${T.star}$`) });
      await preview.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { name: T.star })).toBeVisible();
      await expect(dialog.getByRole('link', { name: /Read the full article at SIET AI Club/ })).toHaveAttribute('href', `https://example.org/e2e-star-${RUN}`);
      await expect(dialog.getByText(/is only available on their website/)).toBeVisible();
      if (layout.name === 'desktop') await page.screenshot({ path: `${SHOTS}/news-preview-${theme}.png` });
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(preview).toBeFocused();

      // Tag filter from a card, then clear it.
      // Scoped to this run's article: another browser project may have left one with the same tag.
      await latest.locator('article', { has: page.getByRole('heading', { name: T.plain }) }).getByRole('button', { name: 'Show articles tagged Open Source' }).click();
      await expect(page).toHaveURL(/tag=Open\+Source/);
      await expect(page.getByRole('heading', { name: 'Featured', exact: true })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: T.plain })).toBeVisible();
      await expect(page.getByRole('heading', { name: T.star })).toHaveCount(0);
      await page.getByRole('button', { name: 'Remove the tag filter Open Source' }).click();
      await expect(page).not.toHaveURL(/tag=/);

      // Archive view.
      await page.getByRole('group', { name: 'News view' }).getByRole('button', { name: 'Archive' }).click();
      await expect(page.getByRole('heading', { name: T.old })).toBeVisible();
      await expect(page.getByText(/move to the archive 90 days after publication/)).toBeVisible();
      await expectNoHorizontalOverflow(page);
      expect(errors, 'no console or page errors').toEqual([]);
    });
  }
}

for (const theme of THEMES) {
  test(`public news page passes axe (WCAG 2.1 AA) in the ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await page.goto('/news');
    await expect(page.getByRole('heading', { name: 'Featured', exact: true })).toBeVisible();
    await settleAnimations(page);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
  });
}

test('the student portal shows the same news', async ({ page }) => {
  await signIn(page, credentials('student'));
  await page.waitForURL(/\/student\//);
  await page.goto('/student/news');
  await expect(page.getByRole('heading', { name: T.plain })).toBeVisible();
  await page.goto('/admin/news');
  await expect(page).not.toHaveURL(/\/admin\/news$/);
});

test('administrators manage categories, archive and sources', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors = watch(page);
  await signIn(page, credentials('admin'));
  await page.waitForURL(/\/admin\//);
  await page.goto('/admin/news');
  await expect(page.getByRole('heading', { level: 1, name: 'News' })).toBeVisible();
  await expect(page.getByText(/every 30 minutes/).first()).toBeVisible();

  // Articles: archive and restore one article.
  await page.getByLabel('Search articles').fill(T.plain);
  await expect(page.getByText('1 article match the filters')).toBeVisible();
  await page.getByRole('button', { name: `More actions for ${T.plain}` }).first().click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByText('Article archived')).toBeVisible();
  await expect(page.getByText('0 articles match the filters')).toBeVisible();
  await page.getByLabel('Archive', { exact: true }).selectOption('archived');
  await expect(page.getByText('1 article match the filters')).toBeVisible();
  await page.getByRole('button', { name: `More actions for ${T.plain}` }).first().click();
  await page.getByRole('menuitem', { name: 'Restore from archive' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Article restored from the archive')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/admin-articles.png`, fullPage: true });

  // Categories: add one with keywords, then delete it.
  await page.getByRole('group', { name: 'News sections' }).getByRole('button', { name: 'Categories' }).click();
  await page.getByRole('button', { name: 'Add category' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel(/^Name/).fill(`E2E Space ${RUN}`);
  await form.getByLabel(/^Keywords/).fill('satellite, rocket');
  await form.getByRole('button', { name: 'Add category' }).click();
  await expect(page.getByText('Category added')).toBeVisible();
  await expect(page.getByText('satellite, rocket').first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/admin-categories.png` });
  await page.getByRole('button', { name: `Delete E2E Space ${RUN}` }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete category' }).click();
  await expect(page.getByText('Category deleted')).toBeVisible();

  // Sources: the image permission asks first; cancelling changes nothing.
  await page.getByRole('group', { name: 'News sections' }).getByRole('button', { name: 'Sources' }).click();
  const allow = page.getByRole('button', { name: 'Allow images from NASA Technology' }).first();
  await allow.click();
  await expect(page.getByRole('dialog').getByText(/permits other sites to show the images/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(allow).toBeFocused();
  await expect(allow).toHaveText('Allow images');
  await page.screenshot({ path: `${SHOTS}/admin-sources.png` });

  // Refresh all sources with every source disabled (nothing is fetched), then the history shows the run. The endpoint allows
  // two refreshes a minute per administrator; when this account refreshed recently (another browser project or a
  // repeated run), the 429 must be shown as a lasting error, and the refresh must succeed after Retry-After.
  const refreshNow = async () => {
    const [response] = await Promise.all([
      page.waitForResponse((reply) => reply.url().endsWith('/admin/content/news/collect') && reply.request().method() === 'POST'),
      page.getByRole('button', { name: 'Refresh all sources' }).click(),
    ]);
    return response;
  };
  let response = await refreshNow();
  if (response.status() === 429) {
    const alert = page.getByRole('alert').filter({ hasText: 'Refresh not started' });
    await expect(alert).toContainText('Try again in a minute');
    await page.waitForTimeout(Number(response.headers()['retry-after'] || 60) * 1000 + 1000);
    await expect(alert).toBeVisible(); // errors stay until dismissed
    await alert.getByRole('button', { name: 'Dismiss notification' }).click();
    // The browser itself reports the refused request in the console; that one message is expected here.
    for (let index = errors.length - 1; index >= 0; index -= 1) if (/status of 429/.test(errors[index])) errors.splice(index, 1);
    response = await refreshNow();
  }
  expect(response.status()).toBe(200);
  await expect(page.getByText('Refresh finished')).toBeVisible();
  await page.getByRole('group', { name: 'News sections' }).getByRole('button', { name: 'Refresh history' }).click();
  // Another browser project may have refreshed too (shared test database): one entry is enough.
  await expect(page.getByText(/Refresh all sources by E2E Administrator/).first()).toBeVisible();
  // The overview shows the counts and the scheduler state (no worker runs in this stack, so it is stopped).
  const overview = page.getByRole('region', { name: 'News overview' });
  await expect(overview.getByText('Published', { exact: true })).toBeVisible();
  await expect(overview.getByText('Scheduler stopped')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/admin-history.png` });
  expect(errors, 'no console or page errors').toEqual([]);
});
