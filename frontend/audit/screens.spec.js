import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { apiSession, createSyntheticAssessment, credentials, signIn } from '../e2e/helpers';

// Before/after screenshots for the UI redesign (not part of the e2e suite or CI). Needs the disposable stack and
// synthetic accounts of scripts/dev/e2e.sh:
//   SCREENS_OUT=/abs/dir scripts/dev/e2e.sh --dist -- -c playwright.audit.config.js audit/screens.spec.js
// Seeds synthetic content (projects, events, achievements, domains, gallery photos drawn in the browser, a live
// assessment) so the pages are not empty, then captures each page in both themes at 390 and 1440 px.
const OUT = process.env.SCREENS_OUT || path.resolve('e2e/artifacts/screens');
mkdirSync(OUT, { recursive: true });
const WIDTHS = { 390: { width: 390, height: 844, isMobile: true, hasTouch: true }, 1440: { width: 1440, height: 900 } };
const data = {};

async function drawPhoto(page, hueA, hueB, label) {
  await page.setViewportSize({ width: 960, height: 640 });
  await page.setContent(`<body style="margin:0"><div style="width:960px;height:640px;display:grid;place-items:center;
    background:radial-gradient(circle at 30% 30%,hsl(${hueA} 80% 60%),transparent 60%),linear-gradient(135deg,hsl(${hueA} 70% 22%),hsl(${hueB} 70% 30%));
    font:700 64px system-ui;color:rgba(255,255,255,.85)">${label}</div></body>`);
  return page.screenshot({ type: 'png' });
}

test.describe.configure({ mode: 'serial' });

test('setup: synthetic content and a live assessment', async ({ playwright, baseURL, browser }) => {
  const admin = await apiSession(playwright, baseURL, 'admin');
  const student = await apiSession(playwright, baseURL, 'student');
  const publish = async (key, body) => {
    const created = await admin.call('POST', `/admin/content/${key}`, body);
    const id = created.id || created.item?.id;
    await admin.call('POST', `/admin/content/${key}/${id}/publish`, {});
    return id;
  };
  for (const [title, icon] of [['Computer vision', 'eye'], ['Natural language', 'message-square'], ['Robotics', 'bot'], ['Generative AI', 'sparkles']]) {
    await publish('domains', { title, summary: `Synthetic domain: ${title.toLowerCase()} study circle.`, icon });
  }
  for (const title of ['Campus navigation assistant', 'Crop disease detector', 'Lecture summariser']) {
    await publish('projects', { title, summary: `Synthetic project: ${title.toLowerCase()} built by members.`, tags: ['Python', 'ML'], project_status: 'active' });
  }
  const day = 86_400_000;
  for (const [title, offset] of [['Intro to neural networks', 5], ['Prompt engineering lab', 12], ['Kaggle study night', -9]]) {
    const starts = new Date(Date.now() + offset * day);
    await publish('events', { title, summary: `Synthetic event: ${title.toLowerCase()}.`, starts_at: starts.toISOString(), venue: 'AI Lab', mode: 'in_person' });
  }
  for (const title of ['Hackathon finalists', 'Best paper award']) {
    await publish('achievements', { title, summary: `Synthetic achievement: ${title.toLowerCase()}.`, category: 'Competition', event_date: '2026-11-20' });
  }
  // Gallery photos are drawn in the browser and uploaded through the media library.
  const page = await browser.newPage();
  const { identifier, password } = credentials('admin');
  const upload = await playwright.request.newContext({ baseURL });
  const csrf = async () => (await (await upload.get('/api/v1/auth/csrf')).json()).csrfToken;
  await upload.post('/api/v1/auth/login', { data: { identifier, password }, headers: { 'X-CSRF-Token': await csrf() } });
  const token = await csrf();
  for (const [index, [a, b, label]] of [[190, 260, 'Workshop'], [270, 320, 'Hackathon'], [170, 220, 'Demo day'], [230, 290, 'Seminar'], [200, 250, 'Lab'], [300, 200, 'Talk']].entries()) {
    const buffer = await drawPhoto(page, a, b, label);
    const response = await upload.post('/api/v1/admin/content/media', { multipart: { file: { name: `synthetic-${index}.png`, mimeType: 'image/png', buffer } }, headers: { 'X-CSRF-Token': token } });
    expect(response.ok(), await response.text()).toBeTruthy();
    const media = await response.json();
    const fileId = media.id || media.file?.id || media.media?.id;
    await publish('gallery-items', { title: `${label} (synthetic)`, alt_text: `Synthetic gradient placeholder labelled ${label}`, file_id: fileId, media_type: 'photo', featured: index < 4 });
  }
  await page.close();
  await upload.dispose();
  const live = await createSyntheticAssessment(admin, `Screens live ${Date.now()}`);
  const { code } = await admin.call('GET', `/admin/assessments/${live.id}/access-code`);
  await student.call('POST', `/student/assessments/${live.id}/start`, { access_code: code });
  data.liveId = live.id;
  await admin.dispose();
  await student.dispose();
});

const PAGES = [
  { name: 'home', role: 'public', path: '/' },
  { name: 'login', role: 'public', path: '/login' },
  { name: 'gallery', role: 'public', path: '/gallery' },
  { name: 'student-dashboard', role: 'student', path: '/student/dashboard' },
  { name: 'admin-dashboard', role: 'admin', path: '/admin/dashboard' },
  { name: 'live-monitoring', role: 'admin', path: () => `/admin/live-monitoring/${data.liveId}` },
];

for (const [width, viewport] of Object.entries(WIDTHS)) {
  for (const theme of ['dark', 'light']) {
    test(`screens ${width}px ${theme}`, async ({ browser }) => {
      for (const role of ['public', 'student', 'admin']) {
        const { width: w, height, ...device } = viewport;
        const context = await browser.newContext({ viewport: { width: w, height }, ...device, deviceScaleFactor: 1 });
        await context.addInitScript((value) => window.localStorage.setItem('aiclub-theme', value), theme);
        const page = await context.newPage();
        if (role !== 'public') {
          await page.goto('/login');
          await signIn(page, credentials(role));
          await page.waitForURL(new RegExp(`/${role}/`));
        }
        for (const entry of PAGES.filter((item) => item.role === role)) {
          await page.goto(typeof entry.path === 'function' ? entry.path() : entry.path);
          await expect(page.locator('h1').first()).toBeVisible();
          await page.waitForLoadState('networkidle');
          await page.waitForTimeout(2500); // let lazy 3D scenes and count-ups settle
          await page.screenshot({ path: path.join(OUT, `${entry.name}-${theme}-${width}.png`) });
        }
        await context.close();
      }
    });
  }
}
