'use strict';
const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('krikbuzz-token') || '';
let user = JSON.parse(localStorage.getItem('krikbuzz-user') || 'null');
let lastSeq = Number(localStorage.getItem('krikbuzz-seq') || 0);
let state = null;
const seen = new Set();

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
function renderAuth() {
  $('auth-form').hidden = !!user;
  $('auth-user').hidden = !user;
  if (user) $('auth-user').textContent = `Logged in as ${user.name} (${user.role})`;
}
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function setConn(text, cls) { $('conn-text').textContent = text; $('conn').className = cls || ''; }

async function refreshRealMatches() {
  try {
    const data = await api('/api/live-matches');
    $('real-status').textContent = data.message || '';
    const list = $('real-matches');
    list.innerHTML = data.matches.length ? data.matches.map((m) => `<li>
      <div class="match-title">${esc(m.title)} <span class="badge badge-live">${esc(m.status.toUpperCase())}</span></div>
      ${m.score ? `<div class="match-score">${esc(m.score)}</div>` : ''}
      <div class="match-meta">${esc([m.format, m.venue, m.date && new Date(m.date).toLocaleString()].filter(Boolean).join(' · '))}</div>
      ${m.statusText ? `<div class="match-meta">${esc(m.statusText)}</div>` : ''}
    </li>`).join('')
      : '<li class="muted">No real matches to show right now — demo simulator below is live.</li>';
    $('real-updated').textContent = data.lastUpdated
      ? `Last updated ${new Date(data.lastUpdated).toLocaleTimeString()}${data.stale ? ' (stale cache)' : ''} · source: CricketData.org`
      : 'Not fetched yet.';
  } catch {
    $('real-status').textContent = 'Real-match feed unreachable; demo simulator below is live.';
  }
}

function renderScore(sb) {
  state = sb;
  $('scoreboard').innerHTML = sb.lastSeq
    ? `<span class="score-main">${esc(sb.battingTeam)} ${sb.runs}/${sb.wickets}</span>
       <div class="score-meta"><span class="chip">${sb.overs} overs</span><span class="chip">RR ${sb.runRate}</span><span class="chip">Innings ${sb.innings}</span></div>`
    : '<span class="muted">Match starting…</span>';
  $('score-updated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
  const nextOver = sb.ballsInOver === 0 ? sb.currentOver : sb.currentOver + 1;
  $('pred-target').textContent = `Predict runs in over ${nextOver + 1} (innings ${sb.innings}). 10 pts exact bucket, 3 adjacent.`;
  $('pred-target').dataset.innings = sb.innings;
  $('pred-target').dataset.over = nextOver;
}
function addBall(ball) {
  if (seen.has(ball.seq)) return;
  seen.add(ball.seq);
  lastSeq = Math.max(lastSeq, ball.seq);
  localStorage.setItem('krikbuzz-seq', String(lastSeq));
  const feed = $('feed');
  feed.querySelector('.muted')?.remove();
  const li = document.createElement('li');
  li.id = `ball-${ball.seq}`;
  li.textContent = `${ball.over}.${ball.ballInOver} — ${ball.commentary}`;
  feed.prepend(li);
  while (feed.children.length > 40) feed.lastChild.remove();
  if (ball.scoreAfter) renderScore({ ...state, ...ball.scoreAfter, innings: ball.innings,
    battingTeam: ball.battingTeam, lastSeq: ball.seq,
    legalBalls: Number(ball.scoreAfter.overs.split('.')[0]) * 6 + Number(ball.scoreAfter.overs.split('.')[1]),
    currentOver: Number(ball.scoreAfter.overs.split('.')[0]),
    ballsInOver: Number(ball.scoreAfter.overs.split('.')[1]) });
}
function addChat(m) {
  const chat = $('chat');
  chat.querySelector('.muted')?.remove();
  const li = document.createElement('li');
  li.textContent = `${m.name}: ${m.text}`;
  chat.append(li);
  while (chat.children.length > 50) chat.firstChild.remove();
}
async function refreshLeaderboard() {
  try {
    const { leaderboard } = await api('/api/matches/demo/leaderboard');
    $('leaderboard').innerHTML = leaderboard.length
      ? leaderboard.map((r) => `<li>${esc(r.name)} — ${r.points} pts (${r.correct} exact)</li>`).join('')
      : '<li class="muted">No scored predictions yet.</li>';
  } catch { /* keep last shown */ }
}
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?matchId=demo&since=${lastSeq}`);
  ws.onopen = () => setConn('Live (demo simulator)', 'live');
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'hello') renderScore(msg.scoreboard);
    if (msg.type === 'ball') { addBall(msg); refreshLeaderboard(); }
    if (msg.type === 'chat') addChat(msg);
    if (msg.type === 'commentary') {
      const li = $(`ball-${msg.seq}`);
      if (li) li.textContent = li.textContent.replace(/—.*/, `— ${msg.commentary}`);
    }
  };
  ws.onclose = () => { setConn('Reconnecting…', 'down'); setTimeout(connect, 1500); };
  ws.onerror = () => ws.close();
}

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
refreshRealMatches();
setInterval(refreshRealMatches, 60000); // server cache + quota guard do the rest
  } catch (err) { $('auth-msg').textContent = err.message; }
});
document.querySelectorAll('.bucket').forEach((btn) => btn.addEventListener('click', async () => {
  if (!token) { $('pred-msg').textContent = 'Log in first to predict.'; return; }
  try {
    await api('/api/matches/demo/predictions', { method: 'POST', body: JSON.stringify({
      innings: Number($('pred-target').dataset.innings), over: Number($('pred-target').dataset.over),
      bucket: btn.dataset.bucket }) });
    $('pred-msg').textContent = `Prediction locked: ${btn.dataset.bucket} runs. Good luck!`;
  } catch (err) { $('pred-msg').textContent = err.message; }
}));
$('chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!token) { $('chat-msg').textContent = 'Log in first to chat.'; return; }
  try {
    await api('/api/matches/demo/chat', { method: 'POST', body: JSON.stringify({ text: $('chat-text').value }) });
    $('chat-text').value = ''; $('chat-msg').textContent = '';
  } catch (err) { $('chat-msg').textContent = err.message; }
});
$('ask-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { answer } = await api('/api/matches/demo/ask', { method: 'POST',
      body: JSON.stringify({ question: $('ask-q').value }) });
    $('ask-answer').textContent = answer;
  } catch (err) { $('ask-answer').textContent = err.message; }
});

renderAuth();
refreshRealMatches();
setInterval(refreshRealMatches, 60000); // server cache + quota guard do the rest
api('/api/matches/demo/chat').then(({ messages }) => messages.forEach(addChat)).catch(() => {});
refreshLeaderboard();
connect();
