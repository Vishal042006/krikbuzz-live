'use strict';
/* Krikbuzz Live v5 client: premium UI, tabs, win-probability + momentum,
   PWA offline scorecard, wicket notifications, voice Ask. No dependencies. */
const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('krikbuzz-token') || '';
let user = JSON.parse(localStorage.getItem('krikbuzz-user') || 'null');
let lastSeq = Number(localStorage.getItem('krikbuzz-seq') || 0);
let state = null;
let notifyOn = localStorage.getItem('krikbuzz-notify') === '1';
const seen = new Set();
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
function setConn(text, cls) { $('conn-text').textContent = text; $('conn').className = cls || ''; }
function renderAuth() {
  $('auth-form').hidden = !!user;
  $('auth-user').hidden = !user;
  if (user) $('auth-user').textContent = `Logged in as ${user.name} (${user.role}) — predictions and chat unlocked.`;
}

/* ---------- tabs (keyboard accessible) ---------- */
const tabs = [...document.querySelectorAll('[role=tab]')];
function selectTab(tab, focus) {
  tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  });
  if (focus) tab.focus();
}
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') selectTab(tabs[(i + 1) % tabs.length], true);
    if (e.key === 'ArrowLeft') selectTab(tabs[(i - 1 + tabs.length) % tabs.length], true);
  });
});

/* ---------- real matches ---------- */
async function refreshRealMatches() {
  try {
    const data = await api('/api/live-matches');
    $('real-skeleton')?.remove();
    $('real-status').textContent = data.message || '';
    $('real-matches').innerHTML = data.matches.length ? data.matches.map((m) => `<li>
      <div class="match-title">${esc(m.title)} <span class="badge badge-live">${esc(m.status.toUpperCase())}</span></div>
      ${m.score ? `<div class="match-score">${esc(m.score)}</div>` : ''}
      <div class="match-meta">${esc([m.format, m.venue, m.date && new Date(m.date).toLocaleString()].filter(Boolean).join(' · '))}</div>
      ${m.statusText ? `<div class="match-meta">${esc(m.statusText)}</div>` : ''}
    </li>`).join('')
      : '<li class="muted">No real matches to show right now — the demo simulator above is live.</li>';
    $('real-updated').textContent = data.lastUpdated
      ? `Last updated ${new Date(data.lastUpdated).toLocaleTimeString()}${data.stale ? ' (stale cache)' : ''} · source: CricketData.org`
      : 'Not fetched yet.';
  } catch {
    $('real-skeleton')?.remove();
    $('real-status').textContent = 'Real-match feed unreachable right now; the demo simulator above is live.';
  }
}

/* ---------- hero scoreboard + insights ---------- */
function renderScore(sb) {
  state = sb;
  if (!sb.lastSeq) { $('scoreboard').innerHTML = '<p class="muted">Match starting…</p>'; return; }
  $('scoreboard').innerHTML = `
    <div class="score-team">${esc(sb.battingTeam)} · innings ${sb.innings}</div>
    <div class="score-big">${sb.runs}<span class="wkts">/${sb.wickets}</span></div>
    <div class="score-meta">
      <span class="chip"><b>${sb.overs}</b> overs</span>
      <span class="chip">Run rate <b>${sb.runRate}</b></span>
      <span class="chip">Ball <b>#${sb.lastSeq}</b></span>
    </div>`;
  $('score-updated').textContent = `Updated ${new Date().toLocaleTimeString()} · reconnect-safe replay by sequence number`;
  try { localStorage.setItem('krikbuzz-scorecard', JSON.stringify(sb)); } catch {}
  const nextOver = sb.ballsInOver === 0 ? sb.currentOver : sb.currentOver + 1;
  $('pred-target').textContent = `Predict runs in over ${nextOver + 1} (innings ${sb.innings}). 10 pts exact bucket, 3 adjacent. Locks when the over starts.`;
  $('pred-target').dataset.innings = sb.innings;
  $('pred-target').dataset.over = nextOver;
}
function ballChip(b) {
  const cls = b.wicket ? 'wicket' : b.runs === 6 ? 'six' : b.runs === 4 ? 'four' : b.runs === 0 && !b.extra ? 'dot' : '';
  const label = b.wicket ? 'W' : b.extra === 'wide' ? 'wd' : b.extra === 'noball' ? 'nb' : String(b.runs);
  return `<span class="ball-chip ${cls}" title="Over ${b.over}.${b.ballInOver}">${label}</span>`;
}
function renderInsights(ins, momentum) {
  const wp = ins.winProbability;
  const batPct = Math.round(wp.batting * 100);
  $('wp-fill').style.width = `${batPct}%`;
  $('wp-a').textContent = `${state?.battingTeam || 'Batting'} ${batPct}%`;
  $('wp-b').textContent = `${100 - batPct}% ${state?.bowlingTeam || 'Bowling'}`;
  $('wp-basis').textContent = wp.basis || '';
  $('last10').innerHTML = '<span class="lbl">LAST 10</span>' + ins.last10.map(ballChip).join('');
  const cards = [
    ins.target ? ['Target', ins.target, `need ${ins.needed} off ${ins.ballsLeft} balls`] : ['Projected', wp.projected ?? '—', wp.basis || ''],
    ins.requiredRate !== null && ins.requiredRate !== undefined
      ? ['Required RR', ins.requiredRate, `current ${ins.scoreboard.runRate}`]
      : ['Run rate', ins.scoreboard.runRate, `${ins.scoreboard.overs} overs`],
    ['Partnership', `${ins.partnership.runs}`, `${ins.partnership.balls} balls`],
    ['Top scorer', ins.topScorer ? ins.topScorer.name : '—', ins.topScorer ? `${ins.topScorer.runs} runs` : ''],
    ['Top bowler', ins.topBowler ? ins.topBowler.name : '—', ins.topBowler ? `${ins.topBowler.wickets} wkts` : 'no wickets yet'],
    ['Boundaries', ins.boundaries, 'fours + sixes'],
  ];
  $('stat-grid').innerHTML = cards.map(([k, v, s]) =>
    `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></div>`).join('');
  drawMomentum(momentum || []);
}
function drawMomentum(points) {
  const canvas = $('momentum');
  $('momentum-empty').hidden = points.length > 1;
  canvas.hidden = points.length <= 1;
  if (points.length <= 1) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 680; const h = 220;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const pad = 28;
  ctx.strokeStyle = 'rgba(167,182,214,.35)'; ctx.setLineDash([5, 5]);
  ctx.beginPath(); ctx.moveTo(pad, h / 2); ctx.lineTo(w - 8, h / 2); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#a7b6d6'; ctx.font = '11px system-ui';
  ctx.fillText('100%', 0, 14); ctx.fillText('50%', 4, h / 2 - 4); ctx.fillText('0%', 8, h - 6);
  const x = (i) => pad + (i / (points.length - 1)) * (w - pad - 12);
  const y = (p) => 10 + (1 - p) * (h - 24);
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(45,212,191,.45)'); grad.addColorStop(1, 'rgba(45,212,191,.02)');
  ctx.beginPath(); points.forEach((p, i) => i ? ctx.lineTo(x(i), y(p.winProb)) : ctx.moveTo(x(i), y(p.winProb)));
  ctx.lineTo(x(points.length - 1), h - 8); ctx.lineTo(x(0), h - 8); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath(); points.forEach((p, i) => i ? ctx.lineTo(x(i), y(p.winProb)) : ctx.moveTo(x(i), y(p.winProb)));
  ctx.strokeStyle = '#2dd4bf'; ctx.lineWidth = 2.5; ctx.stroke();
  points.forEach((p, i) => {
    if (p.wicket) { ctx.fillStyle = '#fb7185'; ctx.beginPath(); ctx.arc(x(i), y(p.winProb), 4, 0, 7); ctx.fill(); }
    if (p.runs === 6) { ctx.fillStyle = '#c084fc'; ctx.beginPath(); ctx.arc(x(i), y(p.winProb), 3.5, 0, 7); ctx.fill(); }
  });
}
let insightsTimer = null;
function refreshInsights() {
  clearTimeout(insightsTimer);
  insightsTimer = setTimeout(async () => {
    try {
      const data = await api('/api/matches/demo/insights');
      renderInsights(data.insights, data.momentum);
    } catch { /* keep last shown; offline scorecard remains */ }
  }, 250);
}
async function refreshSummary() {
  try {
    const { summary } = await api('/api/matches/demo/summary');
    renderSummary(summary);
  } catch { $('summary').innerHTML = '<p class="muted">Summary unavailable right now.</p>'; }
}
function renderSummary(summary) {
  if (!summary.highlights?.length) {
    $('summary').innerHTML = `<p class="muted">${esc(summary.message || 'No summary yet.')}</p>`; return;
  }
  $('summary').innerHTML = `
    <p><b>${esc(summary.battingTeam)}</b> · innings ${summary.innings} · ${summary.complete ? 'complete' : 'in progress'} — ${summary.score.runs}/${summary.score.wickets} (${summary.score.overs} ov)</p>
    <ul>${summary.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>
    <p class="muted small">${esc(summary.source)}</p>`;
}

/* ---------- feed / chat / leaderboard ---------- */
function addBall(ball) {
  if (seen.has(ball.seq)) return;
  seen.add(ball.seq);
  lastSeq = Math.max(lastSeq, ball.seq);
  localStorage.setItem('krikbuzz-seq', String(lastSeq));
  const feed = $('feed');
  feed.querySelector('.muted')?.remove();
  const li = document.createElement('li');
  li.id = `ball-${ball.seq}`;
  if (ball.wicket) li.className = 'wicket-li';
  else if (ball.runs >= 4) li.className = 'boundary-li';
  li.innerHTML = `<span class="over-tag">${ball.over}.${ball.ballInOver}</span><span class="comm">${esc(ball.commentary)}</span>`;
  feed.prepend(li);
  while (feed.children.length > 40) feed.lastChild.remove();
  if (ball.scoreAfter) renderScore({ ...state, ...ball.scoreAfter, innings: ball.innings,
    battingTeam: ball.battingTeam, bowlingTeam: ball.bowlingTeam, lastSeq: ball.seq,
    legalBalls: Number(ball.scoreAfter.overs.split('.')[0]) * 6 + Number(ball.scoreAfter.overs.split('.')[1]),
    currentOver: Number(ball.scoreAfter.overs.split('.')[0]),
    ballsInOver: Number(ball.scoreAfter.overs.split('.')[1]) });
  if (ball.wicket && !ball.replay) notifyWicket(ball);
  refreshInsights();
}
function addChat(m) {
  const chat = $('chat');
  chat.querySelector('.muted')?.remove();
  const li = document.createElement('li');
  li.innerHTML = `<b>${esc(m.name)}</b> ${esc(m.text)}`;
  chat.append(li);
  while (chat.children.length > 50) chat.firstChild.remove();
  chat.lastChild.scrollIntoView({ block: 'nearest' });
}
async function refreshLeaderboard() {
  try {
    const { leaderboard } = await api('/api/matches/demo/leaderboard');
    $('leaderboard').innerHTML = leaderboard.length
      ? leaderboard.map((r, i) => `<li>${i === 0 ? '👑 ' : ''}${esc(r.name)} — ${r.points} pts (${r.correct} exact)</li>`).join('')
      : '<li class="muted">No scored predictions yet.</li>';
  } catch { /* keep last shown */ }
}
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?matchId=demo&since=${lastSeq}`);
  ws.onopen = () => setConn('Live · demo simulator', 'live');
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'hello') { renderScore(msg.scoreboard); refreshInsights(); refreshSummary(); }
    if (msg.type === 'ball') { addBall(msg); refreshLeaderboard(); }
    if (msg.type === 'chat') addChat(msg);
    if (msg.type === 'summary') renderSummary(msg.summary);
    if (msg.type === 'commentary') {
      const el = document.querySelector(`#ball-${msg.seq} .comm`);
      if (el) el.textContent = msg.commentary;
    }
  };
  ws.onclose = () => { setConn('Reconnecting… replay will catch you up', 'down'); setTimeout(connect, 1500); };
  ws.onerror = () => ws.close();
}

/* ---------- wicket notifications (Bonus: client-side Web Notifications) ---------- */
function renderNotifyBtn() {
  $('notify-btn').setAttribute('aria-pressed', String(notifyOn));
  $('notify-btn').textContent = notifyOn ? '🔔 Wicket alerts on' : '🔕 Wicket alerts';
}
$('notify-btn').addEventListener('click', async () => {
  if (!('Notification' in window)) { $('notify-btn').textContent = 'Notifications unsupported here'; return; }
  if (!notifyOn && Notification.permission !== 'granted') {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { $('notify-btn').textContent = '🔕 Alerts blocked by browser'; return; }
  }
  notifyOn = !notifyOn;
  localStorage.setItem('krikbuzz-notify', notifyOn ? '1' : '0');
  renderNotifyBtn();
});
function notifyWicket(ball) {
  if (!notifyOn || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    new Notification('🏏 WICKET on Krikbuzz Live', {
      body: ball.commentary, icon: '/icon.svg', tag: `wicket-${ball.seq}`,
    });
  } catch { /* notifications are best-effort */ }
}

/* ---------- voice Ask (Bonus: Web Speech API) ---------- */
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
$('voice-btn').addEventListener('click', () => {
  if (!SpeechRec) { $('voice-msg').textContent = 'Voice input is not supported in this browser — type your question instead.'; return; }
  const rec = new SpeechRec();
  rec.lang = 'en-IN'; rec.interimResults = false;
  $('voice-msg').textContent = 'Listening… ask about the score, top scorer, run rate…';
  rec.onresult = (e) => {
    $('ask-q').value = e.results[0][0].transcript;
    $('voice-msg').textContent = '';
    $('ask-form').requestSubmit();
  };
  rec.onerror = () => { $('voice-msg').textContent = 'Could not hear that — try again or type it.'; };
  rec.start();
});
function speak(text) {
  if (!('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-IN'; u.rate = 1.02;
    speechSynthesis.speak(u);
  } catch { /* speech is best-effort */ }
}

/* ---------- forms ---------- */
$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const mode = e.submitter?.dataset.mode || 'login';
  try {
    const data = await api(`/api/auth/${mode}`, { method: 'POST', body: JSON.stringify({
      email: $('auth-email').value, password: $('auth-password').value, name: $('auth-name').value }) });
    token = data.token; user = data.user;
    localStorage.setItem('krikbuzz-token', token);
    localStorage.setItem('krikbuzz-user', JSON.stringify(user));
    $('auth-msg').textContent = ''; renderAuth();
  } catch (err) { $('auth-msg').textContent = err.message; }
});
document.querySelectorAll('.bucket').forEach((btn) => btn.addEventListener('click', async () => {
  if (!token) { $('pred-msg').textContent = 'Log in first (Live tab) to predict.'; return; }
  try {
    await api('/api/matches/demo/predictions', { method: 'POST', body: JSON.stringify({
      innings: Number($('pred-target').dataset.innings), over: Number($('pred-target').dataset.over),
      bucket: btn.dataset.bucket }) });
    $('pred-msg').textContent = `Prediction locked: ${btn.dataset.bucket} runs. Good luck!`;
  } catch (err) { $('pred-msg').textContent = err.message; }
}));
$('chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!token) { $('chat-msg').textContent = 'Log in first (Live tab) to chat.'; return; }
  try {
    await api('/api/matches/demo/chat', { method: 'POST', body: JSON.stringify({ text: $('chat-text').value }) });
    $('chat-text').value = ''; $('chat-msg').textContent = '';
  } catch (err) { $('chat-msg').textContent = err.message; }
});
async function ask(question, byVoice) {
  try {
    const { answer } = await api('/api/matches/demo/ask', { method: 'POST', body: JSON.stringify({ question }) });
    $('ask-answer').textContent = answer;
    if (byVoice) speak(answer);
  } catch (err) { $('ask-answer').textContent = err.message; }
}
$('ask-form').addEventListener('submit', (e) => { e.preventDefault(); ask($('ask-q').value, false); });
document.querySelectorAll('.chip-btn').forEach((b) => b.addEventListener('click', () => {
  $('ask-q').value = b.dataset.q; ask(b.dataset.q, false);
}));
$('summary-refresh').addEventListener('click', refreshSummary);

/* ---------- boot: offline scorecard first, then live ---------- */
try {
  const cached = JSON.parse(localStorage.getItem('krikbuzz-scorecard') || 'null');
  if (cached?.lastSeq) { renderScore(cached); $('score-updated').textContent = 'Showing last saved scorecard while connecting…'; }
} catch {}
renderAuth();
renderNotifyBtn();
refreshRealMatches();
setInterval(refreshRealMatches, 60000);
api('/api/matches/demo/chat').then(({ messages }) => messages.forEach(addChat)).catch(() => {});
refreshLeaderboard();
connect();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => { /* PWA is progressive enhancement */ });
}
