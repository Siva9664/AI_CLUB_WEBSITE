// Opens the home page in headless Chromium with motion allowed (so the 3D hero loads) and checks that the
// H1 is shown and no page error was raised. Prints "OK <heading>" or "FAIL <reason>"; exit code 0 or 1.
// Used by scripts/dev/staging-check.sh against the site served by Nginx. Usage: node scripts/smoke-home.mjs <url>
import { chromium } from '@playwright/test';

const url = process.argv[2];
const browser = await chromium.launch();
let status = 1;
try {
  const page = await browser.newPage({ reducedMotion: 'no-preference', viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url, { waitUntil: 'networkidle' });
  const heading = page.getByRole('heading', { level: 1, name: /SIET AI Club/i });
  await heading.waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(3_000); // the 3D hero is imported at idle time
  const visible = await heading.isVisible();
  if (!visible) console.log('FAIL heading disappeared after the 3D hero loaded');
  else if (errors.length) console.log(`FAIL page errors: ${errors.join(' | ')}`);
  else { console.log(`OK ${(await heading.innerText()).replace(/\s+/g, ' ')}`); status = 0; }
} catch (error) {
  console.log(`FAIL ${error.message.split('\n')[0]}`);
} finally {
  await browser.close();
}
process.exit(status);
