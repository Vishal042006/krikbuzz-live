'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v22 ground simulator prominent in hero, default viewer, not under More', () => {
  const html = pub('index.html');
  assert.match(html, /id="pixel-stage" class="pixel-stage ground-sim"/);
  assert.match(html, /id="ground-sim-svg" viewBox="0 0 400 400"/);
  assert.match(html, /Live ground/);
  assert.match(html, /id="ground-outcome"/);
  assert.match(html, /id="ground-replay"/);
  assert.match(html, /id="ground-field-btn"/);
  // inside the hero, before login card / tabs / More sheet
  assert.ok(html.indexOf('id="pixel-stage"') < html.indexOf('id="auth-card"'));
  assert.ok(html.indexOf('id="pixel-stage"') < html.indexOf('id="more-sheet"'));
  assert.doesNotMatch(html.match(/<div id="pixel-stage"[^>]*>/)[0], /hidden/);
});

test('v22 every ball animated: delivery, shot trail to named zone, wicket, replay', () => {
  const js = pub('app.js');
  assert.match(js, /v22 live ground simulator/);
  assert.match(js, /function renderGroundSim\(ball, progress\)/);
  assert.match(js, /groundShotPoint\(ball\)/);
  assert.match(js, /ball\.shot/); // same named-zone geometry as field/wagon
  assert.match(js, /requestAnimationFrame\(step\)/);
  assert.match(js, /DELIVERY = 480, SHOT = 720/);
  assert.match(js, /field-stumps.*fallen/);
  assert.match(js, /ground-replay.*animateStage\(lastGroundBall\)/s);
  assert.match(js, /reducedMotion \|\| dataSaver/); // static final frame
  assert.match(js, /renderGroundSim\(lastGroundBall, 1\); \/\/ v22: hero ground always live/);
  assert.match(js, /renderGroundSim\(null, 1\); \/\/ v22: ground is painted before the first ball/);
});

test('v22 phone-first ground CSS + sw bump', () => {
  const css = pub('style.css');
  assert.match(css, /v22 — live ground simulator/);
  assert.match(css, /#ground-sim-svg\{display:block;width:100%/);
  assert.match(css, /\.ground-actions button\{flex:1;min-height:48px/);
  assert.match(css, /@media\(max-width:560px\)\{[^}]*\.ground-sim\{margin-left:-4px/s);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(22|23|24|25|26|27|28)/);
});

test('v22 contract exact: health + shell carries the ground', async () => {
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    const html = await (await fetch(base + '/')).text();
    assert.match(html, /ground-sim-svg/);
    assert.match(html, /Live ground/);
  } finally { ctx.stop(); ctx.server.close(); }
});
