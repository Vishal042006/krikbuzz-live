'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

function loadFreshness() {
  const js = pub('app.js');
  const start = js.indexOf('function ageLabel');
  const end = js.indexOf('function renderFreshness');
  assert.ok(start > 0 && end > start, 'v28 helpers present');
  return new Function(js.slice(start, end) + '\nreturn { ageLabel, freshnessText };')();
}

test('v28 ageLabel: human ages, never raw thousands of seconds', () => {
  const { ageLabel } = loadFreshness();
  assert.equal(ageLabel(0), '0s');
  assert.equal(ageLabel(45), '45s');
  assert.equal(ageLabel(125), '2m 05s');
  assert.equal(ageLabel(3600), '1h 00m');
  assert.equal(ageLabel(7325), '2h 02m');
  assert.equal(ageLabel(-5), '0s');
  assert.equal(ageLabel(undefined), '0s');
});

test('v28 freshnessText: stale/offline in words with clock, never dressed as live', () => {
  const { freshnessText } = loadFreshness();
  const live = freshnessText({ secs: 3, online: true, clock: '10:31:04', dataSaverOn: false });
  assert.match(live, /Updated 3s ago · last ball 10:31:04/);
  const stale = freshnessText({ secs: 125, online: true, clock: '10:29:00', dataSaverOn: false });
  assert.match(stale, /^Stale — no new ball for 2m 05s \(last ball 10:29:00\)/);
  const off = freshnessText({ secs: 7325, online: false, clock: '08:29:00', dataSaverOn: false });
  assert.match(off, /^Offline — last score is 2h 02m old .* Not live/);
  assert.match(freshnessText({ secs: 0, online: true, clock: 'x', dataSaverOn: true }),
    /just now.*Data saver on/);
});

test('v28 api: timed-out request fails fast with honest message', async () => {
  const js = pub('app.js');
  const start = js.indexOf('const API_TIMEOUT_MS');
  const end = js.indexOf('function setConn');
  assert.ok(start > 0 && end > start);
  const hangingFetch = (path, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    });
  });
  // Shrink the timeout for the test via the extracted constant's value.
  const src = js.slice(start, end).replace('12000', '20');
  const api = new Function('fetch', 'token', src + '\nreturn api;')(hangingFetch, '');
  await assert.rejects(() => api('/api/matches'), /Connection timed out — showing the last scorecard/);
  // A normal response still passes through untouched.
  const okFetch = async () => ({ ok: true, json: async () => ({ status: 'ok' }) });
  const api2 = new Function('fetch', 'token', src + '\nreturn api;')(okFetch, '');
  assert.deepEqual(await api2('/api/health'), { status: 'ok' });
});

test('v28 cached scorecard: saved-at stamp, age shown, stamp not refreshed by cache render', () => {
  const js = pub('app.js');
  assert.match(js, /krikbuzz-scorecard', JSON\.stringify\(\{ \.\.\.sb, savedAt: Date\.now\(\) \}\)/);
  assert.match(js, /renderScore\(cached, true\)/);
  assert.match(js, /function renderScore\(sb, fromCache = false\)/);
  assert.match(js, /if \(!fromCache\) try \{ localStorage\.setItem\('krikbuzz-scorecard'/);
  assert.match(js, /Saved scorecard from \$\{ageLabel/);
  assert.match(js, /age unknown/); // pre-v28 caches stay honest
  assert.match(js, /v28 client: stale-data honesty/);
});

test('v28 refresh coalescing: matches + poll never stack in flight', () => {
  const js = pub('app.js');
  assert.match(js, /let matchesInFlight = false;/);
  assert.match(js, /if \(matchesInFlight\) return;/);
  assert.match(js, /\} finally \{ matchesInFlight = false; \}/);
  assert.match(js, /let pollInFlight = false, pollPending = false;/);
  assert.match(js, /if \(pollInFlight\) \{ if \(fromUser\) pollPending = true; return; \}/);
  assert.match(js, /if \(pollPending\) \{ pollPending = false; refreshPoll\(true\); \}/);
  // Ground stays prominent; freshness tabular in CSS.
  const html = pub('index.html');
  assert.ok(html.indexOf('id="ground-sim-svg"') < html.indexOf('id="panel-live"'));
  assert.match(pub('style.css'), /v28 — stale-data honesty/);
});

test('v28 version + sw bump, contract exact, shell served', async () => {
  assert.equal(require('../package.json').version, '28.0.0');
  assert.match(pub('sw.js'), /krikbuzz-shell-v28/);
  assert.match(pub('sw.js'), /krikbuzz-data-v28/);
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  assert.match(readme, /Version 28\.0\.0 — v28 stale-data honesty/);
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null, heartbeatMs: 0 });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    const shell = await (await fetch(base + '/')).text();
    for (const id of ['ground-sim-svg', 'score-updated', 'sr-announcer']) {
      assert.match(shell, new RegExp(`id="${id}"`), `shell missing #${id}`);
    }
  } finally { ctx.stop(); ctx.server.close(); }
});
