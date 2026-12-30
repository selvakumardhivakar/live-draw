# 1. Current: Vercel + Upstash (runs on `main`)

Reviewed 2026-12-30. Usage figures are estimates from the code, not measurements of the deployed
site. See [BUGS.md](../BUGS.md) B7 and B23.

## Current setup

```mermaid
flowchart LR
  b[Browsers] -->|static| v[Vercel CDN]
  b <-->|WebSocket| f[Vercel Function api/ws.js<br/>one or more instances]
  f <-->|whole board GET/SET<br/>one global pub/sub channel| r[(Upstash Redis)]
  f --> c[OnlineCompiler.io]
```

A room's state is split across a socket's own board copy, per-instance maps (run lock, rate
limit) and one Redis string holding the whole board, images included.

## Findings, worst first

1. **Boards over 10 MB cannot be saved.** Upstash rejects requests above 10 MB. `saveBoard`
   then writes to per-instance memory and the teacher is still `ack`ed (BUGS.md B23).
2. **Every camera move rewrites the whole board.** `view` is saved, at up to about 12 per
   second while panning. A 340 KB board is about 4 MB per second of upload; a 3 MB board with
   five photos is about 39 MB per second.
3. **Idle connections cost money.** Vercel bills memory while any socket is open. Hobby
   includes 360 GB-hours, which at 2 GB per instance is 180 instance-hours a month. One tab
   left open all month is about 720. Vercel can pause a Hobby team over its limits.
4. **Connections are cut at 300 s on Hobby** (800 s on Pro). Each reconnect downloads the
   whole board again. 30 students and a 3 MB board is over 1 GB an hour; Upstash free
   includes 10 GB a month. A teacher's running code is also cancelled when their socket
   closes. `vercel.json` sets no `maxDuration`.
5. **Redis is the only database and boards expire after 7 days.** This conflicts with
   "nothing should get lost".
6. **No single owner per room.** Run lock and rate limit are per instance, and a Redis error
   falls back to memory (AGENTS.md section 10).
7. **One pub/sub channel for all rooms**, so every instance receives every room's traffic.

Command count is the smaller problem: a busy class hour is roughly 20,000 to 30,000 commands
(free: 500,000 a month; pay as you go: $0.20 per 100,000).

## Smallest repairs on this setup

- Stop saving the board on `view`.
- Treat a failed save as a failure: no `ack`, tell the teacher.
- Move images out of the board into object storage.
- Send item changes instead of whole sheets.

Findings 3, 4 and 6 come from the platform or need more Redis machinery.

## Not verified

- How Upstash counts pub/sub deliveries and upload bandwidth.
- Real usage, region and plan of the current deployment.
- Whether Vercel Hobby permits commercial use.

## Sources

- https://vercel.com/docs/functions/websockets
- https://vercel.com/docs/functions/limitations
- https://vercel.com/docs/plans/hobby
- https://upstash.com/docs/redis/overall/pricing
