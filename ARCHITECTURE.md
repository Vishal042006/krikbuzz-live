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
  Sim -.->|async, non-blocking| LLM[Optional Groq LLM<br/>commentary polish]
  API --> Ask[Grounded Ask-the-match<br/>computed from stored balls]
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

## How the AI is stopped from inventing stats

- **Commentary** is generated from the single stored ball record only
  (template by default; optional LLM receives just that ball's JSON).
  It runs async after broadcast, so it can never block or delay the feed.
- **Ask the match** never asks an LLM for numbers. Intent is matched
  (score / top scorer / wickets / run rate / last ball / leader) and the
  answer is *computed* from stored balls/predictions. Anything else gets an
  explicit refusal. If it is not in the data, the app says so.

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
