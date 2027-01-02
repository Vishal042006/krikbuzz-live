'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/app');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v10 clean hierarchy: section labels group the Live panel', () => {
  const html = pub('index.html');
  assert.match(html, /section-label">Match insights/);
  assert.match(html, /section-label">Players &amp; overs/);
  assert.match(html, /section-label">AI summary &amp; fan zone/);
  assert.match(html, /Live cricket, ball by ball/);
});

test('v10 keeps every feature surface (no feature removed in cleanup)', () => {
  const html = pub('index.html');
  const ids = ['scoreboard','equation','last10','wp-fill','wp-spark','cricket-field','stat-grid',
    'wagon','manhattan','worm','key-moments','matchup','pressure-fill','poll-fill',
    'phases','projection','impact','fow','players','timeline','momentum','summary',
    'auth-form','feed','leaderboard','chat','ask-form','voice-btn','match-browser',
    'match-search','share-btn','notify-btn','theme-btn','bottom-nav','mini-bar'];
  for (const id of ids) assert.match(html, new RegExp(`id="${id}"`), id);
  for (const tab of ['live','commentary','predictions','chat','ask']) {
    assert.match(html, new RegExp(`id="tab-${tab}"`), tab);
    assert.match(html, new RegExp(`id="panel-${tab}"`), tab);
  }
});

test('v10 calm design system: flat surfaces, reduced motion, current cache', () => {
  const css = pub('style.css');
  assert.match(css, /--surface:/);
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(css, /mix-blend-mode/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
});

test('v10 contract intact: health exact, shell served', async () => {
  const ctx = createApp({ dataFile: null, cricketApiKey: '' });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    const html = await (await fetch(base + '/')).text();
    assert.match(html, /Match insights/);
  } finally { ctx.stop(); ctx.server.close(); }
});
