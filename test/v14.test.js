'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v14 premium UI: navy hero, glass chrome, reveal motion, a11y', () => {
  const css = pub('style.css');
  for (const sel of ['.skip-link', '.topbar{position:sticky', 'backdrop-filter:blur(14px)',
    '.hero{--ink:#f4f8fb', '#102a43', '.reveal.in-view', '@keyframes slideIn',
    'button:focus-visible', 'input:focus{border-color:var(--emerald);box-shadow:var(--focus)}',
    '.tabs [role=tab][aria-selected=true]{box-shadow:']) {
    assert.ok(css.includes(sel), sel);
  }
  // still no purple / AI-slop palette
  assert.doesNotMatch(css.slice(css.indexOf('v14 — premium')), /#7c3aed|#8b5cf6/i);
  assert.match(css, /prefers-reduced-motion:reduce/);
  const html = pub('index.html');
  assert.match(html, /class="skip-link" href="#main"/);
  assert.match(html, /<main id="main" tabindex="-1">/);
  const js = pub('app.js');
  assert.match(js, /syncThemeChrome/);
  assert.match(js, /theme-color/);
  assert.match(js, /IntersectionObserver/);
  assert.match(js, /in-view/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
  // contract surfaces untouched
  for (const id of ['scoreboard', 'match-browser', 'match-ticker', 'panel-live', 'panel-analyst'])
    assert.match(html, new RegExp(`id="${id}"`), id);
});
