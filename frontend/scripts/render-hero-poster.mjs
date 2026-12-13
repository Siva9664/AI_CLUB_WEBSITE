// Renders the home hero's 3D chip scene to still images (the poster shown before the live scene loads, and to
// visitors whose device does not run it). Run from the frontend directory after changing ChipScene:
//   node scripts/render-hero-poster.mjs
// Needs Playwright's Chromium (npx playwright install chromium) and ImageMagick (`magick`) for the WebP output.
import { execFileSync } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const out = path.join(root, 'public', 'hero');
await mkdir(out, { recursive: true });

const server = await createServer({ root, configFile: path.join(root, 'vite.config.js'), mode: 'development', server: { port: 5199, strictPort: false }, logLevel: 'warn' });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  for (const theme of ['dark', 'light']) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 });
    page.on('pageerror', (error) => { throw error; });
    await page.goto(`${url}scripts/hero-render/index.html?theme=${theme}`);
    await page.waitForFunction(() => window.__heroReady === true, null, { timeout: 120_000 });
    const png = path.join(out, `ai-chip-${theme}.png`);
    await page.locator('canvas').screenshot({ path: png, omitBackground: true });
    execFileSync('magick', [png, '-resize', '1200x900', '-quality', '88', '-define', 'webp:alpha-quality=90', path.join(out, `ai-chip-${theme}.webp`)]);
    await rm(png);
    console.log(`wrote public/hero/ai-chip-${theme}.webp`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
