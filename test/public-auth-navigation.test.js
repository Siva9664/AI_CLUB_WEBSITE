// Structural guards for the public chrome. Behaviour (exact navbar items, account
// menu, drawer, redirects) is covered by Vitest in frontend/src/site and frontend/src/routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PUBLIC_NAV } from '../frontend/src/site/nav-config.js';
import { RETIRED_REDIRECTS } from '../frontend/src/routes/redirects.js';

const read = (file) => fs.readFileSync(new URL(`../frontend/src/${file}`, import.meta.url), 'utf8');
const navbar = read('site/Navbar.jsx');
const loginPage = read('auth/LoginPage.jsx');

test('the public navigation is exactly Home, Gallery, News and Contact Us', () => {
  assert.deepEqual(PUBLIC_NAV.map((item) => [item.to, item.label]), [['/', 'Home'], ['/gallery', 'Gallery'], ['/news', 'News'], ['/contact', 'Contact Us']]);
  assert.ok(Object.isFrozen(PUBLIC_NAV));
});

test('the navbar uses the shared session: Login when signed out, workspace menu when signed in', () => {
  assert.match(navbar, /useAuth\(\)/);
  assert.match(navbar, /to="\/login"/);
  assert.match(navbar, /workspacePath\(session\)/);
  assert.match(navbar, /signOut\(\)/);
  assert.match(navbar, /<ThemeToggle/);
});

test('already authenticated members bypass the login form', () => {
  assert.match(loginPage, /if \(loading\)/);
  assert.match(loginPage, /if \(session && !submitting\) return <Navigate to=\{workspacePath\(session\)\} replace \/>/);
});

test('retired public pages redirect to Home anchors instead of 404s', () => {
  for (const path of ['/about', '/events', '/achievements', '/projects', '/team', '/research', '/guests']) {
    assert.match(RETIRED_REDIRECTS[path], /^\/#[a-z]+$/, `${path} must redirect to a Home section`);
  }
  assert.equal(RETIRED_REDIRECTS['/contact-us'], '/contact');
});
