import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('student directory pages and listing endpoints are removed while profile avatar media remains',() => {
  const routes = fs.readFileSync(new URL('../server/routes/members.js', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../frontend/src/App.jsx', import.meta.url), 'utf8');
  const dashboard = fs.readFileSync(new URL('../frontend/src/pages/StudentDashboardPage.jsx', import.meta.url), 'utf8');
  assert.match(routes,/router\.get\('\/media\/:id'/);
  assert.doesNotMatch(routes,/router\.get\('\/'|router\.get\('\/:id'/);
  assert.match(app,/\/student\/members\/\*/);
  assert.doesNotMatch(app,/MemberDirectoryPage|MemberProfilePage/);
  assert.doesNotMatch(dashboard,/Browse members|\/api\/members/);
});
