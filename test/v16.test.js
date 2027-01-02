'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v16 pixel characters: sprites for batter/bowler/fan/mic/analyst', () => {
  const html = pub('index.html');
  for (const id of ['px-batter','px-bowler','px-fan','px-mic','px-analyst','px-ball','px-trophy'])
    assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /id="pixel-stage"/);
  assert.match(html, /id="stage-caption"/);
  assert.match(pub('app.js'), /id="stage-batter"/); // v22: batter lives on the animated ground
});

test('v16 proper modes: Viewer premium, Commentator brief, Analyst brief', () => {
  const html = pub('index.html');
  assert.match(html, /Viewer<small>Watch live<\/small>/);
  assert.match(html, /Commentator<small>Ball by ball<\/small>/);
  assert.match(html, /Analyst<small>Deep data<\/small>/);
  assert.match(html, /Viewer mode · The essentials/);
  assert.match(html, /id="comm-details"/);
  assert.match(html, /id="analyst-brief"/);
  const js = pub('app.js');
  assert.match(js, /function renderModeBriefs/);
  assert.match(js, /Last wicket/);
  assert.match(js, /Recent overs/);
  assert.match(js, /Win probability/);
  assert.match(js, /function animateStage/);
});

test('v16 pixelised clean UI: stepped corners, steps animation, reduced motion', () => {
  const css = pub('style.css');
  assert.match(css, /v16 — pixel game theme/);
  assert.match(css, /shape-rendering:crispEdges/);
  assert.match(css, /steps\(2\)/);
  assert.match(css, /@keyframes pxBowl/);
  assert.match(css, /@keyframes pxSwing/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
});
