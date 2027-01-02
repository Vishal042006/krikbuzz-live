'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

// Pull the pure v26 chart-summary helpers out of the browser bundle and
// unit-test them for real, instead of only pattern-matching their source.
function loadHelpers() {
  const js = pub('app.js');
  const start = js.indexOf('function manhattanSummary');
  const end = js.indexOf('function renderManhattan');
  assert.ok(start > 0 && end > start, 'v26 helpers present');
  const src = js.slice(start, end)
    + '\nreturn { manhattanSummary, wormSummary, wagonSummary, WORM_COLOURS };';
  return new Function(src)();
}

test('v26 manhattan summary: best over, average, wickets, empty state', () => {
  const { manhattanSummary } = loadHelpers();
  assert.equal(manhattanSummary([]),
    'Manhattan appears once the first over is bowled.');
  const overs = [
    { over: 0, runs: 8, wickets: 0 },
    { over: 1, runs: 18, wickets: 1 },
    { over: 2, runs: 4, wickets: 1 },
  ];
  assert.equal(manhattanSummary(overs),
    'Best over 18 (over 2) · average 10.0 a over · 2 wickets marked above the bars · 30 runs from 3 overs started.');
  // Singular forms stay grammatical.
  assert.equal(manhattanSummary([{ over: 0, runs: 6, wickets: 1 }]),
    'Best over 6 (over 1) · average 6.0 a over · 1 wicket marked above the bars · 6 runs from 1 over started.');
});

test('v26 worm summary: same-stage comparison, level, behind, empty', () => {
  const { wormSummary } = loadHelpers();
  assert.equal(wormSummary([]),
    'Worm appears once the first over is bowled.');
  const inn1 = { innings: 1, points: [
    { over: 0, cum: 10, wickets: 0 }, { over: 1, cum: 25, wickets: 1 },
    { over: 2, cum: 40, wickets: 0 }] };
  // Chase ahead of innings 1 at the same over.
  assert.equal(wormSummary([inn1, { innings: 2, points: [
    { over: 0, cum: 12, wickets: 0 }, { over: 1, cum: 30, wickets: 0 }] }]),
    'Innings 2: 30 after over 2. 5 ahead of innings 1 at the same stage (25).');
  // Level and behind read honestly, never as a forecast.
  assert.match(wormSummary([inn1, { innings: 2, points: [{ over: 1, cum: 25, wickets: 0 }] }]),
    /Level with innings 1 at the same stage \(25\)\./);
  assert.match(wormSummary([inn1, { innings: 2, points: [{ over: 1, cum: 20, wickets: 0 }] }]),
    /5 behind innings 1 at the same stage \(25\)\./);
  // A Test fourth innings compares against the third, not the first.
  const inn3 = { innings: 3, points: [{ over: 0, cum: 5, wickets: 0 }] };
  assert.match(wormSummary([inn1, inn3,
    { innings: 4, points: [{ over: 0, cum: 9, wickets: 0 }] }]),
    /^Innings 4: 9 after over 1\. 4 ahead of innings 3/);
});

test('v26 wagon summary: boundaries and share, extras not boundaries', () => {
  const { wagonSummary, WORM_COLOURS } = loadHelpers();
  assert.equal(wagonSummary([]),
    'Wagon wheel fills in as shots are played.');
  const balls = [
    { runs: 4 }, { runs: 6 }, { runs: 1 }, { runs: 1, extra: 'wide' },
    { runs: 4 }, { runs: 0, wicket: true },
  ];
  // 2 fours + 1 six = 14 of 16 runs = 88% (rounded).
  assert.equal(wagonSummary(balls),
    '2 fours and 1 six · 14 of 16 runs (88%) in boundaries this innings.');
  assert.equal(WORM_COLOURS.length, 4); // one colour per Test innings
});

test('v26 shell: summaries in Analyst, not live regions, ground intact', () => {
  const html = pub('index.html'), js = pub('app.js'), css = pub('style.css');
  for (const id of ['wagon-summary', 'manhattan-summary', 'worm-summary', 'worm-legend']) {
    assert.match(html, new RegExp(`id="${id}"`), `shell missing #${id}`);
    assert.doesNotMatch(html, new RegExp(`id="${id}"[^>]*aria-live`)); // updates every ball
  }
  const at = (s) => html.indexOf(s);
  assert.ok(at('id="ground-sim-svg"') < at('id="panel-live"')); // ground stays prominent in hero
  assert.ok(at('id="panel-analyst"') < at('id="manhattan-summary"')); // Analyst only
  assert.ok(at('id="manhattan-summary"') < at('id="panel-predictions"'));
  assert.match(html, /red dot above a bar is a wicket; the dashed line is the average over/);
  assert.match(js, /v26 Analyst chart clarity/);
  assert.match(js, /avg \$\{avg\.toFixed\(1\)\}/); // average-over reference line
  assert.match(js, /labelStep = overs\.length > 40 \? 10 : overs\.length > 20 \? 5 : 1/);
  assert.match(js, /new Set\(ballHistory\.map\(\(b\) => b\.innings\)\)/); // every innings, incl. Test 3-4
  assert.doesNotMatch(js, /\[1, 2\]\.map\(\(inn\)/); // old two-innings worm is gone
  assert.match(css, /v26 — Analyst chart clarity/);
  assert.match(css, /\.chart-summary\{[^}]*font-variant-numeric:tabular-nums/);
});

test('v26 version + sw bump, contract exact, shell carries new ids', async () => {
  assert.match(require('../package.json').version, /^2[678]\.0\.0$/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(26|27|28)/);
  assert.match(pub('sw.js'), /krikbuzz-data-v(26|27|28)/);
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  assert.match(readme, /v26 Analyst chart clarity/);
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null, heartbeatMs: 0 });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    const shell = await (await fetch(base + '/')).text();
    for (const id of ['wagon-summary', 'manhattan-summary', 'worm-summary', 'ground-sim-svg', 'crease-context']) {
      assert.match(shell, new RegExp(`id="${id}"`), `shell missing #${id}`);
    }
  } finally { ctx.stop(); ctx.server.close(); }
});
