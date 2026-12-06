// The chat launcher was redesigned as a lightweight accessible button (the 1.6–2.5 MB
// animated panda is no longer loaded on every page). The original asset is preserved
// so it can be reinstated; behaviour is covered by frontend/src/chat/chat.test.jsx.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(`../frontend/src/${file}`, import.meta.url), 'utf8');
const widget = read('chat/ChatWidget.jsx');

test('one shared chat widget is mounted on public pages and member workspaces, never during exams or sign-in', () => {
  assert.match(read('site/SiteLayout.jsx'), /<ChatWidget \/>/);
  assert.match(read('portal/PortalShell.jsx'), /<ChatWidget \/>/);
  assert.doesNotMatch(read('portal/ExamShell.jsx'), /ChatWidget/);
  assert.doesNotMatch(read('auth/AuthLayout.jsx'), /ChatWidget/);
  assert.match(read('App.jsx'), /path="\/chat" element=\{<Navigate to="\/" replace state=\{\{ openChat: true \}\} \/>\}/);
});

test('launcher and panel are accessible', () => {
  assert.match(widget, /aria-label=\{open \? 'Close club assistant' : 'Open club assistant'\}/);
  assert.match(widget, /aria-expanded=\{open\}/);
  assert.match(widget, /role="dialog"/);
  assert.match(widget, /role="log" aria-live="polite"/);
  assert.match(widget, /onEscape: onClose/);
});

test('the original animation asset is a looping 256px GIF', () => {
  const gif = readFileSync(new URL('../frontend/public/images/panda-chatbot.gif', import.meta.url));
  assert.equal(gif.subarray(0, 6).toString('ascii'), 'GIF89a');
  assert.equal(gif.readUInt16LE(6), 256);
  assert.equal(gif.readUInt16LE(8), 256);
  assert.ok(gif.includes(Buffer.from('NETSCAPE2.0')), 'looping GIF extension missing');
});
