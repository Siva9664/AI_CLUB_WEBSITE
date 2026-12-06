import { defineConfig, devices } from '@playwright/test';

// Browser tests run against a full local stack:
//   FastAPI (E2E_API_ORIGIN, default http://127.0.0.1:8090, with LEGACY_API_UPSTREAM → Express)
//   and the Vite dev server started here on E2E_PORT (default 5190) proxying /api to it.
// Signed-in specs need synthetic accounts in a disposable database:
//   E2E_ADMIN_ID / E2E_ADMIN_PASSWORD, E2E_STUDENT_ID / E2E_STUDENT_PASSWORD.
// System browsers can be used when Playwright's own builds are not installed:
//   E2E_CHROMIUM_PATH=/usr/bin/chromium E2E_FIREFOX_PATH=... (WebKit has no system fallback).
const port = Number(process.env.E2E_PORT || 5190);
const baseURL = process.env.E2E_BASE_URL || `http://127.0.0.1:${port}`;
const launch = (path) => (path ? { launchOptions: { executablePath: path } } : {});
const browsers = (process.env.E2E_BROWSERS || 'chromium,firefox,webkit').split(',').map((name) => name.trim()).filter(Boolean);

const projects = [
  { name: 'chromium', use: { ...devices['Desktop Chrome'], ...launch(process.env.E2E_CHROMIUM_PATH) } },
  { name: 'firefox', use: { ...devices['Desktop Firefox'], ...launch(process.env.E2E_FIREFOX_PATH) } },
  { name: 'webkit', use: { ...devices['Desktop Safari'] } },
].filter((project) => browsers.includes(project.name));

export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/artifacts/results',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { outputFolder: './e2e/artifacts/report', open: 'never' }]],
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects,
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: `npx vite --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: true,
    timeout: 60_000,
    env: { VITE_API_ORIGIN: process.env.E2E_API_ORIGIN || 'http://127.0.0.1:8090' },
  },
});
