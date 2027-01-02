'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const field = require('../src/field');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('v19 ground mapping: drawn 30-yard circle and positions agree', () => {
  for (const [id, p] of Object.entries(field.POSITIONS)) {
    const inside = field.isInsideCircle(p);
    if (p.ring === 'deep') assert.equal(inside, false, `${id} deep but inside circle`);
    else assert.equal(inside, true, `${id} ${p.ring} but outside circle`);
    // nobody stands outside the boundary rope
    assert.ok(Math.hypot(p.x - 200, p.y - 200) <= field.GROUND.boundaryR, `${id} beyond rope`);
  }
  // deep fielders share one boundary ring (r≈170 from centre)
  for (const p of Object.values(field.POSITIONS).filter((x) => x.ring === 'deep')) {
    const r = Math.hypot(p.x - 200, p.y - 200);
    assert.ok(r > 158 && r < 182, `${p.name} ring r=${r.toFixed(0)}`);
  }
  // true broadcast sides: off right, leg left, behind-square at the bottom
  assert.ok(field.POSITIONS.longOff.x > 200 && field.POSITIONS.longOn.x < 200);
  assert.ok(field.POSITIONS.thirdMan.x > 200 && field.POSITIONS.thirdMan.y > 300);
  assert.ok(field.POSITIONS.fineLeg.x < 200 && field.POSITIONS.fineLeg.y > 300);
  assert.ok(field.POSITIONS.deepPoint.x > 340 && field.POSITIONS.deepSquareLeg.x < 60);
  // restriction counts derive from geometry in every setting
  for (const key of Object.keys(field.SETTINGS)) {
    const [fmt, phase] = key.split('-');
    const s = field.fieldSetting({ format: fmt, over: phase === 'powerplay' ? 2 : phase === 'death' ? 45 : 20, wickets: 7 });
    assert.equal(s.insideCircle.length + s.onBoundary.length, 11);
    for (const name of s.onBoundary) {
      const p = Object.values(field.POSITIONS).find((x) => x.name === name);
      assert.equal(field.isInsideCircle(p), false, `${key}: ${name} counted out but drawn in`);
    }
  }
  // client draws the true stadium shape and wagon uses the same map
  const js = pub('app.js');
  assert.match(js, /M108 150 A92 92 0 0 1 292 150 L292 250 A92 92 0 0 1 108 250 Z/);
  assert.match(js, /b\.shot\.x \* S/);
  assert.match(js, /\['THIRD MAN', 309, 352\]/);
  assert.match(js, /\['FINE LEG', 91, 352\]/);
});

test('v19 login role decides mode; default viewer; rest under More', async () => {
  const html = pub('index.html');
  // role picker at login, above the tab bar (not at the bottom)
  assert.ok(html.indexOf('id="auth-card"') < html.indexOf('mode-tabs'));
  for (const r of ['viewer', 'commentator', 'analyst'])
    assert.match(html, new RegExp(`name="view-role" value="${r}"`));
  // deep tabs hidden by default; More reveals them
  assert.match(html, /id="tab-commentary" hidden data-more-tab/);
  assert.match(html, /id="tab-analyst" hidden data-more-tab/);
  assert.match(html, /id="more-btn" aria-expanded="false" aria-controls="more-sheet"/);
  assert.match(html, /id="more-sheet"[^>]*hidden/);
  // bottom nav carries no Viewer/Commentator/Analyst mode options
  const nav = html.match(/<nav id="bottom-nav"[\s\S]*?<\/nav>/)[0];
  assert.doesNotMatch(nav, /Viewer|Commentator|Analyst|Commentary/);
  assert.match(nav, /data-action="more"/);
  assert.match(nav, />Live</);
  const js = pub('app.js');
  assert.match(js, /applyViewRole\(true\)/);
  assert.match(js, /viewRole: document\.querySelector\('input\[name="view-role"\]:checked'\)/);
});

test('v19 auth API: signup/login persist viewRole, switch endpoint works', async () => {
  const { createApp } = require('../src/app');
  const ctx = createApp({ dataFile: null });
  await new Promise((r) => ctx.server.listen(0, r));
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  const post = async (pathName, body, token) => {
    const res = await fetch(base + pathName, { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  try {
    const email = `v19-${Date.now()}@example.com`;
    let r = await post('/api/auth/signup', { email, password: 'secret123', name: 'V19', viewRole: 'analyst' });
    assert.equal(r.status, 201); assert.equal(r.data.user.viewRole, 'analyst');
    assert.equal(r.data.user.role, 'fan'); // view role never grants privileges
    r = await post('/api/auth/login', { email, password: 'secret123' });
    assert.equal(r.data.user.viewRole, 'analyst'); // remembered
    r = await post('/api/auth/login', { email, password: 'secret123', viewRole: 'commentator' });
    assert.equal(r.data.user.viewRole, 'commentator'); // login choice wins
    const token = r.data.token;
    r = await post('/api/auth/view-role', { viewRole: 'viewer' }, token);
    assert.equal(r.data.user.viewRole, 'viewer');
    r = await post('/api/auth/view-role', { viewRole: 'admin' }, token);
    assert.equal(r.data.user.viewRole, 'viewer'); // junk coerced, never admin
    r = await post('/api/auth/view-role', { viewRole: 'analyst' });
    assert.equal(r.status, 401);
    const health = await (await fetch(base + '/api/health')).json();
    assert.deepEqual(health, { status: 'ok' }); // contract exact
  } finally { ctx.stop(); ctx.server.close(); }
});

test('v19 phone optimisation CSS', () => {
  const css = pub('style.css');
  assert.match(css, /v19 — phone-first/);
  assert.match(css, /input,select,textarea\{font-size:16px/); // no iOS zoom
  assert.match(css, /\.more-sheet\{position:fixed/); // thumb bottom sheet
  assert.match(css, /\.role-picker\{grid-template-columns:1fr\}/);
  assert.match(css, /scroll-snap-type:x mandatory/);
  assert.match(pub('sw.js'), /krikbuzz-shell-v(19|20|21|22|23|24|25|26|27|28)/);
});
