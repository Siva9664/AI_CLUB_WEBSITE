import { defineConfig } from '@playwright/test';

// Live UI/UX audit (not part of the normal e2e suite or CI). It records findings instead of stopping at the
// first one; see audit/ui-audit.spec.js and scripts/dev/ui-audit.sh.
//   AUDIT_SCOPE=full    every page of the public site and both portals (needs the synthetic accounts that
//                       scripts/dev/e2e.sh creates in a scratch database)
//   AUDIT_SCOPE=public  public pages only, no sign-in and no form submission (safe against a live server)
const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:5174';

export default defineConfig({
  testDir: './audit',
  outputDir: './e2e/artifacts/audit-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45 * 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { baseURL, browserName: 'chromium', trace: 'off', screenshot: 'off' },
});
