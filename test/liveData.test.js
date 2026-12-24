'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { createLiveData, normalizeMatch, normalizeMatches } = require('../src/liveData');
const ai = require('../src/ai');
const { createApp } = require('../src/app');

const PAYLOAD = {
  status: 'success',
  info: { hitsToday: 3, hitsLimit: 100 },
  data: [
    { id: 'm2', name: 'India vs Australia, 2nd T20I', matchType: 't20', status: 'India need 42 runs',
      venue: 'Wankhede, Mumbai', date: '2026-12-23', dateTimeGMT: '2026-12-23T13:30:00',
      teams: ['India', 'Australia'], matchStarted: true, matchEnded: false,
      score: [{ r: 180, w: 6, o: 20, inning: 'Australia Inning 1' }, { r: 139, w: 3, o: 15.2, inning: 'India Inning 1' }] },
    { id: 'm1', name: 'England vs New Zealand', matchType: 'odi', status: 'Match not started',
      venue: 'Lord\'s', dateTimeGMT: '2026-12-24T10:00:00', teams: ['England', 'New Zealand'],
      matchStarted: false, matchEnded: false, score: [] },
  ],
};
const okFetch = async () => ({ ok: true, status: 200, json: async () => PAYLOAD });

test('normalize: real match shape, source label, score strings', () => {
  const m = normalizeMatch(PAYLOAD.data[0]);
  assert.equal(m.source, 'live-api');
  assert.equal(m.status, 'live');
  assert.equal(m.teamA, 'India'); assert.equal(m.teamB, 'Australia');
  assert.equal(m.format, 'T20');
  assert.match(m.score, /Australia Inning 1: 180\/6 \(20 ov\)/);
  assert.match(m.score, /India Inning 1: 139\/3 \(15\.2 ov\)/);
  const sorted = normalizeMatches(PAYLOAD);
  assert.equal(sorted[0].status, 'live'); // live before upcoming
  assert.equal(normalizeMatch(null), null);
  assert.deepEqual(normalizeMatches({}), []);
});

test('no key: graceful fallback, no fetch, explains itself', async () => {
  let calls = 0;
  const ld = createLiveData({ apiKey: '', fetchImpl: async () => { calls += 1; } });
  const snap = await ld.refresh();
  assert.equal(calls, 0);
  assert.equal(snap.configured, false);
  assert.equal(snap.status, 'no-key');
  assert.deepEqual(snap.matches, []);
  assert.match(snap.message, /CRICKET_API_KEY/);
});

test('with key: fetches, caches within poll window, respects provider hits', async () => {
  let calls = 0; let url = '';
  const ld = createLiveData({ apiKey: 'test-key', pollMs: 60000,
    fetchImpl: async (u) => { calls += 1; url = u; return okFetch(); } });
  const first = await ld.refresh();
  assert.equal(first.status, 'ok');
  assert.equal(first.matches.length, 2);
  assert.ok(first.lastUpdated);
  assert.match(url, /api\.cricapi\.com\/v1\/currentMatches\?apikey=test-key/);
  assert.equal(first.requestsToday, 3); // provider hitsToday honoured
  await ld.refresh(); await ld.refresh();
  assert.equal(calls, 1); // cache: fan traffic never multiplies upstream calls
});

test('upstream down: error status, empty list, never fabricates', async () => {
  const ld = createLiveData({ apiKey: 'k', fetchImpl: async () => { throw new Error('network down'); } });
  const snap = await ld.refresh();
  assert.equal(snap.status, 'error');
  assert.deepEqual(snap.matches, []);
  assert.match(snap.message, /demo simulator only/);
});

test('upstream down after success: stale cache served and labelled', async () => {
  let fail = false;
  const ld = createLiveData({ apiKey: 'k', pollMs: 1000,
    fetchImpl: async () => { if (fail) throw new Error('boom'); return okFetch(); } });
  await ld.refresh();
  fail = true;
  const snap = await ld.refresh({ force: true });
  assert.equal(snap.status, 'stale-cache');
  assert.equal(snap.stale, true);
  assert.equal(snap.matches.length, 2);
});

test('daily budget: stops fetching, reports quota', async () => {
  let calls = 0;
  const ld = createLiveData({ apiKey: 'k', dailyBudget: 1, pollMs: 1000,
    fetchImpl: async () => { calls += 1; return { ok: true, status: 200,
      json: async () => ({ status: 'success', data: [] }) }; } });
  await ld.refresh();
  const snap = await ld.refresh({ force: true });
  assert.equal(calls, 1);
  assert.match(snap.status, /quota|stale/);
  assert.match(snap.message, /budget/);
});

test('endpoints: /api/live-matches + merged /api/matches with source labels', async () => {
  const ctx = createApp({ dataFile: null, cricketApiKey: 'test-key', fetchImpl: okFetch,
    geminiKey: '', groqKey: '' });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    const live = await (await fetch(`${base}/api/live-matches`)).json();
    assert.equal(live.status, 'ok');
    assert.equal(live.matches[0].source, 'live-api');
    const all = await (await fetch(`${base}/api/matches`)).json();
    assert.equal(all.matches[0].source, 'live-api'); // real first
    assert.ok(all.matches.some(m=>m.id==='demo'&&m.source==='simulator'));
    assert.ok(all.matches.some((m) => m.source === 'live-api'));
    assert.equal(all.liveData.status, 'ok');
    assert.equal((await (await fetch(`${base}/api/health`)).json()).status, 'ok');
  } finally { ctx.stop(); ctx.server.close(); }
});

test('no-key endpoints still work (judge-safe fallback)', async () => {
  const ctx = createApp({ dataFile: null, cricketApiKey: '', geminiKey: '', groqKey: '' });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    const live = await (await fetch(`${base}/api/live-matches`)).json();
    assert.equal(live.status, 'no-key');
    assert.deepEqual(live.matches, []);
    const all = await (await fetch(`${base}/api/matches`)).json();
    assert.equal(all.matches.length, 4); // simulator fixtures across T20/ODI/Test
    assert.deepEqual([...new Set(all.matches.map((m) => m.format))].sort(), ['ODI', 'T20', 'TEST']);
    assert.equal(all.matches[0].source, 'simulator');
  } finally { ctx.stop(); ctx.server.close(); }
});

test('gemini commentary: grounded output accepted, invented numbers rejected', async () => {
  const ball = { batter: 'A. opener', bowler: 'P. spinner', runs: 4, wicket: false, extra: null,
    battingTeam: 'Chennai Kings', over: 3, ballInOver: 2,
    scoreAfter: { runs: 42, wickets: 1, overs: '3.2', runRate: 12.6 } };
  const gemini = (text) => async (url, opts) => {
    assert.match(url, /generativelanguage\.googleapis\.com/);
    assert.equal(opts.headers['x-goog-api-key'], 'g-key');
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
  };
  const good = await ai.llmCommentary(ball, { geminiKey: 'g-key', groqKey: '',
    fetchImpl: gemini('FOUR! A. opener threads it away, Chennai Kings 42/1.') });
  assert.match(good, /42\/1/);
  const invented = await ai.llmCommentary(ball, { geminiKey: 'g-key', groqKey: '',
    fetchImpl: gemini('What a shot, 999 runs on the board!') });
  assert.equal(invented, null); // template fallback will be used instead
  const noKeys = await ai.llmCommentary(ball, { geminiKey: '', groqKey: '' });
  assert.equal(noKeys, null);
});

test('ask polish: rephrase ok, new numbers or refusal untouched', async () => {
  const fetchImpl = async () => ({ ok: true,
    json: async () => ({ candidates: [{ content: { parts: [{ text: 'Chennai Kings sit at 42/1 after 3.2 overs.' }] } }] }) });
  const polished = await ai.llmPolishAnswer('score?', 'Chennai Kings are 42/1 after 3.2 overs in innings 1, run rate 12.6.',
    { geminiKey: 'g', groqKey: '', fetchImpl });
  assert.match(polished, /42\/1/);
  const refusal = "I can only answer from the stored match data, and that isn't in it.";
  assert.equal(await ai.llmPolishAnswer('who wins?', refusal, { geminiKey: 'g', fetchImpl }), refusal);
  assert.equal(ai.numbersGrounded('score 42', '42/1'), true);
  assert.equal(ai.numbersGrounded('score 43', '42/1'), false);
});
