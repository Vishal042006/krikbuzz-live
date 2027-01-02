'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v21 one insights fetch per ball, coalesced while in flight', () => {
  const js = pub('app.js');
  // exactly one call site for the insights endpoint (was two per ball)
  assert.equal(js.split('/insights`').length - 1, 1);
  assert.doesNotMatch(js, /origRefreshInsights/);
  assert.match(js, /insightsInFlight/);
  assert.match(js, /insightsPending = true/);
  // the single response feeds score insights + v7 + v8
  assert.match(js, /lastInsightsData = data;/);
  assert.match(js, /renderV7\(data\);/);
  assert.match(js, /renderV8\(data\)/);
});

test('v21 hidden-panel work skipped, caught up on tab open', () => {
  const js = pub('app.js');
  assert.match(js, /function panelVisible\(id\)/);
  assert.match(js, /vizDirty = true/);
  assert.match(js, /insightsDirty = true/);
  assert.match(js, /leaderboardDirty = true; return;/);
  // analyst charts only render when the analyst panel is visible
  assert.match(js, /if \(panelVisible\('panel-analyst'\)\) \{\s+renderWagon\(\); renderManhattan\(\); renderWorm\(\); renderTimeline\(\);/);
  // tab paints first (INP), then catch-up renders run
  assert.match(js, /yieldToMain\(\)\.then\(\(\) => \{/);
  assert.match(js, /scheduler\?\.yield/);
  assert.match(js, /panelId === 'panel-predictions' && leaderboardDirty/);
  // field keeps its data but skips DOM while commentary is hidden
  assert.match(js, /if \(!panelVisible\('panel-commentary'\)\) return; \/\/ v21: drawn on open/);
  // celebrations still force a leaderboard refresh off-panel
  assert.match(js, /refreshLeaderboard\(true\); \/\/ badge\/XP celebration/);
});

test('v21 replay bursts coalesce, polling pauses hidden, data-saver light', () => {
  const js = pub('app.js');
  assert.match(js, /function scheduleViz\(\)/);
  assert.match(js, /if \(vizScheduled\) return;/);
  assert.match(js, /navigator\.connection && navigator\.connection\.saveData/);
  assert.match(js, /if \(reducedMotion \|\| dataSaver\) return;/); // confetti
  assert.match(js, /setInterval\(\(\) => \{ if \(!document\.hidden\) refreshMatches\(\); \}, dataSaver \? 60000 : 30000\)/);
  assert.match(js, /setInterval\(\(\) => \{ if \(!document\.hidden\) refreshPoll\(\); \}, dataSaver \? 30000 : 15000\)/);
  // search renders once per pause, not per keystroke
  assert.match(js, /searchTimer = setTimeout\(\(\) => renderBrowser\(\), 120\)/);
  assert.match(pub('style.css'), /v21 — performance/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
});

test('v21 contract exact: health + shell still served', async () => {
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    const health = await (await fetch(base + '/api/health')).json();
    assert.deepEqual(health, { status: 'ok' });
    const js = await (await fetch(base + '/app.js')).text();
    assert.match(js, /v21 performance/);
    const matches = await (await fetch(base + '/api/matches')).json();
    assert.ok(Array.isArray(matches.matches) && matches.matches.length >= 4);
  } finally { ctx.stop(); ctx.server.close(); }
});
