// The club assistant answers on the server (POST /api/v1/public/chat, FAQ fallback by
// default) from published content only; the browser keeps no knowledge base of its own.
// UI behaviour is covered by frontend/src/chat/chat.test.jsx.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = new URL('../frontend/src/', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, src), 'utf8');

function sourceFiles(dir = src) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : sourceFiles(url);
    return /\.(jsx?|css)$/.test(entry.name) && !/\.test\.jsx?$/.test(entry.name) ? [url] : [];
  });
}

test('the assistant calls the server and sends only the question and earlier turns', () => {
  const client = read('chat/chat-client.js');
  assert.match(client, /apiV1\('\/public\/chat', \{ method: 'POST', body \}\)/);
  assert.match(client, /\{ message: text, history \}/);
  assert.equal(fs.existsSync(new URL('data/chatData.js', src)), false, 'no client-side answer bank');
});

test('fallback answers are labelled and failures fail safely', () => {
  assert.match(read('chat/ChatWidget.jsx'), /FAQ mode/);
  assert.match(read('chat/chat-client.js'), /The assistant could not answer right now/);
});

test('the frontend never shortens the club name or invents announcements', () => {
  for (const file of sourceFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /(?<!S)IET AI Club/, `${file.pathname} must say "SIET AI Club"`);
    assert.doesNotMatch(text, /inter-college hackathon planned/i, `${file.pathname} must not invent events`);
  }
});
