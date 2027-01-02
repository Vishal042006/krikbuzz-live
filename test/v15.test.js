'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const gamify = require('../src/gamify');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v15 gamify: XP, level, streaks, badges derived from scored predictions', () => {
  const scored = [10, 10, 3, 10, 10, 10].map((points) => ({ points }));
  const row = gamify.enrich(
    { userId: 'u1', name: 'Fan', points: 53, correct: 5, predictions: 6 }, scored);
  assert.equal(row.xp, 53 * 10 + 5 * 5);
  assert.equal(row.level, 6);
  assert.equal(row.streak, 3);
  assert.equal(row.bestStreak, 3);
  const ids = row.badges.map((b) => b.id);
  for (const id of ['first-exact', 'on-fire', 'hat-trick', 'sharp-eye', 'level-5'])
    assert.ok(ids.includes(id), id);
  assert.ok(!ids.includes('century'));
  assert.equal(row.nextBadge.id, 'century');
  const reset = gamify.enrich(
    { userId: 'u2', name: 'New', points: 0, correct: 0, predictions: 1 }, [{ points: 0 }]);
  assert.equal(reset.streak, 0);
  assert.equal(reset.level, 1);
  assert.deepEqual(reset.badges, []);
});

test('v15 UI: game card, reward toast, animated leaderboard, ball animations', () => {
  const html = pub('index.html');
  for (const id of ['game-card', 'level-ring', 'xp-fill', 'streak-pill', 'badge-shelf', 'reward-toast'])
    assert.match(html, new RegExp(`id="${id}"`), id);
  const js = pub('app.js');
  for (const fn of ['renderGameCard', 'rewardToast', 'onPredictionResult', 'confettiBurst'])
    assert.match(js, new RegExp(`function ${fn}`), fn);
  assert.match(js, /prediction-result/);
  assert.match(js, /confettiBurst\('win'\)/);
  assert.match(js, /lb-up/);
  assert.match(js, /ball-new/);
  const css = pub('style.css');
  for (const sel of ['.game-card', '.level-ring', '.streak-pill', '.earned-badge',
    '.reward-toast.show', '.lb-row', '@keyframes lbUp', '@keyframes ptsGain',
    '@keyframes ballNew', '@keyframes streakPulse', '.bucket-locked'])
    assert.ok(css.includes(sel), sel);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
});
