'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v24 THIS OVER strip under Last 10, extras included, bowler + runs', () => {
  const html = pub('index.html'), js = pub('app.js');
  assert.match(html, /id="this-over" class="this-over" role="list" aria-label="This over"/);
  assert.match(html, /THIS OVER<\/span><span class="this-over-empty">New over — first ball coming</);
  // Hero order: equation, progress, Last 10, THIS OVER, ground simulator.
  const at = (s) => html.indexOf(s);
  assert.ok(at('id="equation"') < at('id="innings-progress"'));
  assert.ok(at('id="innings-progress"') < at('id="last10"'));
  assert.ok(at('id="last10"') < at('id="this-over"'));
  assert.ok(at('id="this-over"') < at('id="ground-sim-svg"')); // ground stays prominent
  assert.match(js, /v24 client: broadcast scorebug readability/);
  assert.match(js, /const isLegalBall = \(b\) => b\.legal !== false && !b\.extra;/);
  assert.match(js, /overBalls\.map\(\(b, i\) => ballChip\(b, i === overBalls\.length - 1\)\)/);
  assert.match(js, /overRuns\} run/);
  assert.match(js, /find\(\(b\) => b\.bowler\)\?\.bowler/);
  assert.match(js, /if \(overLegal >= 6 && !inningsDone\) \{ strip\.innerHTML = empty; return; \}/);
  // Updated on the ball and on insights, not only on page load.
  assert.match(js, /renderScorebug\(\); \/\/ v24: update this-over\/progress on the ball/);
  assert.match(js, /renderScorebug\(ins\); \/\/ v24: this-over strip \+ innings progress/);
});

test('v24 innings progress: format caps, balls left, progressbar aria', () => {
  const html = pub('index.html'), js = pub('app.js'), css = pub('style.css');
  assert.match(html, /id="innings-progress-bar" class="innings-progress-bar" role="progressbar"/);
  assert.match(html, /aria-valuemin="0" aria-valuemax="120" aria-valuenow="0"/);
  assert.match(html, /id="innings-progress-text"[^>]*>Over 1 of 20 · 120 balls left in innings</);
  assert.match(html, /id="innings-progress-fill"/);
  assert.match(js, /FORMAT_MAX_OVERS = \{ T20: 20, ODI: 50, TEST: 90 \}/);
  assert.match(js, /left in innings/);
  assert.match(js, /-over innings cap/); // Test: cap labelled, no balls-left
  assert.match(js, /setAttribute\('aria-valuenow', String\(cappedLegal\)\)/);
  assert.match(js, /setAttribute\('aria-valuetext', label\)/);
  assert.match(css, /v24 — broadcast scorebug readability/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\s*#innings-progress-fill\{transition:none!important\}/);
  assert.match(css, /\.this-over-meta\{flex-basis:100%;margin-left:0;text-align:left\}/);
});

test('v24 dot/boundary % Analyst-only, Viewer essentials stay 3 cards', () => {
  const js = pub('app.js');
  assert.match(js, /\['Dot-ball %', p\.dotPct/);
  assert.match(js, /\['Boundary %', p\.boundaryPct/);
  assert.match(js, /legal\.filter\(\(b\) => b\.runs === 0\)/);
  assert.match(js, /legal\.filter\(\(b\) => b\.runs === 4 \|\| b\.runs === 6\)/);
  assert.match(js, /dotPct: '—', boundaryPct: '—'/); // honest empty state
  assert.match(js, /\$\('stat-grid'\)\.innerHTML = cards\.slice\(0, 3\)/);
  assert.match(js, /det\.innerHTML = cards\.slice\(3\)/);
});

test('v24 version + sw bump, contract exact, shell carries new ids', async () => {
  assert.match(require('../package.json').version, /^2[45678]\.0\.0$/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(24|25|26|27|28)/);
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  assert.match(readme, /v24 broadcast scorebug readability/);
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null, heartbeatMs: 0 });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    const shell = await (await fetch(base + '/')).text();
    for (const id of ['this-over', 'innings-progress', 'innings-progress-bar',
      'innings-progress-fill', 'innings-progress-text', 'ground-sim-svg', 'detailed-stats']) {
      assert.match(shell, new RegExp(`id="${id}"`), `shell missing #${id}`);
    }
  } finally { ctx.stop(); ctx.server.close(); }
});
