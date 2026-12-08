import { expect, test } from '@playwright/test';
import { apiSession, createSyntheticAssessment, credentials, signIn } from './helpers';

// Neural Glass: the 3D layer must never stand between a visitor and the content. Checked against the production
// build (scripts/dev/e2e.sh --dist): the home H1 with motion allowed, the static posters for reduced motion, for a
// browser without WebGL and for a scene chunk that fails to load, no tilt on touch, and a plain exam screen.
const HERO = '.hero .scene-gate';
const CAPABLE = () => {
  Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
  Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 });
};
const NO_WEBGL = () => {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(type, ...rest) {
    return /webgl/i.test(String(type)) ? null : original.call(this, type, ...rest);
  };
};

function errorsOf(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test.beforeAll(async ({ playwright, baseURL }) => {
  // One published project, so the home page has an interactive (tiltable) card.
  const admin = await apiSession(playwright, baseURL, 'admin');
  probeTitle = `Neural glass tilt probe ${Date.now()}`;
  const created = await admin.call('POST', '/admin/content/projects', { title: probeTitle, summary: 'Synthetic project for the tilt test.', project_status: 'active' });
  await admin.call('POST', `/admin/content/projects/${created.id || created.item?.id}/publish`, {});
  await admin.dispose();
});

test('home H1 is visible in the production build with motion allowed', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'no-preference', viewport: { width: 1440, height: 900 } });
  await context.addInitScript(CAPABLE);
  const page = await context.newPage();
  const errors = errorsOf(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'SIET AI Club' })).toBeVisible();
  const gate = page.locator(HERO);
  await expect(gate).toHaveAttribute('data-tier', /^(high|low|off)$/);
  // The poster is painted from the start; the scene (when the GPU allows it) fades in over it.
  await expect(gate.locator('.scene-gate__poster svg')).toHaveCount(1);
  await page.waitForTimeout(2500);
  await expect(page.getByRole('heading', { level: 1, name: 'SIET AI Club' })).toBeVisible();
  if (await gate.getAttribute('data-mode') === 'webgl') await expect(gate.locator('canvas')).toHaveCount(1);
  expect(errors).toEqual([]);
  await context.close();
});

test('reduced motion shows the static poster and never loads 3D code', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  await context.addInitScript(CAPABLE);
  const page = await context.newPage();
  const scripts = [];
  page.on('request', (request) => { if (/vendor-(three|r3f)|NeuralCoreScene|EmblemScene|postprocessing/.test(request.url())) scripts.push(request.url()); });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'SIET AI Club' })).toBeVisible();
  await expect(page.locator(HERO)).toHaveAttribute('data-tier', 'off');
  await page.waitForTimeout(2500);
  await expect(page.locator(HERO)).toHaveAttribute('data-mode', 'static');
  await expect(page.locator('canvas')).toHaveCount(0);
  expect(scripts).toEqual([]);
  await context.close();
});

test('a browser without WebGL gets the posters and a working page', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'no-preference' });
  await context.addInitScript(CAPABLE);
  await context.addInitScript(NO_WEBGL);
  const page = await context.newPage();
  const errors = errorsOf(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'SIET AI Club' })).toBeVisible();
  await expect(page.locator(HERO)).toHaveAttribute('data-tier', 'off');
  await page.waitForTimeout(2500);
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.locator(`${HERO} .scene-gate__poster svg`)).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('a scene that fails to load falls back to the poster (error boundary)', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'no-preference', viewport: { width: 1440, height: 900 } });
  await context.addInitScript(CAPABLE);
  const page = await context.newPage();
  await page.route(/NeuralCoreScene|vendor-three/, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'SIET AI Club' })).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(page.locator(HERO)).toHaveAttribute('data-mode', 'static');
  await expect(page.locator(`${HERO} .scene-gate__poster`)).not.toHaveClass(/is-hidden/);
  await expect(page.getByRole('heading', { level: 1, name: 'SIET AI Club' })).toBeVisible();
  await context.close();
});

test('cards do not tilt for touch input', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/#projects');
  const card = page.locator('.ui-card--interactive').first();
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  const box = await card.boundingBox();
  await page.touchscreen.tap(box.x + box.width * 0.8, box.y + 12);
  await page.waitForTimeout(300);
  expect(await card.evaluate((node) => node.style.getPropertyValue('--tilt-x'))).toBe('');
  expect(await card.evaluate((node) => getComputedStyle(node).transform)).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
  // No resting 3D transform or layer promotion on touch screens either (jank and memory on phones).
  expect(await card.evaluate((node) => getComputedStyle(node).willChange)).toBe('auto');
  await context.close();
});

const tiltOf = (card) => card.evaluate((node) => ({
  x: node.style.getPropertyValue('--tilt-x'), y: node.style.getPropertyValue('--tilt-y'),
  transform: getComputedStyle(node).transform, willChange: getComputedStyle(node).willChange,
}));
const degrees = (value) => Math.abs(parseFloat(value || '0'));

// The synthetic project published in beforeAll: a card with no data-dependent hash scrolling in the way.
let probeTitle = '';
async function firstCard(page) {
  await page.goto('/');
  const card = page.locator('.ui-card--interactive', { hasText: probeTitle }).first();
  await card.scrollIntoViewIfNeeded();
  await expect(card).toBeVisible();
  await card.hover(); // waits until the card is stable (reveal animation finished)
  return card;
}

test('a mouse tilts cards toward the pointer, never more than 6 degrees', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
  const page = await context.newPage();
  const card = await firstCard(page);
  const box = await card.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Near the top-right corner, but inside the rounded corner (hit testing follows border-radius).
  await page.mouse.move(box.x + box.width * 0.92, box.y + box.height * 0.15, { steps: 5 });
  await expect.poll(async () => degrees((await tiltOf(card)).x)).toBeGreaterThan(0);
  const tilt = await tiltOf(card);
  expect(degrees(tilt.x)).toBeLessThanOrEqual(6);
  expect(degrees(tilt.y)).toBeLessThanOrEqual(6);
  expect(tilt.transform).toMatch(/^matrix3d/);
  // Leaving the card puts it back.
  await page.mouse.move(2, 2);
  await expect.poll(async () => (await tiltOf(card)).x).toBe('');
  await context.close();
});

test('reduced motion: no tilt and no hover movement for a mouse', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const card = await firstCard(page);
  const box = await card.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width * 0.92, box.y + box.height * 0.15, { steps: 5 });
  await page.waitForTimeout(400);
  const tilt = await tiltOf(card);
  expect(tilt.x).toBe('');
  expect(tilt.transform).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
  await context.close();
});

test('a hybrid touch and mouse device never tilts on touch', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, reducedMotion: 'no-preference' });
  const page = await context.newPage();
  const card = await firstCard(page);
  const box = await card.boundingBox();
  await page.touchscreen.tap(box.x + box.width * 0.8, box.y + 12);
  await page.waitForTimeout(400);
  expect((await tiltOf(card)).x).toBe('');
  // A mouse on the same device may tilt (only when the browser reports a fine, hovering pointer), within 6 degrees.
  const fine = await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width * 0.92, box.y + box.height * 0.15, { steps: 5 });
  await page.waitForTimeout(400);
  const tilt = await tiltOf(card);
  if (fine) expect(degrees(tilt.x)).toBeLessThanOrEqual(6);
  else expect(tilt.x).toBe('');
  await context.close();
});

test('keyboard focus shows a 2 px ring on every stop and never tilts a card', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'SIET AI Club' })).toBeVisible();
  const stops = [];
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press('Tab');
    stops.push(await page.evaluate(() => {
      const node = document.activeElement;
      if (!node || node === document.body) return null;
      const style = getComputedStyle(node);
      return { name: `${node.tagName.toLowerCase()} ${(node.getAttribute('aria-label') || node.textContent || '').trim().slice(0, 30)}`, visible: node.matches(':focus-visible'), ring: `${style.outlineStyle} ${style.outlineWidth}` };
    }));
  }
  const reached = stops.filter(Boolean);
  expect(reached.length, 'Tab moves through the page').toBeGreaterThan(10);
  for (const stop of reached) expect(stop, stop.name).toMatchObject({ visible: true, ring: 'solid 2px' });
  const tilted = await page.evaluate(() => [...document.querySelectorAll('.ui-card--interactive')].filter((n) => n.style.getPropertyValue('--tilt-x')).length);
  expect(tilted).toBe(0);
  await context.close();
});

test('the exam screen has no 3D, no animated background and no blur', async ({ browser, playwright, baseURL }) => {
  const admin = await apiSession(playwright, baseURL, 'admin');
  const student = await apiSession(playwright, baseURL, 'student');
  const { id } = await createSyntheticAssessment(admin, `E2E plain exam ${Date.now()}`);
  const { code } = await admin.call('GET', `/admin/assessments/${id}/access-code`);
  const { attempt_id: attempt } = await student.call('POST', `/student/assessments/${id}/start`, { access_code: code });
  await admin.dispose();
  await student.dispose();
  const context = await browser.newContext({ reducedMotion: 'no-preference' });
  await context.addInitScript(CAPABLE);
  const page = await context.newPage();
  await signIn(page, credentials('student'));
  await page.waitForURL(/\/student\//);
  // The portal itself (dashboard) may show the aurora; the exam must not.
  await page.goto(`/student/attempts/${attempt}`);
  await expect(page.locator('.exam-shell')).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(page.locator('canvas')).toHaveCount(0);
  const filters = await page.locator('.exam-shell .ui-card, .exam-shell .ui-glass').evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backdropFilter));
  expect(filters.every((value) => value === 'none' || value === '')).toBe(true);
  await context.close();
});
