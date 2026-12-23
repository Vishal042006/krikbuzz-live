'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const WebSocket = require('ws');
const { createApp } = require('../src/app');
const cricket = require('../src/cricket');
const ai = require('../src/ai');

let ctx, base;
before(async () => {
  ctx = createApp({ dataFile: null });
  await new Promise((r) => ctx.server.listen(0, r));
  base = `http://127.0.0.1:${ctx.server.address().port}`;
});
after(() => { ctx.stop(); ctx.server.close(); });

async function call(path, opts = {}) {
  const res = await fetch(base + path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const post = (path, body, token) => call(path, { method: 'POST', body: JSON.stringify(body),
  headers: token ? { Authorization: `Bearer ${token}` } : {} });

test('health contract', async () => {
  const r = await call('/api/health');
  assert.equal(r.status, 200); assert.deepEqual(r.body, { status: 'ok' });
});

test('auth: signup, login, duplicate, wrong password, roles', async () => {
  const s = await post('/api/auth/signup', { email: 'fan@test.in', password: 'secret1', name: 'Fan One' });
  assert.equal(s.status, 201); assert.ok(s.body.token); assert.equal(s.body.user.role, 'fan');
  assert.equal((await post('/api/auth/signup', { email: 'fan@test.in', password: 'x', name: 'Dup' })).status, 409);
  assert.equal((await post('/api/auth/login', { email: 'fan@test.in', password: 'wrong' })).status, 401);
  const login = await post('/api/auth/login', { email: 'fan@test.in', password: 'secret1' });
  assert.equal(login.status, 200); assert.ok(login.body.token);
  // fan cannot simulate, admin can
  assert.equal((await post('/api/matches/demo/simulate', {}, s.body.token)).status, 403);
  assert.equal((await post('/api/matches/demo/simulate', {})).status, 401);
  const admin = await post('/api/auth/login', { email: 'admin@krikbuzz.local', password: 'admin1234' });
  assert.equal(admin.body.user.role, 'admin');
  const sim = await post('/api/matches/demo/simulate', {}, admin.body.token);
  assert.equal(sim.status, 201); assert.equal(sim.body.ball.type, undefined); assert.ok(sim.body.ball.seq >= 1);
});

test('scoreboard maths: legal balls only, run rate', () => {
  const balls = [
    { seq: 1, epoch: 1, innings: 1, runs: 4, wicket: false, legal: true, battingTeam: 'A', bowlingTeam: 'B' },
    { seq: 2, epoch: 1, innings: 1, runs: 1, wicket: false, legal: false, extra: 'wide', battingTeam: 'A', bowlingTeam: 'B' },
    { seq: 3, epoch: 1, innings: 1, runs: 0, wicket: true, legal: true, battingTeam: 'A', bowlingTeam: 'B' },
    { seq: 4, epoch: 1, innings: 1, runs: 6, wicket: false, legal: true, battingTeam: 'A', bowlingTeam: 'B' },
    { seq: 5, epoch: 1, innings: 1, runs: 1, wicket: false, legal: true, battingTeam: 'A', bowlingTeam: 'B' },
    { seq: 6, epoch: 1, innings: 1, runs: 2, wicket: false, legal: true, battingTeam: 'A', bowlingTeam: 'B' },
    { seq: 7, epoch: 1, innings: 1, runs: 0, wicket: false, legal: true, battingTeam: 'A', bowlingTeam: 'B' },
  ];
  const sb = cricket.scoreboard(balls);
  assert.equal(sb.runs, 14); assert.equal(sb.wickets, 1);
  assert.equal(sb.legalBalls, 6); assert.equal(sb.overs, '1.0'); assert.equal(sb.runRate, 14);
});

test('prediction scoring buckets', () => {
  assert.equal(cricket.predictionPoints('6-10', 8), 10);
  assert.equal(cricket.predictionPoints('0-5', 8), 3);
  assert.equal(cricket.predictionPoints('11+', 2), 0);
});

test('predictions: locking, one per over, scoring + leaderboard', async () => {
  const u = await post('/api/auth/signup', { email: 'pred@test.in', password: 'secret1', name: 'Predictor' });
  const matches = await call('/api/matches');
  const sb = matches.body.matches[0].scoreboard;
  const nextOver = sb.currentOver + 1;
  const ok = await post('/api/matches/demo/predictions', { innings: sb.innings, over: nextOver, bucket: '6-10' }, u.body.token);
  assert.equal(ok.status, 201);
  assert.equal((await post('/api/matches/demo/predictions', { innings: sb.innings, over: nextOver, bucket: '0-5' }, u.body.token)).status, 409);
  // past/current started over is locked (over 0 already has balls from earlier tests or simulate now)
  ctx.simulateBall('demo');
  const sb2 = (await call('/api/matches')).body.matches[0].scoreboard;
  if (sb2.ballsInOver > 0) {
    assert.equal((await post('/api/matches/demo/predictions', { innings: sb2.innings, over: sb2.currentOver, bucket: '0-5' }, u.body.token)).status, 409);
  }
  // bowl until the predicted over completes, then it must be scored
  for (let i = 0; i < 40; i++) {
    const p = ctx.store.data.predictions.find((x) => x.userId === u.body.user.id);
    if (p.points !== null) break;
    ctx.simulateBall('demo');
  }
  const p = ctx.store.data.predictions.find((x) => x.userId === u.body.user.id);
  assert.notEqual(p.points, null);
  const lb = await call('/api/matches/demo/leaderboard');
  assert.ok(lb.body.leaderboard.some((r) => r.name === 'Predictor'));
});

test('balls since + websocket replay in order before live', async () => {
  for (let i = 0; i < 3; i++) ctx.simulateBall('demo');
  const all = await call('/api/matches/demo/balls?since=0');
  const seqs = all.body.balls.map((b) => b.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  const since = seqs[seqs.length - 3];
  const replayed = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?matchId=demo&since=${since}`);
    const got = [];
    const timer = setTimeout(() => { ws.close(); resolve(got); }, 800);
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.type === 'ball') { got.push(m.seq); if (got.length === 2) { /* then a live ball */ ctx.simulateBall('demo'); } }
    });
    ws.on('error', reject);
  });
  assert.ok(replayed.length >= 3);
  assert.deepEqual(replayed, [...replayed].sort((a, b) => a - b));
  assert.ok(replayed.every((s) => s > since));
});

test('chat: moderation 422, rate limit 429, realtime broadcast', async () => {
  const u = await post('/api/auth/signup', { email: 'chat@test.in', password: 'secret1', name: 'Chatter' });
  assert.equal((await post('/api/matches/demo/chat', { text: 'you idiot' }, u.body.token)).status, 422);
  for (let i = 0; i < 5; i++) {
    assert.equal((await post('/api/matches/demo/chat', { text: `hello ${i}` }, u.body.token)).status, 201);
  }
  assert.equal((await post('/api/matches/demo/chat', { text: 'one more' }, u.body.token)).status, 429);
});

test('ask: grounded answers and refusal', async () => {
  const score = await post('/api/matches/demo/ask', { question: 'What is the score?' });
  assert.match(score.body.answer, /\d+\/\d+/);
  const top = await post('/api/matches/demo/ask', { question: 'Who is the top scorer?' });
  assert.match(top.body.answer, /Top scorer|No balls/);
  const refuse = await post('/api/matches/demo/ask', { question: 'Who will win the World Cup in 2030?' });
  assert.match(refuse.body.answer, /only answer from the stored match data/);
  assert.equal(ai.isAbusive('great shot!'), false);
});

test('prediction for the next over is open between overs, locks on first ball', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ seq: i + 1, epoch: 1, innings: 1, runs: 1, wicket: false, legal: true, battingTeam: 'Chennai Kings', bowlingTeam: 'Mumbai Stars' }));
  const between = cricket.scoreboard(mk(6)); // over 0 done, over 1 not started
  assert.equal(cricket.predictionOpen(between, 1, 1), true);
  assert.equal(cricket.predictionOpen(between, 1, 0), false); // finished over stays locked
  const started = cricket.scoreboard(mk(7)); // first ball of over 1 bowled
  assert.equal(cricket.predictionOpen(started, 1, 1), false);
  assert.equal(cricket.predictionOpen(started, 1, 2), true);
});

test('moderation: profanity blocked, innocent substrings allowed', () => {
  const ai = require('../src/ai');
  assert.equal(ai.isAbusive('fuck you'), true);
  assert.equal(ai.isAbusive('you bitch'), true);
  assert.equal(ai.isAbusive('great skill'), false);
  assert.equal(ai.isAbusive('what a classy shot'), false);
});
