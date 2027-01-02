'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v12 skeleton loading for matches + ticker, cleared on load/error', () => {
  const html = pub('index.html');
  assert.match(html, /skeleton-card/);
  assert.match(html, /ticker-skeleton/);
  assert.match(html, /id="match-browser"[^>]*aria-busy="true"/);
  const js = pub('app.js');
  assert.match(js, /setAttribute\('aria-busy', 'false'\)/);
  assert.match(js, /matchesLoaded/);
});

test('v12 animated match cards: stagger, hover lift, score flash, open affordance', () => {
  const js = pub('app.js');
  assert.match(js, /card-in/);
  assert.match(js, /score-flash/);
  assert.match(js, /prevCardScores/);
  assert.match(js, /mc-open/);
  assert.match(js, /--badge-hue/);
  const css = pub('style.css');
  for (const sel of ['@keyframes cardIn', '@keyframes scoreFlash', '.match-card:hover',
    '.match-card:focus-visible', '.skeleton-card', '.empty-state']) {
    assert.ok(css.includes(sel), sel);
  }
  assert.match(css, /animation-delay:calc\(var\(--i,0\)\*45ms\)/);
  assert.match(css, /prefers-reduced-motion:reduce/); // motion stays opt-out safe
});

test('v12 keeps navigation/features and bumps shell cache', () => {
  const js = pub('app.js');
  for (const fn of ['renderTicker', 'renderBrowser', 'openMatch', 'switchSimulator', 'openRealMatch']) {
    assert.match(js, new RegExp(`function ${fn}`), fn);
  }
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
});
