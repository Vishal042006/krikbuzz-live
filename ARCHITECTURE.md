# Krikbuzz Live — Architecture

## Diagram

```mermaid
flowchart LR
  Fan[Mobile web client] -->|HTTPS REST| API[Express API]
  Fan <-->|WSS /ws?matchId&since| Hub[WebSocket hub]
  API --> Store[(File-backed store<br/>users · balls · predictions · chat)]
  Hub --> Store
  Sim[Ball simulator<br/>1 ball / 2.5s, loops forever] --> Store
  Sim -->|broadcast ball| Hub
  Sim -.->|async, non-blocking| LLM[Optional Gemini/Groq LLM<br/>commentary + Ask polish]
  API --> Ask[Grounded Ask-the-match<br/>computed from stored balls]
  Live[src/liveData.js<br/>quota-guarded cache] -->|currentMatches<br/><=96/day free tier| Cric[CricketData.org / CricAPI]
  API --> Live
  Hub -.->|optional REDIS_URL pub/sub| Redis[(Redis bus<br/>src/redisBus.js)]
  Redis -.-> Hub2[Hub instance 2]
  Fan -.->|PWA service worker<br/>offline last scorecard| Shell[Cached shell + API]
```

One Node process serves REST + WebSocket + static UI: one live link, no CORS,
no separate frontend deploy. Only dependencies: `express`, `ws`.

## Data model

- **users** `{id, email, name, role: fan|admin, passwordHash}` — scrypt hashes,
  HS256 JWT bearer tokens, role checked server-side on every admin route.
- **balls** `{matchId, seq, epoch, innings, over, ballInOver, batter, bowler,
  runs, extra, wicket, legal, battingTeam, bowlingTeam, commentary, scoreAfter}`.
  `seq` is a per-match monotonically increasing integer — the backbone of replay.
  `epoch` increments when a full match loops, so seq never resets or repeats.
- **predictions** `{matchId, userId, epoch, innings, over, bucket, points, actualRuns}`
  — unique per (user, epoch, innings, over); `points` null until the over ends.
- **chat** `{matchId, userId, name, text, timestamp}`.
- **polls** `{matchId, userId, choice}` — one vote per fan per match.
- **simulator companions** — a real (`live-api`) match can spawn a labelled
  simulated match (`simcomp-<realId>`) with its own balls/predictions/chat;
  generated play is never merged into the real score.
- **real-match cache** (in-memory) — normalized CricketData fixtures +
  on-demand scorecard/info/ball-by-ball detail, cached 15 min under a shared
  daily quota budget; stale data is labelled stale, never fabricated.

Storage is a JSON file written atomically (tmp + rename) on each mutation:
zero native dependencies, survives restarts on one instance. The store API is
deliberately tiny (`data` + `save()` + `nextSeq()`) so swapping in Postgres
(tables mirroring the shapes above, `seq` as a `BIGSERIAL`/sequence per match)
is a one-file change.

## How a reconnecting fan gets missed balls

1. Client stores its last seen `seq` (localStorage).
2. On reconnect it opens `/ws?matchId=demo&since=<lastSeq>`.
3. Server sends `hello` (scoreboard), then every stored ball with
   `seq > since` **in seq order** (flagged `replay: true`), then live balls.
4. Because balls are stored before broadcast and seq only increases, there are
   no gaps and no duplicates; the client also de-dupes by seq.
The same contract exists over REST: `GET /api/matches/:id/balls?since=<seq>`.

## Real data vs demo simulator (never confused)

- `src/liveData.js` polls CricketData.org `currentMatches` when
  `CRICKET_API_KEY` is set. A 60 s tick checks freshness; upstream fetches are
  capped by `CRICKET_POLL_MS` (default 15 min ⇒ ≤96/day, inside the free
  ~100/day quota) and `CRICKET_DAILY_BUDGET` (default 90). The provider's own
  `hitsToday` counter is honoured when reported. One shared in-memory cache
  serves all clients.
- Every match carries `source`: `"live-api"` for real fixtures,
  `"simulator"` for the generated demo. UI badges mirror this
  (LIVE API vs DEMO SIMULATOR) with a last-updated timestamp.
- Failure modes are explicit, never papered over: `no-key`, `error`,
  `quota-exhausted`, or `stale-cache` (last good data, labelled stale) with a
  human-readable message. Real scores are never fabricated; the simulator
  keeps the interactive features alive regardless.

## How the AI is stopped from inventing stats

- **Commentary** is generated from the single stored ball record only
  (template by default; optional Gemini/Groq LLM receives just that ball's
  JSON under a strict grounding prompt). It runs async after broadcast, so it
  can never block or delay the feed.
- **Ask the match** never asks an LLM for numbers. Intent is matched
  (score / top scorer / wickets / run rate / last ball / leader) and the
  answer is *computed* from stored balls/predictions. Anything else gets an
  explicit refusal. An LLM may only rephrase the computed answer.
- **Number check:** any LLM output containing a number that does not appear
  in the source facts is discarded and the template/computed text is used.
  This is unit-tested with mocked Gemini responses.

## Predictions & chat rules

- Predictions open only for overs that have not started; one per fan per over
  (409 on duplicate or locked over). Scored when the over completes:
  10 exact bucket, 3 adjacent, 0 otherwise. Leaderboard aggregates live.
- Chat: auth required, 5 messages / 10 s per user (429), rule-based moderation
  blocks abuse/spam links with HTTP 422, broadcast over the same WS hub.

## Scaling: what breaks first at 100,000 fans (G1)

1. **Single-process WebSocket fan-out** breaks first: 100k sockets on one Node
   instance exhausts memory/file descriptors, and one ball = 100k sends.
   Fix: run N hub instances behind a load balancer with **Redis pub/sub** —
   the simulator publishes each ball once to Redis; every hub instance
   forwards to its own connected fans. Sticky sessions are not needed because
   replay state (`since`) travels with the client.
2. **JSON file store** next: move to Postgres (balls indexed by
   `(match_id, seq)`), with the simulator as the single writer per match.
3. **Chat/prediction write contention**: shard by match; rate-limit and
   moderation move to Redis counters.
4. Reads (scoreboard, leaderboard) cache in Redis with ball-seq versioning.

The current single-instance design is the right size for the demo live link;
each step above is additive, not a rewrite.

## v5 additions (23 Dec 2026)

### G2 innings summary + analytics (`src/analytics.js`)
Pure functions over stored balls only. `inningsSummary` returns exactly 3
highlights (score/rate, top scorer + boundaries, best bowler + biggest
over), pushed over WS as `{type:"summary"}` the ball an innings ends and
available on demand at `GET /api/matches/:id/summary`. `insights` adds
target/required-rate, current partnership, last-10 ball labels and
top scorer/bowler; `momentumSeries` is win probability after every ball.
Win probability is a transparent logistic heuristic: innings 1 projects a
total (rate × wicket-adjusted resources) vs par 165; innings 2 weighs
required vs current rate, wickets and balls in hand; decided chases return
0/1, level scores 0.5. It is explainable in the walkthrough and never
invents input data.

### G1 Redis pub/sub (`src/redisBus.js`)
No new dependency: a minimal RESP client over `node:net`/`node:tls`
(AUTH/SELECT/PUBLISH/SUBSCRIBE, reconnect with backoff). With `REDIS_URL`
set, every broadcast (ball/chat/commentary/summary) is published once;
other instances deliver to their local fans and ignore their own origin id.
Unset or unreachable Redis => in-memory/local fan-out, feed never breaks.
Honest status: unit-tested end-to-end against a fake RESP server
(publish, cross-instance delivery, own-origin suppression); a hosted
multi-instance deploy is the remaining verification step.

### Bonus: PWA, notifications, voice
`manifest.json` + SVG icons make it installable; `sw.js` caches the shell
cache-first and API reads network-first with the last scorecard as offline
fallback (writes/WS never cached); the client also restores the last
scorecard from localStorage instantly. Wicket alerts use the Web
Notifications API behind an explicit opt-in (client-side; VAPID server
push is the next step). Voice Ask uses Web Speech recognition +
speechSynthesis with typed fallback where unsupported. Premium UI is
dependency-free CSS (glassmorphism, gradient hero, ball chips, tabs,
canvas momentum chart) so it works offline and on any phone.


## Trade-offs (explicit)

| Choice | Why | Cost / what we gave up |
|---|---|---|
| One Node process (REST + WS + UI) | One live link, no CORS, free-tier deploy | Single-instance fan-out ceiling; Redis bus is the scale-out path |
| JSON file store | Zero native deps, atomic writes, demo-sized | Ephemeral on free hosting (resets on redeploy); Postgres swap is one file |
| Simulator + real API hybrid | Brief requires an always-live demo match; free real API has no ball-by-ball for all matches | Two data sources to label honestly everywhere |
| 15-min real-data cache | Free quota ~100 calls/day shared by all fans | Real scores are minutes old, not second-by-second |
| Computed Ask answers, LLM only rephrases | Numbers can never be hallucinated | Narrower question coverage; explicit refusals |
| Heuristic win probability | Explainable in walkthrough, no training data | Less accurate than a trained model |
| Client-side wicket notifications | No VAPID/server push infra on free tier | Alerts only while the app is open/permitted |
