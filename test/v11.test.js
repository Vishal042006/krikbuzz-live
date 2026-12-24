'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/app');
const cricket = require('../src/cricket');
const analytics = require('../src/analytics');
const { normalizeMatch } = require('../src/liveData');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v11 simulator covers T20, ODI and Test with format rules', () => {
  assert.deepEqual([...new Set(cricket.MATCHES.map((m) => m.format))].sort(), ['ODI', 'T20', 'TEST']);
  assert.equal(cricket.MATCHES[0].id, 'demo'); // contract default unchanged
  assert.equal(cricket.formatOf({ format: 'ODI' }).maxOvers, 50);
  assert.equal(cricket.formatOf({ format: 'TEST' }).innings, 4);
  for (const m of cricket.MATCHES) assert.equal(cricket.TEAMS[m.teamA].length, 11, m.teamA);
});

test('v11 real match formats normalize to T20/ODI/TEST with innings detail', () => {
  for (const [raw, want] of [['t20', 'T20'], ['odi', 'ODI'], ['test', 'TEST']]) {
    const m = normalizeMatch({ id: 'x1', name: 'A vs B', matchType: raw, teams: ['A', 'B'],
      matchStarted: true, score: [{ inning: 'A Inning 1', r: 120, w: 3, o: 20 }] });
    assert.equal(m.format, want);
    assert.deepEqual(m.innings, [{ inning: 'A Inning 1', runs: 120, wickets: 3, overs: '20' }]);
  }
});

test('v11 analytics phases are format-aware', () => {
  assert.match(analytics.phases([], { format: 'ODI' })[2].label, /41–50/);
  assert.match(analytics.phases([], { format: 'TEST' })[0].label, /Session 1/);
  assert.match(analytics.phases([])[0].label, /Powerplay \(1–6\)/);
});

test('v11 match browser UI: search, format/source filters, full views', () => {
  const html = pub('index.html');
  for (const id of ['match-browser', 'match-search', 'matches-status', 'real-detail', 'real-back', 'match-view']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  for (const f of ['all', 'T20', 'ODI', 'TEST', 'live-api', 'simulator']) {
    assert.match(html, new RegExp(`data-filter="${f}"`), f);
  }
  const js = pub('app.js');
  assert.match(js, /function openMatch/);
  assert.match(js, /function switchSimulator/);
  assert.match(js, /function openRealMatch/);
  assert.doesNotMatch(js, /\/api\/matches\/demo\//); // every endpoint follows selection
});

test('v11 any match opens: detail endpoint for simulator + real, switchable play', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ status: 'success',
    info: { hitsToday: 1 },
    data: [{ id: 'r1', name: 'India vs England, 2nd Test', matchType: 'test',
      teams: ['India', 'England'], venue: 'Eden Gardens', matchStarted: true,
      status: 'India trail by 40', score: [{ inning: 'England Inning 1', r: 300, w: 8, o: 90 }] }] }) });
  const ctx = createApp({ dataFile: null, cricketApiKey: 'test-key', fetchImpl });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    const all = await (await fetch(base + '/api/matches')).json();
    assert.ok(all.matches.some((m) => m.id === 'live-r1' && m.format === 'TEST'));
    const real = await (await fetch(base + '/api/matches/live-r1')).json();
    assert.equal(real.match.innings[0].runs, 300);
    const odi = await (await fetch(base + '/api/matches/sim-odi-ind-aus')).json();
    assert.equal(odi.match.format, 'ODI');
    assert.equal((await fetch(base + '/api/matches/nope')).status, 404);
    // ODI/Test simulator balls carry their own teams; poll follows fixture.
    const ball = ctx.simulateBall('sim-test-eng-nz');
    assert.equal(ball.battingTeam, 'England');
    const poll = await (await fetch(base + '/api/matches/sim-odi-ind-aus/poll')).json();
    assert.deepEqual(poll.poll.teams, ['India', 'Australia']);
    const ins = await (await fetch(base + '/api/matches/sim-odi-ind-aus/insights')).json();
    assert.equal(ins.insights.maxOvers, 50);
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
  } finally { ctx.stop(); ctx.server.close(); }
});

test('v11.1 Cricbuzz/ESPN navigation: ticker, status tabs, series grouping', () => {
  const html = pub('index.html');
  for (const id of ['match-ticker']) assert.match(html, new RegExp(`id="${id}"`), id);
  for (const st of ['all', 'live', 'today', 'upcoming', 'completed']) {
    assert.match(html, new RegExp(`data-status="${st}"`), st);
  }
  const js = pub('app.js');
  assert.match(js, /function renderTicker/);
  assert.match(js, /function teamRows/);
  assert.match(js, /series-head/);
  const m = normalizeMatch({ id: 's1', name: 'India vs Sri Lanka, 3rd ODI, Sri Lanka tour of India 2026',
    matchType: 'odi', teams: ['India', 'Sri Lanka'], matchStarted: true, score: [] });
  assert.equal(m.series, 'Sri Lanka tour of India 2026');
  assert.equal(m.descriptor, '3rd ODI');
  assert.equal(m.shortA, 'IND');
});
