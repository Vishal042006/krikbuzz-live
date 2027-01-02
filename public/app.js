'use strict';
/* Krikbuzz Live v28 client: stale-data honesty + request timeouts
   (human age + clock time on freshness, cached scorecard carries its
   saved-at stamp and is never dressed as live, every API call times
   out instead of hanging on a flaky link, match/poll refreshes
   coalesce in flight; frontend only, API contract unchanged).
   v27 client: focus + live-region discipline
   (auto-refresh rebuilds of ticker/match cards restore keyboard focus
   to the same match instead of dropping it to <body>; equation and
   ground outcome are readable on demand, not live regions talking over
   the v20 announcer on every ball; Pause also stills match-list/poll
   auto-refresh, WCAG 2.2.2; reduced-motion/data-saver prefs are
   followed live if the OS setting changes mid-session; frontend only,
   API contract unchanged). v26 client: Analyst chart clarity (Manhattan wicket
   dots above the bar, average-over reference line, gridlines, thinned
   labels for ODI/Test; worm for every innings incl. Test 3–4 with
   dynamic legend, wicket dots, labelled endpoints; text summaries
   under wagon/Manhattan/worm, not live regions; API unchanged).
   v25 client: at-the-crease glanceability (partnership
   with stand run rate beside the batters, compact fall-of-wickets line
   in Viewer, milestone proximity on striker/top-scorer cards, bowler
   economy, stable tabular player cards; client-side only, deliberately
   not a live region, API contract unchanged). v24 client: broadcast scorebug readability (THIS OVER strip with extras, over runs and bowler under Last 10; innings progress bar under the equation, format-aware T20 20 / ODI 50 / Test 90 cap; dot-ball % and boundary % in Analyst detailed stats only, Viewer essentials unchanged; frontend only, API contract unchanged). v23 client: realtime resilience (exponential-backoff+jitter reconnect, instant reconnect when the network returns; server heartbeat + slow-client backpressure + crash-proof coalesced store saves). v22: prominent live-ground pixel simulator in the hero (full animated ground for every viewer by default — delivery, shot trail to the named zone, wicket stumps, replay; phone-first, reduced-motion/data-saver static). v21: performance / realtime responsiveness (one insights fetch per ball instead of two, hidden-panel charts/leaderboard skipped with dirty-flag catch-up on tab open, rAF-coalesced chart renders, polling pauses in hidden tabs, data-saver light mode, debounced search; frontend only, API contract unchanged). v20: accessible live updates (pause/resume with queued catch-up, persisted announcement toggle per WCAG SCR14, forced-colors + focus CSS). v19: phone-first, login-role modes (Viewer default, Commentator/Analyst by login choice, rest under More), corrected ground mapping shared by field + wagon. v18: realtime freshness, keyboard-complete tabs, '/' match search. v17: perfect cricket field (technical markings, named positions, commentator field view). v16: pixel game theme (small pixel characters, pixel stage, Viewer/Commentator/Analyst modes). v15: gamified predictions (XP, levels, streaks, badges, confetti, animated leaderboard, ball animations). v14: premium perfect UI (navy hero, glass chrome, reveal motion). v13: essentials-first Live, Analyst + Commentator modes, simulated companion for every real match. v12: polished animated match cards, skeleton loading, score-flash updates. match browser (all formats, real + simulator), cinematic UI, wagon wheel/Manhattan/worm, pitch trajectory,
   confetti, count-up score, bottom nav + swipe, win-probability + momentum,
   PWA offline scorecard, wicket notifications, voice Ask. No dependencies. */
const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('krikbuzz-token') || '';
let user = JSON.parse(localStorage.getItem('krikbuzz-user') || 'null');
const hashMatch = decodeURIComponent((location.hash.match(/match=([^&]+)/) || [])[1] || '');
let currentMatchId = hashMatch && !hashMatch.startsWith('live-') ? hashMatch : 'demo';
let currentMatch = null;
let allMatches = [];
let matchFilter = 'all';
let statusFilter = 'all';
let wsRef = null; let wsToken = 0; let wsRetry = 0; // v23 reconnect backoff
const seqMap = () => { try { return JSON.parse(localStorage.getItem('krikbuzz-seq-map') || '{}'); } catch { return {}; } };
let lastSeq = Number(seqMap()[currentMatchId] || 0);
let state = null;
let notifyOn = localStorage.getItem('krikbuzz-notify') === '1';
let seen = new Set();
let ballHistory = []; // current epoch, both innings, for wagon/manhattan/worm
let displayedRuns = null;
let reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
// v27: follow the OS preference live — toggling reduced motion
// mid-session must still confetti/ground animation at once, not on reload.
matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', (e) => {
  reducedMotion = e.matches;
  document.documentElement.classList.toggle('reduced-motion', reducedMotion);
});
document.documentElement.classList.toggle('reduced-motion', reducedMotion);
/* v21 performance: don't burn a cheap phone's main thread (or a fan's
   data) on panels nobody is looking at. Hidden work is marked dirty
   and caught up when its tab opens; data-saver slows polling and
   skips confetti. Visible score/feed updates are never deferred. */
let dataSaver = !!(navigator.connection && navigator.connection.saveData);
navigator.connection?.addEventListener?.('change', () => {
  dataSaver = !!navigator.connection.saveData; // v27: live, like reduced motion
});
function panelVisible(id) { const el = $(id); return !!el && !el.hidden; }
function yieldToMain() {
  return globalThis.scheduler?.yield ? scheduler.yield()
    : new Promise((r) => setTimeout(r, 0));
}
let vizDirty = false, insightsDirty = false, leaderboardDirty = false;
let lastInsightsData = null;
let lastUpdateAt = 0;
let matchesLoaded = false;
const prevCardScores = new Map();
const badgeHue = (name) => [...String(name || '')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
/* v20 accessible live updates: the fan controls the stream.
   Announcements (boundaries/wickets/over ends + chat) can be muted and
   the choice persists; pausing queues balls instead of dropping them,
   so resume replays in sequence order with no confetti/announce spam. */
let announceOn = localStorage.getItem('krikbuzz-announce') !== '0';
let updatesPaused = false;
let pausedQueue = [];
function announce(text) {
  if (!announceOn) return;
  const el = $('sr-announcer');
  if (el) { el.textContent = ''; requestAnimationFrame(() => { el.textContent = text; }); }
}
function applyAnnouncePref() {
  const btn = $('announce-btn');
  if (btn) {
    btn.setAttribute('aria-pressed', String(announceOn));
    btn.textContent = announceOn ? 'Announcements on' : 'Announcements off';
  }
  $('sr-announcer')?.setAttribute('aria-live', announceOn ? 'polite' : 'off');
  $('chat')?.setAttribute('aria-live', announceOn ? 'polite' : 'off');
}
function renderPauseBtn() {
  const btn = $('pause-btn'); if (!btn) return;
  btn.setAttribute('aria-pressed', String(updatesPaused));
  btn.textContent = updatesPaused
    ? `Resume updates${pausedQueue.length ? ` · ${pausedQueue.length} waiting` : ''}`
    : 'Pause updates';
  btn.classList.toggle('on', updatesPaused);
}
function setPaused(paused) {
  updatesPaused = paused;
  if (!paused && pausedQueue.length) {
    const queued = pausedQueue; pausedQueue = [];
    queued.forEach((b) => addBall({ ...b, replay: true }));
    refreshLeaderboard(true);
  }
  if (!paused) { refreshMatches(); refreshPoll(true); } // v27: parallel regions catch up on resume
  renderPauseBtn(); renderFreshness();
}
/* v28: a stale score must never read as live. Ages are human
   (2m 05s, not 125s), the clock time of the last ball is shown, and
   words — not colour alone — carry the stale/offline state. */
function ageLabel(secs) {
  const s = Math.max(0, Math.round(Number(secs) || 0));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}
function freshnessText({ secs, online, clock, dataSaverOn }) {
  const age = ageLabel(secs);
  if (!online) return `Offline — last score is ${age} old (last ball ${clock}). Not live; reconnecting automatically…`;
  if (secs > 20) return `Stale — no new ball for ${age} (last ball ${clock}); connection may be catching up…`;
  return `Updated ${secs === 0 ? 'just now' : age + ' ago'} · last ball ${clock} · reconnect-safe replay by sequence number${dataSaverOn ? ' · Data saver on — lighter updates' : ''}`;
}
function renderFreshness() {
  const el = $('score-updated'); if (!el) return;
  if (updatesPaused) {
    el.classList.add('stale');
    el.textContent = `Paused by you — ${pausedQueue.length} ball${pausedQueue.length === 1 ? '' : 's'} waiting. Resume to catch up in order; nothing is lost.`;
    return;
  }
  if (!lastUpdateAt) return;
  const secs = Math.max(0, Math.round((Date.now() - lastUpdateAt) / 1000));
  el.classList.toggle('stale', secs > 20 || !navigator.onLine);
  el.textContent = freshnessText({ secs, online: navigator.onLine,
    clock: new Date(lastUpdateAt).toLocaleTimeString(), dataSaverOn: dataSaver });
}
setInterval(() => { if (!document.hidden) renderFreshness(); }, 1000);
addEventListener('offline', () => { setConn('Offline — last scorecard shown', 'down'); renderFreshness(); });
addEventListener('online', () => { setConn('Back online — catching up…', 'live'); renderFreshness();
  // v23: network is back — reconnect now instead of waiting out the backoff.
  if (typeof connect === 'function' && (!wsRef || wsRef.readyState > 1)) { wsRetry = 0; connect(); } });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return; // polling below also pauses while hidden
  renderFreshness(); refreshMatches(); refreshPoll();
  if (leaderboardDirty) refreshLeaderboard(true);
  if (state) { refreshInsights(); refreshSummary(); }
});
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* v28: no request hangs forever on stadium/train networks. A timed-out
   read fails fast so the last scorecard stays up and the next poll
   retries, instead of stacking hung fetches behind a dead link. */
const API_TIMEOUT_MS = 12000;
async function api(path, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
  try {
    const res = await fetch(path, { ...opts, signal: opts.signal || ctrl.signal,
      headers: { 'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  } catch (err) {
    if (err && err.name === 'AbortError' && !opts.signal) {
      throw new Error('Connection timed out — showing the last scorecard; retrying automatically.');
    }
    throw err;
  } finally { clearTimeout(timer); }
}
function setConn(text, cls) { $('conn-text').textContent = text; $('conn').className = cls || ''; }
/* ---------- v19 view roles: login choice decides the mode ----------
   Guest / Viewer = common viewer details only. Commentator and
   Analyst tabs stay hidden until that role logs in, or the fan taps
   More. Nothing mode-like sits in the bottom nav. */
const VIEW_TAB = { viewer: 'tab-live', commentator: 'tab-commentary', analyst: 'tab-analyst' };
const VIEW_LABEL = { viewer: 'Viewer', commentator: 'Commentator', analyst: 'Analyst' };
let moreOpen = false;
const viewRole = () => (user && VIEW_TAB[user.viewRole] ? user.viewRole : 'viewer');
function visibleTabs() { return tabs.filter((t) => !t.hidden); }
function applyViewRole(openPanel) {
  const role = viewRole();
  $('view-current').textContent = VIEW_LABEL[role];
  // The role's own tab is always visible; the other deep tabs need More.
  for (const [r, tabId] of Object.entries(VIEW_TAB)) {
    if (r !== 'viewer') $(tabId).hidden = !(moreOpen || role === r);
  }
  $('tab-ask').hidden = !moreOpen;
  document.querySelectorAll('[data-view-role]').forEach((b) =>
    b.classList.toggle('on', b.dataset.viewRole === role));
  const radio = document.querySelector(`input[name="view-role"][value="${role}"]`);
  if (radio) radio.checked = true;
  if (openPanel) selectTab($(VIEW_TAB[role]));
}
function setMore(open) {
  moreOpen = open;
  $('more-sheet').hidden = !open;
  for (const id of ['more-btn']) $(id)?.setAttribute('aria-expanded', String(open));
  document.querySelector('#bottom-nav [data-action="more"]')
    ?.setAttribute('aria-expanded', String(open));
  applyViewRole(false);
  if (open) $('more-sheet').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'nearest' });
}
function renderAuth() {
  $('auth-form').hidden = !!user || !$('auth-form').dataset.open;
  $('auth-user').hidden = !user;
  $('auth-toggle').hidden = !!user;
  if (user) $('auth-user-text').textContent =
    `Logged in as ${user.name} · ${VIEW_LABEL[viewRole()]} view — predictions and chat unlocked. Switch view anytime:`;
  applyViewRole(false);
}

/* ---------- tabs (keyboard accessible) ---------- */
const tabs = [...document.querySelectorAll('[role=tab]')];
function selectTab(tab, focus) {
  if (!tab) return;
  if (tab.hidden) tab.hidden = false; // explicit open (More, role, field teaser)
  tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  });
  document.querySelectorAll('#bottom-nav button').forEach((b) =>
    b.classList.toggle('on', b.dataset.tab === tab.id));
  // v21: paint the tab first (INP), then catch up any work skipped
  // while this panel was hidden.
  const panelId = tab.getAttribute('aria-controls');
  if (panelId === 'panel-predictions' && leaderboardDirty) refreshLeaderboard(true);
  if (panelId === 'panel-live' || panelId === 'panel-commentary' || panelId === 'panel-analyst') {
    yieldToMain().then(() => {
      if (panelId === 'panel-live') renderPlayers();
      if (panelId === 'panel-commentary') {
        renderField(); renderModeBriefs();
        if (lastInsightsData) renderV7(lastInsightsData);
      }
      if (panelId === 'panel-analyst') {
        renderViz(); renderModeBriefs();
        if (lastInsightsData) {
          renderV7(lastInsightsData); renderV8(lastInsightsData);
          drawMomentum(lastInsightsData.momentum || []);
        }
      }
      if (panelId !== 'panel-live') insightsDirty = false;
    });
  }
  if (focus) tab.focus();
}
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { const v = visibleTabs(); selectTab(v[(v.indexOf(tab) + 1) % v.length], true); }
    if (e.key === 'ArrowLeft') { const v = visibleTabs(); selectTab(v[(v.indexOf(tab) - 1 + v.length) % v.length], true); }
    if (e.key === 'Home') { e.preventDefault(); selectTab(tabs[0], true); }
    if (e.key === 'End') { e.preventDefault(); const v = visibleTabs(); selectTab(v[v.length - 1], true); }
  });
});

/* ---------- match browser: every match, every format ---------- */
const fmtLabel = (f) => ({ TEST: 'Test', T20: 'T20', ODI: 'ODI' })[String(f || '').toUpperCase()] || (f || 'Match');
function matchScoreLine(m) {
  if (m.source !== 'live-api' && m.scoreboard?.lastSeq) {
    const sb = m.scoreboard;
    return `${sb.battingTeam} ${sb.runs}/${sb.wickets} (${sb.overs} ov) · innings ${sb.innings}`;
  }
  return m.score || m.statusText || 'Score to come';
}
/* ESPNcricinfo-style two team rows, score right-aligned. */
function teamRows(m) {
  const rows = [m.teamA, m.teamB].filter(Boolean).map((team, i) => {
    let score = '';
    if (m.source !== 'live-api') {
      const inn = (m.inningsScores || []).filter((x) => x.team === team).pop();
      if (inn) score = `${inn.runs}/${inn.wickets} <small>(${inn.overs} ov)</small>`;
    } else {
      const inn = (m.innings || []).filter((x) => x.inning.toLowerCase().startsWith(team.toLowerCase())).pop();
      if (inn) score = `${inn.runs}/${inn.wickets}${inn.overs ? ` <small>(${esc(inn.overs)} ov)</small>` : ''}`;
    }
    const batting = m.source !== 'live-api'
      ? m.scoreboard?.battingTeam === team
      : (m.innings || []).length && (m.innings[m.innings.length - 1].inning.toLowerCase().startsWith(team.toLowerCase()));
    return `<span class="team-row${batting && m.status === 'live' ? ' batting' : ''}">
      <span class="team-badge" style="--badge-hue:${badgeHue(team)}">${esc(i === 0 ? (m.shortA || '') : (m.shortB || ''))}</span>
      <span class="team-name">${esc(team)}${batting && m.status === 'live' ? ' *' : ''}</span>
      <span class="team-score">${score || '—'}</span></span>`;
  });
  return rows.join('');
}
function isToday(m) {
  if (m.source !== 'live-api' || m.status === 'live') return true;
  if (!m.date) return false;
  const d = new Date(m.date), now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}
/* v27 focus discipline: the ticker and match browser rebuild their
   innerHTML on every auto-refresh, which used to destroy the focused
   card and drop keyboard/screen-reader users back to <body> every
   30s. Remember which match had focus inside the rebuilt region and
   restore it to the same match afterwards (never steal focus from
   outside the region, e.g. while typing in search). */
function focusedMatchIn(container) {
  const a = document.activeElement;
  return a && container.contains(a) && a.dataset?.match ? a.dataset.match : null;
}
function restoreMatchFocus(container, matchId) {
  if (!matchId) return false;
  const el = [...container.querySelectorAll('[data-match]')]
    .find((b) => b.dataset.match === matchId);
  if (!el) return false;
  el.focus({ preventScroll: true });
  return true;
}
function renderTicker() {
  const el = $('match-ticker'); if (!el) return;
  el.setAttribute('aria-busy', 'false');
  const focusedBefore = focusedMatchIn(el); // v27
  const order = { live: 0, upcoming: 1, completed: 2 };
  const list = [...allMatches].sort((a, b) => (order[a.status] - order[b.status])).slice(0, 14);
  el.innerHTML = list.map((m) => `<button type="button" class="ticker-item${m.id === currentMatchId ? ' selected' : ''}"
    data-match="${esc(m.id)}"><b>${esc(m.shortA || m.teamA)} vs ${esc(m.shortB || m.teamB)}</b>
    <span>${esc(m.status === 'live' ? matchScoreLine(m) : (m.statusText || m.status || ''))}</span></button>`).join('');
  el.querySelectorAll('.ticker-item').forEach((b) =>
    b.addEventListener('click', () => openMatch(b.dataset.match)));
  restoreMatchFocus(el, focusedBefore); // v27
}
function renderBrowser(animate = false) {
  const browserEl = $('match-browser');
  const focusedBefore = browserEl ? focusedMatchIn(browserEl) : null; // v27
  renderTicker();
  const q = ($('match-search')?.value || '').toLowerCase().trim();
  const list = allMatches.filter((m) => {
    const okStatus = statusFilter === 'all' ? true
      : statusFilter === 'today' ? isToday(m)
      : m.status === statusFilter;
    const f = matchFilter;
    const okFilter = f === 'all' ? true
      : f === 'live-api' || f === 'simulator' ? m.source === f
      : String(m.format || '').toUpperCase() === f;
    const hay = `${m.title} ${m.series || ''} ${m.teamA || ''} ${m.teamB || ''} ${m.venue || ''} ${m.format || ''}`.toLowerCase();
    return okStatus && okFilter && (!q || hay.includes(q));
  });
  $('match-browser').setAttribute('aria-busy', 'false');
  if (!list.length) {
    $('match-browser').innerHTML = '<div class="browser-empty empty-state"><strong>No matches here right now</strong><span>Try “All”, another format, or clear the search.</span></div>';
    return;
  }
  // Cricbuzz/ESPN grouping: series heading, then its matches.
  const groups = new Map();
  for (const m of list) {
    const key = m.series || (m.source === 'simulator' ? 'Simulator' : `${fmtLabel(m.format)} matches`);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  let cardIndex = 0;
  $('match-browser').innerHTML = [...groups.entries()].map(([series, ms]) => `
    <h3 class="series-head">${esc(series)}</h3>
    <ul class="match-grid">${ms.map((m) => {
      const line = m.statusText && m.source === 'live-api' ? m.statusText : matchScoreLine(m);
      const flashed = prevCardScores.has(m.id) && prevCardScores.get(m.id) !== line;
      prevCardScores.set(m.id, line);
      return `<li>
      <button type="button" class="match-card${m.id === currentMatchId ? ' selected' : ''}${animate ? ' card-in' : ''}${flashed ? ' score-flash' : ''}" data-match="${esc(m.id)}" data-status="${esc(m.status || '')}"
        style="--i:${Math.min(cardIndex++, 11)}" aria-label="Open ${esc(m.title)}" aria-current="${m.id === currentMatchId ? 'true' : 'false'}">
        <span class="mc-top"><span class="badge ${m.source === 'live-api' ? 'badge-live' : 'badge-demo'}">${m.source === 'live-api' ? 'REAL' : 'SIMULATOR'}</span>
        <span class="badge">${esc(fmtLabel(m.format))}</span>
        ${m.descriptor ? `<span class="mc-desc">${esc(m.descriptor)}</span>` : ''}
        <span class="mc-status ${esc(m.status)}">${m.status === 'live' ? '● LIVE' : esc(String(m.status || '').toUpperCase())}</span></span>
        ${teamRows(m)}
        <span class="mc-line">${esc(line)}</span>
        <span class="mc-meta">${esc([m.venue, m.date ? new Date(m.date).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''].filter(Boolean).join(' · '))}</span>
        <span class="mc-open" aria-hidden="true">${m.id === currentMatchId ? 'Viewing' : m.source === 'live-api' ? 'Open real scorecard' : 'Open match'} →</span>
      </button></li>`; }).join('')}</ul>`).join('');
  document.querySelectorAll('.match-card').forEach((b) =>
    b.addEventListener('click', () => openMatch(b.dataset.match)));
  if (browserEl) restoreMatchFocus(browserEl, focusedBefore); // v27
}
let matchesInFlight = false;
async function refreshMatches() {
  if (matchesInFlight) return; // v28: slow link must not stack duplicate lists
  // v27: Pause means pause — the match list/ticker beside the score
  // stops auto-updating too; resume refreshes it once (setPaused).
  if (updatesPaused && matchesLoaded) return;
  matchesInFlight = true;
  try {
    const data = await api('/api/matches');
    allMatches = data.matches || [];
    const live = allMatches.filter((m) => m.status === 'live').length;
    const real = allMatches.filter((m) => m.source === 'live-api').length;
    $('matches-status').textContent =
      `${allMatches.length} matches · ${live} live · ${real} real from CricketData · tap any match to open it`;
    $('real-updated').textContent = data.liveData?.lastUpdated
      ? `Real fixtures updated ${new Date(data.liveData.lastUpdated).toLocaleTimeString()}${data.liveData.stale ? ' (stale cache)' : ''} · ${data.liveData.message || ''}`
      : (data.liveData?.message || '');
    const cur = allMatches.find((m) => m.id === currentMatchId);
    if (cur && cur.source !== 'live-api') { currentMatch = cur; renderHeroMeta(); }
    renderBrowser(!matchesLoaded); matchesLoaded = true;
    if (hashMatch.startsWith('live-')) openMatch(hashMatch, { scroll: false });
    if (hashMatch.startsWith('simcomp-') && !allMatches.some((m) => m.id === hashMatch)) openCompanionById(hashMatch);
  } catch {
    $('match-browser')?.setAttribute('aria-busy', 'false');
    $('match-ticker')?.setAttribute('aria-busy', 'false');
    if (!matchesLoaded) $('match-browser').innerHTML = '<div class="browser-empty empty-state"><strong>Matches could not load</strong><span>The simulator below is still live — the list retries automatically.</span></div>';
    $('matches-status').textContent = 'Match list unreachable right now — the simulator below is still live.';
  } finally { matchesInFlight = false; }
}
function renderHeroMeta() {
  if (!currentMatch) return;
  $('score-h').innerHTML = `${esc(currentMatch.teamA)} <span class="vs">vs</span> ${esc(currentMatch.teamB)}`;
  const badge = currentMatch.source === 'simulator-companion'
    ? 'SIMULATED COMPANION · NOT THE REAL SCORE' : 'DEMO SIMULATOR';
  $('hero-eyebrow').innerHTML = `${esc(fmtLabel(currentMatch.format))} · ${esc(currentMatch.venue || '')} · <span class="badge badge-demo">${badge}</span>`;
  if ($('poll-a')) $('poll-a').textContent = currentMatch.teamA;
  if ($('poll-b')) $('poll-b').textContent = currentMatch.teamB;
}
function openMatch(id, opts = {}) {
  const m = allMatches.find((x) => x.id === id);
  if (!m) return;
  history.replaceState(null, '', `#match=${encodeURIComponent(id)}`);
  if (m.source === 'live-api') return openRealMatch(m, opts);
  $('real-detail').hidden = true;
  $('match-view').hidden = false;
  if (id !== currentMatchId) switchSimulator(m);
  else { currentMatch = m; renderHeroMeta(); renderBrowser(); }
  if (opts.scroll !== false) $('match-view').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
}
function openRealMatch(m, opts = {}) {
  $('match-view').hidden = true;
  const el = $('real-detail');
  el.hidden = false;
  const innings = (m.innings || []).length ? `<div class="innings-list">${m.innings.map((i) => `
    <div class="innings-row"><span>${esc(i.inning)}</span><b>${i.runs}/${i.wickets}${i.overs ? ` <small>(${esc(i.overs)} ov)</small>` : ''}</b></div>`).join('')}</div>`
    : '<p class="muted">No innings score published yet for this fixture.</p>';
  $('real-detail-body').innerHTML = `
    <p class="eyebrow">${esc(fmtLabel(m.format))} · ${esc(m.venue || 'Venue TBC')} · <span class="badge badge-live">REAL · CRICKETDATA</span></p>
    <h2 id="real-detail-h">${esc(m.title)}</h2>
    <p class="real-status-line"><span class="mc-status ${esc(m.status)}">${m.status === 'live' ? '● LIVE' : esc(String(m.status || '').toUpperCase())}</span>
    ${m.date ? ` · ${esc(new Date(m.date).toLocaleString())}` : ''}</p>
    ${innings}
    ${m.statusText ? `<p class="equation">${esc(m.statusText)}</p>` : ''}
    <div id="real-scorecard"><p class="muted">Loading real scorecard…</p></div>
    <p class="muted small">Optional demo only: <button id="sim-companion-btn" type="button" class="linklike">simulated companion (not real)</button></p>`;
  $('sim-companion-btn')?.addEventListener('click', () => openSimulatorForReal(m));
  api(`/api/matches/${encodeURIComponent(m.id)}/real-detail`).then(d=>{
    const sc=d.scorecard&&d.scorecard.available&&d.scorecard.data&&d.scorecard.data.scorecard;
    const el2=$('real-scorecard'); if(!el2) return;
    if(!Array.isArray(sc)||!sc.length){el2.innerHTML='<p class="muted">Real scorecard not published by provider yet for this match.</p>';return;}
    el2.innerHTML=sc.map(inn=>`<h3>${esc(inn.inning||'Innings')}</h3>`+
      ((inn.batting||[]).length?`<table class="score-table"><tr><th>Batter</th><th>Dismissal</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>${inn.batting.map(b=>`<tr><td>${esc(b.batsman&&b.batsman.name||b.name||'')}</td><td>${esc(b['dismissal-text']||b.dismissal||'')}</td><td>${esc(b.r??'')}</td><td>${esc(b.b??'')}</td><td>${esc(b['4s']??'')}</td><td>${esc(b['6s']??'')}</td><td>${esc(b.sr??'')}</td></tr>`).join('')}</table>`:'')+
      ((inn.bowling||[]).length?`<table class="score-table"><tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th></tr>${inn.bowling.map(b=>`<tr><td>${esc(b.bowler&&b.bowler.name||b.name||'')}</td><td>${esc(b.o??'')}</td><td>${esc(b.m??'')}</td><td>${esc(b.r??'')}</td><td>${esc(b.w??'')}</td><td>${esc(b.eco??'')}</td></tr>`).join('')}</table>`:'')).join('')+
      `<p class="muted small">Real scorecard: CricketData.org. ${d.ballByBall&&d.ballByBall.available?'Real ball-by-ball returned by provider.':'Provider did not return ball-by-ball for this match on free access.'}</p>`;
  }).catch(()=>{const e=$('real-scorecard'); if(e)e.innerHTML='<p class="muted">Real scorecard unavailable right now.</p>';});
  renderBrowser();
  if (opts.scroll !== false) el.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
}
async function openSimulatorForReal(m) {
  const btn = $('sim-companion-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Starting simulator…'; }
  try {
    const { match } = await api(`/api/matches/${encodeURIComponent(m.id)}/simulator`);
    if (!allMatches.some((x) => x.id === match.id)) allMatches.unshift(match);
    openMatch(match.id);
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = '▶ Watch simulated ball-by-ball'; }
    $('matches-status').textContent = `Simulator could not start: ${e.message}`;
  }
}
async function openCompanionById(id) {
  try {
    const { match } = await api(`/api/matches/${encodeURIComponent(id)}/simulator`);
    if (!allMatches.some((x) => x.id === match.id)) allMatches.unshift(match);
    openMatch(match.id, { scroll: false });
  } catch { /* demo simulator stays live */ }
}
$('real-back')?.addEventListener('click', () => {
  $('real-detail').hidden = true;
  $('match-view').hidden = false;
  history.replaceState(null, '', `#match=${encodeURIComponent(currentMatchId)}`);
  document.querySelector('.browser')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
});
function switchSimulator(m) {
  currentMatchId = m.id;
  currentMatch = m;
  lastSeq = Number(seqMap()[m.id] || 0);
  seen = new Set(); ballHistory = []; state = null; displayedRuns = null;
  pausedQueue = []; renderPauseBtn(); // queued balls belong to the old match
  $('feed').innerHTML = '<li class="muted">Waiting for the first ball…</li>';
  $('chat').innerHTML = '<li class="muted">No messages yet. Say hello!</li>';
  $('scoreboard').innerHTML = '<div class="skeleton sk-score" aria-hidden="true"></div><p class="muted">Loading live score…</p>';
  renderHeroMeta(); renderBrowser(); renderScorebug(); // reset scorebug for the new match
  loadHistory(); refreshLeaderboard(); refreshPoll(); refreshSummary(); refreshInsights();
  api(`/api/matches/${currentMatchId}/chat`).then(({ messages }) => messages.forEach(addChat)).catch(() => {});
  connect();
}
let searchTimer = null;
$('match-search')?.addEventListener('input', () => {
  clearTimeout(searchTimer); // v21: one render per pause, not per keystroke
  searchTimer = setTimeout(() => renderBrowser(), 120);
});
document.querySelectorAll('.chip-filter').forEach((b) => b.addEventListener('click', () => {
  matchFilter = b.dataset.filter;
  document.querySelectorAll('.chip-filter').forEach((x) => x.classList.toggle('on', x === b));
  renderBrowser(true);
}));
document.querySelectorAll('.status-tab').forEach((b) => b.addEventListener('click', () => {
  statusFilter = b.dataset.status;
  document.querySelectorAll('.status-tab').forEach((x) => x.classList.toggle('on', x === b));
  renderBrowser(true);
}));

/* ---------- hero scoreboard + insights ---------- */
function renderScore(sb, fromCache = false) {
  state = sb;
  if (!sb.lastSeq) { $('scoreboard').innerHTML = '<p class="muted">Match starting…</p>'; return; }
  $('scoreboard').innerHTML = `
    <div class="score-team">${esc(sb.battingTeam)} · innings ${sb.innings}</div>
    <div class="score-big" id="score-big"><span id="score-runs">${displayedRuns ?? sb.runs}</span><span class="wkts">/${sb.wickets}</span></div>
    <div class="score-meta">
      <span class="chip"><b>${sb.overs}</b> overs</span>
      <span class="chip">Run rate <b>${sb.runRate}</b></span>
      <span class="chip">Ball <b>#${sb.lastSeq}</b></span>
    </div>`;
  countUp(sb.runs);
  $('mini-score').textContent = `${sb.battingTeam} ${sb.runs}/${sb.wickets}`;
  $('mini-meta').textContent = `${sb.overs} ov · RR ${sb.runRate}`;
  // v28: a cached render keeps its original saved-at stamp — re-saving
  // it as "now" would make an old score look fresh on the next boot.
  lastUpdateAt = fromCache ? (sb.savedAt || 0) : Date.now(); renderFreshness();
  document.title = `${sb.battingTeam} ${sb.runs}/${sb.wickets} (${sb.overs} ov) · Krikbuzz Live`;
  if (!fromCache) try { localStorage.setItem('krikbuzz-scorecard', JSON.stringify({ ...sb, savedAt: Date.now() })); } catch {}
  const nextOver = sb.ballsInOver === 0 ? sb.currentOver : sb.currentOver + 1;
  $('pred-target').textContent = `Predict runs in over ${nextOver + 1} (innings ${sb.innings}). 10 pts exact bucket, 3 adjacent. Locks when the over starts.`;
  $('pred-target').dataset.innings = sb.innings;
  $('pred-target').dataset.over = nextOver;
}
function ballChip(b, isNew) {
  const cls = b.wicket ? 'wicket' : b.runs === 6 ? 'six' : b.runs === 4 ? 'four' : b.runs === 0 && !b.extra ? 'dot' : '';
  const label = b.wicket ? 'W' : b.extra === 'wide' ? 'wd' : b.extra === 'noball' ? 'nb' : String(b.runs);
  const spoken = b.wicket ? 'wicket' : b.extra === 'wide' ? 'wide' : b.extra === 'noball' ? 'no ball' : `${b.runs} run${b.runs === 1 ? '' : 's'}`;
  // v27: insights last10 carries no over/ballInOver — never speak
  // "Over undefined.undefined" to screen readers; fall back to outcome.
  const where = Number.isInteger(b.over) && Number.isInteger(b.ballInOver)
    ? `Over ${b.over}.${b.ballInOver}` : null;
  return `<span class="ball-chip ${cls}${isNew ? ' ball-new' : ''}" role="listitem" aria-label="${where ? `${where}: ` : ''}${spoken}" title="${where || spoken}">${label}</span>`;
}
/* ---------- v24 broadcast scorebug: this over + innings progress ----------
   Both read only ballHistory / scoreboard state the client already has;
   no extra fetch, no API change. Extras (wd/nb) are deliveries in the
   over but never legal balls, exactly as the server counts them. */
const isLegalBall = (b) => b.legal !== false && !b.extra;
const FORMAT_MAX_OVERS = { T20: 20, ODI: 50, TEST: 90 };
function inningsMaxOvers(legalBalls) {
  const fmt = String(currentMatch?.format || '').toUpperCase();
  if (FORMAT_MAX_OVERS[fmt]) return FORMAT_MAX_OVERS[fmt];
  // Unknown format: infer the smallest cap the innings still fits in.
  return legalBalls > 300 ? 90 : legalBalls > 120 ? 50 : 20;
}
function renderScorebug(ins) {
  const balls = curInningsBalls();
  const legalFromBalls = balls.filter(isLegalBall).length;
  const sb = ins?.scoreboard || state;
  // Scoreboard wins when history is still loading/truncated; ball count
  // wins if the scoreboard lags a ball. Never mix innings.
  const sbMatches = sb && (!balls.length || !sb.innings || sb.innings === balls[balls.length - 1].innings);
  const legalBalls = sbMatches && Number.isFinite(sb.legalBalls)
    ? Math.max(sb.legalBalls, legalFromBalls) : legalFromBalls;
  const maxOvers = inningsMaxOvers(legalBalls);
  const isTest = String(currentMatch?.format || '').toUpperCase() === 'TEST' || maxOvers === 90;
  // --- innings progress, under the equation ---
  const bar = $('innings-progress-bar'), fill = $('innings-progress-fill'), text = $('innings-progress-text');
  if (bar && fill && text) {
    const cappedLegal = Math.min(legalBalls, maxOvers * 6);
    const overNow = Math.min(maxOvers, Math.floor(cappedLegal / 6) + (cappedLegal < maxOvers * 6 ? 1 : 0));
    const ballsLeft = Math.max(0, maxOvers * 6 - cappedLegal);
    const label = isTest
      ? `Over ${overNow} of ${maxOvers} · ${maxOvers}-over innings cap`
      : `Over ${overNow} of ${maxOvers} · ${ballsLeft} ball${ballsLeft === 1 ? '' : 's'} left in innings`;
    text.textContent = label;
    fill.style.width = `${maxOvers ? (cappedLegal / (maxOvers * 6)) * 100 : 0}%`;
    bar.setAttribute('aria-valuemax', String(maxOvers * 6));
    bar.setAttribute('aria-valuenow', String(cappedLegal));
    bar.setAttribute('aria-valuetext', label);
  }
  // --- THIS OVER strip, under Last 10 ---
  const strip = $('this-over'); if (!strip) return;
  const empty = '<span class="lbl">THIS OVER</span><span class="this-over-empty">New over — first ball coming</span>';
  if (!balls.length) { strip.innerHTML = empty; return; }
  const latest = balls[balls.length - 1];
  const overBalls = balls.filter((b) => b.over === latest.over);
  const overLegal = overBalls.filter(isLegalBall).length;
  const wickets = balls.filter((b) => b.wicket).length;
  const inningsDone = wickets >= 10 || legalFromBalls >= maxOvers * 6;
  // Between overs the broadcast bug resets; a finished innings keeps
  // its final over on show instead of promising a ball that won't come.
  if (overLegal >= 6 && !inningsDone) { strip.innerHTML = empty; return; }
  const overRuns = overBalls.reduce((s, b) => s + (b.runs || 0), 0);
  const bowler = [...overBalls].reverse().find((b) => b.bowler)?.bowler;
  strip.innerHTML = `<span class="lbl">THIS OVER</span>`
    + overBalls.map((b, i) => ballChip(b, i === overBalls.length - 1)).join('')
    + `<span class="this-over-meta">${overRuns} run${overRuns === 1 ? '' : 's'}${bowler ? ` · ${esc(bowler)}` : ''}</span>`;
}
/* Dot-ball / boundary share of legal balls this innings (Analyst only).
   Honest em dash until a legal ball exists — never a fabricated 0%. */
function inningsBallPercents() {
  const legal = curInningsBalls().filter(isLegalBall);
  if (!legal.length) return { legal: 0, dots: 0, boundaries: 0, dotPct: '—', boundaryPct: '—' };
  const dots = legal.filter((b) => b.runs === 0).length;
  const boundaries = legal.filter((b) => b.runs === 4 || b.runs === 6).length;
  const pct = (n) => `${((n / legal.length) * 100).toFixed(1)}%`;
  return { legal: legal.length, dots, boundaries, dotPct: pct(dots), boundaryPct: pct(boundaries) };
}
let lastInsights = null;
function renderInsights(ins, momentum) {
  lastInsights = ins;
  const wp = ins.winProbability;
  const batPct = Math.round(wp.batting * 100);
  $('wp-fill').style.width = `${batPct}%`;
  $('wp-a').textContent = `${state?.battingTeam || 'Batting'} ${batPct}%`;
  $('wp-b').textContent = `${100 - batPct}% ${state?.bowlingTeam || 'Bowling'}`;
  $('wp-basis').textContent = wp.basis || '';
  $('last10').innerHTML = '<span class="lbl">LAST 10</span>' + ins.last10.map((b, i) => ballChip(b, i === ins.last10.length - 1)).join('');
  const cards = [
    ins.target ? ['Target', ins.target, `need ${ins.needed} off ${ins.ballsLeft} balls`] : ['Projected', wp.projected ?? '—', wp.basis || ''],
    ins.requiredRate !== null && ins.requiredRate !== undefined
      ? ['Required RR', ins.requiredRate, `current ${ins.scoreboard.runRate}`]
      : ['Run rate', ins.scoreboard.runRate, `${ins.scoreboard.overs} overs`],
    ['Partnership', `${ins.partnership.runs}`, `${ins.partnership.balls} balls`],
    ['Top scorer', ins.topScorer ? ins.topScorer.name : '—', ins.topScorer ? `${ins.topScorer.runs} runs` : ''],
    ['Top bowler', ins.topBowler ? ins.topBowler.name : '—', ins.topBowler ? `${ins.topBowler.wickets} wkts` : 'no wickets yet'],
    ['Boundaries', ins.boundaries, 'fours + sixes'],
    // v24 Analyst-only: shares of legal balls, computed client-side.
    ...(() => { const p = inningsBallPercents(); return [
      ['Dot-ball %', p.dotPct, p.legal ? `${p.dots} dots of ${p.legal} legal balls` : 'no legal balls yet'],
      ['Boundary %', p.boundaryPct, p.legal ? `${p.boundaries} boundaries of ${p.legal} legal balls` : 'no legal balls yet'],
    ]; })(),
  ];
  const statHtml = ([k, v, s]) =>
    `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></div>`;
  // Essentials upfront (target/projected, run rate, partnership);
  // top scorer/bowler/boundaries are Analyst-mode detail.
  $('stat-grid').innerHTML = cards.slice(0, 3).map(statHtml).join('');
  const det = $('detailed-stats'); if (det) det.innerHTML = cards.slice(3).map(statHtml).join('');
  const eq = $('equation');
  if (eq) {
    if (ins.target && ins.needed > 0) {
      const wktsLeft = 10 - ins.scoreboard.wickets;
      eq.innerHTML = `<b>${esc(state?.battingTeam || 'Batting side')} need ${ins.needed} off ${ins.ballsLeft} balls</b> · ${wktsLeft} wickets in hand · RRR ${ins.requiredRate} vs CRR ${ins.scoreboard.runRate}`;
      eq.className = 'equation chase' + (ins.requiredRate > ins.scoreboard.runRate + 2 ? ' tense' : '');
    } else if (ins.target) {
      eq.textContent = ins.needed === 0 ? 'Target reached — chase complete.' : 'Innings complete.';
      eq.className = 'equation chase';
    } else {
      eq.innerHTML = `<b>${esc(state?.battingTeam || 'Batting side')} setting the target</b>${wp.projected ? ` · projected ${wp.projected}` : ''} · CRR ${ins.scoreboard.runRate}`;
      eq.className = 'equation';
    }
  }
  renderScorebug(ins); // v24: this-over strip + innings progress
  if (panelVisible('panel-analyst')) drawMomentum(momentum || []);
  else insightsDirty = true; // canvas redrawn on Analyst open
  if (panelVisible('panel-commentary') || panelVisible('panel-analyst')) renderModeBriefs();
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
  grad.addColorStop(0, 'rgba(232,193,90,.5)'); grad.addColorStop(1, 'rgba(16,217,163,.03)');
  ctx.beginPath(); points.forEach((p, i) => i ? ctx.lineTo(x(i), y(p.winProb)) : ctx.moveTo(x(i), y(p.winProb)));
  ctx.lineTo(x(points.length - 1), h - 8); ctx.lineTo(x(0), h - 8); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath(); points.forEach((p, i) => i ? ctx.lineTo(x(i), y(p.winProb)) : ctx.moveTo(x(i), y(p.winProb)));
  ctx.strokeStyle = '#e8c15a'; ctx.lineWidth = 2.5; ctx.stroke();
  points.forEach((p, i) => {
    if (p.wicket) { ctx.fillStyle = '#fb7185'; ctx.beginPath(); ctx.arc(x(i), y(p.winProb), 4, 0, 7); ctx.fill(); }
    if (p.runs === 6) { ctx.fillStyle = '#e8c15a'; ctx.beginPath(); ctx.arc(x(i), y(p.winProb), 3.5, 0, 7); ctx.fill(); }
  });
}
let insightsTimer = null, insightsInFlight = false, insightsPending = false;
function refreshInsights() {
  clearTimeout(insightsTimer);
  insightsTimer = setTimeout(async () => {
    if (insightsInFlight) { insightsPending = true; return; } // coalesce
    insightsInFlight = true;
    try {
      // v21: ONE fetch feeds score insights + v7 + v8 (was two
      // identical requests per ball).
      const data = await api(`/api/matches/${currentMatchId}/insights`);
      lastInsightsData = data;
      renderInsights(data.insights, data.momentum);
      if (panelVisible('panel-commentary') || panelVisible('panel-analyst')) {
        renderV7(data);
        if (panelVisible('panel-analyst')) renderV8(data); else insightsDirty = true;
      } else insightsDirty = true;
    } catch { /* keep last shown; offline scorecard remains */ }
    insightsInFlight = false;
    if (insightsPending) { insightsPending = false; refreshInsights(); }
  }, 250);
}
async function refreshSummary() {
  try {
    const { summary } = await api(`/api/matches/${currentMatchId}/summary`);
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


/* ---------- v6 visualisations: wagon / manhattan / worm / players / timeline ---------- */
function countUp(target) {
  const el = $('score-runs'); if (!el) return;
  const from = displayedRuns ?? target;
  displayedRuns = target;
  if (reducedMotion || from === target) { el.textContent = target; return; }
  $('score-big')?.classList.remove('bump'); void $('score-big')?.offsetWidth;
  $('score-big')?.classList.add('bump');
  const t0 = performance.now();
  (function step(t) {
    const k = Math.min(1, (t - t0) / 550);
    el.textContent = Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step);
  })(t0);
}
function trackBall(ball) {
  if (ballHistory.length && ball.epoch !== ballHistory[ballHistory.length - 1].epoch) ballHistory.length = 0;
  if (!ballHistory.some((b) => b.seq === ball.seq)) ballHistory.push(ball);
  ballHistory.sort((a, b) => a.seq - b.seq);
  if (ballHistory.length > 600) ballHistory.splice(0, ballHistory.length - 600);
  scheduleViz();
}
const curInningsBalls = () => {
  if (!ballHistory.length) return [];
  const last = ballHistory[ballHistory.length - 1];
  return ballHistory.filter((b) => b.innings === last.innings);
};
/* Deterministic shot angle from seq so wagon wheel is stable across replays. */
function shotAngle(ball) {
  let h = ball.seq * 2654435761 % 360;
  if (ball.runs === 6) h = (h % 200) - 100;            // lofted: mostly straight-ish arc
  if (ball.runs === 4) h = 40 + (h % 260);             // boundaries spread square/behind
  return (h - 90) * Math.PI / 180;
}
let vizScheduled = false;
function scheduleViz() {
  if (vizScheduled) return; // replay bursts collapse to one chart render
  vizScheduled = true;
  requestAnimationFrame(() => { vizScheduled = false; renderViz(); });
}
function renderViz() {
  // v21: only render what is on screen. Analyst charts (the heavy
  // SVG rebuilds) wait until Analyst opens; players are Live-only.
  if (panelVisible('panel-live')) renderPlayers();
  if (panelVisible('panel-analyst')) {
    renderWagon(); renderManhattan(); renderWorm(); renderTimeline();
    vizDirty = false;
  } else vizDirty = true;
  if (panelVisible('panel-commentary') || panelVisible('panel-analyst')) renderModeBriefs();
}
function renderWagon() {
  const svg = $('wagon'); if (!svg) return;
  // v19: wagon wheel IS the ground map — same 400x400 field geometry
  // as the commentator diagram, scaled by 0.65. Striker at (130,155),
  // off side right, leg side left, third man/fine leg behind square.
  const S = 0.65, X = (x) => (x * S).toFixed(1), Y = (y) => (y * S).toFixed(1);
  const labels = [
    ['LONG OFF', 258, 26], ['LONG ON', 142, 26], ['COW CORNER', 66, 62],
    ['DEEP COVER', 366, 122, 'end'], ['DEEP POINT', 378, 192, 'end'],
    ['THIRD MAN', 309, 352], ['FINE LEG', 91, 352],
    ['DEEP SQ LEG', 22, 192, 'start'], ['DEEP MIDWKT', 34, 122, 'start'],
  ].map(([t, x, y, a]) => `<text x="${X(x)}" y="${Y(y)}" text-anchor="${a || 'middle'}"
      fill="rgba(255,248,225,.6)" font-size="7.5" font-weight="700">${t}</text>`).join('');
  let g = `<circle cx="130" cy="130" r="${186 * S}" fill="rgba(10,90,64,.35)" stroke="rgba(232,193,90,.5)"/>
    <path d="M${X(108)} ${Y(150)} A${92 * S} ${92 * S} 0 0 1 ${X(292)} ${Y(150)} L${X(292)} ${Y(250)} A${92 * S} ${92 * S} 0 0 1 ${X(108)} ${Y(250)} Z"
      fill="none" stroke="rgba(255,248,225,.3)" stroke-dasharray="4 5"/>
    <rect x="${X(186)}" y="${Y(138)}" width="${28 * S}" height="${124 * S}" fill="#c9ad6d"/>
    <line x1="${X(172)}" y1="${Y(238)}" x2="${X(228)}" y2="${Y(238)}" stroke="#fff" stroke-width="1.6"/>
    <text x="${X(322)}" y="${Y(372)}" text-anchor="middle" fill="rgba(255,248,225,.45)" font-size="7" font-weight="700">OFF SIDE</text>
    <text x="${X(78)}" y="${Y(372)}" text-anchor="middle" fill="rgba(255,248,225,.45)" font-size="7" font-weight="700">LEG SIDE</text>
    ${labels}`;
  for (const b of curInningsBalls()) {
    if (!b.runs && !b.wicket) continue;
    // Shot endpoint = the exact named zone commentary announced.
    let x, y;
    if (b.shot) { x = b.shot.x * S; y = b.shot.y * S; }
    else {
      const a = shotAngle(b), len = b.wicket ? 38 : 118 * (0.35 + b.runs * 0.105);
      x = 130 + Math.cos(a) * len; y = 155 + Math.sin(a) * len;
    }
    const col = b.wicket ? '#fb4d6d' : b.runs === 6 ? '#d97706' : b.runs === 4 ? '#38bdf8' : '#10d9a3';
    g += `<line x1="130" y1="${Y(238)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${col}" stroke-width="${b.runs >= 4 ? 2.4 : 1.4}" opacity=".8"/>
          <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${b.runs >= 4 ? 4 : 2.6}" fill="${col}"/>`;
  }
  svg.innerHTML = g;
  const wsum = $('wagon-summary');
  if (wsum) wsum.textContent = wagonSummary(curInningsBalls());
}
function oversOf(balls) {
  const map = new Map();
  for (const b of balls) {
    if (!map.has(b.over)) map.set(b.over, { over: b.over, runs: 0, wickets: 0, balls: [] });
    const o = map.get(b.over); o.runs += b.runs; o.wickets += b.wicket ? 1 : 0; o.balls.push(b);
  }
  return [...map.values()].sort((a, b) => a.over - b.over);
}
/* ---------- v26 Analyst chart clarity ----------
   Broadcast charts are read at a glance: Manhattan wicket dots sit
   ABOVE the bar (they used to hide under the axis, on top of the over
   number), a dashed average-over line gives every bar a reference,
   over labels thin out for ODI/Test so a phone never shows 50 numbers
   colliding, and the worm draws every innings — Test innings 3 and 4
   included — with wicket dots and labelled endpoints. Each chart also
   gets a plain-text summary (best over, same-stage worm comparison,
   boundary share) for glanceability and screen readers. Summaries are
   deliberately NOT live regions: they change every ball. All computed
   from ballHistory already on the client; API contract unchanged. */
function manhattanSummary(overs) {
  if (!overs.length) return 'Manhattan appears once the first over is bowled.';
  const total = overs.reduce((a, o) => a + o.runs, 0);
  const wkts = overs.reduce((a, o) => a + o.wickets, 0);
  const best = overs.reduce((a, o) => (o.runs > a.runs ? o : a), overs[0]);
  return `Best over ${best.runs} (over ${best.over + 1}) · average ${(total / overs.length).toFixed(1)} a over`
    + ` · ${wkts} wicket${wkts === 1 ? '' : 's'} marked above the bars`
    + ` · ${total} runs from ${overs.length} over${overs.length === 1 ? '' : 's'} started.`;
}
function wormSummary(series) {
  const live = series.filter((s) => s.points.length);
  if (!live.length) return 'Worm appears once the first over is bowled.';
  const cur = live[live.length - 1], last = cur.points[cur.points.length - 1];
  let text = `Innings ${cur.innings}: ${last.cum} after over ${last.over + 1}.`;
  const prev = live[live.length - 2];
  if (prev) {
    const same = [...prev.points].reverse().find((pt) => pt.over <= last.over);
    if (same) {
      const diff = last.cum - same.cum;
      text += diff === 0
        ? ` Level with innings ${prev.innings} at the same stage (${same.cum}).`
        : ` ${Math.abs(diff)} ${diff > 0 ? 'ahead of' : 'behind'} innings ${prev.innings} at the same stage (${same.cum}).`;
    }
  }
  return text;
}
function wagonSummary(balls) {
  if (!balls.length) return 'Wagon wheel fills in as shots are played.';
  const fours = balls.filter((b) => b.runs === 4 && !b.extra).length;
  const sixes = balls.filter((b) => b.runs === 6 && !b.extra).length;
  const total = balls.reduce((a, b) => a + b.runs, 0);
  const boundaryRuns = fours * 4 + sixes * 6;
  const share = total ? Math.round((boundaryRuns / total) * 100) : 0;
  return `${fours} four${fours === 1 ? '' : 's'} and ${sixes} six${sixes === 1 ? '' : 'es'}`
    + ` · ${boundaryRuns} of ${total} runs (${share}%) in boundaries this innings.`;
}
const WORM_COLOURS = ['#e8c15a', '#10d9a3', '#38bdf8', '#fb4d6d'];
function renderManhattan() {
  const svg = $('manhattan'); if (!svg) return;
  const overs = oversOf(curInningsBalls());
  const sum = $('manhattan-summary');
  if (sum) sum.textContent = manhattanSummary(overs);
  const W = 340, H = 200, base = H - 26, max = Math.max(12, ...overs.map((o) => o.runs));
  const bw = Math.max(2, Math.min(26, (W - 30) / Math.max(overs.length, 1) - 4));
  const y = (v) => base - (v / max) * (base - 36); // headroom for label + wicket dot
  let g = '';
  const step = max > 24 ? 10 : 6; // gridlines a fan can judge a bar against
  for (let v = step; v <= max; v += step) {
    g += `<line x1="8" y1="${y(v)}" x2="${W - 8}" y2="${y(v)}" stroke="rgba(255,248,225,.14)"/>
      <text x="${W - 10}" y="${y(v) - 3}" text-anchor="end" fill="rgba(255,248,225,.45)" font-size="8">${v}</text>`;
  }
  g += `<line x1="8" y1="${base}" x2="${W - 8}" y2="${base}" stroke="rgba(255,248,225,.35)"/>`;
  if (overs.length) { // dashed average-over reference line
    const avg = overs.reduce((a, o) => a + o.runs, 0) / overs.length;
    g += `<line x1="8" y1="${y(avg)}" x2="${W - 8}" y2="${y(avg)}" stroke="rgba(255,248,225,.65)" stroke-dasharray="5 4"/>
      <text x="10" y="${y(avg) - 4}" fill="rgba(255,248,225,.75)" font-size="8.5" font-weight="700">avg ${avg.toFixed(1)}</text>`;
  }
  const labelStep = overs.length > 40 ? 10 : overs.length > 20 ? 5 : 1;
  overs.forEach((o, i) => {
    const h = base - y(o.runs);
    const x = 14 + i * ((W - 28) / Math.max(overs.length, 1));
    const hot = o.runs >= 12;
    g += `<rect x="${x}" y="${base - h}" width="${bw}" height="${h}" rx="4"
      fill="${hot ? 'url(#mgold)' : 'rgba(16,217,163,.75)'}"><title>Over ${o.over + 1}: ${o.runs} runs${o.wickets ? `, ${o.wickets} wicket${o.wickets === 1 ? '' : 's'}` : ''}</title></rect>`;
    if (bw >= 12 || hot) {
      g += `<text x="${x + bw / 2}" y="${base - h - 5}" text-anchor="middle" fill="#e8c15a" font-size="10" font-weight="800">${o.runs}</text>`;
    }
    if ((o.over + 1) % labelStep === 0 || i === 0) {
      g += `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" fill="rgba(255,248,225,.6)" font-size="9">${o.over + 1}</text>`;
    }
    if (o.wickets) { // dot above the bar, clear of the axis and over number
      g += `<circle cx="${x + bw / 2}" cy="${base - h - (bw >= 12 || hot ? 19 : 9)}" r="3.5" fill="#fb4d6d" stroke="rgba(0,0,0,.35)"/>`;
    }
  });
  svg.innerHTML = `<defs><linearGradient id="mgold" x1="0" y1="1" x2="0" y2="0">
    <stop offset="0" stop-color="#b8860b"/><stop offset="1" stop-color="#ffe9a8"/></linearGradient></defs>` + g;
}
function renderWorm() {
  const svg = $('worm'); if (!svg) return;
  const W = 340, H = 150, base = H - 22;
  // Every innings present in history — a Test's 3rd/4th innings too.
  const innings = [...new Set(ballHistory.map((b) => b.innings))].sort((a, b) => a - b);
  const series = innings.map((inn) => {
    let cum = 0;
    return { innings: inn, points: oversOf(ballHistory.filter((b) => b.innings === inn))
      .map((o) => ({ over: o.over, cum: cum += o.runs, wickets: o.wickets })) };
  }).filter((s2) => s2.points.length);
  const sum = $('worm-summary');
  if (sum) sum.textContent = wormSummary(series);
  const legend = $('worm-legend');
  if (legend) {
    legend.innerHTML = (series.length ? series : [{ innings: 1 }, { innings: 2 }])
      .map((s2) => `<i class="line" style="background:${WORM_COLOURS[(s2.innings - 1) % 4]}"></i>Innings ${s2.innings}`).join(' ');
  }
  const max = Math.max(60, ...series.flatMap((s2) => s2.points.map((p) => p.cum)));
  const maxOv = ({ T20: 19, ODI: 49, TEST: 89 })[String(currentMatch?.format || 'T20').toUpperCase()] || 19;
  const x = (ov) => 14 + (ov / maxOv) * (W - 44); // room for endpoint labels
  const y = (v) => base - (v / max) * (base - 16);
  let g = `<line x1="8" y1="${base}" x2="${W - 8}" y2="${base}" stroke="rgba(255,248,225,.35)"/>
    <text x="${W - 10}" y="14" text-anchor="end" fill="rgba(255,248,225,.6)" font-size="9">${max} runs</text>`;
  series.forEach((s2) => {
    const col = WORM_COLOURS[(s2.innings - 1) % 4];
    const pts = s2.points.map((p) => `${x(p.over)},${y(p.cum)}`).join(' ');
    g += `<polyline points="${pts}" fill="none" stroke="${col}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
    for (const p of s2.points) {
      if (p.wickets) g += `<circle cx="${x(p.over)}" cy="${y(p.cum)}" r="3" fill="#fb4d6d" stroke="rgba(0,0,0,.35)"><title>Innings ${s2.innings}, over ${p.over + 1}: wicket at ${p.cum}</title></circle>`;
    }
    const last = s2.points[s2.points.length - 1];
    g += `<circle cx="${x(last.over)}" cy="${y(last.cum)}" r="4.5" fill="${col}"/>
      <text x="${x(last.over) + 8}" y="${y(last.cum) + 3}" fill="${col}" font-size="9.5" font-weight="800">${last.cum}</text>`;
  });
  svg.innerHTML = g;
}
function playerCards() {
  const balls = curInningsBalls();
  const bat = {}, bowl = {};
  for (const b of balls) {
    bat[b.batter] ??= { name: b.batter, runs: 0, balls: 0, form: [] };
    if (b.legal) { bat[b.batter].balls++; bat[b.batter].form.push(b); }
    if (!b.extra) bat[b.batter].runs += b.runs;
    bowl[b.bowler] ??= { name: b.bowler, wickets: 0, runs: 0, balls: 0, form: [] };
    bowl[b.bowler].wickets += b.wicket ? 1 : 0; bowl[b.bowler].runs += b.runs;
    if (b.legal) { bowl[b.bowler].balls++; bowl[b.bowler].form.push(b); }
  }
  const topBat = Object.values(bat).sort((a, b) => b.runs - a.runs)[0];
  const last = balls[balls.length - 1];
  const curBat = last ? bat[last.batter] : null;
  const curBowl = last ? bowl[last.bowler] : null;
  return { topBat, curBat, curBowl };
}
function formDots(form) {
  return `<div class="form-dots">${form.slice(-6).map((b) =>
    `<i class="${b.wicket ? 'w' : b.runs === 6 ? 's' : b.runs === 4 ? 'f' : ''}">${b.wicket ? 'W' : b.runs}</i>`).join('')}</div>`;
}
/* ---------- v25 at-the-crease glanceability ----------
   Live-score UX research: partnership belongs beside the batters, fall
   of wickets stays compact near the top, and numbers sit in stable
   tabular columns so a refresh never shoves the layout. Everything is
   computed from ballHistory already on the client — no extra fetch,
   API contract unchanged. Deliberately NOT a live region: this updates
   every ball and must not talk over the fan; announcements stay on the
   v20 announcer. */
function milestoneNote(runs) {
  if (runs >= 100) return 'Hundred up';
  if (runs >= 50) return `Fifty up · ${100 - runs} away from a hundred`;
  return `${50 - runs} away from a fifty`;
}
function creaseContext(balls) {
  let total = 0; const fow = [];
  for (const b of balls) {
    total += b.runs || 0;
    // scoreAfter keeps wicket number + team total exact even when the
    // client history window starts mid-innings (long Test innings).
    if (b.wicket) fow.push(`${b.scoreAfter?.wickets || fow.length + 1}-${b.scoreAfter?.runs ?? total} (${b.batter}, ${b.over}.${b.ballInOver} ov)`);
  }
  // Current stand: runs/legal balls since the last wicket, as the
  // server's insights partnership counts it.
  const stand = { runs: 0, balls: 0 };
  for (let i = balls.length - 1; i >= 0; i--) {
    if (balls[i].wicket) break;
    stand.runs += balls[i].runs || 0;
    if (isLegalBall(balls[i])) stand.balls += 1;
  }
  const standRate = stand.balls ? (stand.runs / (stand.balls / 6)).toFixed(2) : '—';
  const standLabel = stand.runs >= 100 ? ' · hundred stand' : stand.runs >= 50 ? ' · fifty stand' : '';
  return { fow, stand, standRate, standLabel };
}
function renderPlayers() {
  const el = $('players'); if (!el) return;
  const { topBat, curBat, curBowl } = playerCards();
  if (!curBat) { el.innerHTML = '<p class="muted">Player cards load with the innings…</p>'; return; }
  const sr = curBat.balls ? Math.round(curBat.runs / curBat.balls * 100) : 0;
  const econ = curBowl.balls ? (curBowl.runs / (curBowl.balls / 6)).toFixed(2) : '—';
  el.innerHTML = `
    <div class="player"><svg class="px px-avatar" aria-hidden="true"><use href="#px-batter"/></svg><div class="role">On strike</div><div class="name">${esc(curBat.name)}</div>
      <div class="fig">${curBat.runs}<small> (${curBat.balls}) · SR ${sr}</small></div><div class="milestone">${milestoneNote(curBat.runs)}</div>${formDots(curBat.form)}</div>
    <div class="player"><svg class="px px-avatar" aria-hidden="true"><use href="#px-bowler"/></svg><div class="role">Bowling now</div><div class="name">${esc(curBowl.name)}</div>
      <div class="fig">${curBowl.wickets}<small>/${curBowl.runs} · ${Math.floor(curBowl.balls / 6)}.${curBowl.balls % 6} ov · Econ ${econ}</small></div><div class="milestone">${curBowl.wickets >= 5 ? 'Five-for up' : `${5 - curBowl.wickets} away from a five-for`}</div>${formDots(curBowl.form)}</div>
    <div class="player"><svg class="px px-avatar" aria-hidden="true"><use href="#px-trophy"/></svg><div class="role">Top scorer</div><div class="name">${esc(topBat.name)}</div>
      <div class="fig">${topBat.runs}<small> (${topBat.balls})</small></div><div class="milestone">${milestoneNote(topBat.runs)}</div>${formDots(topBat.form)}</div>`;
  const ctxEl = $('crease-context');
  if (ctxEl) {
    const { fow, stand, standRate, standLabel } = creaseContext(curInningsBalls());
    ctxEl.innerHTML = `<p class="crease-stand"><b>Partnership ${stand.runs}</b> (${stand.balls} balls · ${standRate} an over${standLabel})</p>`
      + `<p class="crease-fow"><span>Fall of wickets</span>${fow.length ? esc(fow.join(' · ')) : 'No wickets yet this innings.'}</p>`;
  }
}
function renderTimeline() {
  const el = $('timeline'); if (!el) return;
  const overs = oversOf(curInningsBalls());
  if (!overs.length) return;
  el.innerHTML = overs.map((o) => `<div class="over-card">
    <div class="ov">OVER ${o.over + 1}${o.wickets ? ` · ${o.wickets}W` : ''}</div>
    <div class="runs">${o.runs}</div>
    <div class="balls">${o.balls.map((b) =>
      `<i class="${b.wicket ? 'w' : b.runs === 6 ? 's' : b.runs === 4 ? 'f' : ''}">${b.wicket ? 'W' : b.extra ? 'x' : b.runs}</i>`).join('')}</div>
  </div>`).join('');
  el.scrollLeft = el.scrollWidth;
}
/* Pitch trajectory: bowler (top) -> bounce -> shot direction by runs. */
function animateTrajectory(ball) {
  // v17: the shot lands on the named field — trail + zone for commentators.
  if (fieldData && ball.shot) {
    fieldData = { ...fieldData, lastShot: ball.shot };
    renderField();
  }
  if (navigator.vibrate && (ball.runs >= 4 || ball.wicket)) navigator.vibrate(ball.wicket ? [40, 30, 40] : 25);
}
/* Confetti: six / wicket / correct prediction (win) / new badge. */
function confettiBurst(kind) {
  if (reducedMotion || dataSaver) return;
  const cv = $('confetti'), ctx = cv.getContext('2d');
  cv.width = innerWidth; cv.height = innerHeight;
  const palettes = {
    wicket: ['#fb4d6d', '#e8c15a', '#fff8e1'],
    win: ['#35c98a', '#f0b93e', '#ffffff', '#5db3e8'],
    badge: ['#f0b93e', '#ffe9a8', '#35c98a', '#ffffff'],
    six: ['#e8c15a', '#10d9a3', '#ffe9a8', '#d97706'],
  };
  const cols = palettes[kind === true ? 'wicket' : kind] || palettes.six;
  const count = kind === 'win' || kind === 'badge' ? 150 : 90;
  const parts = Array.from({ length: count }, () => ({
    x: innerWidth / 2 + (Math.random() - .5) * innerWidth * .5, y: innerHeight * .32,
    vx: (Math.random() - .5) * 11, vy: -Math.random() * 11 - 4,
    s: Math.random() * 8 + 4, r: Math.random() * Math.PI, vr: (Math.random() - .5) * .3,
    c: cols[Math.floor(Math.random() * cols.length)],
  }));
  const t0 = performance.now();
  (function frame(t) {
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.vy += .32; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
      ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
    }
    if (t - t0 < (count > 90 ? 2300 : 1600)) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, cv.width, cv.height);
  })(t0);
}
async function loadHistory() {
  try {
    const { balls } = await api(`/api/matches/${currentMatchId}/balls?since=0`);
    const epoch = balls[balls.length - 1]?.epoch;
    balls.filter((b) => b.epoch === epoch).slice(-300).forEach((b) => {
      if (!ballHistory.some((x) => x.seq === b.seq)) ballHistory.push(b);
    });
    ballHistory.sort((a, b) => a.seq - b.seq);
    scheduleViz(); renderScorebug();
  } catch { /* live balls will build the charts */ }
}

/* ---------- feed / chat / leaderboard ---------- */
function addBall(ball) {
  if (ball.matchId && ball.matchId !== currentMatchId) return;
  if (seen.has(ball.seq)) return;
  seen.add(ball.seq);
  trackBall(ball);
  lastSeq = Math.max(lastSeq, ball.seq);
  try { const map = seqMap(); map[currentMatchId] = lastSeq; localStorage.setItem('krikbuzz-seq-map', JSON.stringify(map)); } catch {}
  const feed = $('feed');
  feed.querySelector('.muted')?.remove();
  const li = document.createElement('li');
  li.id = `ball-${ball.seq}`;
  li.className = 'ball-in' + (ball.wicket ? ' wicket-li' : ball.runs >= 4 ? ' boundary-li' : '');
  if (!ball.replay && (ball.runs === 6 || ball.wicket)) li.classList.add('ball-big');
  li.innerHTML = `<span class="over-tag">${ball.over}.${ball.ballInOver}</span><span class="comm">${esc(ball.commentary)}</span>`;
  feed.prepend(li);
  while (feed.children.length > 40) feed.lastChild.remove();
  if (ball.scoreAfter) renderScore({ ...state, ...ball.scoreAfter, innings: ball.innings,
    battingTeam: ball.battingTeam, bowlingTeam: ball.bowlingTeam, lastSeq: ball.seq,
    legalBalls: Number(ball.scoreAfter.overs.split('.')[0]) * 6 + Number(ball.scoreAfter.overs.split('.')[1]),
    currentOver: Number(ball.scoreAfter.overs.split('.')[0]),
    ballsInOver: Number(ball.scoreAfter.overs.split('.')[1]) });
  renderScorebug(); // v24: update this-over/progress on the ball, not after insights
  if (!ball.replay) { animateStage(ball); animateTrajectory(ball); if (ball.runs === 6 || ball.wicket) confettiBurst(ball.wicket ? 'wicket' : 'six'); }
  if (ball.wicket && !ball.replay) notifyWicket(ball);
  if (!ball.replay && (ball.wicket || ball.runs >= 4)) announce(ball.commentary);
  else if (!ball.replay && ball.legal && ball.ballInOver === 6 && ball.scoreAfter)
    announce(`End of over ${ball.over + 1}. ${ball.battingTeam} ${ball.scoreAfter.runs} for ${ball.scoreAfter.wickets}.`);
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
/* ---------- v15 gamification: XP, streaks, badges, animated board ---------- */
const prevRanks = new Map(); const prevPoints = new Map();
let knownBadges = null; let toastTimer = null;
function rewardToast(html, kind) {
  const el = $('reward-toast'); if (!el) return;
  el.innerHTML = html; el.className = `reward-toast show ${kind || ''}`; el.hidden = false;
  announce(el.textContent);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove('show'); setTimeout(() => { el.hidden = true; }, 350); }, 4200);
}
function renderGameCard(me) {
  const ring = $('level-ring'); if (!ring) return;
  if (!me) {
    $('level-num').textContent = '1'; $('xp-label').textContent = '0 XP';
    $('xp-fill').style.width = '0%'; $('xp-bar').setAttribute('aria-valuenow', '0');
    $('streak-pill').hidden = true;
    $('badge-shelf').innerHTML = '<span class="muted small">Badges: 🎯 First Exact · 🔥 On Fire · 🎩 Hat-trick Hero · 💯 Century Club</span>';
    return;
  }
  $('level-num').textContent = me.level;
  ring.style.setProperty('--xp-pct', `${me.xpIntoLevel}%`);
  ring.setAttribute('aria-label', `Level ${me.level}, ${me.xp} XP`);
  $('xp-label').textContent = `${me.xp} XP`;
  const fill = $('xp-fill');
  fill.style.width = '0%';
  requestAnimationFrame(() => { fill.style.width = `${me.xpIntoLevel}%`; });
  $('xp-bar').setAttribute('aria-valuenow', String(me.xpIntoLevel));
  $('streak-pill').hidden = me.streak < 2;
  $('streak-num').textContent = me.streak;
  $('xp-next').textContent = `${me.xpToNextLevel} XP to level ${me.level + 1}`
    + (me.nextBadge ? ` · Next badge: ${me.nextBadge.icon} ${me.nextBadge.label}` : ' · All badges earned!');
  $('badge-shelf').innerHTML = me.badges.length
    ? me.badges.map((b) => `<span class="earned-badge" title="${esc(b.label)}">${b.icon} ${esc(b.label)}</span>`).join('')
    : '<span class="muted small">No badges yet — nail an exact bucket for 🎯 First Exact.</span>';
  // celebrate newly earned badges (not on first load)
  const ids = new Set(me.badges.map((b) => b.id));
  if (knownBadges) {
    const fresh = me.badges.filter((b) => !knownBadges.has(b.id));
    if (fresh.length) {
      confettiBurst('badge');
      rewardToast(`🏅 Badge unlocked: <b>${fresh[0].icon} ${esc(fresh[0].label)}</b>`, 'badge');
    }
  }
  knownBadges = ids;
}
async function refreshLeaderboard(force) {
  // v21: no per-ball fetch for a hidden Predict panel; catch up on open.
  if (!force && !panelVisible('panel-predictions')) { leaderboardDirty = true; return; }
  leaderboardDirty = false;
  try {
    const { leaderboard } = await api(`/api/matches/${currentMatchId}/leaderboard`);
    const maxXp = Math.max(1, ...leaderboard.map((r) => r.xp || 0));
    const medals = ['👑', '🥈', '🥉'];
    $('leaderboard').innerHTML = leaderboard.length
      ? leaderboard.map((r, i) => {
          const moved = prevRanks.has(r.userId) && prevRanks.get(r.userId) > i;
          const gained = prevPoints.has(r.userId) && r.points > prevPoints.get(r.userId);
          return `<li class="lb-row${moved ? ' lb-up' : ''}${user && r.userId === user.id ? ' lb-me' : ''}" style="--i:${i}">
            <span class="lb-rank">${medals[i] || i + 1}</span>
            <span class="lb-main"><b>${esc(r.name)}</b>${r.streak >= 2 ? ` <span class="lb-streak">🔥${r.streak}</span>` : ''}
              <small>Lv ${r.level} · ${r.correct} exact ${r.badges.map((b) => b.icon).join('')}</small>
              <span class="lb-xpbar"><i style="width:${Math.round((r.xp / maxXp) * 100)}%"></i></span></span>
            <span class="lb-pts${gained ? ' pts-gain' : ''}">${r.points} pts<small>${r.xp} XP</small></span></li>`;
        }).join('')
      : '<li class="muted">No scored predictions yet — be the first on the board.</li>';
    leaderboard.forEach((r, i) => { prevRanks.set(r.userId, i); prevPoints.set(r.userId, r.points); });
    renderGameCard(user ? leaderboard.find((r) => r.userId === user.id) : null);
  } catch { /* keep last shown */ }
}
function onPredictionResult(results) {
  const mine = user && results.find((r) => r.userId === user.id);
  refreshLeaderboard(true); // badge/XP celebration even off-panel
  if (!mine) return;
  if (mine.points === 10) {
    confettiBurst('win');
    rewardToast(`🎯 <b>Exact!</b> Over went for ${mine.actualRuns} — <b>+${mine.xpEarned} XP</b>`, 'win');
    if (navigator.vibrate) navigator.vibrate([30, 40, 30]);
  } else if (mine.points === 3) {
    confettiBurst('badge');
    rewardToast(`👏 Close! Over went for ${mine.actualRuns} — <b>+${mine.xpEarned} XP</b>`, 'close');
  } else {
    rewardToast(`Over went for ${mine.actualRuns}. Streak reset — next over, next chance.`, 'miss');
  }
}
function connect() {
  const tokenAtStart = ++wsToken;
  if (wsRef) { try { wsRef.close(); } catch {} wsRef = null; }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?matchId=${encodeURIComponent(currentMatchId)}&since=${lastSeq}`);
  wsRef = ws;
  ws.onopen = () => { wsRetry = 0; if (tokenAtStart === wsToken) setConn(`Live · ${currentMatch ? fmtLabel(currentMatch.format) + (currentMatch.source === 'simulator-companion' ? ' simulated companion' : ' simulator') : 'simulator'}`, 'live'); };
  ws.onmessage = (ev) => {
    if (tokenAtStart !== wsToken) return;
    const msg = JSON.parse(ev.data);
    if (msg.type === 'hello') {
      if (msg.match) { currentMatch = msg.match; renderHeroMeta(); }
      if (!updatesPaused) { renderScore(msg.scoreboard); renderScorebug(); refreshInsights(); refreshSummary(); }
    }
    if (msg.type === 'ball') {
      if (updatesPaused) {
        if (!seen.has(msg.seq) && !pausedQueue.some((b) => b.seq === msg.seq)) pausedQueue.push(msg);
        renderPauseBtn(); renderFreshness();
      } else { addBall(msg); refreshLeaderboard(); }
    }
    if (msg.type === 'prediction-result') onPredictionResult(msg.results || []);
    if (msg.type === 'chat') addChat(msg);
    if (msg.type === 'poll') refreshPoll();
    if (msg.type === 'summary') renderSummary(msg.summary);
    if (msg.type === 'commentary') {
      const el = document.querySelector(`#ball-${msg.seq} .comm`);
      if (el) el.textContent = msg.commentary;
    }
  };
  ws.onclose = () => {
    if (tokenAtStart !== wsToken) return; // intentional switch
    // v23: exponential backoff + jitter (1s→30s cap) so a deploy/restart
    // does not bring every fan back in the same instant; replay by seq
    // still catches each client up whenever it lands.
    const delay = Math.min(30000, 1000 * 2 ** wsRetry) + Math.random() * 500;
    wsRetry += 1;
    setConn('Reconnecting… replay will catch you up', 'down');
    setTimeout(() => { if (tokenAtStart === wsToken) connect(); }, delay);
  };
  ws.onerror = () => ws.close();
}

/* ---------- v20 pause / announcement controls ---------- */
$('pause-btn')?.addEventListener('click', () => setPaused(!updatesPaused));
$('announce-btn')?.addEventListener('click', () => {
  announceOn = !announceOn;
  try { localStorage.setItem('krikbuzz-announce', announceOn ? '1' : '0'); } catch {}
  applyAnnouncePref();
  if (announceOn) announce('Announcements on. Boundaries, wickets and over ends will be announced.');
});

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
      email: $('auth-email').value, password: $('auth-password').value, name: $('auth-name').value,
      viewRole: document.querySelector('input[name="view-role"]:checked')?.value || 'viewer' }) });
    token = data.token; user = data.user;
    localStorage.setItem('krikbuzz-token', token);
    localStorage.setItem('krikbuzz-user', JSON.stringify(user));
    $('auth-msg').textContent = ''; renderAuth(); applyViewRole(true); setMore(false);
    document.querySelector('.mode-tabs')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
  } catch (err) { $('auth-msg').textContent = err.message; }
});
document.querySelectorAll('.bucket').forEach((btn) => btn.addEventListener('click', async () => {
  if (!token) { $('pred-msg').textContent = 'Log in first (Your view, above) to predict.'; return; }
  try {
    await api(`/api/matches/${currentMatchId}/predictions`, { method: 'POST', body: JSON.stringify({
      innings: Number($('pred-target').dataset.innings), over: Number($('pred-target').dataset.over),
      bucket: btn.dataset.bucket }) });
    document.querySelectorAll('.bucket').forEach((b) => b.classList.toggle('bucket-locked', b === btn));
    btn.classList.remove('bucket-pop'); void btn.offsetWidth; btn.classList.add('bucket-pop');
    $('pred-msg').textContent = `🔒 Prediction locked: ${btn.dataset.bucket} runs. Exact = 105 XP. Good luck!`;
  } catch (err) { $('pred-msg').textContent = err.message; }
}));
$('chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!token) { $('chat-msg').textContent = 'Log in first (Your view, above) to chat.'; return; }
  try {
    await api(`/api/matches/${currentMatchId}/chat`, { method: 'POST', body: JSON.stringify({ text: $('chat-text').value }) });
    $('chat-text').value = ''; $('chat-msg').textContent = '';
  } catch (err) { $('chat-msg').textContent = err.message; }
});
async function ask(question, byVoice) {
  try {
    const { answer } = await api(`/api/matches/${currentMatchId}/ask`, { method: 'POST', body: JSON.stringify({ question }) });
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
  if (cached?.lastSeq) {
    renderScore(cached, true);
    // v28: the cached card is labelled with its real age (or honestly
    // unknown for pre-v28 caches) — never presented as the live score.
    const el = $('score-updated'); el.classList.add('stale');
    el.textContent = cached.savedAt
      ? `Saved scorecard from ${ageLabel((Date.now() - cached.savedAt) / 1000)} ago (${new Date(cached.savedAt).toLocaleTimeString()}) — connecting for the live score…`
      : 'Showing last saved scorecard (age unknown) while connecting…';
    lastUpdateAt = cached.savedAt || 0;
  }
} catch {}
renderAuth(); applyViewRole(!!user);
renderNotifyBtn(); applyAnnouncePref(); renderPauseBtn();
refreshMatches();
setInterval(() => { if (!document.hidden) refreshMatches(); }, dataSaver ? 60000 : 30000);
api(`/api/matches/${currentMatchId}/chat`).then(({ messages }) => messages.forEach(addChat)).catch(() => {});
refreshLeaderboard();
loadHistory();
connect();
/* v6 chrome: theme, bottom nav, swipe tabs, sticky mini scorebar */
function syncThemeChrome(theme) {
  $('theme-btn').textContent = theme === 'light' ? '☾' : '☀';
  $('theme-btn').setAttribute('aria-label', theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'light' ? '#faf8f3' : '#0d1620');
}
$('theme-btn').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('krikbuzz-theme', next); } catch {}
  syncThemeChrome(next);
});
syncThemeChrome(document.documentElement.dataset.theme || 'light');
/* v14 reveal-on-scroll: gentle rise for cards as they enter, once only */
if (!reducedMotion && 'IntersectionObserver' in window) {
  const revealIO = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in-view'); revealIO.unobserve(e.target); }
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.08 });
  document.querySelectorAll('.browser,.hero,.panel>.card,.viz-grid>.card')
    .forEach((el) => { el.classList.add('reveal'); revealIO.observe(el); });
}
document.querySelectorAll('#bottom-nav button').forEach((b) =>
  b.addEventListener('click', () => {
    if (b.dataset.action === 'more') { setMore(!moreOpen); return; }
    if (b.dataset.action === 'matches') {
      document.querySelector('.browser')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
      return;
    }
    $('real-detail').hidden = true; $('match-view').hidden = false;
    selectTab($(b.dataset.tab));
    $('match-view')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
  }));
/* v19 More sheet + view picker wiring */
$('more-btn')?.addEventListener('click', () => setMore(!moreOpen));
$('more-close')?.addEventListener('click', () => setMore(false));
document.querySelectorAll('[data-open-tab]').forEach((b) =>
  b.addEventListener('click', () => {
    $('real-detail').hidden = true; $('match-view').hidden = false;
    selectTab($(b.dataset.openTab)); setMore(false);
    $(b.dataset.openTab.replace('tab-', 'panel-'))
      ?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
  }));
const openAuth = () => {
  $('auth-form').dataset.open = '1'; renderAuth();
  $('auth-card').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
  $('auth-email')?.focus({ preventScroll: true });
};
$('auth-toggle')?.addEventListener('click', () => {
  const form = $('auth-form');
  if (form.hidden) openAuth();
  else { delete form.dataset.open; renderAuth(); }
  $('auth-toggle').setAttribute('aria-expanded', String(!form.hidden));
});
$('more-login')?.addEventListener('click', () => { setMore(false); openAuth(); });
document.querySelectorAll('[data-view-role]').forEach((b) =>
  b.addEventListener('click', async () => {
    if (!user) return;
    user = { ...user, viewRole: b.dataset.viewRole };
    localStorage.setItem('krikbuzz-user', JSON.stringify(user));
    renderAuth(); applyViewRole(true);
    try { const d = await api('/api/auth/view-role', { method: 'POST',
      body: JSON.stringify({ viewRole: b.dataset.viewRole }) });
      user = d.user; localStorage.setItem('krikbuzz-user', JSON.stringify(user)); renderAuth();
    } catch { /* local switch already applied; server sync is best-effort */ }
  }));
let touchX = null;
$('swipe-zone').addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
$('swipe-zone').addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX; touchX = null;
  if (Math.abs(dx) < 70) return;
  const vis = visibleTabs();
  const i = vis.findIndex((t) => t.getAttribute('aria-selected') === 'true');
  const next = dx < 0 ? Math.min(vis.length - 1, i + 1) : Math.max(0, i - 1);
  if (next !== i && vis[next]) selectTab(vis[next]);
}, { passive: true });
addEventListener('scroll', () => {
  $('mini-bar').classList.toggle('show', scrollY > 340);
}, { passive: true });
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => { /* PWA is progressive enhancement */ });
}

/* ---------- v7: research-driven refinements ---------- */
function drawSpark(points) {
  const cv = $('wp-spark'); if (!cv || points.length < 2) return;
  const dpr = devicePixelRatio || 1, w = cv.clientWidth || 520, h = 64;
  cv.width = w * dpr; cv.height = h * dpr;
  const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
  ctx.strokeStyle = 'rgba(255,248,225,.25)'; ctx.setLineDash([4,4]);
  ctx.beginPath(); ctx.moveTo(0, h/2); ctx.lineTo(w, h/2); ctx.stroke(); ctx.setLineDash([]);
  const x = i => i / (points.length - 1) * (w - 8) + 4, y = p => 6 + (1 - p) * (h - 12);
  const grad = ctx.createLinearGradient(0,0,w,0);
  grad.addColorStop(0,'#10d9a3'); grad.addColorStop(1,'#e8c15a');
  ctx.beginPath(); points.forEach((p,i)=> i?ctx.lineTo(x(i),y(p.winProb)):ctx.moveTo(x(i),y(p.winProb)));
  ctx.strokeStyle = grad; ctx.lineWidth = 2.5; ctx.stroke();
  const last = points[points.length-1];
  ctx.fillStyle = '#e8c15a'; ctx.beginPath(); ctx.arc(x(points.length-1), y(last.winProb), 4, 0, 7); ctx.fill();
  $('ball-impact').textContent = last.impact !== undefined
    ? `Last ball impact: ${last.impact > 0 ? '+' : ''}${last.impact}% win probability` : '';
}
function renderV7(data) {
  if (data.field) renderField(data.field);
  drawSpark(data.momentum || []);
  const km = data.keyMoments || [];
  $('key-moments').innerHTML = km.length ? km.map(m => `<li class="moment ${esc(m.type)}">
    <span class="m-over">${esc(m.over)}</span><span><b>${esc(m.title)}</b><small>${esc(m.detail)}</small></span>
    <span class="m-impact">${'●'.repeat(Math.min(5, Math.ceil(m.impact/2)))}</span></li>`).join('')
    : '<li class="muted">Moments appear as the match unfolds…</li>';
  const mu = data.matchup;
  if (mu) $('matchup').innerHTML = `<div class="matchup-vs"><b>${esc(mu.batter)}</b><span>vs</span><b>${esc(mu.bowler)}</b></div>
    <p class="muted">${mu.runs} runs off ${mu.balls} balls · ${mu.boundaries} boundaries · ${mu.wickets} wicket${mu.wickets===1?'':'s'} in this matchup</p>`;
  const pr = data.pressure;
  if (pr) { $('pressure-fill').style.width = pr.score + '%';
    $('pressure-label').textContent = `${pr.label} · ${pr.score}/100`;
    $('pressure-basis').textContent = pr.basis; }
}
function renderV8(data) {
  const ph = data.phases || [];
  if ($('phases')) $('phases').innerHTML = ph.map(p => `<div class="phase-row">
    <span>${esc(p.label)}</span><b>${p.runs}/${p.wickets}</b>
    <span class="muted">RR ${p.runRate} · ${p.boundaries} boundaries · ${p.dots} dots</span>
    <div class="phase-bar"><div style="width:${Math.min(100, p.runRate / 14 * 100)}%"></div></div></div>`).join('');
  const pr = data.projection;
  if (pr && $('projection')) $('projection').innerHTML =
    `<p>Projected score <b>${pr.projected}</b> <span class="muted">(${pr.range.low}–${pr.range.high})</span> · next 5 overs ≈ <b>${pr.next5Overs}</b> runs</p><p class="muted small">${esc(pr.basis)}</p>`;
  const im = data.impact || [];
  if ($('impact')) $('impact').innerHTML = im.length ? im.map((p, i) => `<li>
    <span class="imp-rank">${i + 1}</span><span><b>${esc(p.name)}</b><small>${esc(p.team)} · ${esc(p.role)} · ${p.runs} runs (SR ${p.strikeRate})${p.wickets ? ` · ${p.wickets} wkts` : ''}</small></span>
    <b class="imp-score">${p.impact}</b></li>`).join('') : '<li class="muted">Impact rankings load…</li>';
  const fow = pr?.fallOfWickets || [];
  if ($('fow')) $('fow').textContent = fow.length
    ? fow.map(f => `${f.wicket}-${f.score} (${f.batter}, ${f.over} ov)`).join(' · ') : 'No wickets yet.';
}
let pollInFlight = false, pollPending = false;
async function refreshPoll(fromUser = false) {
  if (updatesPaused && !fromUser) return; // v27: still while paused; own vote still counts
  if (pollInFlight) { if (fromUser) pollPending = true; return; } // v28 coalesce; a vote still refreshes after
  pollInFlight = true;
  try {
    const { poll } = await api(`/api/matches/${currentMatchId}/poll`);
    const pct = poll.total ? Math.round(poll.tally.teamA / poll.total * 100) : 50;
    $('poll-fill').style.width = pct + '%';
    $('poll-result').textContent = poll.total
      ? `${poll.teams[0]} ${pct}% · ${poll.teams[1]} ${100-pct}% · ${poll.total} fan vote${poll.total===1?'':'s'}`
      : 'No votes yet — be the first.';
  } catch {} finally {
    pollInFlight = false;
    if (pollPending) { pollPending = false; refreshPoll(true); }
  }
}
document.querySelectorAll('.poll-btn').forEach((b) => b.addEventListener('click', async () => {
  if (!token) { $('poll-result').textContent = 'Log in first (below) to vote in the fan poll.'; return; }
  try { await api(`/api/matches/${currentMatchId}/poll`, { method:'POST', body: JSON.stringify({ choice: b.dataset.choice }) }); refreshPoll(true); }
  catch (e) { $('poll-result').textContent = e.message; }
}));
refreshPoll(); setInterval(() => { if (!document.hidden) refreshPoll(); }, dataSaver ? 30000 : 15000);

/* Share scorecard image (canvas download / Web Share) */
$('share-btn')?.addEventListener('click', async () => {
  const cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1350;
  const c = cv.getContext('2d');
  const g = c.createLinearGradient(0,0,1080,1350);
  g.addColorStop(0,'#14324f'); g.addColorStop(1,'#14324f');
  c.fillStyle = g; c.fillRect(0,0,1080,1350);
  c.fillStyle = '#e8c15a'; c.font = '900 54px system-ui'; c.fillText('KRIKBUZZ LIVE', 70, 130);
  c.fillStyle = '#9db8ad'; c.font = '600 34px system-ui';
  c.fillText(currentMatch ? `${currentMatch.teamA} vs ${currentMatch.teamB} · ${fmtLabel(currentMatch.format)} · ${currentMatch.venue || ''}` : 'Live cricket', 70, 190);
  c.fillStyle = '#fff8e1'; c.font = '900 190px system-ui';
  c.fillText(state ? `${state.runs}/${state.wickets}` : '—', 70, 430);
  c.fillStyle = '#e8c15a'; c.font = '800 52px system-ui';
  c.fillText(state ? `${state.battingTeam} · ${state.overs} overs · RR ${state.runRate}` : '', 70, 530);
  c.fillStyle = '#f6f3e7'; c.font = '600 40px system-ui';
  c.fillText(`Win probability: ${$('wp-a').textContent} vs ${$('wp-b').textContent}`, 70, 650);
  c.fillText(`Pressure: ${$('pressure-label').textContent}`, 70, 730);
  const km = document.querySelector('#key-moments .moment b')?.textContent;
  if (km) { c.fillStyle = '#9db8ad'; c.font = '600 36px system-ui'; c.fillText('Key moment: ' + km, 70, 830); }
  c.fillStyle = '#e8c15a'; c.font = '800 38px system-ui';
  c.fillText('krikbuzz-live-01vx.onrender.com', 70, 1230);
  cv.toBlob(async (blob) => {
    const file = new File([blob], 'krikbuzz-scorecard.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files:[file], title:'Krikbuzz Live scorecard' }); return; } catch {} }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'krikbuzz-scorecard.png'; a.click(); URL.revokeObjectURL(a.href);
  });
});


/* ---------- v22 live ground simulator (pixel stage, restored prominent) ----------
   The ground the fans loved, back where everyone sees it: a full pixel
   ground in the hero for the default Viewer — no login, no More menu.
   Every ball is bowled bowler -> batter, then the shot travels on a
   trail to its named fielding zone (ball.shot, same geometry as the
   commentator field + wagon). Wickets hit the stumps. Replay re-runs
   the last ball. Reduced-motion / data-saver get the final frame only. */
let lastGroundBall = null, groundAnim = null;
const GROUND_DEFAULT_FIELD = ['bowler','keeper','slip','point','cover','extraCover','midOff','midOn','midwicket','squareLeg','fineLeg'];
function groundFielders() {
  const list = (typeof fieldData !== 'undefined' && fieldData && fieldData.fielders) || null;
  if (list && list.length) return list;
  return GROUND_DEFAULT_FIELD.map((id) => ({ id, ...FIELD_POSITIONS[id] }));
}
function groundShotPoint(ball) {
  if (!ball) return null;
  if (ball.wicket) return { x: 200, y: 252, name: 'Bowled / stumps', short: 'WKT' };
  if (ball.shot && Number.isFinite(ball.shot.x)) return ball.shot;
  // Fallback zone from the outcome alone (never invents a score, just a
  // direction for the animation): boundaries to the rope, singles infield.
  const zones = ['deepCover','cowCorner','longOn','thirdMan','deepPoint','longOff','fineLeg','deepMidwicket'];
  const infield = ['cover','midwicket','point','squareLeg','midOff','midOn'];
  const pick = ball.runs >= 4 ? zones : infield;
  const id = pick[Math.abs(ball.seq || 0) % pick.length];
  return { ...FIELD_POSITIONS[id], id };
}
function renderGroundSim(ball, progress) {
  const svg = $('ground-sim-svg'); if (!svg) return;
  const shot = groundShotPoint(ball);
  let rings = '';
  for (let r = 186; r > 30; r -= 26) rings += `<circle cx="200" cy="200" r="${r}" fill="${(186 - r) / 26 % 2 ? '#2f9e63' : '#35ad6d'}"/>`;
  const fielders = groundFielders().filter((f) => f.id !== 'bowler' && f.id !== 'keeper');
  const phone = innerWidth < 560;
  const labels = fielders.filter((f) => f.ring === 'deep').map((f) => {
    const anchor = f.x > 318 ? 'end' : f.x < 82 ? 'start' : 'middle';
    const dx = anchor === 'end' ? -11 : anchor === 'start' ? 11 : 0;
    const dy = f.y < 70 ? 22 : f.y > 330 ? -14 : 4;
    return fieldLabel(f.x + dx, f.y + dy, phone ? f.short : f.name, anchor);
  }).join('');
  const trail = shot ? `<path id="ground-trail" class="ground-trail${ball && ball.wicket ? ' wicket' : ball && ball.runs === 6 ? ' six' : ball && ball.runs === 4 ? ' four' : ''}" pathLength="100" d="M200 238 Q ${(200 + shot.x) / 2} ${(238 + shot.y) / 2 - 26} ${shot.x} ${shot.y}"/>` : '';
  const shotLabel = shot && ball ? fieldLabel(Math.min(356, Math.max(44, shot.x)), shot.y < 60 ? shot.y + 26 : shot.y - 16, phone ? (shot.short || shot.name) : shot.name) : '';
  svg.innerHTML = `
    <defs><clipPath id="ground-clip"><circle cx="200" cy="200" r="186"/></clipPath></defs>
    <g clip-path="url(#ground-clip)">${rings}
      <rect x="148" y="126" width="104" height="148" fill="rgba(217,196,143,.35)"/></g>
    <rect x="166" y="2" width="68" height="12" class="sightscreen"/>
    <rect x="166" y="386" width="68" height="12" class="sightscreen"/>
    <circle cx="200" cy="200" r="186" class="boundary-rope"/>
    <path class="circle-30" d="M108 150 A92 92 0 0 1 292 150 L292 250 A92 92 0 0 1 108 250 Z"/>
    <g class="pitch-markings">
      <rect x="186" y="138" width="28" height="124" class="pitch-strip"/>
      <line x1="172" y1="150" x2="228" y2="150" class="crease-line"/>
      <line x1="172" y1="250" x2="228" y2="250" class="crease-line"/>
      <line x1="176" y1="162" x2="224" y2="162" class="crease-line popping"/>
      <line x1="176" y1="238" x2="224" y2="238" class="crease-line popping"/>
      <g class="field-stumps${ball && ball.wicket && progress >= 1 ? ' fallen' : ''}"><rect x="193" y="248" width="3" height="8"/><rect x="198.5" y="248" width="3" height="8"/><rect x="204" y="248" width="3" height="8"/></g>
      <g class="field-stumps"><rect x="193" y="144" width="3" height="8"/><rect x="198.5" y="144" width="3" height="8"/><rect x="204" y="144" width="3" height="8"/></g>
    </g>
    ${trail}
    ${fielders.map(pixelFielder).join('')}
    ${labels}
    <use href="#px-keeper" x="186" y="258" width="28" height="28" class="ground-keeper"/>
    <use href="#px-bowler" x="182" y="112" width="36" height="36" class="ground-bowler"/>
    <use href="#px-batter" id="stage-batter" x="204" y="206" width="40" height="40" class="ground-batter${ball && progress > 0.35 ? ' swing' : ''}"/>
    ${shotLabel}
    <g id="ground-ball" data-stage-ball="1" transform="translate(200 146)"><circle r="7" class="ground-ball-core"/><path d="M-4 -5 Q0 0 -4 5 M4 -5 Q0 0 4 5" class="ground-ball-seam"/></g>`;
  // Final-frame placement when not animating (reduced motion, replay end,
  // first paint): ball rests at the shot zone, trail fully drawn.
  if (shot && progress >= 1) {
    const b = $('ground-ball'); if (b) b.setAttribute('transform', `translate(${shot.x} ${shot.y})`);
    const t = $('ground-trail'); if (t) t.style.strokeDashoffset = '0';
  }
}
function animateStage(ball) {
  const stage = $('pixel-stage'); if (!stage) return;
  lastGroundBall = ball;
  const cap = $('stage-caption'), chip = $('ground-outcome');
  stage.classList.remove('celebrate', 'wicket');
  void stage.offsetWidth;
  if (ball.wicket) stage.classList.add('wicket');
  if (ball.runs >= 4 || ball.wicket) stage.classList.add('celebrate');
  if (chip) {
    chip.textContent = ball.wicket ? 'WICKET!' : ball.extra ? ball.extra.toUpperCase()
      : ball.runs === 6 ? 'SIX!' : ball.runs === 4 ? 'FOUR!'
      : ball.runs === 0 ? 'DOT BALL' : `${ball.runs} RUN${ball.runs === 1 ? '' : 'S'}`;
    chip.className = 'ground-outcome pop ' + (ball.wicket ? 'wicket' : ball.runs === 6 ? 'six' : ball.runs === 4 ? 'four' : '');
  }
  const shot = groundShotPoint(ball);
  if (cap) cap.textContent = ball.wicket ? `WICKET! ${ball.bowler} strikes — stumps everywhere, pixel crowd goes wild.`
    : ball.runs === 6 ? `SIX! ${ball.batter} launches it to ${shot ? shot.name : 'the stands'}.`
    : ball.runs === 4 ? `FOUR! ${ball.batter} finds the rope at ${shot ? shot.name : 'the boundary'}.`
    : `${ball.bowler} to ${ball.batter} — ${ball.extra ? ball.extra : ball.runs + ' run' + (ball.runs === 1 ? '' : 's')}${shot && ball.runs ? ' to ' + shot.name : ''}. Over ${ball.over}.${ball.ballInOver}.`;
  if (reducedMotion || dataSaver || !shot) { renderGroundSim(ball, 1); return; }
  // Continuous animation: delivery (bowler -> batter), then the shot
  // (batter -> zone) along the trail. One rAF clock, no jumps.
  if (groundAnim) cancelAnimationFrame(groundAnim);
  renderGroundSim(ball, 0);
  const ballEl = $('ground-ball'), trailEl = $('ground-trail');
  if (!ballEl) return;
  const t0 = performance.now(), DELIVERY = 480, SHOT = 720;
  const quad = (p0, p1, p2, t) => ({
    x: (1 - t) * (1 - t) * p0.x + 2 * (1 - t) * t * p1.x + t * t * p2.x,
    y: (1 - t) * (1 - t) * p0.y + 2 * (1 - t) * t * p1.y + t * t * p2.y,
  });
  const from = { x: 200, y: 146 }, crease = { x: 200, y: 238 };
  const ctrl = { x: (200 + shot.x) / 2, y: (238 + shot.y) / 2 - 26 };
  const step = (now) => {
    const el = now - t0;
    if (el < DELIVERY) {
      const t = el / DELIVERY, e = t * t;
      const p = quad(from, { x: 200, y: 205 }, crease, e);
      ballEl.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
      if (trailEl) trailEl.style.strokeDashoffset = '100';
      groundAnim = requestAnimationFrame(step);
    } else if (el < DELIVERY + SHOT) {
      const t = (el - DELIVERY) / SHOT, e = 1 - Math.pow(1 - t, 2);
      const p = quad(crease, ctrl, shot, e);
      ballEl.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
      if (trailEl) trailEl.style.strokeDashoffset = String(100 - 100 * e);
      groundAnim = requestAnimationFrame(step);
    } else {
      groundAnim = null;
      renderGroundSim(ball, 1);
    }
  };
  groundAnim = requestAnimationFrame(step);
}
function briefItem(k, v, sub) {
  return `<div class="brief-item"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(sub || '')}</div></div>`;
}
function renderModeBriefs() {
  const comm = $('comm-details'), ana = $('analyst-brief');
  if (!comm && !ana) return;
  const balls = curInningsBalls();
  if (!balls.length) return;
  const { topBat, curBat, curBowl } = playerCards();
  const last = balls[balls.length - 1];
  const lastWicket = [...balls].reverse().find((b) => b.wicket);
  const recentOvers = oversOf(balls).slice(-3)
    .map((o) => `Ov ${o.over + 1}: ${o.runs}${o.wickets ? `/${o.wickets}W` : ''}`).join(' · ');
  const ins = lastInsights;
  if (comm) comm.innerHTML = [
    briefItem('On strike', curBat ? `${curBat.name} ${curBat.runs} (${curBat.balls})` : '—',
      curBat?.balls ? `SR ${Math.round(curBat.runs / curBat.balls * 100)}` : ''),
    briefItem('Bowling', curBowl ? `${curBowl.name} ${curBowl.wickets}/${curBowl.runs}` : '—',
      curBowl ? `${Math.floor(curBowl.balls / 6)}.${curBowl.balls % 6} overs` : ''),
    briefItem('Partnership', ins ? `${ins.partnership.runs} runs` : '—', ins ? `${ins.partnership.balls} balls` : ''),
    briefItem('Last wicket', lastWicket ? `${lastWicket.batter}` : 'None yet',
      lastWicket ? `over ${lastWicket.over}.${lastWicket.ballInOver} · ${lastWicket.bowler}` : 'opening pair intact'),
    briefItem('Equation', ins?.target ? `Need ${ins.needed} off ${ins.ballsLeft}` : `Projected ${ins?.winProbability?.projected ?? '—'}`,
      ins?.requiredRate != null ? `RRR ${ins.requiredRate} vs CRR ${ins.scoreboard.runRate}` : `CRR ${ins?.scoreboard?.runRate ?? '—'}`),
    briefItem('Recent overs', recentOvers || '—', `last ball ${last.over}.${last.ballInOver}`),
  ].join('');
  if (ana && ins) {
    const wp = Math.round(ins.winProbability.batting * 100);
    ana.innerHTML = [
      briefItem('Win probability', `${wp}% batting`, ins.winProbability.basis || ''),
      briefItem('Boundaries', String(ins.boundaries), 'fours + sixes this innings'),
      briefItem('Top scorer', ins.topScorer ? ins.topScorer.name : '—', ins.topScorer ? `${ins.topScorer.runs} runs` : ''),
      briefItem('Top bowler', ins.topBowler ? ins.topBowler.name : '—', ins.topBowler ? `${ins.topBowler.wickets} wickets` : 'no wickets yet'),
      briefItem('Run rate', String(ins.scoreboard.runRate), ins.requiredRate != null ? `required ${ins.requiredRate}` : `${ins.scoreboard.overs} overs`),
      briefItem('Partnership', `${ins.partnership.runs} (${ins.partnership.balls})`, 'current stand'),
    ].join('');
  }
}

/* Keyboard shortcuts: 1-3 visible tabs, M more, S share, T theme */
addEventListener('keydown', (e) => {
  if (/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
  const n = Number(e.key);
  const vis = visibleTabs();
  if (n >= 1 && n <= vis.length) selectTab(vis[n-1]);
  if (e.key.toLowerCase() === 'm') setMore(!moreOpen);
  if (e.key.toLowerCase() === 's') $('share-btn')?.click();
  if (e.key.toLowerCase() === 't') $('theme-btn')?.click();
  if (e.key.toLowerCase() === 'p') setPaused(!updatesPaused);
});

/* ---------- v17 perfect cricket field: technical markings + positions ---------- */
const FIELD_POSITIONS = {"bowler":{"name":"Bowler","short":"BOWL","x":200,"y":148,"side":"straight","ring":"inner"},"keeper":{"name":"Wicketkeeper","short":"WK","x":200,"y":262,"side":"straight","ring":"close"},"slip":{"name":"First slip","short":"SLIP","x":222,"y":258,"side":"off","ring":"close"},"secondSlip":{"name":"Second slip","short":"SLIP2","x":240,"y":252,"side":"off","ring":"close"},"legSlip":{"name":"Leg slip","short":"LSLP","x":178,"y":258,"side":"leg","ring":"close"},"gully":{"name":"Gully","short":"GUL","x":262,"y":240,"side":"off","ring":"close"},"sillyPoint":{"name":"Silly point","short":"SILP","x":238,"y":222,"side":"off","ring":"close"},"shortLeg":{"name":"Short leg","short":"SHLG","x":162,"y":222,"side":"leg","ring":"close"},"backwardPoint":{"name":"Backward point","short":"BPT","x":278,"y":240,"side":"off","ring":"inner"},"point":{"name":"Point","short":"PT","x":282,"y":200,"side":"off","ring":"inner"},"coverPoint":{"name":"Cover point","short":"CVPT","x":276,"y":176,"side":"off","ring":"inner"},"shortCover":{"name":"Short cover","short":"SHCV","x":256,"y":188,"side":"off","ring":"close"},"cover":{"name":"Cover","short":"COV","x":278,"y":150,"side":"off","ring":"inner"},"extraCover":{"name":"Extra cover","short":"EXCV","x":252,"y":122,"side":"off","ring":"inner"},"midOff":{"name":"Mid off","short":"MOF","x":228,"y":108,"side":"off","ring":"inner"},"midOn":{"name":"Mid on","short":"MON","x":172,"y":108,"side":"leg","ring":"inner"},"shortMidwicket":{"name":"Short midwicket","short":"SHMW","x":144,"y":188,"side":"leg","ring":"close"},"midwicket":{"name":"Midwicket","short":"MW","x":122,"y":150,"side":"leg","ring":"inner"},"squareLeg":{"name":"Square leg","short":"SQLG","x":118,"y":200,"side":"leg","ring":"inner"},"backwardSquareLeg":{"name":"Backward square leg","short":"BSQL","x":122,"y":240,"side":"leg","ring":"inner"},"longOff":{"name":"Long off","short":"LOFF","x":258,"y":40,"side":"off","ring":"deep"},"longOn":{"name":"Long on","short":"LON","x":142,"y":40,"side":"leg","ring":"deep"},"deepExtraCover":{"name":"Deep extra cover","short":"DXCV","x":320,"y":80,"side":"off","ring":"deep"},"deepCover":{"name":"Deep cover","short":"DCOV","x":358,"y":136,"side":"off","ring":"deep"},"deepPoint":{"name":"Deep point","short":"DPT","x":370,"y":200,"side":"off","ring":"deep"},"thirdMan":{"name":"Third man","short":"3M","x":309,"y":330,"side":"off","ring":"deep"},"fineLeg":{"name":"Fine leg","short":"FL","x":91,"y":330,"side":"leg","ring":"deep"},"deepBackwardSquare":{"name":"Deep backward square","short":"DBSQ","x":50,"y":280,"side":"leg","ring":"deep"},"deepSquareLeg":{"name":"Deep square leg","short":"DSQL","x":30,"y":200,"side":"leg","ring":"deep"},"deepMidwicket":{"name":"Deep midwicket","short":"DMW","x":42,"y":136,"side":"leg","ring":"deep"},"cowCorner":{"name":"Cow corner","short":"COW","x":80,"y":80,"side":"leg","ring":"deep"},"straight":{"name":"Straight boundary","short":"STR","x":200,"y":30,"side":"straight","ring":"deep"}};
let fieldData = null, fieldShowLabels = true, fieldShowShot = true, fieldShowAll = false, fieldHighlight = null;
function fieldLabel(x, y, text, anchor) {
  return `<text class="field-label" x="${x}" y="${y}" text-anchor="${anchor || 'middle'}">${esc(text)}</text>`;
}
function pixelFielder(f) {
  const hl = fieldHighlight === f.id;
  const body = f.id === 'bowler' ? '#d92d20' : f.id === 'keeper' ? '#14324f' : '#0e7a4f';
  return `<g class="fielder${hl ? ' hl' : ''}" data-fielder="${f.id}" tabindex="0" role="button" aria-label="${esc(f.name)}">
    <title>${esc(f.name)}</title>
    <rect x="${f.x - 9}" y="${f.y - 9}" width="18" height="18" class="fielder-hit"/>
    <rect x="${f.x - 3}" y="${f.y - 9}" width="6" height="5" fill="#f2c49b"/>
    <rect x="${f.x - 5}" y="${f.y - 4}" width="10" height="7" fill="${body}"/>
    <rect x="${f.x - 5}" y="${f.y + 3}" width="4" height="6" fill="#fff"/>
    <rect x="${f.x + 1}" y="${f.y + 3}" width="4" height="6" fill="#fff"/>
    ${hl ? `<circle cx="${f.x}" cy="${f.y}" r="15" class="fielder-ring"/>` : ''}
  </g>`;
}
function renderField(data) {
  if (data) fieldData = data;
  renderGroundSim(lastGroundBall, 1); // v22: hero ground always live
  if (!panelVisible('panel-commentary')) return; // v21: drawn on open
  const svg = $('cricket-field'); if (!svg || !fieldData) return;
  const f = fieldData;
  $('field-phase').textContent = f.phase;
  $('field-setting-name').textContent = f.label;
  $('field-restriction').textContent = `${f.restriction}. ${f.note}`;
  const list = (names) => names.map((n) => {
    const id = Object.keys(FIELD_POSITIONS).find((k) => FIELD_POSITIONS[k].name === n);
    return `<li><button type="button" class="field-chip${fieldHighlight === id ? ' on' : ''}" data-fielder="${id}">${esc(n)}</button></li>`;
  }).join('');
  $('field-inside').innerHTML = list(f.insideCircle);
  $('field-boundary').innerHTML = list(f.onBoundary.length ? f.onBoundary : ['None — everyone in the ring']);
  const shot = f.lastShot;
  $('field-last-shot').innerHTML = shot
    ? `Last shot: <b>${esc(shot.name)}</b>${f.nearestFielder ? ` · nearest fielder <b>${esc(f.nearestFielder.name)}</b>` : ''}`
    : 'Last shot will appear here.';
  // Outfield mowing rings (pixel-clean, alternating greens)
  let rings = '';
  for (let r = 186; r > 30; r -= 26) rings += `<circle cx="200" cy="200" r="${r}" fill="${(186 - r) / 26 % 2 ? '#2f9e63' : '#35ad6d'}"/>`;
  const labels = [];
  const phone = innerWidth < 560;
  const labelFor = (p) => {
    // Edge-safe: deep fielders near the rope label inward, never clipped.
    // Phones get the short broadcast code (LON, DCOV, 3M) — full name
    // is in the side list and on tap.
    const anchor = p.x > 318 ? 'end' : p.x < 82 ? 'start'
      : p.x < 150 ? 'end' : p.x > 250 ? 'start' : 'middle';
    const dx = anchor === 'end' ? -11 : anchor === 'start' ? 11 : 0;
    const dy = p.y < 70 ? 22 : p.y > 330 ? -14 : 4;
    labels.push(fieldLabel(p.x + dx, p.y + dy, phone ? p.short : p.name, anchor));
  };
  if (fieldShowLabels) {
    if (fieldShowAll) Object.values(FIELD_POSITIONS).forEach(labelFor);
    else f.fielders.forEach(labelFor);
  }
  const shotSvg = fieldShowShot && shot ? `
    <path class="shot-trail" d="M200 238 Q ${(200 + shot.x) / 2} ${(238 + shot.y) / 2 - 18} ${shot.x} ${shot.y}"/>
    <circle class="shot-ball" cx="${shot.x}" cy="${shot.y}" r="6"/>
    ${fieldShowLabels ? fieldLabel(Math.min(360, Math.max(40, shot.x)), shot.y < 60 ? shot.y + 24 : shot.y - 14, innerWidth < 560 ? shot.short : shot.name) : ''}` : '';
  svg.innerHTML = `
    <defs><clipPath id="field-clip"><circle cx="200" cy="200" r="186"/></clipPath></defs>
    <g clip-path="url(#field-clip)">${rings}
      <rect x="148" y="126" width="104" height="148" fill="rgba(217,196,143,.35)"/>
    </g>
    <rect x="166" y="2" width="68" height="12" class="sightscreen"/>
    <rect x="166" y="386" width="68" height="12" class="sightscreen"/>
    <circle cx="200" cy="200" r="186" class="boundary-rope"/>
    <path class="circle-30" d="M108 150 A92 92 0 0 1 292 150 L292 250 A92 92 0 0 1 108 250 Z"/>
    ${fieldShowLabels ? fieldLabel(200, 88, '30-yard circle') : ''}
    <g class="pitch-markings">
      <rect x="186" y="138" width="28" height="124" class="pitch-strip"/>
      <rect x="190" y="176" width="20" height="48" class="protected-area"/>
      <line x1="172" y1="150" x2="228" y2="150" class="crease-line"/>
      <line x1="172" y1="250" x2="228" y2="250" class="crease-line"/>
      <line x1="176" y1="162" x2="224" y2="162" class="crease-line popping"/>
      <line x1="176" y1="238" x2="224" y2="238" class="crease-line popping"/>
      <line x1="182" y1="138" x2="182" y2="162" class="crease-line return"/>
      <line x1="218" y1="138" x2="218" y2="162" class="crease-line return"/>
      <line x1="182" y1="238" x2="182" y2="262" class="crease-line return"/>
      <line x1="218" y1="238" x2="218" y2="262" class="crease-line return"/>
      <g class="field-stumps"><rect x="193" y="144" width="3" height="8"/><rect x="198.5" y="144" width="3" height="8"/><rect x="204" y="144" width="3" height="8"/>
      <rect x="193" y="248" width="3" height="8"/><rect x="198.5" y="248" width="3" height="8"/><rect x="204" y="248" width="3" height="8"/></g>
      ${fieldShowLabels ? fieldLabel(200, 132, '22-yard pitch') + fieldLabel(232, 241, 'Popping crease', 'start') : ''}
    </g>
    ${shotSvg}
    ${f.fielders.map(pixelFielder).join('')}
    ${labels.join('')}
    ${fieldShowLabels ? fieldLabel(322, 372, 'OFF SIDE') + fieldLabel(78, 372, 'LEG SIDE') : ''}`;
  svg.querySelectorAll('[data-fielder]').forEach((el) => {
    const pick = () => { fieldHighlight = el.dataset.fielder; renderField(); };
    el.addEventListener('click', pick);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  });
  document.querySelectorAll('.field-chip[data-fielder]').forEach((el) =>
    el.addEventListener('click', () => { fieldHighlight = el.dataset.fielder; renderField(); }));
}
function bindFieldToggle(id, get, set) {
  $(id)?.addEventListener('click', () => {
    set(!get());
    $(id).classList.toggle('on', get());
    $(id).setAttribute('aria-pressed', String(get()));
    renderField();
  });
}
bindFieldToggle('field-labels-btn', () => fieldShowLabels, (v) => { fieldShowLabels = v; });
bindFieldToggle('field-shot-btn', () => fieldShowShot, (v) => { fieldShowShot = v; });
bindFieldToggle('field-all-btn', () => fieldShowAll, (v) => { fieldShowAll = v; });
const gotoField = () => {
  selectTab($('tab-commentary'));
  document.querySelector('.field-card')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
};
$('goto-field-btn')?.addEventListener('click', gotoField);
$('ground-field-btn')?.addEventListener('click', gotoField);
$('ground-replay')?.addEventListener('click', () => {
  if (lastGroundBall) animateStage(lastGroundBall);
  else { const c = $('stage-caption'); if (c) c.textContent = 'Waiting for the next ball — it will be bowled right here on the ground.'; }
});
renderGroundSim(null, 1); // v22: ground is painted before the first ball

/* v18: '/' jumps to match search from anywhere (not while typing). */
document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  const search = $('match-search');
  if (search) { e.preventDefault(); search.focus(); search.select(); }
});
