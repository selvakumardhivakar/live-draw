# Architecture options

This folder lives on the branch `feat/diff-arc`.

- `main` keeps the existing architecture (Vercel + Upstash).
- `feat/diff-arc` holds the other designs and, later, the portable Docker build.
- Fix bugs on `main`, then merge `main` into `feat/diff-arc`.

| Document | Status |
| --- | --- |
| [1. Vercel + Upstash](01-current-vercel-upstash.md) | running today, reviewed |
| [2. Cloudflare Durable Objects](02-cloudflare-durable-objects.md) | not chosen |
| [3. One Node or Go server](03-single-server.md) | stepping stone |
| [4. Portable Docker stack](04-portable-docker.md) | **chosen**, stage 0 built |
| [5. Other options](05-other-options.md) | not chosen |
| [6. Database design](06-database.md) | draft for review |

Decisions: [own and portable](decisions/001-own-portable-stack.md) ·
[one app](decisions/002-one-app-not-microservices.md) ·
[Node](decisions/003-node-not-go.md) ·
[plain Postgres](decisions/004-supabase-as-plain-postgres.md)
