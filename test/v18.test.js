'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createApp } = require('../src/app');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v18 realtime headers: API no-store, shell revalidates, contract exact', async () => {
  const ctx = createApp({ dataFile: null, cricketApiKey: '' });
  await new Promise((r) => ctx.server.listen(0, r));
  const server = ctx.server;
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const health = await fetch(base + '/api/health');
    assert.deepEqual(await health.json(), { status: 'ok' });
    assert.equal(health.headers.get('cache-control'), 'no-store');
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-powered-by'), null);
    const shell = await fetch(base + '/');
    assert.equal(shell.headers.get('cache-control'), 'no-cache');
    assert.match(await shell.text(), /aria-keyshortcuts="\//);
    const icon = await fetch(base + '/icon.svg');
    assert.match(icon.headers.get('cache-control'), /max-age=86400/);
  } finally { ctx.stop(); await new Promise((r) => server.close(r)); }
});

test('v18 SW: stale-while-revalidate shell, only ok responses cached', () => {
  const sw = pub('sw.js');
  assert.match(sw, /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
  assert.match(sw, /[Ss]tale-while-revalidate/);
  assert.match(sw, /if \(res\.ok\)/);
  assert.match(sw, /return hit \|\| refresh/);
});

test('v18 keyboard + performance + forced-colors', () => {
  const js = pub('app.js');
  assert.match(js, /e\.key === 'Home'/);
  assert.match(js, /e\.key === 'End'/);
  assert.match(js, /e\.key !== '\/'/);
  assert.match(js, /if \(!document\.hidden\) renderFreshness/);
  const css = pub('style.css');
  assert.match(css, /v18 — realtime UX/);
  assert.match(css, /forced-colors:active/);
  assert.match(css, /content-visibility:auto/);
  assert.match(css, /text-wrap:balance/);
});
