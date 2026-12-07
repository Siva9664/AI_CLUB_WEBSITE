import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { apiSession, createSyntheticAssessment, credentials, signIn } from '../e2e/helpers';

// Records what it finds (console errors, failed requests, accessibility violations, sideways scrolling,
// broken images, interactions that do nothing or do not close, performance timings) and takes a screenshot
// of every page in every layout and theme. Findings go to AUDIT_OUT/results.jsonl; the report is generated
// from that file (scripts/dev/ui-audit-report.mjs).
const OUT = process.env.AUDIT_OUT || path.resolve('e2e/artifacts/ui-audit');
const SCOPE = process.env.AUDIT_SCOPE || 'full';
mkdirSync(path.join(OUT, 'screenshots'), { recursive: true });
const record = (entry) => appendFileSync(path.join(OUT, 'results.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);

const LAYOUTS = {
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
};
const THEMES = ['dark', 'light'];

const PUBLIC_PAGES = ['/', '/gallery', '/news', '/contact', '/login', '/forgot-password', '/reset-password', '/unauthorized', '/session-expired', '/no-such-page'];
const STUDENT_PAGES = [
  '/student/dashboard', '/student/explore', '/student/account', '/student/profile', '/student/assessments', '/student/history',
  '/student/community', '/student/news', '/student/gallery', '/student/achievements', '/student/notifications', '/student/settings',
];
const ADMIN_PAGES = [
  '/admin/dashboard', '/admin/assessment-center', '/admin/website-management', '/admin/communications', '/admin/administration',
  '/admin/system-health', '/admin/content', '/admin/events', '/admin/projects', '/admin/gallery', '/admin/achievements', '/admin/news',
  '/admin/announcements', '/admin/contact-enquiries', '/admin/students', '/admin/question-banks', '/admin/assessments', '/admin/assessments/new',
  '/admin/live-monitoring', '/admin/assessment-review', '/admin/analytics', '/admin/moderation', '/admin/community', '/admin/notifications',
  '/admin/inbox', '/admin/accounts', '/admin/roles', '/admin/audit-logs', '/admin/media', '/admin/settings', '/admin/backups',
];

// Buttons that change data or end the session are never clicked by the audit.
const DANGER = /(delete|remove|suspend|deactivate|activate|revoke|reset|sign ?out|log ?out|publish|submit|send|restore|backup|archive|approve|reject|unlock|import|export|download|sync|take|recall|close|end |regenerate|rotate|start|save|confirm|apply|upload|clear|retry|grade|mark|duplicate|copy)/i;
const OPENS = /^(open|new|add|create|filter|filters|menu|more|show|view|edit|details|preview|expand|collapse|toggle|sort|next|previous|help|options|actions|switch|choose|select)/i;

const data = {};

async function settle(page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
  await expect(page.locator('.animate-pulse, [aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(350);
}

function watch(page) {
  const seen = { console: [], warnings: [], pageErrors: [], failed: [], writes: [] };
  page.on('console', (message) => {
    if (message.type() === 'error') seen.console.push(message.text().slice(0, 300));
    else if (message.type() === 'warning') seen.warnings.push(message.text().slice(0, 300));
  });
  page.on('pageerror', (error) => seen.pageErrors.push(error.message.slice(0, 300)));
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText || '';
    if (!/ERR_ABORTED|NS_BINDING_ABORTED|cancelled/i.test(reason)) seen.failed.push(`${request.method()} ${request.url()} — ${reason}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) seen.failed.push(`${response.request().method()} ${response.url()} — HTTP ${response.status()}`);
  });
  page.on('request', (request) => { if (request.method() !== 'GET' && request.url().includes('/api/')) seen.writes.push(`${request.method()} ${new URL(request.url()).pathname}`); });
  const take = () => {
    const copy = JSON.parse(JSON.stringify(seen));
    for (const key of Object.keys(seen)) seen[key].length = 0;
    return copy;
  };
  return take;
}

const PERF_INIT = () => {
  window.__audit = { lcp: 0, cls: 0, longTasks: 0 };
  try {
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__audit.lcp = entry.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__audit.cls += entry.value; }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((list) => { window.__audit.longTasks += list.getEntries().length; }).observe({ type: 'longtask', buffered: true });
  } catch { /* observer types not supported */ }
};

async function measure(page) {
  return page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const resources = performance.getEntriesByType('resource');
    const kb = (items) => Math.round(items.reduce((sum, item) => sum + (item.transferSize || 0), 0) / 1024);
    return {
      domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
      loadMs: nav ? Math.round(nav.loadEventEnd) : null,
      lcpMs: Math.round(window.__audit?.lcp || 0),
      cls: Number((window.__audit?.cls || 0).toFixed(4)),
      longTasks: window.__audit?.longTasks || 0,
      requests: resources.length,
      transferKb: kb(resources),
      scriptKb: kb(resources.filter((item) => item.initiatorType === 'script' || /\.m?js(\?|$)/.test(item.name))),
    };
  });
}

async function inspect(page) {
  return page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const wide = overflow > 0
      ? [...document.querySelectorAll('body *')].filter((node) => node.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && getComputedStyle(node).position !== 'fixed')
        .slice(0, 3).map((node) => `${node.tagName.toLowerCase()}${node.className && typeof node.className === 'string' ? `.${node.className.split(' ').slice(0, 3).join('.')}` : ''}`)
      : [];
    const brokenImages = [...document.images].filter((image) => image.complete && image.naturalWidth === 0 && image.getAttribute('src')).map((image) => image.getAttribute('src'));
    const h1 = [...document.querySelectorAll('h1')].map((node) => node.textContent.trim()).filter(Boolean);
    const links = [...document.querySelectorAll('a[href]')].map((node) => node.getAttribute('href'));
    return { overflowPx: overflow, wideElements: wide, brokenImages, h1, links, theme: document.documentElement.dataset.theme, title: document.title };
  });
}

async function axe(page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return result.violations.map((violation) => ({ id: violation.id, impact: violation.impact, nodes: violation.nodes.length, sample: violation.nodes.slice(0, 2).map((node) => node.target.join(' ')) }));
}

/** Clicks the controls that open something (menus, dialogs, drawers, tabs, filters) and checks they react
 * and close again with Escape, returning focus. Controls that change data are listed but not clicked. */
async function exercise(page, startUrl) {
  const results = [];
  const handles = await page.locator('button:visible, [role="tab"]:visible, [role="switch"]:visible').elementHandles();
  let tried = 0;
  for (const handle of handles.slice(0, 60)) {
    if (tried >= 12) break;
    const connected = await handle.evaluate((node) => node.isConnected).catch(() => false);
    if (!connected) continue;
    const info = await handle.evaluate((node) => ({
      name: (node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60),
      popup: node.getAttribute('aria-haspopup'), expanded: node.getAttribute('aria-expanded'), role: node.getAttribute('role'),
      disabled: node.disabled || node.getAttribute('aria-disabled') === 'true', type: node.getAttribute('type'),
    }));
    if (!info.name || info.disabled || info.type === 'submit') continue;
    if (DANGER.test(info.name)) { results.push({ control: info.name, result: 'not clicked (changes data)' }); continue; }
    if (!(info.popup || info.expanded !== null || info.role === 'tab' || info.role === 'switch' || OPENS.test(info.name))) continue;
    tried += 1;
    const state = () => page.evaluate(() => [...document.querySelectorAll('input')].map((input) => input.type).join(','));
    const before = { url: page.url(), dialogs: await page.getByRole('dialog').count(), theme: await page.locator('html').getAttribute('data-theme'), inputs: await state(), pressed: await handle.getAttribute('aria-pressed').catch(() => null) };
    try {
      await handle.click({ timeout: 4_000 });
    } catch (error) {
      results.push({ control: info.name, result: 'click failed', detail: error.message.split('\n')[0] });
      continue;
    }
    await page.waitForTimeout(450);
    const after = {
      url: page.url(), dialogs: await page.getByRole('dialog').count(),
      expanded: await handle.getAttribute('aria-expanded').catch(() => null), selected: await handle.getAttribute('aria-selected').catch(() => null),
      checked: await handle.getAttribute('aria-checked').catch(() => null), theme: await page.locator('html').getAttribute('data-theme'),
      inputs: await state().catch(() => ''), pressed: await handle.getAttribute('aria-pressed').catch(() => null),
      name: await handle.evaluate((node) => (node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60)).catch(() => ''),
    };
    let result = 'no visible change';
    if (after.dialogs > before.dialogs) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(350);
      const closed = (await page.getByRole('dialog').count()) <= before.dialogs;
      const focusBack = await handle.evaluate((node) => document.activeElement === node || node.contains(document.activeElement)).catch(() => false);
      result = closed ? (focusBack ? 'dialog opened, Escape closed it, focus returned' : 'dialog opened, Escape closed it, focus NOT returned') : 'dialog opened but Escape did NOT close it';
      if (!closed) { await page.goto(startUrl); await settle(page); }
    } else if (after.url !== before.url) {
      result = `navigated to ${new URL(after.url).pathname}`;
      await page.goto(startUrl);
      await settle(page);
    } else if (after.theme !== before.theme) {
      result = `theme switched to ${after.theme}`;
      await handle.click().catch(() => {});
      await page.waitForTimeout(200);
    } else if (after.expanded !== info.expanded && after.expanded !== null) {
      result = `expanded=${after.expanded}`;
      if (after.expanded === 'true') { await page.keyboard.press('Escape'); await page.waitForTimeout(200); if ((await handle.getAttribute('aria-expanded').catch(() => null)) === 'true') await handle.click().catch(() => {}); }
    } else if (after.inputs !== before.inputs) {
      result = `field type changed (${after.name || info.name})`;
      await handle.click().catch(() => {});
    } else if (after.pressed !== before.pressed || (after.name && after.name !== info.name)) {
      result = `state changed: ${after.name || info.name}${after.pressed !== null ? ` (pressed=${after.pressed})` : ''}`;
      await handle.click().catch(() => {});
    } else if (info.role === 'tab' && after.selected === 'true') {
      result = 'tab selected';
    } else if (info.role === 'switch' && after.checked !== null) {
      result = `switch ${after.checked}`;
      await handle.click().catch(() => {});
    }
    results.push({ control: info.name, result });
  }
  return results;
}

/** Forms with empty required fields: submitting must show validation and send nothing. */
async function forms(page, takeWrites) {
  const results = [];
  const count = await page.locator('form:visible').count();
  for (let index = 0; index < Math.min(count, 4); index += 1) {
    const form = page.locator('form:visible').nth(index);
    const empty = await form.evaluate((node) => [...node.querySelectorAll('input[required], textarea[required], select[required]')].filter((field) => !field.value && field.type !== 'hidden').length);
    if (!empty) continue;
    const submit = form.locator('button[type="submit"], button:not([type])').first();
    if (!(await submit.count())) continue;
    const label = ((await submit.textContent()) || '').trim().slice(0, 40);
    takeWrites();
    await submit.click({ timeout: 4_000 }).catch(() => {});
    await page.waitForTimeout(700);
    const sent = takeWrites();
    const feedback = await form.evaluate((node) => node.querySelectorAll(':invalid, [aria-invalid="true"]').length + document.querySelectorAll('[role="alert"]').length);
    results.push({ form: label || `form ${index + 1}`, emptyRequired: empty, requestsSent: sent, validationShown: feedback > 0 });
  }
  return results;
}

async function auditPage(page, take, { role, layout, theme, target, interact }) {
  const started = Date.now();
  let response;
  try {
    response = await page.goto(target);
  } catch (error) {
    record({ kind: 'page', role, layout, theme, path: target, error: error.message.split('\n')[0] });
    return [];
  }
  await settle(page);
  const facts = await inspect(page);
  const perf = await measure(page);
  const violations = await axe(page);
  const shot = `${role}-${layout}-${theme}-${target.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home'}.jpg`;
  await page.screenshot({ path: path.join(OUT, 'screenshots', shot), type: 'jpeg', quality: 55, fullPage: true });
  let interactions = [];
  let formChecks = [];
  if (interact) {
    const writes = () => take().writes;
    formChecks = SCOPE === 'full' ? await forms(page, writes) : [];
    if (formChecks.length) { await page.goto(target); await settle(page); }
    interactions = await exercise(page, target);
  }
  const events = take();
  record({
    kind: 'page', role, layout, theme, path: target, finalPath: new URL(page.url()).pathname, status: response?.status() ?? null,
    ms: Date.now() - started, ...facts, links: undefined, perf, axe: violations, screenshot: `screenshots/${shot}`,
    consoleErrors: events.console, consoleWarnings: [...new Set(events.warnings)].slice(0, 5), pageErrors: events.pageErrors,
    failedRequests: [...new Set(events.failed)], interactions, forms: formChecks,
  });
  return facts.links;
}

async function newPage(browser, layout, theme, reducedMotion = 'no-preference') {
  const context = await browser.newContext({ ...LAYOUTS[layout], reducedMotion });
  await context.addInitScript((value) => window.localStorage.setItem('aiclub-theme', value), theme);
  await context.addInitScript(PERF_INIT);
  const page = await context.newPage();
  return { context, page, take: watch(page) };
}

test.describe.configure({ mode: 'serial' });

test('setup: synthetic assessment data for the parameterised pages', async ({ playwright, baseURL }) => {
  test.skip(SCOPE !== 'full', 'public scope creates no data');
  const admin = await apiSession(playwright, baseURL, 'admin');
  const student = await apiSession(playwright, baseURL, 'student');
  const review = await createSyntheticAssessment(admin, `Audit review ${Date.now()}`);
  let code = (await admin.call('GET', `/admin/assessments/${review.id}/access-code`)).code;
  const submitted = await student.call('POST', `/student/assessments/${review.id}/start`, { access_code: code });
  await student.call('POST', `/student/attempts/${submitted.attempt_id}/submit`, {});
  const live = await createSyntheticAssessment(admin, `Audit live ${Date.now()}`);
  code = (await admin.call('GET', `/admin/assessments/${live.id}/access-code`)).code;
  const inProgress = await student.call('POST', `/student/assessments/${live.id}/start`, { access_code: code });
  const banks = await admin.call('GET', '/admin/question-banks');
  const bankId = (banks.items || banks.banks || banks)[0]?.id;
  Object.assign(data, { reviewId: review.id, liveId: live.id, submittedAttempt: submitted.attempt_id, inProgressAttempt: inProgress.attempt_id, bankId });
  record({ kind: 'setup', ...data });
  await admin.dispose();
  await student.dispose();
});

const ROLES = SCOPE === 'full' ? ['public', 'student', 'admin'] : ['public'];
for (const role of ROLES) {
  for (const layout of Object.keys(LAYOUTS)) {
    for (const theme of THEMES) {
      test(`${role} pages — ${layout} — ${theme}`, async ({ browser }) => {
        const { context, page, take } = await newPage(browser, layout, theme);
        if (role !== 'public') {
          await signIn(page, credentials(role));
          await expect(page).toHaveURL(new RegExp(`/${role}/`), { timeout: 30_000 });
          take();
        }
        const extra = role === 'admin' && data.reviewId ? [
          `/admin/question-banks/${data.bankId}`, `/admin/assessments/${data.reviewId}/edit`, `/admin/live-monitoring/${data.liveId}`,
          `/admin/assessment-review/${data.reviewId}`, `/admin/assessment-review/attempt/${data.submittedAttempt}`, `/admin/analytics/${data.reviewId}`,
        ] : role === 'student' && data.reviewId ? [`/student/assessments/${data.liveId}`, `/student/attempts/${data.submittedAttempt}/result`] : [];
        const pages = [...(role === 'public' ? PUBLIC_PAGES : role === 'student' ? STUDENT_PAGES : ADMIN_PAGES), ...extra];
        const links = new Set();
        for (const target of pages) {
          // Interactions once per layout (dark theme); both themes are still screenshotted and checked.
          const found = await auditPage(page, take, { role, layout, theme, target, interact: theme === 'dark' });
          for (const href of found || []) links.add(href);
        }
        if (layout === 'desktop' && theme === 'dark') record({ kind: 'links', role, links: [...links] });
        await context.close();
      });
    }
  }

  test(`${role} links all lead somewhere`, async ({ browser }) => {
    const { context, page, take } = await newPage(browser, 'desktop', 'dark');
    if (role !== 'public') {
      await signIn(page, credentials(role));
      await expect(page).toHaveURL(new RegExp(`/${role}/`), { timeout: 30_000 });
    }
    const { readFileSync } = await import('node:fs');
    const lines = readFileSync(path.join(OUT, 'results.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    const hrefs = [...new Set(lines.filter((line) => line.kind === 'links' && line.role === role).flatMap((line) => line.links))];
    const internal = hrefs.filter((href) => href.startsWith('/') && !href.startsWith('/api/') && !/\/(logout|signout)/.test(href));
    const external = hrefs.filter((href) => /^https?:/.test(href));
    for (const href of internal) {
      take();
      await page.goto(href).catch(() => {});
      await settle(page);
      const notFound = await page.getByRole('heading', { name: 'Page not found' }).count();
      const h1 = await page.locator('h1').first().textContent().catch(() => null);
      const events = take();
      record({ kind: 'link', role, href, finalPath: new URL(page.url()).pathname, notFound: notFound > 0, h1: h1?.trim() || null, pageErrors: events.pageErrors, consoleErrors: events.console });
    }
    record({ kind: 'external-links', role, links: external, other: hrefs.filter((href) => !href.startsWith('/') && !/^https?:/.test(href)) });
    await context.close();
  });
}

test('animations: home hero with motion allowed and with reduced motion', async ({ browser }) => {
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const { context, page, take } = await newPage(browser, 'desktop', 'dark', reducedMotion);
    await page.goto('/');
    await settle(page);
    await page.waitForTimeout(3_000);
    const state = await page.evaluate(() => ({
      hero: document.querySelector('.hero-visual')?.dataset.mode || null,
      canvas: document.querySelectorAll('.hero-visual canvas').length,
      runningAnimations: document.getAnimations().filter((animation) => animation.playState === 'running').length,
    }));
    const perf = await measure(page);
    const events = take();
    record({ kind: 'animation', reducedMotion, ...state, perf, pageErrors: events.pageErrors, consoleErrors: events.console });
    await context.close();
  }
});
