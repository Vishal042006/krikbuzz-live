'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v20 pause + announcement controls in hero, pressed states honest', () => {
  const html = pub('index.html');
  assert.match(html, /id="pause-btn"[^>]*aria-pressed="false"/);
  assert.match(html, /id="announce-btn"[^>]*aria-pressed="true"/);
  // controls sit with the live score, not buried in a settings sheet
  assert.ok(html.indexOf('id="pause-btn"') < html.indexOf('id="auth-card"'));
  const js = pub('app.js');
  // pause queues instead of dropping; resume replays in order, muted
  assert.match(js, /pausedQueue\.push\(msg\)/);
  assert.match(js, /queued\.forEach\(\(b\) => addBall\(\{ \.\.\.b, replay: true \}\)\)/);
  assert.match(js, /waiting/);
  assert.match(js, /Paused by you/);
  // switching matches clears the old match's queue
  assert.match(js, /pausedQueue = \[\]; renderPauseBtn\(\); \/\/ queued balls belong to the old match/);
  // P shortcut alongside existing keys
  assert.match(js, /e\.key\.toLowerCase\(\) === 'p'/);
});

test('v20 announcement toggle persists and silences live regions (SCR14)', () => {
  const js = pub('app.js');
  assert.match(js, /krikbuzz-announce/);
  assert.match(js, /if \(!announceOn\) return;/);
  assert.match(js, /\$\('sr-announcer'\)\?\.setAttribute\('aria-live', announceOn \? 'polite' : 'off'\)/);
  assert.match(js, /\$\('chat'\)\?\.setAttribute\('aria-live', announceOn \? 'polite' : 'off'\)/);
  assert.match(js, /applyAnnouncePref\(\); renderPauseBtn\(\);/); // applied at boot
});

test('v20 forced-colors + focus CSS, SW bumped', () => {
  const css = pub('style.css');
  assert.match(css, /v20 — accessible live updates/);
  assert.match(css, /@media\(forced-colors:active\)/);
  assert.match(css, /input:focus-visible,select:focus-visible,textarea:focus-visible/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
});

test('v20 contract exact: health + shell still served', async () => {
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    const health = await (await fetch(base + '/api/health')).json();
    assert.deepEqual(health, { status: 'ok' });
    const shell = await (await fetch(base + '/')).text();
    assert.match(shell, /id="pause-btn"/);
    assert.match(shell, /id="announce-btn"/);
  } finally { ctx.stop(); ctx.server.close(); }
});
