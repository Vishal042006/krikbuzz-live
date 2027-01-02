'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

// Pull the pure v25 helpers out of the browser bundle and unit-test them
// for real, instead of only pattern-matching their source.
function loadHelpers() {
  const js = pub('app.js');
  const start = js.indexOf('function milestoneNote');
  const end = js.indexOf('function renderPlayers');
  assert.ok(start > 0 && end > start, 'v25 helpers present');
  const src = "const isLegalBall = (b) => b.legal !== false && !b.extra;\n"
    + js.slice(start, end)
    + '\nreturn { milestoneNote, creaseContext };';
  return new Function(src)();
}

test('v25 milestone proximity: fifty, hundred, already there', () => {
  const { milestoneNote } = loadHelpers();
  assert.equal(milestoneNote(0), '50 away from a fifty');
  assert.equal(milestoneNote(49), '1 away from a fifty');
  assert.equal(milestoneNote(50), 'Fifty up · 50 away from a hundred');
  assert.equal(milestoneNote(99), 'Fifty up · 1 away from a hundred');
  assert.equal(milestoneNote(100), 'Hundred up');
  assert.equal(milestoneNote(137), 'Hundred up');
});

test('v25 crease context: partnership since last wicket, extras, FoW', () => {
  const { creaseContext } = loadHelpers();
  const ball = (runs, extra = {}) => ({ runs, over: 0, ballInOver: 1, batter: 'A. opener', ...extra });
  const balls = [
    ball(4, { ballInOver: 1 }), ball(1, { ballInOver: 2 }),
    ball(0, { ballInOver: 3, wicket: true, scoreAfter: { wickets: 1, runs: 5 } }),
    ball(1, { ballInOver: 4, extra: 'wide', legal: false }),
    ball(6, { ballInOver: 4 }), ball(2, { ballInOver: 5 }),
  ];
  const ctx = creaseContext(balls);
  assert.deepEqual(ctx.fow, ['1-5 (A. opener, 0.3 ov)']);
  // Stand counts the wide's run but not as a legal ball: 1+6+2 off 2.
  assert.deepEqual(ctx.stand, { runs: 9, balls: 2 });
  assert.equal(ctx.standRate, '27.00');
  assert.equal(ctx.standLabel, '');
  // No wickets yet: empty FoW, whole innings is the stand.
  const fresh = creaseContext([ball(4), ball(4)]);
  assert.deepEqual(fresh.fow, []);
  assert.deepEqual(fresh.stand, { runs: 8, balls: 2 });
  // Fifty stand is labelled; a just-fallen wicket resets the stand.
  const fifty = creaseContext([ball(30), ball(25)]);
  assert.equal(fifty.standLabel, ' · fifty stand');
  const reset = creaseContext([ball(40),
    ball(0, { wicket: true, scoreAfter: { wickets: 1, runs: 40 } })]);
  assert.deepEqual(reset.stand, { runs: 0, balls: 0 });
  assert.equal(reset.standRate, '—'); // honest dash, never NaN/0.00
});

test('v25 FoW stays exact when client history starts mid-innings', () => {
  const { creaseContext } = loadHelpers();
  const ctx = creaseContext([
    { runs: 2, over: 31, ballInOver: 2, batter: 'K. keeper' },
    { runs: 0, over: 31, ballInOver: 3, batter: 'K. keeper', wicket: true,
      scoreAfter: { wickets: 7, runs: 182 } },
  ]);
  assert.deepEqual(ctx.fow, ['7-182 (K. keeper, 31.3 ov)']);
});

test('v25 shell: crease context in Viewer, not a live region, ground intact', () => {
  const html = pub('index.html'), js = pub('app.js'), css = pub('style.css');
  assert.match(html, /id="crease-context" class="crease-context" role="group" aria-label="Partnership and fall of wickets"/);
  assert.doesNotMatch(html, /id="crease-context"[^>]*aria-live/); // updates every ball
  const at = (s) => html.indexOf(s);
  assert.ok(at('id="ground-sim-svg"') < at('id="panel-live"')); // ground stays prominent in hero
  assert.ok(at('id="players"') < at('id="crease-context"'));
  assert.ok(at('id="crease-context"') < at('id="panel-commentary"')); // Viewer essentials
  assert.match(js, /v25 at-the-crease glanceability/);
  assert.match(js, /Partnership \$\{stand\.runs\}/);
  assert.match(js, /Fall of wickets<\/span>/);
  assert.match(js, /No wickets yet this innings\./);
  assert.match(js, /Econ \$\{econ\}/);
  assert.match(js, /away from a five-for/);
  assert.match(js, /milestoneNote\(curBat\.runs\)/);
  assert.match(js, /milestoneNote\(topBat\.runs\)/);
  assert.match(css, /v25 — at-the-crease glanceability/);
  assert.match(css, /\.player \.name\{white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/);
  assert.match(css, /\.player \.fig\{font-variant-numeric:tabular-nums;min-height:1\.1em\}/);
  assert.match(css, /\.form-dots\{min-height:24px\}/);
  assert.match(css, /@media\(forced-colors:active\)\{\s*\.crease-context\{border:1px solid CanvasText\}/);
});

test('v25 version + sw bump, contract exact, shell carries new id', async () => {
  assert.match(require('../package.json').version, /^2[5678]\.0\.0$/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(25|26|27|28)/);
  assert.match(pub('sw.js'), /krikbuzz-data-v(25|26|27|28)/);
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  assert.match(readme, /v25 at-the-crease glanceability/);
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null, heartbeatMs: 0 });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    const shell = await (await fetch(base + '/')).text();
    for (const id of ['crease-context', 'players', 'ground-sim-svg', 'this-over']) {
      assert.match(shell, new RegExp(`id="${id}"`), `shell missing #${id}`);
    }
  } finally { ctx.stop(); ctx.server.close(); }
});
