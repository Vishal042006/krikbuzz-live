# Krikbuzz Live 🏏

A real-time cricket match centre with AI — live scoreboard, ball-by-ball feed,
over predictions with leaderboard, moderated fan chat, and grounded
"Ask the match". Built for India AI Open Round 2 (Full Stack Developer · Build).

One Node service serves the API, the WebSocket hub and the mobile-first web UI,
so a single live link covers everything.

## Run locally

```bash
npm install
cp .env.example .env   # optional; sensible defaults work without it
npm start              # http://localhost:3000
npm test               # contract + unit tests (node:test)
```

The demo match (`id: demo`) starts bowling immediately — one ball every
2.5 seconds, looping forever across innings/epochs. Sequence numbers only
ever increase, so reconnect replay always works.

## Test logins

| Role | Email | Password |
|---|---|---|
| Admin (seeded) | `admin@krikbuzz.local` | `admin1234` (override with `ADMIN_PASSWORD`) |
| Fan | sign up in the UI | your choice |

Admins (also any email in `ADMIN_EMAILS`) can call
`POST /api/matches/:id/simulate`; fans get 403. Roles are enforced server-side.

## API contract

| Endpoint | Notes |
|---|---|
| `GET /api/health` | `{ "status": "ok" }` |
| `POST /api/auth/signup` `{email,password,name}` | → `{token, user}` |
| `POST /api/auth/login` `{email,password}` | → `{token, user}`, Bearer auth |
| `GET /api/matches` | matches with live scoreboard |
| `GET /api/matches/:id/balls?since=<seq>` | `{balls:[...]}` after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | replays missed balls in order, then live `{type:"ball", seq, ...}` |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | bucket `0-5`/`6-10`/`11+`, locked at over start, one per fan per over, 10 exact / 3 adjacent |
| `GET /api/matches/:id/leaderboard` | points, exact count |
| `POST /api/matches/:id/chat` `{text}` | realtime via WS, 5 msgs/10s rate limit, moderation → HTTP 422 |
| `POST /api/matches/:id/ask` `{question}` | `{answer}` grounded in stored data only; refuses the rest |
| `POST /api/matches/:id/simulate` | admin only |

## Feature status

- ✅ M1 Auth + fan/admin roles (scrypt passwords, HS256 JWT, server-side checks)
- ✅ M2 Sequenced ball storage, correct scoreboard (legal balls only, run rate)
- ✅ M3 WebSocket fan-out + reconnect replay by `since` seq, in order, before live
- ✅ M4 Predictions: locking, one-per-over, 10/3 scoring, live leaderboard
- ✅ M5 Fan chat: realtime, 5/10s rate limit, moderation blocks abuse (422)
- ✅ M6 AI commentary per ball (async, never blocks feed) + grounded Ask-the-match
- ✅ M7 Mobile-first UI, loading/empty/error states, labels, aria-live, focus styles
- 🟡 G1 Redis pub/sub scale-out: designed in ARCHITECTURE.md, not needed on one instance
- ⬜ G2 AI innings summary, bonus (push/PWA/voice): not yet

## Environment

See `.env.example`. Optional `GROQ_API_KEY` upgrades commentary via an LLM
(async polish, template fallback otherwise). No key is required to run.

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
- Runtime AI: template commentary by default; optional Groq LLM commentary
  grounded strictly in the stored ball record. Ask-the-match computes answers
  from stored data and refuses unanswerable questions — it never invents numbers.
