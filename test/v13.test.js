'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/app');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

const liveData = {
  refresh: async () => ({ configured: true, status: 'ok', message: 'ok', lastUpdated: null, stale: false,
    matches: [{ id: 'live-r9', source: 'live-api', title: 'India vs England, 2nd ODI, Tour', series: 'Tour',
      descriptor: '2nd ODI', shortA: 'IND', shortB: 'ENG', teamA: 'India', teamB: 'England',
      format: 'ODI', venue: 'Eden Gardens', date: '', status: 'live', statusText: 'India batting',
      innings: [{ inning: 'India Inning 1', runs: 210, wickets: 4, overs: '38' }], score: 'India: 210/4' }] }),
  start: () => null, stop: () => {},
};

test('v13 every real match has a labelled simulated companion with ball-by-ball', async () => {
  const ctx = createApp({ dataFile: null, cricketApiKey: '', liveData });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    const all = await (await fetch(base + '/api/matches')).json();
    const real = all.matches.find((m) => m.id === 'live-r9');
    assert.equal(real.hasSimulator, true);
    assert.equal(real.simulatorId, 'simcomp-live-r9');

    const sim = await (await fetch(base + '/api/matches/live-r9/simulator')).json();
    assert.equal(sim.match.id, 'simcomp-live-r9');
    assert.equal(sim.match.source, 'simulator-companion');
    assert.equal(sim.match.teamA, 'India');
    assert.equal(sim.match.format, 'ODI');
    assert.match(sim.match.statusText, /not the real score/);
    assert.ok(sim.match.scoreboard.lastSeq >= 1, 'seeded with a first ball');

    // companion supports the full contract surface
    const balls = await (await fetch(base + '/api/matches/simcomp-live-r9/balls?since=0')).json();
    assert.ok(balls.balls.length >= 1);
    assert.equal(balls.balls[0].matchId, 'simcomp-live-r9');
    const ins = await (await fetch(base + '/api/matches/simcomp-live-r9/insights')).json();
    assert.equal(ins.insights.maxOvers, 50);
    const poll = await (await fetch(base + '/api/matches/simcomp-live-r9/poll')).json();
    assert.deepEqual(poll.poll.teams, ['India', 'England']);
    // idempotent: reopening reuses the same companion
    const again = await (await fetch(base + '/api/matches/live-r9/simulator')).json();
    assert.equal(again.match.id, 'simcomp-live-r9');
    assert.equal((await fetch(base + '/api/matches/nope/simulator')).status, 404);
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
  } finally { ctx.stop(); ctx.server.close(); }
});

test('v13 essentials-first: Analyst + Commentator modes hold the detail', () => {
  const html = pub('index.html');
  for (const id of ['tab-analyst', 'panel-analyst', 'tab-commentary', 'panel-commentary', 'detailed-stats'])
    assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /Analyst mode/);
  assert.match(html, /Commentator mode/);
  assert.match(html, /The essentials/);
  // deep charts are in Analyst, not Live
  const live = html.slice(html.indexOf('id="panel-live"'), html.indexOf('id="panel-commentary"'));
  assert.doesNotMatch(live, /id="wagon"|id="manhattan"|id="momentum"|id="phases"/);
  assert.match(live, /id="players"/);
  const analyst = html.slice(html.indexOf('id="panel-analyst"'), html.indexOf('id="panel-predictions"'));
  for (const id of ['wagon', 'manhattan', 'worm', 'matchup', 'phases', 'impact', 'timeline', 'momentum', 'wp-spark'])
    assert.match(analyst, new RegExp(`id="${id}"`), id);
  const comm = html.slice(html.indexOf('id="panel-commentary"'), html.indexOf('id="panel-analyst"'));
  for (const id of ['feed', 'key-moments', 'cricket-field']) assert.match(comm, new RegExp(`id="${id}"`), id);
  const js = pub('app.js');
  assert.match(js, /openSimulatorForReal/);
  assert.match(js, /Open real scorecard/);
  assert.match(js, /cards\.slice\(0, 3\)/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
});
