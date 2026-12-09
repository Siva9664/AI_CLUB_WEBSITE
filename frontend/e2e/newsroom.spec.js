import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { apiSession, credentials, expectNoHorizontalOverflow, signIn } from './helpers';

// The reader's newsroom on /news and /student/news: newest first with id tie-breaks, infinite scroll with Load more,
// "New stories available" while scrolling, scroll restoration, credited pictures (publisher image, stored AI
// illustration, failed generation -> category cover), article pages with the verified data figure, keyboard use,
// reduced motion, no WebGL, and privacy of drafts. All articles are synthetic. Run through scripts/dev/e2e.sh, which
// exports DATABASE_URL (the disposable e2e database) and STORAGE_ROOT used below to plant pictures and timestamps.
const RUN = Date.now().toString(36);
const SHOTS = 'e2e/artifacts/newsroom';
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const WIDTHS = [390, 768, 1440];
const title = (name) => `E2E newsroom ${name} ${RUN}`;
const hex = (seed) => [...`${seed}${RUN}`].map((char) => char.charCodeAt(0).toString(16)).join('').padEnd(40, '0').slice(0, 40);
const FIGURE = {
  title: 'Synthetic lab results by team and round',
  description: 'Synthetic scores used only by the browser tests.',
  source: { name: 'Synthetic judging sheet', url: 'https://example.org/e2e-judging-sheet' },
  x: { label: 'Team', categories: ['Alpha', 'Beta', 'Gamma', 'Delta'] },
  z: { label: 'Round', categories: ['Heat', 'Semi-final', 'Final'] },
  value: { label: 'Score', unit: 'points' },
  values: [[62, 71, 55, 48], [70, 76, 63, 52], [78, 80, 69, 60]],
};
const S = {}; // name -> { id, title }

function sql(statement) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must name the disposable e2e database (run scripts/dev/e2e.sh).');
  return execFileSync('psql', [process.env.DATABASE_URL, '-XAtqv', 'ON_ERROR_STOP=1', '-c', statement], { encoding: 'utf8' }).trim();
}
const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;

function plant(folder, fixture, name) {
  const target = path.join(process.env.STORAGE_ROOT, folder);
  mkdirSync(target, { recursive: true });
  copyFileSync(path.join(FIXTURES, fixture), path.join(target, name));
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ playwright, baseURL }) => {
  test.setTimeout(120_000);
  const api = await apiSession(playwright, baseURL);
  const make = async (name, extra = {}, publish = true) => {
    const item = await api.call('POST', '/admin/content/news/items', {
      title: title(name), summary: `${title(name)}: a short synthetic summary for the newsroom tests.`, category: 'ai-news', ...extra,
    });
    if (publish) await api.call('POST', `/admin/content/news/items/${item.id}/publish`);
    S[name] = { id: item.id, title: title(name) };
  };
  for (let index = 1; index <= 12; index += 1) await make(`story ${String(index).padStart(2, '0')}`, { tags: ['Newsroom'] });
  await make('failed picture');
  await make('data figure', { body: 'The club ran a synthetic lab.\n\nScores are in the figure below.', figure: FIGURE });
  await make('illustrated');
  await make('draft', {}, false);
  await make('archived');
  await api.call('POST', `/admin/content/news/items/${S.archived.id}/archive`);
  await api.dispose();

  // Equal timestamps: stories 05 and 06 share one publication time, so the id breaks the tie.
  sql(`UPDATE content_entries SET published_at = (SELECT published_at FROM content_entries WHERE id = ${quote(S['story 05'].id)})
       WHERE id = ${quote(S['story 06'].id)}`);
  // A stored AI illustration, and a generation that failed (the article keeps its category cover).
  const illustration = `${hex('i')}.png`;
  plant('news-illustrations', 'synthetic-illustration.png', illustration);
  sql(`INSERT INTO news_illustrations (content_id, status, file, alt, provider, model, attempts, generated_at)
       VALUES (${quote(S.illustrated.id)}, 'ready', ${quote(illustration)}, 'AI-generated illustration: abstract artwork on the theme of AI News for a synthetic story.', 'test', 'test', 1, NOW())`);
  sql(`INSERT INTO news_illustrations (content_id, status, provider, model, attempts, error, last_attempt_at, next_attempt_at)
       VALUES (${quote(S['failed picture'].id)}, 'failed', 'test', 'test', 1, 'HTTP 500', NOW(), NOW() + INTERVAL '1 day')`);
  // The newest story: collected from a source whose images may be shown (credited, linked to the original).
  const image = `${hex('p')}.png`;
  plant('news-images', 'synthetic-publisher.png', image);
  const id = `e2e-pub-${RUN}`;
  S.publisher = { id, title: title('publisher image') };
  sql(`INSERT INTO news_sources (id, enabled, show_images) VALUES ('nasa-technology', TRUE, TRUE)
       ON CONFLICT (id) DO UPDATE SET enabled = TRUE, show_images = TRUE`);
  sql(`INSERT INTO content_entries (id, type, page_key, section_key, title, excerpt, body, payload, status, published_at)
       VALUES (${quote(id)}, 'news', 'news', ${quote(id)}, ${quote(S.publisher.title)}, 'A synthetic publisher summary.', '', '{}'::jsonb, 'published', NOW())`);
  sql(`INSERT INTO news_details (content_id, source_id, external_id, canonical_url, category, content_type, approval, published_at, title_key, image_file)
       VALUES (${quote(id)}, 'nasa-technology', ${quote(id)}, 'https://example.org/${id}', 'Technology News', 'article', 'approved', NOW(), ${quote(id)}, ${quote(image)})`);
});

test.afterAll(() => {
  // Leave every source disabled for the administrator tests (they refresh all sources and expect nothing fetched).
  sql("UPDATE news_sources SET enabled = FALSE, show_images = FALSE WHERE id = 'nasa-technology'");
});

/** The expected order of this run's stories, newest first (ties by id, descending). */
function expectedOrder() {
  const tie = [S['story 05'], S['story 06']].sort((a, b) => (a.id < b.id ? 1 : -1));
  const stories = (from, to) => Array.from({ length: from - to + 1 }, (_, offset) => S[`story ${String(from - offset).padStart(2, '0')}`]);
  return [S.publisher, S.illustrated, S['data figure'], S['failed picture'], ...stories(12, 7), ...tie, ...stories(4, 1)].map((item) => item.title);
}

async function listTitles(page) {
  const all = await page.getByRole('list', { name: 'More stories, newest first' }).getByRole('heading', { level: 3 }).allTextContents();
  return all.filter((text) => text.endsWith(RUN));
}

function watch(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}

async function checkFeed(page, route, label) {
  const errors = watch(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    await page.goto(route);
    const lead = page.getByRole('article', { name: 'Lead story' });
    await expect(lead.getByRole('heading', { name: S.publisher.title })).toBeVisible();
    await expect(lead.getByRole('img', { name: /Image from NASA Technology/ })).toBeVisible();
    await expect(lead.getByRole('link', { name: /^Image: NASA Technology/ })).toHaveAttribute('href', `https://example.org/${S.publisher.id}`);
    await expect(lead.getByText(/IST$/)).toBeVisible();
    const order = expectedOrder();
    // The first page: the lead and twelve stories, newest first, stories 05 and 06 (equal times) ordered by id.
    await expect.poll(() => listTitles(page)).toEqual(order.slice(1, 13));
    expect(await listTitles(page)).not.toContain(S.publisher.title); // the lead is not repeated
    // Reserved picture boxes: every media box has its final height before its image loads.
    const boxes = await page.locator('.news-media').evaluateAll((nodes) => nodes.slice(0, 6).map((node) => node.getBoundingClientRect().height));
    expect(boxes.every((height) => height > 40)).toBe(true);
    expect(await page.locator('.news-row img').first().getAttribute('loading')).toBe('lazy');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: `${SHOTS}/${label}-feed-${width}.png` });
    if (width === 390) await page.screenshot({ path: `${SHOTS}/${label}-feed-${width}-full.png`, fullPage: true });
    await lead.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -96)); // below the sticky header
    await page.screenshot({ path: `${SHOTS}/${label}-feed-${width}-lead.png` });
  }
  expect(errors, 'no console or page errors').toEqual([]);
}

test('public feed: newest first, ties by id, credited lead, at 390, 768 and 1440 px', async ({ page }) => {
  await checkFeed(page, '/news', 'public');
});

test('student feed: the same newsroom inside the portal, and only for signed-in students', async ({ page, browser }) => {
  const anonymous = await browser.newContext();
  const visitor = await anonymous.newPage();
  await visitor.goto('/student/news');
  await expect(visitor).toHaveURL(/\/login/);
  await visitor.goto(`/student/news/article/${S.publisher.id}`);
  await expect(visitor).toHaveURL(/\/login/);
  await anonymous.close();

  await signIn(page, credentials('student'));
  await page.waitForURL(/\/student\//);
  await checkFeed(page, '/student/news', 'student');
  await page.getByRole('article', { name: 'Lead story' }).getByRole('link', { name: S.publisher.title }).click();
  await expect(page).toHaveURL(new RegExp(`/student/news/article/${S.publisher.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: S.publisher.title })).toBeVisible();
  await page.goto(`/student/news/article/${S.draft.id}`);
  await expect(page.getByText('Article not found')).toBeVisible();
});

test('older stories load on scroll; a story arriving mid-scroll is offered, not inserted', async ({ page, playwright, baseURL }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/news');
  await expect(page.getByRole('article', { name: 'Lead story' })).toBeVisible();
  const before = (await listTitles(page)).length;
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(async () => (await listTitles(page)).length).toBeGreaterThan(before);
  const titles = await listTitles(page);
  expect(titles).toEqual(expectedOrder().slice(1));
  expect(new Set(titles).size).toBe(titles.length);

  const api = await apiSession(playwright, baseURL);
  const fresh = await api.call('POST', '/admin/content/news/items', { title: title('arrived mid-scroll'), summary: 'Synthetic late story.', category: 'ai-news' });
  await api.call('POST', `/admin/content/news/items/${fresh.id}/publish`);
  await api.dispose();
  const y = await page.evaluate(() => window.scrollY);
  // The reader's page checks the feed head on focus and every minute; browsers may reuse the head for 30 seconds.
  const offer = page.getByRole('button', { name: 'New stories available' });
  await expect.poll(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    return offer.isVisible();
  }, { timeout: 45_000, intervals: [1000, 5000] }).toBe(true);
  await expect(page.getByRole('heading', { name: title('arrived mid-scroll') })).toHaveCount(0);
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - y)).toBeLessThan(4);
  expect(await listTitles(page)).toEqual(titles);
  await page.screenshot({ path: `${SHOTS}/new-stories-available-1440.png` });
  await offer.click();
  const lead = page.getByRole('article', { name: 'Lead story' });
  await expect(lead.getByRole('heading', { name: title('arrived mid-scroll') })).toBeVisible();
  await expect(lead.getByRole('link', { name: title('arrived mid-scroll') })).toBeFocused();
  S.fresh = { id: fresh.id, title: title('arrived mid-scroll') };
});

test('returning from an article restores the feed position', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/news');
  await expect(page.getByRole('article', { name: 'Lead story' })).toBeVisible();
  const target = page.getByRole('link', { name: S['story 03'].title });
  // Scroll as a reader does (on a phone the sidebar follows the feed, so a jump to the very bottom skips the feed's end).
  await expect.poll(async () => {
    await page.mouse.wheel(0, 700);
    return target.count();
  }, { timeout: 20_000, intervals: [250] }).toBe(1);
  await target.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBeGreaterThan(800);
  await target.click();
  await expect(page.getByRole('heading', { level: 1, name: S['story 03'].title })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('link', { name: S['story 03'].title })).toBeInViewport();
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - y)).toBeLessThan(40);
});

test('article pages: credits, AI label, failed generation, rights, figure, and screenshots', async ({ page }) => {
  const errors = watch(page);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    await page.goto(`/news/article/${S.publisher.id}`);
    await expect(page.getByRole('heading', { level: 1, name: S.publisher.title })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Image: NASA Technology/ })).toHaveAttribute('href', `https://example.org/${S.publisher.id}`);
    await expect(page.getByText(/Summary from NASA Technology's own feed/)).toBeVisible();
    await expect(page.getByRole('link', { name: /Read the full article at NASA Technology/ })).toHaveAttribute('href', `https://example.org/${S.publisher.id}`);
    await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: `${SHOTS}/article-publisher-${width}.png`, fullPage: true });

    await page.goto(`/news/article/${S.illustrated.id}`);
    await expect(page.getByRole('img', { name: /^AI-generated illustration: abstract artwork/ })).toBeVisible();
    await expect(page.getByText('AI-generated illustration', { exact: true })).toBeVisible();
    await expect(page.getByText(/AI-generated illustration, not a photograph of the events described/)).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/article-illustration-${width}.png` });

    await page.goto(`/news/article/${S['failed picture'].id}`);
    await expect(page.getByRole('heading', { level: 1, name: S['failed picture'].title })).toBeVisible();
    await expect(page.locator('.news-depth img')).toHaveCount(0);
    await expect(page.locator('.news-depth .news-cover')).toBeVisible();
    await expect(page.getByText(/AI-generated/)).toHaveCount(0);

    await page.goto(`/news/article/${S['data figure'].id}`);
    const figure = page.getByRole('figure', { name: FIGURE.title });
    await expect(figure).toBeVisible();
    await expect(figure.getByRole('table')).toContainText('80 points');
    await expect(figure.getByRole('link', { name: /Synthetic judging sheet/ })).toHaveAttribute('href', FIGURE.source.url);
    await expect(page.getByText('Scores are in the figure below.')).toBeVisible();
    await figure.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: `${SHOTS}/article-figure-${width}.png`, fullPage: true });
  }
  expect(errors, 'no console or page errors').toEqual([]);
});

test('the 3D figure: WebGL view when available, static view without WebGL or with reduced motion', async ({ browser }) => {
  // Without WebGL: only the static view, and no 3D code is requested.
  const plain = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await plain.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(kind, ...rest) { return /webgl/.test(kind) ? null : original.call(this, kind, ...rest); };
  });
  const page = await plain.newPage();
  const chunks = [];
  page.on('request', (request) => { if (/DataFigure3D|vendor-r3f|vendor-three|@react-three|node_modules\/three/.test(request.url())) chunks.push(request.url()); });
  await page.goto(`/news/article/${S['data figure'].id}`);
  const figure = page.getByRole('figure', { name: FIGURE.title });
  await figure.scrollIntoViewIfNeeded();
  await expect(figure.getByText(/does not offer WebGL/)).toBeVisible();
  await expect(figure.getByRole('img', { name: /^3D bar chart of Score \(points\) by Team and Round/ })).toBeVisible();
  await expect(figure.locator('canvas')).toHaveCount(0);
  expect(chunks, '3D code is not loaded without WebGL').toEqual([]);
  await plain.close();

  // Reduced motion: the static view first and no tilt; the reader may still open the 3D view.
  const calm = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const quiet = await calm.newPage();
  await quiet.goto(`/news/article/${S['data figure'].id}`);
  await expect(quiet.locator('.news-depth')).toHaveAttribute('data-tilt', 'off');
  const calmFigure = quiet.getByRole('figure', { name: FIGURE.title });
  await calmFigure.scrollIntoViewIfNeeded();
  await expect(calmFigure.locator('svg.news-figure__svg')).toBeVisible();
  await expect(calmFigure.locator('canvas')).toHaveCount(0);
  const webgl = await quiet.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true })));
  if (webgl) {
    await expect(calmFigure.getByRole('button', { name: 'Static view' })).toHaveAttribute('aria-pressed', 'true');
    await calmFigure.getByRole('button', { name: '3D view' }).click();
    await expect(calmFigure.locator('canvas')).toBeVisible();
    await quiet.waitForTimeout(800);
    await calmFigure.screenshot({ path: `${SHOTS}/figure-3d-1440.png` });
  } else {
    test.info().annotations.push({ type: 'note', description: 'This browser offers no hardware WebGL2: only the static view could be checked.' });
    await calmFigure.screenshot({ path: `${SHOTS}/figure-static-1440.png` });
  }
  await calm.close();
});

test('keyboard: reach and open the lead story, load more with the button', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/news');
  const leadLink = page.getByRole('article', { name: 'Lead story' }).getByRole('link', { name: S.fresh?.title || S.publisher.title });
  await expect(leadLink).toBeVisible();
  let reached = false;
  for (let step = 0; step < 80 && !reached; step += 1) {
    await page.keyboard.press('Tab');
    reached = await leadLink.evaluate((node) => node === document.activeElement);
  }
  expect(reached, 'the lead headline is reachable with Tab').toBe(true);
  await expect(leadLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/news\/article\//);
  await page.goBack();
  const more = page.getByRole('button', { name: 'Load more stories' });
  await more.focus();
  const count = (await listTitles(page)).length;
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await listTitles(page)).length).toBeGreaterThan(count);
});

test('drafts stay private; archived articles still open', async ({ page }) => {
  await page.goto(`/news?q=${encodeURIComponent(S.draft.title)}`);
  await expect(page.getByText('No articles match your search')).toBeVisible();
  await page.goto(`/news/article/${S.draft.id}`);
  await expect(page.getByText('Article not found')).toBeVisible();
  await page.goto(`/news/article/${S.archived.id}`);
  await expect(page.getByRole('heading', { level: 1, name: S.archived.title })).toBeVisible();
  await expect(page.getByText('Archived', { exact: true })).toBeVisible();
});
