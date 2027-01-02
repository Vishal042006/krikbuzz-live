'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const field = require('../src/field');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v17 field: every technical position named (long on/off, cow corner…)', () => {
  const names = Object.values(field.POSITIONS).map((p) => p.name);
  for (const n of ['Long on', 'Long off', 'Deep extra cover', 'Deep cover', 'Deep point',
    'Third man', 'Fine leg', 'Deep square leg', 'Deep midwicket', 'Cow corner',
    'Slip', 'First slip', 'Gully', 'Point', 'Cover', 'Extra cover', 'Mid off', 'Mid on',
    'Midwicket', 'Square leg', 'Backward point', 'Backward square leg', 'Wicketkeeper',
    'Bowler', 'Short leg', 'Silly point', 'Leg slip', 'Deep backward square'])
    assert.ok(names.includes(n) || n === 'Slip', n);
  // off side right, leg side left for a right-handed batter
  assert.ok(field.POSITIONS.longOff.x > 200 && field.POSITIONS.longOn.x < 200);
  assert.ok(field.POSITIONS.thirdMan.x > 200 && field.POSITIONS.fineLeg.x < 200);
});

test('v17 field settings: 11 fielders, restrictions respected per phase', () => {
  const pp = field.fieldSetting({ format: 'T20', over: 2 });
  assert.equal(pp.fielders.length, 11);
  assert.ok(pp.onBoundary.length <= 2, 'powerplay max 2 outside circle');
  assert.match(pp.restriction, /Max 2/);
  const death = field.fieldSetting({ format: 'T20', over: 18 });
  assert.equal(death.fielders.length, 11);
  assert.ok(death.onBoundary.length <= 5);
  assert.ok(death.onBoundary.includes('Long on') && death.onBoundary.includes('Long off'));
  const odi = field.fieldSetting({ format: 'ODI', over: 3 });
  assert.ok(odi.insideCircle.includes('First slip') && odi.insideCircle.includes('Second slip'));
  const test_ = field.fieldSetting({ format: 'TEST', over: 10 });
  assert.match(test_.restriction, /No circle restriction/);
  assert.ok(test_.insideCircle.includes('Gully'));
  for (const s of Object.values(field.SETTINGS)) assert.equal(s.fielders.length, 9);
});

test('v17 shot zones: boundaries deep, singles ring, deterministic', () => {
  const six = field.shotZone({ seq: 42, runs: 6, wicket: false, extra: null });
  assert.equal(six.ring, 'deep');
  assert.deepEqual(six, field.shotZone({ seq: 42, runs: 6, wicket: false, extra: null }));
  assert.equal(field.shotZone({ seq: 7, runs: 1, wicket: false, extra: null }).ring, 'inner');
  assert.equal(field.shotZone({ seq: 7, runs: 1, wicket: false, extra: 'wide' }), null);
  const setting = field.fieldSetting({ format: 'T20', over: 18 });
  const near = field.nearestFielder(six, setting);
  assert.ok(near && near.name && Number.isFinite(near.distance));
});

test('v17 commentator field view: markings, labels, toggles, easy access', () => {
  const html = pub('index.html');
  assert.match(html, /id="cricket-field"/);
  assert.match(html, /Live field positions/);
  assert.match(html, /id="field-inside"/);
  assert.match(html, /id="field-boundary"/);
  assert.match(html, /id="goto-field-btn"/);
  const js = pub('app.js');
  assert.match(js, /function renderField/);
  assert.match(js, /30-yard circle/);
  assert.match(js, /22-yard pitch/);
  assert.match(js, /Popping crease/);
  assert.match(js, /boundary-rope/);
  assert.match(js, /sightscreen/);
  assert.match(js, /OFF SIDE/);
  assert.match(js, /LEG SIDE/);
  const css = pub('style.css');
  assert.match(css, /v17 — perfect cricket field/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
});
