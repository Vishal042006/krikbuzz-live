'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v23 store: burst saves coalesce to one write, flush persists', async () => {
  const { Store } = require('../src/store');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kb23-')), 'db.json');
  const s = new Store(file);
  s.data.users.push({ id: 'u1' });
  s.save(); s.save(); s.save();
  assert.equal(s.writes, 0); // coalesced, not yet written
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(s.writes, 1);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).users[0].id, 'u1');
  s.data.users.push({ id: 'u2' }); s.save();
  assert.equal(s.flush(), true);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).users.length, 2);
});

test('v23 store: disk error is recorded, never thrown, retries later', () => {
  const { Store } = require('../src/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb23-'));
  const blocker = path.join(dir, 'blocker');
  fs.writeFileSync(blocker, 'x'); // a file where a directory is needed
  const s = new Store(path.join(blocker, 'db.json'));
  s.data.chat.push({ text: 'hi' });
  s.save();
  assert.equal(s.flush(), false);
  assert.ok(s.lastError);
  assert.equal(s.data.chat.length, 1); // in-memory state intact
});

test('v23 heartbeat terminates a socket that missed a pong cycle', async () => {
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null, heartbeatMs: 0 });
  await new Promise((r) => ctx.server.listen(0, r));
  const port = ctx.server.address().port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=999999`);
  try {
    await new Promise((r) => ws.on('open', r));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(ctx.clients.size, 1);
    ctx.heartbeatTick(); // sends ping, marks not-alive
    await new Promise((r) => setTimeout(r, 100)); // ws client auto-pongs
    assert.equal([...ctx.clients][0].isAlive, true);
    [...ctx.clients][0].isAlive = false; // simulate a half-open socket
    ctx.heartbeatTick();
    assert.equal(ctx.clients.size, 0);
  } finally { ws.terminate(); ctx.stop(); ctx.server.close(); }
});

test('v23 client backoff + sw bump, contract exact', async () => {
  const js = pub('app.js');
  assert.match(js, /v23 client: realtime resilience/);
  assert.match(js, /Math\.min\(30000, 1000 \* 2 \*\* wsRetry\) \+ Math\.random\(\) \* 500/);
  assert.match(js, /wsRetry = 0; connect\(\);/); // instant retry when network returns
  assert.match(pub('sw.js'), /krikbuzz-shell-v(23|24|25|26|27|28)/);
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null, heartbeatMs: 0 });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  try {
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    assert.match(await (await fetch(base + '/')).text(), /ground-sim-svg/);
  } finally { ctx.stop(); ctx.server.close(); }
});
