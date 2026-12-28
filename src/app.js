'use strict';
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Store } = require('./store');
const auth = require('./auth');
const cricket = require('./cricket');
const ai = require('./ai');
const { createLiveData } = require('./liveData');
const analytics = require('./analytics');
const gamify = require('./gamify');
const field = require('./field');
const { createBus } = require('./redisBus');

function createApp(options = {}) {
  const store = new Store(options.dataFile !== undefined ? options.dataFile
    : (process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'db.json')));
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));
  // v18 realtime/performance headers: live API data is never cached by
  // intermediaries, the shell revalidates so a new deploy is picked up at
  // once, and icons/manifest can sit in cache. Contract bodies unchanged.
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.set('Permissions-Policy', 'camera=(), geolocation=(), payment=()');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    else if (/\.(?:svg|json)$/.test(req.path)) res.set('Cache-Control', 'public, max-age=86400');
    else res.set('Cache-Control', 'no-cache');
    next();
  });
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const liveData = options.liveData || createLiveData({
    apiKey: options.cricketApiKey, fetchImpl: options.fetchImpl,
    pollMs: options.cricketPollMs, dailyBudget: options.cricketDailyBudget,
  });
  const clients = new Set(); // {ws, matchId}
  const chatTimes = new Map(); // userId -> [timestamps]
  const matchBalls = (id) => store.data.balls.filter((b) => b.matchId === id);
  // v13: a simulated ball-by-ball companion for EVERY real match. Created on
  // first open (so we never simulate 25 unseen fixtures), persisted so its
  // balls/predictions/chat survive restarts, and labelled everywhere as
  // simulated — it is never presented as the real score.
  store.data.companions = store.data.companions || [];
  const findMatch = (id) => cricket.MATCHES.find((m) => m.id === id)
    || store.data.companions.find((m) => m.id === id);
  const simulatorIdFor = (realId) => `simcomp-${realId}`;
  function companionFor(real) {
    const id = simulatorIdFor(real.id);
    let comp = store.data.companions.find((m) => m.id === id);
    const format = cricket.FORMATS[String(real.format || '').toUpperCase()]
      ? String(real.format).toUpperCase() : 'T20';
    if (!comp) {
      comp = { id, source: 'simulator-companion', companionFor: real.id,
        title: real.title, venue: real.venue || '', format,
        series: real.series || 'Simulated companion', descriptor: real.descriptor || '',
        shortA: real.shortA || '', shortB: real.shortB || '',
        teamA: real.teamA || 'Team A', teamB: real.teamB || 'Team B',
        status: 'live', realStatus: real.status,
        statusText: 'Simulated ball-by-ball companion — generated play, not the real score' };
      store.data.companions.push(comp);
      if (store.data.companions.length > 40) store.data.companions = store.data.companions.slice(-40);
      store.save();
      simulateBall(id); // first ball immediately, so the score is never blank
    }
    return comp;
  }

  // G1: local fan-out always; optional Redis pub/sub mirrors every event to
  // other hub instances (REDIS_URL). Remote events deliver locally only.
  const bus = options.bus || createBus({
    redisUrl: options.redisUrl,
    onMessage: (matchId, msg) => deliverLocal(matchId, msg),
  });
  // v23 backpressure: a fan on a dead/slow link must not buffer balls
  // without bound in server memory. Past ~1MB queued we terminate that one
  // socket; the client reconnects and replays by seq, losing nothing.
  const MAX_BUFFERED = 1024 * 1024;
  function deliverLocal(matchId, msg) {
    const raw = JSON.stringify(msg);
    for (const c of clients) {
      if (c.matchId !== matchId || c.ws.readyState !== 1) continue;
      if ((c.ws.bufferedAmount || 0) > MAX_BUFFERED) { clients.delete(c); try { c.ws.terminate(); } catch {} continue; }
      try { c.ws.send(raw); } catch { clients.delete(c); }
    }
  }
  function broadcast(matchId, msg) {
    deliverLocal(matchId, msg);
    bus.publish(matchId, msg);
  }

  // ---- seeded admin (role enforced server-side; ADMIN_EMAILS also grants admin) ----
  const adminEmails = (process.env.ADMIN_EMAILS || 'admin@krikbuzz.local').split(',').map((s) => s.trim().toLowerCase());
  if (!store.data.users.some((u) => u.email === 'admin@krikbuzz.local')) {
    store.data.users.push({ id: crypto.randomUUID(), email: 'admin@krikbuzz.local', name: 'Admin',
      role: 'admin', passwordHash: auth.hashPassword(process.env.ADMIN_PASSWORD || 'admin1234') });
    store.save();
  }

  function requireAuth(req, res, next) {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const claims = auth.verifyToken(token);
    if (!claims) return res.status(401).json({ error: 'unauthorized' });
    req.user = claims; next();
  }
  function requireAdmin(req, res, next) {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'admin only' });
    next();
  }
  function requireMatch(req, res, next) {
    if (!findMatch(req.params.id)) return res.status(404).json({ error: 'match not found' });
    next();
  }

  // ---- simulator ----
  function simulateBall(matchId = 'demo') {
    const match = findMatch(matchId) || cricket.MATCHES[0];
    const fmt = cricket.formatOf(match);
    const balls = matchBalls(match.id);
    const sb = cricket.scoreboard(balls, match);
    let { epoch, innings } = sb;
    // Innings ends at the format over cap or 10 wickets -> next innings;
    // after the final innings a new epoch starts (seq keeps rising).
    // Chase complete early also ends the match.
    const chaseDone = innings === fmt.innings && innings > 1 && balls.length &&
      analytics.insights(balls, match).needed === 0;
    if (sb.legalBalls >= fmt.maxOvers * 6 || sb.wickets >= 10 || chaseDone) {
      if (innings < fmt.innings) innings += 1; else { epoch += 1; innings = 1; }
    }
    const battingTeam = innings % 2 === 1 ? match.teamA : match.teamB;
    const bowlingTeam = innings % 2 === 1 ? match.teamB : match.teamA;
    const fresh = epoch !== sb.epoch || innings !== sb.innings;
    const cur = fresh ? [] : balls.filter((b) => b.epoch === epoch && b.innings === innings);
    const legalBefore = cur.filter(cricket.isLegal).length;
    const wicketsBefore = cur.filter((b) => b.wicket).length;
    const outcome = cricket.randomOutcome(options.rng, match.format);
    const ball = {
      matchId, seq: store.nextSeq(matchId), epoch, innings,
      over: Math.floor(legalBefore / 6), ballInOver: (legalBefore % 6) + 1,
      battingTeam, bowlingTeam,
      batter: cricket.squadFor(battingTeam)[Math.min(wicketsBefore + (legalBefore % 2), 10)],
      bowler: cricket.squadFor(bowlingTeam)[6 + (Math.floor(legalBefore / 6) % 5)],
      runs: outcome.runs, extra: outcome.extra, wicket: outcome.wicket, legal: outcome.legal,
      timestamp: new Date().toISOString(), commentary: '',
    };
    store.data.balls.push(ball);
    // Keep the store bounded over weeks of always-live simulation: retain the
    // most recent balls (seq counter is separate and never resets), which is
    // far more than any reconnect-replay window needs.
    // Bound per match so switching fixtures never starves replay.
    const mine = store.data.balls.filter((b) => b.matchId === match.id);
    if (mine.length > 2000) {
      const drop = new Set(mine.slice(0, mine.length - 2000).map((b) => b.seq));
      store.data.balls = store.data.balls.filter((b) => b.matchId !== match.id || !drop.has(b.seq));
    }
    if (store.data.chat.length > 500) store.data.chat = store.data.chat.slice(-500);
    const after = cricket.scoreboard(matchBalls(matchId), match);
    ball.scoreAfter = { runs: after.runs, wickets: after.wickets, overs: after.overs, runRate: after.runRate };
    ball.shot = field.shotZone(ball); // v17: where it went (long on, deep cover…)
    ball.commentary = ai.templateCommentary(ball); // instant, never blocks the feed
    const scored = scorePredictionsIfOverComplete(matchId, ball);
    store.save();
    broadcast(matchId, { type: 'ball', ...ball });
    if (scored.length) broadcast(matchId, { type: 'prediction-result', matchId, results: scored });
    // G2: innings just ended -> push the grounded 3-highlight summary live.
    if (after.legalBalls >= fmt.maxOvers * 6 || after.wickets >= 10) {
      broadcast(matchId, { type: 'summary',
        summary: analytics.inningsSummary(matchBalls(matchId), { epoch: ball.epoch, innings: ball.innings, format: match.format }) });
    }
    // optional LLM polish, async and non-blocking
    ai.llmCommentary(ball).then((line) => {
      if (line) { ball.commentary = line; store.save(); broadcast(matchId, { type: 'commentary', seq: ball.seq, commentary: line }); }
    }).catch(() => {});
    return ball;
  }

  function scorePredictionsIfOverComplete(matchId, ball) {
    // Score when the over completes, or when the innings ends mid-over
    // (10th wicket) so those predictions are never left unscored.
    const inningsEnded = matchBalls(matchId)
      .filter((b) => b.epoch === ball.epoch && b.innings === ball.innings && b.wicket).length >= 10;
    if (!inningsEnded && (!ball.legal || ball.ballInOver !== 6)) return [];
    const overBalls = matchBalls(matchId).filter((b) => b.epoch === ball.epoch && b.innings === ball.innings && b.over === ball.over);
    const overRuns = overBalls.reduce((s, b) => s + b.runs, 0);
    const scored = [];
    for (const p of store.data.predictions) {
      if (p.matchId === matchId && p.epoch === ball.epoch && p.innings === ball.innings && p.over === ball.over && p.points === null) {
        p.points = cricket.predictionPoints(p.bucket, overRuns);
        p.actualRuns = overRuns;
        p.scoredAt = new Date().toISOString();
        scored.push({ userId: p.userId, name: p.name, bucket: p.bucket,
          actualRuns: overRuns, points: p.points, xpEarned: p.points * 10 + (p.points === 10 ? 5 : 0),
          innings: p.innings, over: p.over });
      }
    }
    return scored;
  }

  function leaderboard(matchId) {
    const by = {}; const order = {};
    for (const p of store.data.predictions.filter((x) => x.matchId === matchId && x.points !== null)) {
      by[p.userId] = by[p.userId] || { userId: p.userId, name: p.name, points: 0, correct: 0, predictions: 0 };
      by[p.userId].points += p.points; by[p.userId].predictions += 1;
      if (p.points === 10) by[p.userId].correct += 1;
      (order[p.userId] = order[p.userId] || []).push(p);
    }
    // v15 gamification (additive): XP, level, streaks, badges per fan.
    return Object.values(by)
      .map((row) => gamify.enrich(row, order[row.userId]))
      .sort((a, b) => b.points - a.points || b.correct - a.correct || b.xp - a.xp);
  }

  // ---- contract endpoints ----
  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

  const VIEW_ROLES = ['viewer', 'commentator', 'analyst'];
  const cleanViewRole = (v) => (VIEW_ROLES.includes(v) ? v : 'viewer');
  app.post('/api/auth/signup', (req, res) => {
    const { email, password, name, viewRole } = req.body || {};
    if (!email || !password || !name) return res.status(400).json({ error: 'email, password and name required' });
    const normalized = String(email).toLowerCase();
    if (store.data.users.some((u) => u.email === normalized)) return res.status(409).json({ error: 'email already registered' });
    const user = { id: crypto.randomUUID(), email: normalized, name: String(name),
      role: adminEmails.includes(normalized) ? 'admin' : 'fan', viewRole: cleanViewRole(viewRole),
      passwordHash: auth.hashPassword(String(password)) };
    store.data.users.push(user); store.save();
    res.status(201).json({ token: auth.signToken(user), user: auth.publicUser(user) });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    const user = store.data.users.find((u) => u.email === String(email || '').toLowerCase());
    if (!user || !auth.verifyPassword(String(password || ''), user.passwordHash)) {
      return res.status(401).json({ error: 'invalid credentials' });
    }
    // v19: the view picked at login (Viewer/Commentator/Analyst) is
    // remembered on the account, so the site opens in that mode.
    if (req.body && VIEW_ROLES.includes(req.body.viewRole)) {
      user.viewRole = req.body.viewRole; store.save();
    }
    res.json({ token: auth.signToken(user), user: auth.publicUser(user) });
  });

  app.post('/api/auth/view-role', requireAuth, (req, res) => {
    const user = store.data.users.find((u) => u.id === req.user.sub);
    if (!user) return res.status(404).json({ error: 'user not found' });
    user.viewRole = cleanViewRole(req.body && req.body.viewRole); store.save();
    res.json({ user: auth.publicUser(user) });
  });

  app.get('/api/live-matches', async (req, res) => {
    // Real fixtures from CricketData.org (cached + quota-guarded server-side).
    // Never errors: no key / upstream down => empty list + explaining status.
    res.json(await liveData.refresh());
  });

  app.get('/api/matches', async (req, res) => {
    const demo = cricket.MATCHES.map((m) => {
      const balls = matchBalls(m.id);
      const sb = cricket.scoreboard(balls, m);
      // Per-team innings rows for ESPN-style two-row score cards.
      const inningsScores = [];
      for (let inn = 1; inn <= cricket.formatOf(m).innings; inn++) {
        const cur = balls.filter((b) => b.epoch === sb.epoch && b.innings === inn);
        if (!cur.length) continue;
        const legal = cur.filter(cricket.isLegal).length;
        inningsScores.push({ innings: inn, team: cur[cur.length - 1].battingTeam,
          runs: cur.reduce((x, b) => x + b.runs, 0),
          wickets: cur.filter((b) => b.wicket).length,
          overs: `${Math.floor(legal / 6)}.${legal % 6}` });
      }
      return { ...m, source: 'simulator', scoreboard: sb, inningsScores };
    });
    const live = await liveData.refresh();
    const real = live.matches.map((m) => ({ ...m, hasSimulator: true, simulatorId: simulatorIdFor(m.id) }));
    res.json({ matches: [...real, ...demo],
      liveData: { configured: live.configured, status: live.status, message: live.message,
        lastUpdated: live.lastUpdated, stale: live.stale } });
  });

  // Full view for ANY match: simulator (with scoreboard) or real fixture
  // (from the shared CricketData cache — no extra upstream call).
  // Simulated companion for any match: fixtures return themselves, real
  // matches get (or reuse) their labelled ball-by-ball companion.
  app.get('/api/matches/:id/simulator', async (req, res) => {
    const existing = findMatch(req.params.id);
    if (existing) return res.json({ match: { ...existing,
      scoreboard: cricket.scoreboard(matchBalls(existing.id), existing) },
      note: existing.source === 'simulator-companion'
        ? 'Simulated ball-by-ball companion — generated play, not the real score.' : 'Simulator fixture.' });
    const live = await liveData.refresh();
    const real = live.matches.find((m) => m.id === req.params.id);
    if (!real) return res.status(404).json({ error: 'match not found' });
    const comp = companionFor(real);
    return res.json({ match: { ...comp, scoreboard: cricket.scoreboard(matchBalls(comp.id), comp) },
      realMatch: real,
      note: 'Simulated ball-by-ball companion — generated play, not the real score. The real innings score stays on the match card.' });
  });

  app.get('/api/matches/:id', async (req, res) => {
    const sim = findMatch(req.params.id);
    if (sim) return res.json({ match: { ...sim,
      source: sim.source === 'simulator-companion' ? 'simulator-companion' : 'simulator',
      hasSimulator: true, simulatorId: sim.id,
      scoreboard: cricket.scoreboard(matchBalls(sim.id), sim) } });
    const live = await liveData.refresh();
    const real = live.matches.find((m) => m.id === req.params.id);
    if (real) return res.json({ match: { ...real, hasSimulator: true, simulatorId: simulatorIdFor(real.id) }, liveData: { status: live.status,
      message: live.message, lastUpdated: live.lastUpdated, stale: live.stale } });
    return res.status(404).json({ error: 'match not found' });
  });

  app.get('/api/matches/:id/real-detail', async (req,res)=>{
    const live=await liveData.refresh(); const real=live.matches.find(m=>m.id===req.params.id);
    if(!real) return res.status(404).json({error:'real match not found'});
    const rawId=real.id.replace(/^live-/,'');
    const [scorecard,info,bbb]=await Promise.all([liveData.detail('scorecard',rawId),liveData.detail('info',rawId),liveData.detail('bbb',rawId)]);
    res.json({match:real,scorecard,info,ballByBall:bbb,source:'CricketData.org free tier',note:'Real provider data only. Ball-by-ball shown only if provider returns it; never simulated here.'});
  });
  app.get('/api/matches/:id/balls', requireMatch, (req, res) => {
    const since = Number(req.query.since || 0);
    res.json({ balls: matchBalls(req.params.id).filter((b) => b.seq > since) });
  });

  app.post('/api/matches/:id/predictions', requireAuth, requireMatch, (req, res) => {
    const { innings, over, bucket } = req.body || {};
    const fmt = cricket.formatOf(findMatch(req.params.id));
    if (!cricket.BUCKETS.includes(bucket) || !Number.isInteger(innings) || innings < 1 || innings > fmt.innings
      || !Number.isInteger(over) || over < 0 || over >= fmt.maxOvers) {
      return res.status(400).json({ error: 'innings, over and bucket (0-5|6-10|11+) required' });
    }
    const sb = cricket.scoreboard(matchBalls(req.params.id), findMatch(req.params.id));
    if (!cricket.predictionOpen(sb, innings, over)) {
      return res.status(409).json({ error: 'predictions locked for that over', currentOver: sb.currentOver, innings: sb.innings });
    }
    const epoch = innings === sb.innings ? sb.epoch : sb.epoch; // next-innings predictions belong to current epoch
    const dup = store.data.predictions.some((p) => p.matchId === req.params.id && p.userId === req.user.sub
      && p.epoch === epoch && p.innings === innings && p.over === over);
    if (dup) return res.status(409).json({ error: 'one prediction per fan per over' });
    const prediction = { id: crypto.randomUUID(), matchId: req.params.id, userId: req.user.sub, name: req.user.name,
      epoch, innings, over, bucket, points: null, actualRuns: null, createdAt: new Date().toISOString() };
    store.data.predictions.push(prediction); store.save();
    res.status(201).json({ prediction });
  });

  app.get('/api/matches/:id/leaderboard', requireMatch, (req, res) => {
    res.json({ leaderboard: leaderboard(req.params.id) });
  });

  app.post('/api/matches/:id/chat', requireAuth, requireMatch, (req, res) => {
    const text = String((req.body || {}).text || '').trim();
    if (!text) return res.status(400).json({ error: 'text required' });
    if (ai.isAbusive(text)) return res.status(422).json({ error: 'message blocked by moderation' });
    const now = Date.now();
    const times = (chatTimes.get(req.user.sub) || []).filter((t) => now - t < 10000);
    if (times.length >= 5) return res.status(429).json({ error: 'rate limit: 5 messages per 10 seconds' });
    times.push(now); chatTimes.set(req.user.sub, times);
    const message = { id: crypto.randomUUID(), matchId: req.params.id, userId: req.user.sub,
      name: req.user.name, text: text.slice(0, 500), timestamp: new Date().toISOString() };
    store.data.chat.push(message); store.save();
    broadcast(req.params.id, { type: 'chat', ...message });
    res.status(201).json({ message });
  });

  app.get('/api/matches/:id/chat', requireMatch, (req, res) => {
    res.json({ messages: store.data.chat.filter((m) => m.matchId === req.params.id).slice(-50) });
  });

  app.post('/api/matches/:id/ask', requireMatch, async (req, res) => {
    const { question } = req.body || {};
    if (!question) return res.status(400).json({ error: 'question required' });
    const grounded = ai.askMatch(question, matchBalls(req.params.id), leaderboard(req.params.id));
    // Optional Gemini/Groq rephrase; computed answer stays source of truth.
    const answer = await ai.llmPolishAnswer(question, grounded,
      { fetchImpl: options.fetchImpl, geminiKey: options.geminiKey, groqKey: options.groqKey });
    res.json({ answer });
  });

  app.get('/api/matches/:id/summary', requireMatch, (req, res) => {
    // G2 AI innings summary: 3 grounded highlights from stored balls.
    const epoch = Number(req.query.epoch) || undefined;
    const innings = Number(req.query.innings) || undefined;
    res.json({ summary: analytics.inningsSummary(matchBalls(req.params.id), { epoch, innings, format: findMatch(req.params.id).format }) });
  });

  app.get('/api/matches/:id/insights', requireMatch, (req, res) => {
    const balls = matchBalls(req.params.id);
    const m = findMatch(req.params.id);
    res.json({ match: m, insights: analytics.insights(balls, m), momentum: analytics.momentumSeries(balls, m),
      keyMoments: analytics.keyMoments(balls), matchup: analytics.matchup(balls), pressure: analytics.pressure(balls, m),
      phases: analytics.phases(balls, m), impact: analytics.impactRankings(balls), projection: analytics.projection(balls, m),
      field: (() => { const sb = cricket.scoreboard(balls, m);
        const setting = field.fieldSetting({ format: m.format, over: sb.currentOver, wickets: sb.wickets });
        const last = balls[balls.length - 1];
        const shot = last ? (last.shot || field.shotZone(last)) : null;
        return { ...setting, lastShot: shot, nearestFielder: field.nearestFielder(shot, setting) }; })() });
  });

  // Fan poll (JioHotstar pattern): who wins? One vote per fan, live tally.
  app.get('/api/matches/:id/poll', requireMatch, (req, res) => {
    const votes = (store.data.polls || []).filter((v) => v.matchId === req.params.id);
    const tally = { teamA: votes.filter((v) => v.choice === 'teamA').length,
      teamB: votes.filter((v) => v.choice === 'teamB').length };
    const m = findMatch(req.params.id); res.json({ poll: { question: 'Who wins this match?', teams: [m.teamA, m.teamB], tally, total: votes.length } });
  });
  app.post('/api/matches/:id/poll', requireAuth, requireMatch, (req, res) => {
    const { choice } = req.body || {};
    if (!['teamA', 'teamB'].includes(choice)) return res.status(400).json({ error: 'choice teamA|teamB required' });
    store.data.polls = store.data.polls || [];
    const existing = store.data.polls.find((v) => v.matchId === req.params.id && v.userId === req.user.sub);
    if (existing) existing.choice = choice;
    else store.data.polls.push({ matchId: req.params.id, userId: req.user.sub, choice, at: new Date().toISOString() });
    store.save();
    broadcast(req.params.id, { type: 'poll' });
    res.status(201).json({ ok: true, choice });
  });

  app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, requireMatch, (req, res) => {
    res.status(201).json({ ball: simulateBall(req.params.id) });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));

  // ---- HTTP + WebSocket hub: replay missed balls in order, then live ----
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/ws') return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      const matchId = url.searchParams.get('matchId') || 'demo';
      const match = findMatch(matchId);
      if (!match) { ws.send(JSON.stringify({ type: 'error', error: 'match not found' })); return ws.close(); }
      const since = Number(url.searchParams.get('since') || 0);
      const client = { ws, matchId, isAlive: true };
      clients.add(client);
      ws.on('pong', () => { client.isAlive = true; }); // v23 heartbeat
      ws.send(JSON.stringify({ type: 'hello', matchId, match, scoreboard: cricket.scoreboard(matchBalls(matchId), match) }));
      for (const ball of matchBalls(matchId).filter((b) => b.seq > since)) {
        ws.send(JSON.stringify({ type: 'ball', ...ball, replay: true }));
      }
      ws.on('close', () => clients.delete(client));
      ws.on('error', () => clients.delete(client));
    });
  });

  // v23 heartbeat: protocol ping every 25s (under typical 60s proxy idle
  // timeouts; browsers auto-pong). A socket that misses a whole cycle is
  // half-open (lid closed, NAT expired) — terminate it so dead fans do not
  // pile up holding buffers; live clients never notice.
  function heartbeatTick() {
    for (const c of clients) {
      if (!c.isAlive) { clients.delete(c); try { c.ws.terminate(); } catch {} continue; }
      c.isAlive = false;
      try { c.ws.ping(); } catch { clients.delete(c); }
    }
  }
  const heartbeatMs = options.heartbeatMs !== undefined ? options.heartbeatMs : 25000;
  const heartbeatTimer = heartbeatMs > 0 ? setInterval(heartbeatTick, heartbeatMs) : null;
  heartbeatTimer?.unref?.();

  let timer = null;
  function startSimulator(intervalMs = Number(process.env.SIMULATOR_INTERVAL_MS || 2500)) {
    if (timer) return timer;
    // v23: one match throwing must never kill the tick (or the process):
    // isolate each fixture, log, and keep every other match live.
    const safeBall = (id) => { try { simulateBall(id); } catch (err) { console.error('simulate', id, err && err.message); } };
    for (const m of cricket.MATCHES) safeBall(m.id); // every format live from boot
    const tickAll = () => { for (const m of [...cricket.MATCHES, ...store.data.companions]) safeBall(m.id); };
    timer = setInterval(tickAll, intervalMs);
    timer.unref?.();
    return timer;
  }
  return { app, server, store, simulateBall, startSimulator, leaderboard, liveData, companionFor,
    startLiveData: () => liveData.start(),
    bus, clients, heartbeatTick,
    stop: () => { if (timer) clearInterval(timer); if (heartbeatTimer) clearInterval(heartbeatTimer);
      liveData.stop(); bus.close(); for (const c of clients) c.ws.close(); store.flush(); } };
}
module.exports = { createApp };
