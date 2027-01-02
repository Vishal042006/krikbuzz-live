# Krikbuzz Live 🏏

A real-time cricket match centre with AI — **real fixtures from the
CricketData.org (CricAPI) live API** plus a clearly-labelled **demo simulator
match** for ball-by-ball WebSocket play, over predictions with leaderboard,
moderated fan chat, and grounded "Ask the match". Built for India AI Open
Round 2 (Full Stack Developer · Build). Version 28.0.0 — v28 stale-data honesty + request timeouts (human age + clock time on the freshness line so a stale score never reads as live, cached scorecard carries its saved-at stamp and shows its real age on boot, every API call times out at 12s instead of hanging on a flaky link, match-list/fan-poll refreshes coalesce in flight; frontend only, API contract unchanged). v27 focus + live-region discipline (ticker/match-card auto-refresh restores keyboard focus to the same match instead of dropping it every 30s; equation and ground outcome are readable on demand rather than live regions announcing every ball over the announcer; Pause also stills match-list and fan-poll auto-refresh per WCAG 2.2.2, catching up once on resume; reduced-motion and data-saver preferences followed live if changed mid-session; frontend only, API contract unchanged). v26 Analyst chart clarity (Manhattan wicket dots above the bar instead of under the axis, dashed average-over reference line with gridlines and thinned over labels so ODI/Test overs stay readable on a phone, per-bar hover titles; worm now draws every innings including Test innings 3–4 with a dynamic legend, wicket dots and labelled endpoints; plain-text summary under wagon/Manhattan/worm — best over, same-stage worm comparison, boundary share — computed client-side from ball history, deliberately not live regions, frontend only, API contract unchanged). v25 at-the-crease glanceability (partnership with stand run rate and fifty/hundred-stand label beside the batters, compact fall-of-wickets line in Viewer, milestone proximity on striker/top-scorer cards, bowler economy and five-for proximity, stable tabular/ellipsis player cards so refreshes don't shift layout; computed client-side from ball history, deliberately not a live region, frontend only, API contract unchanged). v24 broadcast scorebug readability (THIS OVER strip under Last 10 showing the current over's deliveries including wides/no-balls as ball chips, with over runs total and bowler, resetting between overs; format-aware innings progress bar under the equation — T20 20 / ODI 50 / Test 90-over cap — with balls left, accessible progressbar semantics, phone-first and reduced-motion safe; dot-ball % and boundary % of legal balls added to Analyst detailed stats only, Viewer essentials unchanged at three cards; frontend only, API contract unchanged). v23 realtime resilience (WebSocket heartbeat ping/pong every 25s terminating half-open sockets, slow-client backpressure past ~1MB buffered with seq-replay reconnect, crash-proof coalesced store saves so a disk error or one failing fixture never kills the live feed, graceful SIGTERM flush, client exponential-backoff+jitter reconnect with instant retry when the network returns; API contract unchanged). v22 live-ground pixel simulator restored prominent in the hero for every viewer by default (full animated ground under the score, no login/More needed: each ball bowled bowler to batter, shot trail travelling to its named fielding zone, wicket stumps fall, outcome chip, Replay ball + Field positions thumb actions, phone-first full-width ground, reduced-motion/data-saver static final frame; frontend only, API contract unchanged). v21 performance / realtime responsiveness (one insights fetch per ball instead of two identical requests, in-flight coalescing, hidden-panel Analyst charts/field/leaderboard skipped with dirty-flag catch-up after the tab paints via scheduler.yield, rAF-coalesced chart renders so reconnect/pause replay bursts collapse to one render, match/poll polling pauses in hidden tabs and slows under data-saver which also skips confetti, debounced match search, content-visibility on long lists; frontend only, API contract unchanged). v20 accessible live updates (Pause updates queues balls and resumes in sequence order with no announcement/confetti spam, persisted Announcements on/off toggle controlling the screen-reader live region and chat per WCAG SCR14, P keyboard shortcut, forced-colors support and complete focus rings; frontend only, API contract unchanged). v19 phone-first login-role modes + corrected ground mapping. Earlier: v15.0.0 — v15 gamified predictions (XP + levels, exact-bucket streaks with flame pill, earned badges, confetti + reward toast on correct predictions via live prediction-result events, animated leaderboard with rank-up/points-gain motion and XP bars, ball-chip/feed/trajectory animations; server-derived in src/gamify.js, additive leaderboard fields). v14 premium perfect UI (deep-navy hero score panel in both themes, sticky glass header, reveal-on-scroll motion, tactile buttons/inputs with clear focus, skip link, theme-color sync; clean professional, no purple/AI look). v13 essentials-first (Live shows only score/equation/at-the-crease; deep charts in Analyst mode, ball-by-ball + key moments + trajectory in Commentator mode) and a clearly-labelled simulated ball-by-ball companion for every real match (open a real match → Watch simulated ball-by-ball; generated play, never the real score, with predictions/chat/poll/Ask AI). v11 match navigation (Cricbuzz-style MATCHES ticker + Live Now/Today/Upcoming/Results tabs, ESPNcricinfo-style series-grouped two-row score cards): browse/search/filter every match (T20, ODI, Test; real CricketData fixtures + labelled simulator fixtures), tap any match to open its full view; simulator switching carries ball-by-ball, predictions, chat, poll and Ask AI per match. Clean professional UI throughout.

One Node service serves the API, the WebSocket hub and the mobile-first web UI,
so a single live link covers everything.

## Run locally

```bash
npm install
cp .env.example .env   # optional; sensible defaults work without it
npm start              # http://localhost:3000
npm test               # contract + unit tests (node:test)
```

Simulator fixtures (`source: "simulator"`) cover every format — two T20s
(`demo` Chennai Kings vs Mumbai Stars stays the default, plus Bengaluru vs
Hyderabad), an ODI (India vs Australia, 50 overs) and a Test (England vs
New Zealand, 4 innings, 90-over innings cap). All start bowling immediately,
one ball every 2.5 seconds each, looping across innings/epochs; sequence
numbers only ever increase per match, so reconnect replay always works.
They exist so predictions/chat/Ask always have a live match to play with;
they are labelled **SIMULATOR** in the UI and never presented as real
fixtures. Real fixtures open a full detail view (innings scores, status,
venue) from the shared CricketData cache.

## Real live data (CricketData.org / CricAPI)

Set `CRICKET_API_KEY` (free key: sign up at https://cricketdata.org) and the
server polls `api.cricapi.com/v1/currentMatches`, normalizes real fixtures
(`source: "live-api"`, teams, venue, status, score strings) and serves them at
`GET /api/live-matches` and merged into `GET /api/matches`.

- **Quota maths:** free tier ≈100 requests/day. A 60-second tick checks
  freshness, but upstream fetches happen at most once per `CRICKET_POLL_MS`
  (default 15 min ⇒ ≤96/day) and stop at `CRICKET_DAILY_BUDGET` (default 90).
  One shared server cache serves every fan, so traffic never multiplies
  upstream calls. Paid keys can set `CRICKET_POLL_MS=60000`.
- **Graceful fallback, never fabricated:** no key / API down / quota spent ⇒
  empty real list (or last good cache, marked stale) + a status message
  explaining why. The demo simulator keeps working regardless, so the live
  link never looks broken.

## Test logins

| Role | Email | Password |
|---|---|---|
| Fan (live test account) | `judge@krikbuzz.local` | `judge1234` |
| Fan | sign up in the UI (10 seconds) | your choice |
| Admin (local/seeded) | `admin@krikbuzz.local` | `admin1234` locally; on the live deploy `ADMIN_PASSWORD` is set privately, so this default does **not** work there |

If the live store was reset by a redeploy and the judge account is gone,
sign up again with the same email/password — all fan features
(predictions, chat, poll, Ask) work immediately. Admin-only
`POST /api/matches/:id/simulate` is covered by the automated tests.

Admins (also any email in `ADMIN_EMAILS`) can call
`POST /api/matches/:id/simulate`; fans get 403. Roles are enforced server-side.

## API contract

| Endpoint | Notes |
|---|---|
| `GET /api/health` | `{ "status": "ok" }` |
| `POST /api/auth/signup` `{email,password,name}` | → `{token, user}` |
| `POST /api/auth/login` `{email,password}` | → `{token, user}`, Bearer auth |
| `GET /api/matches` | simulator fixtures T20/ODI/Test (`source:"simulator"`, with scoreboards) + real matches (`source:"live-api"`) + `liveData` status |
| `GET /api/matches/:id` | full view of any match: simulator with scoreboard, or real fixture from cache |
| `GET /api/live-matches` | real CricketData fixtures + feed status (`ok`/`no-key`/`error`/`stale-cache`/`quota-exhausted`), `lastUpdated` |
| `GET /api/matches/:id/balls?since=<seq>` | `{balls:[...]}` after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | replays missed balls in order, then live `{type:"ball", seq, ...}` |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | bucket `0-5`/`6-10`/`11+`, locked at over start, one per fan per over, 10 exact / 3 adjacent |
| `GET /api/matches/:id/leaderboard` | points, exact count |
| `POST /api/matches/:id/chat` `{text}` | realtime via WS, 5 msgs/10s rate limit, moderation → HTTP 422 |
| `POST /api/matches/:id/ask` `{question}` | `{answer}` grounded in stored data only; refuses the rest |
| `POST /api/matches/:id/simulate` | admin only |
| `GET /api/matches/:id/summary` | G2 innings summary: 3 grounded highlights (`?epoch=&innings=` optional); also pushed over WS as `{type:"summary"}` at innings end |
| `GET /api/matches/:id/insights` | win probability, target/RRR, partnership, last-10, top scorer/bowler + momentum series |
| `GET /api/matches/:id/real-detail` | on-demand real CricketData scorecard/info/ball-by-ball attempt for a live-api match (cached 15 min, shared daily quota; says so when provider has no ball-by-ball) |
| `GET /api/matches/:id/simulator` | labelled simulated ball-by-ball companion for a real match (generated play, never the real score) |
| `GET/POST /api/matches/:id/poll` | fan poll (who wins?) — one vote per fan |
| `GET /api/matches/:id/chat` | recent chat history |

## Feature status

- ✅ M1 Auth + fan/admin roles (scrypt passwords, HS256 JWT, server-side checks)
- ✅ M2 Sequenced ball storage, correct scoreboard (legal balls only, run rate)
- ✅ M3 WebSocket fan-out + reconnect replay by `since` seq, in order, before live
- ✅ M4 Predictions: locking, one-per-over, 10/3 scoring, live leaderboard
- ✅ M5 Fan chat: realtime, 5/10s rate limit, moderation blocks abuse (422)
- ✅ M6 AI commentary per ball (async, never blocks feed) + grounded Ask-the-match
- ✅ Real live data: CricketData.org adapter, quota-guarded cache, honest fallback, source badges in UI
- ✅ M7 Mobile-first UI, loading/empty/error states, labels, aria-live, focus styles
- ✅ G1 Redis pub/sub scale-out: optional `REDIS_URL` adapter (`src/redisBus.js`, minimal RESP client, no new dependency); in-memory bus when unset; tested against a fake RESP server, not yet against a hosted Redis
- ✅ G2 AI innings summary: 3 grounded highlights at innings end (WS push) + on demand (`/summary`)
- ✅ Bonus PWA: installable manifest + service worker (shell stale-while-revalidate, API network-first with last-scorecard offline fallback)
- ✅ Bonus wicket alerts: Web Notifications opt-in (client-side; server Web Push/VAPID is the documented next step)
- ✅ Bonus voice Ask: Web Speech recognition + spoken answer, graceful fallback where unsupported
- ✅ Premium UI: clean professional design (warm paper/navy/green, no purple/AI look), MATCHES ticker + Live Now/Today/Upcoming/Results browser, pixel game theme (small pixel characters, animated pixel stage, stepped clean UI), Viewer / Commentator / Analyst modes with briefs, animated match cards, skeleton/empty/error states, no CDN
- ✅ Real scorecard first: real matches open with on-demand CricketData scorecard tables; simulator demoted to a clearly-labelled optional companion
- ✅ Perfect cricket field (v17): properly marked ground (boundary rope, 30-yard circle, 22-yard pitch, bowling/popping/return creases, sightscreens), every technical position named (long on, long off, deep extra cover, cow corner, third man, fine leg…), phase-correct field settings respecting powerplay/death restrictions, commentator field view with inside-circle/boundary lists, last-shot trail to its named zone, tap-a-fielder identification
- ✅ Realtime UX (v18): API responses `no-store` + shell revalidates (new deploys picked up at once, icons cached a day), service worker stale-while-revalidate (instant offline shell, quietly refreshed; only OK responses cached so a bad response never replaces the last good scorecard), keyboard-complete mode tabs (Home/End), `/` jumps to match search, freshness ticker pauses in hidden tabs, forced-colors support, 44px touch targets, `content-visibility` rendering for cheap phones
- ✅ Phone-first + login-role modes (v19): guests see common Viewer details only; the view picked at login/sign-up (Viewer / Commentator / Analyst) is saved on the account and the site opens in that mode, switchable anytime; Commentator/Analyst/Ask stay behind a **More** button (bottom sheet on phones) instead of the bottom nav (Live · Predict · Chat · More · Matches); 16px inputs (no iOS zoom), 48px touch targets, snap ticker, scrollable filter rows. Ground mapping corrected to one shared geometry: true 30-yard stadium shape (semicircles on each middle stump + parallel lines), deep fielders on one boundary ring at broadcast angles, every inner position geometrically inside the circle (unit-tested), and the wagon wheel plots shots at the exact named zone commentary announced
- ✅ Performance (v21): one insights request per ball (was two), hidden-panel work deferred to tab open, replay-burst chart coalescing, hidden-tab polling paused, data-saver light mode — built for cheap phones and stadium/train networks
- ✅ Analytics: win probability, required run rate, partnership, last-10, top scorer/bowler — all computed from stored balls

## Environment

See `.env.example`. No key is required to run. Optional keys:
`CRICKET_API_KEY` (real fixtures), `GEMINI_API_KEY` / `GROQ_API_KEY`
(commentary + Ask polish, Gemini tried first; async, template/computed
fallback otherwise, outputs containing invented numbers are discarded).

## Deploy (free, one service)

**Render:** push this repo to GitHub → New Web Service → build `npm install`,
start `npm start` (or use the included `render.yaml`). Set `JWT_SECRET` and
`ADMIN_PASSWORD`. Note: free-tier disk is ephemeral, so the JSON store resets
on redeploy — acceptable for the demo; see ARCHITECTURE.md for Postgres.

⚠️ **Free-tier sleep warning:** Render free web services spin down after
15 minutes without inbound traffic and take about a minute to wake, so a
judge opening a slept link sees a loading page and the simulator pauses
while asleep. Fine for verifying the deploy tonight; before submitting,
either upgrade the instance, move to an always-on host/trial that covers
the judging window (live link must stay up until 31 Jan), or accept the
cold-start risk knowingly. Do not rely on keep-alive ping hacks.

**Railway / any Docker host:** included `Dockerfile`, `PORT` is respected.

## AI usage log

- AI assistant used to scaffold the codebase, tests and docs (21 Dec 2026);
  every module reviewed and understood by the author for the walkthrough.
- Runtime AI: template commentary by default; optional Gemini/Groq LLM
  commentary grounded strictly in the stored ball record. Ask-the-match
  computes answers from stored data and refuses unanswerable questions — it
  never invents numbers.
- 23 Dec 2026 (v5 / 3.0.0): AI-assisted premium UI (dark stadium glass,
  tabs, hero scoreboard, ball chips, momentum chart), G2 innings summary,
  win-probability/analytics, optional Redis pub/sub bus, PWA + offline
  scorecard, wicket notifications, voice Ask; tests 28/28. Author reviewed
  every module for the walkthrough.
- 23 Dec 2026 (v2.0.0): AI-assisted upgrade adding the CricketData.org real
  live-data adapter with quota-guarded caching and graceful fallback, Gemini
  alongside Groq with number-grounding checks, source badges
  (LIVE API vs DEMO SIMULATOR), and adapter/fallback tests (20/20 passing).

- 2 Jan 2027 (v28): AI-assisted stale-data honesty refinement (human-age/clock freshness, saved-at cached scorecard, 12s API timeout, in-flight refresh coalescing); tests added in test/v28.test.js. Author reviewed for the walkthrough.
- 30 Dec 2026 (v25): AI-assisted at-the-crease glanceability refinement (partnership/fall-of-wickets context, milestone proximity, bowler economy, stable player-card layout); tests added in test/v25.test.js. Author reviewed for the walkthrough.
- 26 Dec 2026 (v20): AI-assisted accessibility refinement (pause/resume live updates, persisted announcement toggle, forced-colors CSS); tests added in test/v20.test.js. Author reviewed for the walkthrough.
- 24–25 Dec 2026 (v15–v19): AI-assisted gamified predictions (XP/streaks/
  badges), pixel game theme with Viewer/Commentator/Analyst modes, perfect
  marked cricket field, realtime freshness headers/SW, phone-first layout
  with login-role modes and corrected ground mapping. Tests 70/70 at v19.
  Author reviewed every module for the walkthrough.
- 24 Dec 2026 (v9–v14): AI-assisted realtime UX (chase equation, freshness
  ticker, screen-reader announcer), clean professional redesign, full match
  navigation across T20/ODI/Test, essentials-first Live with Analyst +
  Commentator modes, simulated companion per real match, real scorecard
  first with simulator demoted, premium UI polish. Tests 54/54 at v14.1.
  Author reviewed every module for the walkthrough.

## Honest limitations

- Real-match scores refresh at most every 15 minutes on the free API tier
  (quota, see above) and show innings totals, not ball-by-ball; ball-by-ball
  play, predictions and chat run on the labelled demo simulator.
- Without `CRICKET_API_KEY` there are no real fixtures — the UI says so
  instead of faking them.
- JSON file store by default; Redis bus is code-complete and fake-server
  tested but a hosted-Redis multi-instance deploy is not yet exercised.
  Wicket alerts are client-side Notifications, not server Web Push yet.
  Win probability is a transparent heuristic, not a trained model.
  Render free tier sleeps when idle.

- v6 (23 Dec 2026): cinematic night-stadium UI — aurora background, wagon wheel, Manhattan + worm charts, pitch ball-trajectory, confetti on six/wicket, count-up score, player form cards, over timeline, bottom nav + swipe tabs, sticky mini scorebar, light theme option. Frontend only; contract unchanged.

- v7 (23 Dec 2026): research-driven refinements from Sofascore/FotMob
  (win-probability sparkline in hero, ball-impact rating), Cricbuzz/
  ESPNcricinfo (auto-detected key moments: wickets/fifties/big overs,
  batter-vs-bowler matchup), JioHotstar second-screen (fan poll without
  leaving the match), plus pressure meter, shareable scorecard image
  (canvas/Web Share), real-match search + Live/Results filters, keyboard
  shortcuts (1–6/S/T), contrast/typography audit. New: `GET/POST
  /api/matches/:id/poll`; insights now carry keyMoments/matchup/pressure
  and per-ball impact. Tests 31/31.
