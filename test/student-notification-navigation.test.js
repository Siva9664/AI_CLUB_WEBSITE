import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const shell=fs.readFileSync(new URL('../frontend/src/components/DashboardShell.jsx',import.meta.url),'utf8');
const app=fs.readFileSync(new URL('../frontend/src/App.jsx',import.meta.url),'utf8');
const page=fs.readFileSync(new URL('../frontend/src/pages/NotificationsPage.jsx',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../frontend/src/components/Dashboard.css',import.meta.url),'utf8');
const notifications=fs.readFileSync(new URL('../frontend/src/lib/useNotifications.js',import.meta.url),'utf8');
const achievementsPage=fs.readFileSync(new URL('../frontend/src/pages/StudentAchievementsPage.jsx',import.meta.url),'utf8');
const studentGalleryPage=fs.readFileSync(new URL('../frontend/src/pages/StudentGalleryPage.jsx',import.meta.url),'utf8');
const studentNewsPage=fs.readFileSync(new URL('../frontend/src/pages/StudentNewsPage.jsx',import.meta.url),'utf8');

test('student sidebar keeps the requested sections without notifications or directory',()=>{
  const student=shell.match(/const studentNavigation = \[(.*?)\];/s)?.[1];
  assert.ok(student,'Student navigation is defined');
  assert.deepEqual(Array.from(student.matchAll(/\['([^']+)','([^']+)'/g),x=>[x[1],x[2]]),[
    ['/student/dashboard','Overview'],
    ['/student/community','Community'],
    ['/student/assessments','Assessments'],
    ['/student/achievements','Achievements'],
    ['/student/gallery','Gallery'],
    ['/student/news','News'],
    ['/student/profile','My profile'],
  ]);
  assert.doesNotMatch(student,/['"]Notifications['"]|['"]Member directory['"]/);
  assert.match(app,/<Route path="\/student\/achievements" element=\{<ProtectedRoute role="student"><StudentAchievementsPage/);
  assert.match(app,/<Route path="\/student\/gallery" element=\{<ProtectedRoute role="student"><StudentGalleryPage/);
  assert.match(app,/<Route path="\/student\/news" element=\{<ProtectedRoute role="student"><StudentNewsPage/);
  assert.match(app,/<Route path="\/student\/members\/\*" element=\{<ProtectedRoute role="student"><Navigate to="\/student\/dashboard" replace \/><\/ProtectedRoute>\} \/>/);
  assert.doesNotMatch(app,/MemberDirectoryPage|MemberProfilePage|\/admin\/members/);
  assert.match(shell,/\['\/notifications','Notifications',Bell,PERMISSIONS\.SEND_NOTIFICATIONS\]/);
});

test('student achievements, gallery and news are protected data-backed pages',()=>{
  assert.match(achievementsPage,/<DashboardShell section="Achievements">/);
  assert.match(studentGalleryPage,/<DashboardShell section="Gallery">/);
  assert.match(studentNewsPage,/<DashboardShell section="News">/);
  assert.match(achievementsPage,/No published achievements yet/);
  assert.match(studentGalleryPage,/No published gallery photos yet/);
  assert.match(achievementsPage,/\/api\/students\/achievements/);
  assert.match(studentGalleryPage,/\/api\/public\/gallery/);
  assert.match(studentNewsPage,/useNews\(\{filter,search,archived:false\}\)/);
  for (const page of [achievementsPage,studentGalleryPage,studentNewsPage]) {
    assert.doesNotMatch(page,/<GalleryPage|from ['"]\.\/GalleryPage|Navigate|usePublishedContent|\/gallery\?tab=/);
  }
  assert.match(app,/<Route path="\/gallery" element=\{<GalleryPage/);
});

test('dashboard header bell uses a router link, accessible label, active state, and real unread count',()=>{
  assert.match(shell,/<Link to="\/notifications" className=\{/);
  assert.match(shell,/aria-current=\{location\.pathname === '\/notifications' \? 'page' : undefined\}/);
  assert.match(shell,/Open notifications/);
  assert.match(shell,/unread>0&&<span className="dash-notification-badge"/);
  assert.match(shell,/\{unread>99\?'99\+':unread\}/);
  assert.match(css,/\.dash-notification-link\.is-active/);
  assert.match(css,/\.dash-notification-badge/);
  assert.doesNotMatch(shell,/<button[^>]+aria-label="Open notifications"/);
});

test('existing notifications route, dashboard wrapper, inbox and unread refresh remain functional',()=>{
  assert.match(app,/<Route path="\/notifications" element=\{<ProtectedRoute><NotificationsPage/);
  assert.match(page,/<DashboardShell section="Notifications">/);
  assert.match(page,/<h1>Notifications<\/h1>/);
  assert.match(page,/You're all caught up/);
  assert.match(page,/notifyInboxChanged\(\)/);
  assert.match(page,/\/api\/notifications\/read-all/);
  assert.match(notifications,/aiclub:notifications-changed/);
  assert.match(notifications,/\/api\/notifications\/unread/);
});
