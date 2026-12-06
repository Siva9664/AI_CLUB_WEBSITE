import { expect } from '@playwright/test';

export const THEMES = ['dark', 'light'];

/** Sets the saved theme before any page script runs (the same key theme-init.js reads). */
export async function useTheme(page, theme) {
  await page.addInitScript((value) => { window.localStorage.setItem('aiclub-theme', value); }, theme);
}

export async function expectTheme(page, theme) {
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

export function credentials(kind) {
  const prefix = kind === 'admin' ? 'E2E_ADMIN' : kind === 'student' ? 'E2E_STUDENT' : 'E2E_TEMP';
  const identifier = process.env[`${prefix}_ID`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!identifier || !password) throw new Error(`${prefix}_ID and ${prefix}_PASSWORD must name a synthetic ${kind} account in a disposable database.`);
  return { identifier, password };
}

export async function signIn(page, { identifier, password }) {
  await page.goto('/login');
  await page.locator('#portal-identifier').fill(identifier);
  await page.locator('#portal-password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** No horizontal scrolling at the current viewport. */
export async function expectNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'page must not scroll horizontally').toBeLessThanOrEqual(0);
}
