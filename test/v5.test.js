'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const analytics = require('../src/analytics');
const { createBus, encodeCommand, parseResp, parseRedisUrl } = require('../src/redisBus');
const { createApp } = require('../src/app');

let seq = 0;
function ball(over, ballInOver, runs, opts = {}) {
  seq += 1;
  return { matchId: 'demo', seq, epoch: opts.epoch || 1, innings: opts.innings || 1,
    over, ballInOver, battingTeam: opts.innings === 2 ? 'Mumbai Stars' : 'Chennai Kings',
    bowlingTeam: opts.innings === 2 ? 'Chennai Kings' : 'Mumbai Stars',
    batter: opts.batter || 'A. opener', bowler: opts.bowler || 'K. spinner',
    runs, extra: opts.extra || null, wicket: !!opts.wicket, legal: !opts.extra,
    commentary: 'x', scoreAfter: { runs: 0, wickets: 0, overs: '0.0', runRate: 0 } };
}
function innings1Balls() {
  seq = 0;
  const balls = [];
  // 2 overs: 4,6,1,0,W,2 | 1,1,4,0,6,1  => 26/1
  [4, 6, 1, 0, 0, 2].forEach((r, i) => balls.push(ball(0, i + 1, r, { wicket: i === 4 })));
  [1, 1, 4, 0, 6, 1].forEach((r, i) => balls.push(ball(1, i + 1, r, { batter: 'R. batter' })));
  return balls;
}

test('summary: 3 grounded highlights from stored balls', () => {
  const s = analytics.inningsSummary(innings1Balls());
  assert.equal(s.highlights.length, 3);
  assert.equal(s.complete, false);
  assert.deepEqual(s.score, { runs: 26, wickets: 1, overs: '2.0', runRate: 13 });
  assert.match(s.highlights[0], /26\/1 in 2\.0 overs/);
  assert.equal(s.topScorer.name, 'A. opener'); // 13 runs, tied with R. batter, first wins
  assert.equal(s.boundaries.fours, 2);
  assert.equal(s.boundaries.sixes, 2);
  assert.equal(s.biggestOver.over, 1); // 13 runs in over 1 (4+6+1+0+0+2)
  assert.match(s.highlights[2], /K\. spinner with 1 wicket/);
});

test('summary: empty and missing innings are honest', () => {
  assert.deepEqual(analytics.inningsSummary([]).highlights, []);
  const s = analytics.inningsSummary(innings1Balls(), { innings: 2 });
  assert.deepEqual(s.highlights, []);
  assert.match(s.message, /No balls stored/);
});

test('win probability: innings 1 strong start > 50%, weak start < 50%', () => {
  const strong = analytics.winProbability(innings1Balls());
  assert.ok(strong.batting > 0.5 && strong.batting < 1, JSON.stringify(strong));
  seq = 0;
  const weak = [];
  for (let i = 0; i < 30; i++) weak.push(ball(Math.floor(i / 6), (i % 6) + 1, i % 3 === 0 ? 1 : 0, { wicket: i % 6 === 5 }));
  const wp = analytics.winProbability(weak);
  assert.ok(wp.batting < 0.5, JSON.stringify(wp));
  assert.ok(Math.abs(wp.batting + wp.bowling - 1) < 0.002);
});

test('win probability: chase decided, tied, and live states', () => {
  const first = innings1Balls(); // 26/1 -> target 27
  const chaseWin = [...first, ball(0, 1, 6, { innings: 2 }), ball(0, 2, 6, { innings: 2 }),
    ball(0, 3, 6, { innings: 2 }), ball(0, 4, 6, { innings: 2 }), ball(0, 5, 4, { innings: 2 })];
  assert.equal(analytics.winProbability(chaseWin).batting, 1);
  const live = analytics.winProbability([...first, ball(0, 1, 1, { innings: 2 })]);
  assert.ok(live.batting > 0 && live.batting < 1);
  assert.equal(live.target, 27);
  assert.equal(live.needed, 26);
  assert.ok(live.requiredRate > 0);
  // All out short of target
  const allOut = [...first];
  for (let i = 0; i < 10; i++) allOut.push(ball(Math.floor(i / 6), (i % 6) + 1, 0, { innings: 2, wicket: true }));
  assert.equal(analytics.winProbability(allOut).batting, 0);
});

test('insights: partnership, last10 labels, RRR, momentum series', () => {
  const balls = innings1Balls();
  const ins = analytics.insights(balls);
  assert.equal(ins.last10.length, 10);
  assert.ok(ins.last10.some((b) => b.label === 'W'));
  assert.ok(ins.last10.some((b) => b.label === '6'));
  // Partnership since wicket (ball 5): 2 + 13 = 15 runs off 7 balls
  assert.deepEqual(ins.partnership, { runs: 15, balls: 7 });
  const series = analytics.momentumSeries(balls);
  assert.equal(series.length, balls.length);
  assert.ok(series.every((p) => p.winProb >= 0 && p.winProb <= 1));
  assert.ok(series.some((p) => p.wicket));
});

test('redis bus: memory mode without REDIS_URL, RESP codec round-trip', () => {
  const bus = createBus({ redisUrl: '' });
  assert.equal(bus.mode, 'memory');
  bus.publish('demo', { type: 'ball' }); // no-op, must not throw
  bus.close();
  const bad = createBus({ redisUrl: 'not a url' });
  assert.equal(bad.mode, 'memory'); bad.close();
  const encoded = encodeCommand(['PUBLISH', 'chan', '{"a":1}']);
  assert.equal(encoded, '*3\r\n$7\r\nPUBLISH\r\n$4\r\nchan\r\n$7\r\n{"a":1}\r\n');
  const parsed = parseResp(Buffer.from('*3\r\n$7\r\nmessage\r\n$4\r\nchan\r\n$2\r\nhi\r\n'));
  assert.deepEqual(parsed.value, ['message', 'chan', 'hi']);
  assert.equal(parseResp(Buffer.from('$5\r\nhel')), null); // incomplete waits
  assert.deepEqual(parseRedisUrl('rediss://user:pass@host:6380/2'),
    { secure: true, host: 'host', port: 6380, username: 'user', password: 'pass', db: 2 });
});

test('redis bus: publishes and receives via a fake RESP server, ignores own origin', async () => {
  // Minimal fake Redis: records PUBLISH, echoes it back to SUBSCRIBE sockets.
  const subs = new Set(); const allSocks = new Set();
  const published = [];
  const server = net.createServer((sock) => { allSocks.add(sock);
    let buf = Buffer.alloc(0);
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const parsed = parseResp(buf);
        if (!parsed) break;
        buf = parsed.rest;
        const cmd = parsed.value;
        if (!Array.isArray(cmd)) continue;
        if (cmd[0] === 'SUBSCRIBE') { subs.add(sock); sock.write(encodeCommand(['subscribe', cmd[1], 1])); }
        if (cmd[0] === 'PUBLISH') {
          published.push(cmd[2]);
          sock.write(':1\r\n');
          for (const s of subs) s.write(encodeCommand(['message', cmd[1], cmd[2]]));
        }
      }
    });
    sock.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `redis://127.0.0.1:${server.address().port}`;
  const receivedA = []; const receivedB = [];
  const busA = createBus({ redisUrl: url, onMessage: (m, msg) => receivedA.push([m, msg]) });
  const busB = createBus({ redisUrl: url, onMessage: (m, msg) => receivedB.push([m, msg]) });
  assert.equal(busA.mode, 'redis');
  await new Promise((r) => setTimeout(r, 250));
  busA.publish('demo', { type: 'ball', seq: 42 });
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(published.length, 1);
  assert.deepEqual(receivedB, [['demo', { type: 'ball', seq: 42 }]]); // other instance gets it
  assert.deepEqual(receivedA, []); // own origin ignored (already delivered locally)
  busA.close(); busB.close();
  for (const s of allSocks) s.destroy();
  await new Promise((r) => server.close(r));
});

test('endpoints: summary + insights + PWA assets served', async (t) => {
  const ctx = createApp({ dataFile: null, cricketApiKey: '' });
  await new Promise((r) => ctx.server.listen(0, r));
  t.after(() => { ctx.stop(); ctx.server.close(); });
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  for (let i = 0; i < 7; i++) ctx.simulateBall('demo');
  const summary = await (await fetch(`${base}/api/matches/demo/summary`)).json();
  assert.equal(summary.summary.highlights.length, 3);
  const ins = await (await fetch(`${base}/api/matches/demo/insights`)).json();
  assert.ok(ins.insights.winProbability.batting >= 0);
  assert.ok(Array.isArray(ins.momentum) && ins.momentum.length >= 7);
  assert.equal(ins.insights.last10.length, 7);
  for (const path of ['/manifest.json', '/sw.js', '/icon.svg', '/icon-maskable.svg']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
  }
  const manifest = await (await fetch(`${base}/manifest.json`)).json();
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.length >= 2);
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /manifest\.json/);
  assert.match(html, /role="tablist"/);
  // Contract untouched
  assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), { status: 'ok' });
});
