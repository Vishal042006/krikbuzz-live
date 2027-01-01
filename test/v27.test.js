'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

// Exercise the real v27 focus helpers against a minimal fake DOM.
function loadHelpers(activeElement) {
  const js = pub('app.js');
  const start = js.indexOf('function focusedMatchIn');
  const end = js.indexOf('function renderTicker');
  assert.ok(start > 0 && end > start, 'v27 helpers present');
  const src = js.slice(start, end)
    + '\nreturn { focusedMatchIn, restoreMatchFocus };';
  return new Function('document', src)({ activeElement });
}
const card = (id) => ({ dataset: { match: id }, focused: false,
  focus(opts) { this.focused = true; this.focusOpts = opts; } });
const container = (cards, inside) => ({
  contains: (el) => inside.includes(el),
  querySelectorAll: () => cards,
});

test('v27 focus: captured only inside rebuilt region, restored to same match', () => {
  const focused = card('demo');
  const { focusedMatchIn, restoreMatchFocus } = loadHelpers(focused);
  const rebuilt = [card('odi-ind-aus'), card('demo'), card('test-eng-nz')];
  assert.equal(focusedMatchIn(container(rebuilt, [focused])), 'demo');
  assert.equal(restoreMatchFocus(container(rebuilt, []), 'demo'), true);
  assert.equal(rebuilt[1].focused, true);
  assert.deepEqual(rebuilt[1].focusOpts, { preventScroll: true });
  assert.equal(rebuilt[0].focused, false);
  // Focus outside the region (e.g. typing in search) is never stolen.
  assert.equal(focusedMatchIn(container(rebuilt, [])), null);
  assert.equal(restoreMatchFocus(container(rebuilt, []), null), false);
  // Match filtered away meanwhile: no crash, no focus jump.
  assert.equal(restoreMatchFocus(container(rebuilt, []), 'gone'), false);
});

test('v27 shell: equation/ground outcome not live regions, ground intact', () => {
  const html = pub('index.html'), js = pub('app.js'), css = pub('style.css');
  assert.doesNotMatch(html, /id="equation"[^>]*role="status"/);
  assert.doesNotMatch(html, /id="ground-outcome"[^>]*role="status"/);
  // The one announcer remains the single ball-by-ball live voice.
  assert.match(html, /id="sr-announcer"[^>]*aria-live="polite"/);
  const at = (s) => html.indexOf(s);
  assert.ok(at('id="ground-sim-svg"') < at('id="panel-live"')); // ground prominent
  assert.match(js, /v27 client: focus \+ live-region discipline/);
  assert.match(js, /restoreMatchFocus\(el, focusedBefore\)/); // ticker
  assert.match(js, /restoreMatchFocus\(browserEl, focusedBefore\)/); // cards
  assert.match(css, /v27 — focus \+ live-region discipline/);
  assert.match(css, /html\.reduced-motion \*/);
});

test('v27 pause stills parallel auto-refresh; prefs followed live', () => {
  const js = pub('app.js');
  assert.match(js, /if \(updatesPaused && matchesLoaded\) return;/);
  assert.match(js, /async function refreshPoll\(fromUser = false\)/);
  assert.match(js, /if \(updatesPaused && !fromUser\) return;/);
  assert.match(js, /if \(!paused\) \{ refreshMatches\(\); refreshPoll\(true\); \} \/\/ v27/); // resume catch-up
  assert.match(js, /let reducedMotion = matchMedia/);
  assert.match(js, /addEventListener\?\.\('change', \(e\) => \{\s*reducedMotion = e\.matches;/);
  assert.match(js, /let dataSaver =/);
  assert.match(js, /navigator\.connection\?\.addEventListener\?\.\('change'/);
});

test('v27 version + sw bump, contract exact, shell served', async () => {
  assert.equal(require('../package.json').version, '27.0.0');
  assert.match(pub('sw.js'), /krikbuzz-shell-v27/);
  assert.match(pub('sw.js'), /krikbuzz-data-v27/);
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  assert.match(readme, /Version 27\.0\.0 — v27 focus \+ live-region discipline/);
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null, heartbeatMs: 0 });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    const shell = await (await fetch(base + '/')).text();
    for (const id of ['equation', 'ground-outcome', 'ground-sim-svg', 'sr-announcer']) {
      assert.match(shell, new RegExp(`id="${id}"`), `shell missing #${id}`);
    }
    assert.doesNotMatch(shell, /id="equation"[^>]*role="status"/);
  } finally { ctx.stop(); ctx.server.close(); }
});

test('v27 ball chip: no "Over undefined" when over fields absent (last10)', () => {
  const js = pub('app.js');
  const start = js.indexOf('function ballChip');
  const end = js.indexOf('/* ---------- v24 broadcast scorebug');
  assert.ok(start > 0 && end > start);
  const ballChip = new Function(js.slice(start, end) + '\nreturn ballChip;')();
  const last10Chip = ballChip({ runs: 4, wicket: false, extra: null }, false);
  assert.doesNotMatch(last10Chip, /undefined/);
  assert.match(last10Chip, /aria-label="4 runs"/);
  const fullChip = ballChip({ runs: 0, wicket: true, over: 2, ballInOver: 3 }, true);
  assert.match(fullChip, /aria-label="Over 2\.3: wicket"/);
});
