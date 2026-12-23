'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const analytics = require('../src/analytics');
const { createApp } = require('../src/app');
function ball(seq, over, runs, extra = {}) {
  return { matchId: 'demo', seq, epoch: 1, innings: 1, over, ballInOver: (seq % 6) + 1,
    battingTeam: 'Chennai Kings', bowlingTeam: 'Mumbai Stars', batter: 'A. Opener', bowler: 'B. Pacer',
    runs, extra: null, wicket: false, legal: true, ...extra };
}
test('v8 phases split powerplay/middle/death grounded', () => {
  const balls = [ball(1, 0, 4), ball(2, 0, 6), ball(3, 7, 1), ball(4, 16, 6), ball(5, 16, 0, { wicket: true })];
  const ph = analytics.phases(balls);
  assert.equal(ph[0].runs, 10); assert.equal(ph[1].runs, 1);
  assert.equal(ph[2].runs, 6); assert.equal(ph[2].wickets, 1);
});
test('v8 impact rankings reward runs, boundaries, wickets', () => {
  const balls = [ball(1, 0, 6), ball(2, 0, 4), ball(3, 0, 0, { wicket: true, batter: 'C. Bat' })];
  const im = analytics.impactRankings(balls);
  assert.ok(im.length >= 2);
  assert.ok(im[0].impact >= im[1].impact);
  assert.ok(im.some((p) => p.wickets === 1));
});
test('v8 projection + fall of wickets', () => {
  const balls = [ball(1, 0, 4), ball(2, 0, 0, { wicket: true }), ball(3, 0, 6)];
  const pr = analytics.projection(balls);
  assert.equal(pr.current.runs, 10);
  assert.ok(pr.projected >= 10 && pr.range.high >= pr.range.low);
  assert.equal(pr.fallOfWickets.length, 1);
  assert.equal(pr.fallOfWickets[0].score, 4);
});
test('v8 insights endpoint carries phases/impact/projection, contract intact', async () => {
  const ctx = createApp({ dataFile: null, cricketApiKey: '' });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    ctx.simulateBall('demo'); ctx.simulateBall('demo');
    const d = await (await fetch(base + '/api/matches/demo/insights')).json();
    assert.equal(d.phases.length, 3);
    assert.ok(Array.isArray(d.impact));
    assert.ok(d.projection && Array.isArray(d.projection.fallOfWickets));
  } finally { ctx.stop(); ctx.server.close(); }
});
