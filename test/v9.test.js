'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/app');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v9 chase equation banner + sr announcer in shell', () => {
  const html = pub('index.html');
  assert.match(html, /id="equation"/);
  assert.match(html, /id="sr-announcer"[^>]*aria-live="polite"/);
  assert.doesNotMatch(html, /id="scoreboard" aria-live/);
  assert.doesNotMatch(html, /id="feed"[^>]*aria-live/);
});
test('v9 live title, freshness ticker, big-event announcements', () => {
  const js = pub('app.js');
  assert.match(js, /document\.title = /);
  assert.match(js, /renderFreshness/);
  assert.match(js, /visibilitychange/);
  assert.match(js, /addEventListener\('offline'/);
  assert.match(js, /need \$\{ins\.needed\} off \$\{ins\.ballsLeft\} balls/);
  assert.match(js, /!ball\.replay && \(ball\.wicket \|\| ball\.runs >= 4\)/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
});
test('v9 contract intact: health exact, shell served', async () => {
  const ctx = createApp({ dataFile: null, cricketApiKey: '' });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    const html = await (await fetch(base + '/')).text();
    assert.match(html, /id="equation"/);
  } finally { ctx.stop(); ctx.server.close(); }
});
