# 2. Option: one Cloudflare Durable Object per room

**Not chosen** (see [decision 1](decisions/001-own-portable-stack.md)). Limits read 2026-12-30.

A Durable Object is a piece of server code with its own storage that exists once per name,
here one per room.

## Design

```mermaid
flowchart LR
  b[Browsers] -->|static| a[Workers static assets]
  b <-->|WebSocket| w[Worker router]
  w <--> d[Durable Object per room<br/>sockets + SQLite]
  b -->|image upload| w
  w --> r2[(R2 images)]
  d --> c[OnlineCompiler.io]
```

| Concern | Today | With a room object |
| --- | --- | --- |
| Who owns a room | several instances plus Redis | one object |
| Fan-out | global pub/sub | loop over the room's sockets |
| Storage | one blob, 7-day TTL | one SQLite row per item, kept until deleted |
| Run lock and rate limit | per instance | per room, correct by construction |
| Idle sockets | billed | not billed with WebSocket hibernation |
| Forced reconnect | every 300 s / 800 s | no duration cap (deploys still disconnect) |
| Images | base64 inside the board | files in R2, URL in the item |

Free plan, per day: 100,000 requests (20 incoming WebSocket messages count as 1),
13,000 GB-s of duration, 100,000 rows written, 5 GB stored. One hour of an active room is
about 460 GB-s. Paid starts at $5 a month. R2 includes 10 GB and charges no egress.

Limits to design around: 8 MB per row, about 1,000 requests per second per object.

**Reused:** React UI, engine, `erase.js`, `reconcile.js`, `wire.js`, `protocol.js` reducers.
**Rewritten:** `api/ws.js`, `server/store.js`, the delivery part of `server/room-core.js`.

## Trade-offs

- No server to run, and idle rooms cost almost nothing.
- Code must be JavaScript or TypeScript on the Workers runtime; moving away means rewriting the
  server layer.
- Each room lives in one location. Deploys still disconnect sockets.

## Sources

- https://developers.cloudflare.com/durable-objects/platform/pricing/
- https://developers.cloudflare.com/durable-objects/platform/limits/
- https://developers.cloudflare.com/r2/pricing/
