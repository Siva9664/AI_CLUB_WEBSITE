// Notifications in the portal: sidebar entry with unread badge, accessible bell link
// in the top bar, a role-aware /notifications route and a polled unread count.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`../frontend/src/${file}`, import.meta.url), 'utf8');
const app = read('App.jsx');
const shell = read('portal/PortalShell.jsx');
const navigation = read('portal/navigation.js');
const unread = read('lib/useUnread.js');

test('student sidebar has exactly the requested sections in order', () => {
  const block = navigation.match(/export const STUDENT_NAV = \[(.*?)\];/s)?.[1];
  assert.ok(block, 'student navigation is defined');
  assert.deepEqual(Array.from(block.matchAll(/to: '([^']+)', label: '([^']+)'/g), (match) => [match[1], match[2]]), [
    ['/student/dashboard', 'Dashboard'], ['/student/profile', 'Profile'], ['/student/assessments', 'Assessments'],
    ['/student/history', 'History'], ['/student/community', 'Community'], ['/student/news', 'News'],
    ['/student/gallery', 'Gallery'], ['/student/achievements', 'Achievements'], ['/student/notifications', 'Notifications'],
    ['/student/settings', 'Settings'],
  ]);
  assert.doesNotMatch(block, /Member directory/);
});

test('the top-bar bell is a router link with an accessible unread label', () => {
  assert.match(shell, /<Link to=\{notificationsPath\} className="ui-icon-btn relative" aria-label=\{unread > 0 \? `Notifications, \$\{unread\} unread` : 'Notifications'\}>/);
  assert.match(shell, /unread > 99 \? '99\+' : unread/);
  assert.match(shell, /role === 'admin' \? '\/admin\/notifications' : '\/student\/notifications'/);
});

test('/notifications sends each role to its own inbox and protected pages stay guarded', () => {
  assert.match(app, /<Route path="\/notifications" element=\{<NotificationsRedirect \/>\} \/>/);
  assert.match(app, /session\.role === 'admin' \? '\/admin\/notifications' : '\/student\/notifications'/);
  assert.match(app, /<Route path="\/student\/notifications" element=\{student\(/);
  assert.match(app, /<Route path="\/student\/members\/\*" element=\{student\(<Navigate to="\/student\/dashboard" replace \/>\)\} \/>/);
});

test('unread count is polled from the API and refreshed when the inbox changes', () => {
  assert.match(unread, /apiV1\('\/me\/notifications\/unread-count'\)/);
  assert.match(unread, /aiclub:notifications-changed/);
  assert.match(unread, /setInterval\(kick, 60_000\)/);
});
