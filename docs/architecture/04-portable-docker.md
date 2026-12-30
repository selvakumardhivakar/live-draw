# 4. Chosen: portable, self-owned stack in Docker

**Status: stage 0 is built** (today's app in one container, rooms in memory: `Dockerfile`,
`compose.yaml`). Everything else is design only.

Goals: own every piece, run all of it with Docker, move between clouds without rewriting the
app, and show DevOps, hosting and system design skill.

Rule: **depend on standard protocols, never on one vendor's features.**

```mermaid
flowchart TB
  b[Browser: React] --> p[Caddy: HTTPS, static files, routing]
  p --> a[App: Node<br/>rooms + HTTP API]
  a --> db[(Postgres)]
  a --> s3[(S3-compatible storage)]
  a -.->|more than one app| v[(Valkey)]
  a --> run[Code runner<br/>separate machine]
```

## Containers

| Service | Local (Docker Compose) | Hosted, first | Hosted, later |
| --- | --- | --- | --- |
| proxy | Caddy | same container | cloud load balancer |
| app | Node | same image on one virtual machine | ECS, Azure Container Apps or Kubernetes |
| database | Postgres | Supabase Postgres | AWS RDS or Azure Database for PostgreSQL |
| files | S3-compatible container (check current licence and images before choosing) | Supabase Storage | AWS S3; Azure Blob needs its own adapter |
| messaging | none, then Valkey | in memory | Valkey or managed Redis |
| runner | OnlineCompiler.io at first | OnlineCompiler.io | own sandbox on an isolated machine |
| monitoring | Prometheus, Grafana | same | same or managed |

Docker runs everything locally. The one hosted exception is the database, which starts on
Supabase.

## Portability rules

- Supabase is used **only as Postgres** (and S3-style storage). No Supabase client library,
  Auth, Realtime or platform-only SQL.
- Schema lives in numbered SQL migrations in the repo.
- All settings come from environment variables: `DATABASE_URL`, `STORAGE_*`, `MESSAGING_URL`,
  `TEACHER_KEY`, `ONLINECOMPILER_API_KEY`. No secrets in images or git.
- The app reaches the database, files, messaging and runner through its own small interfaces.
- Cloud resources are created with Terraform, never by hand.

Moving the database later still means copying data with planned downtime (dump and restore, or
replication). Changing `DATABASE_URL` alone leaves the data behind.

## Data model (first draft)

| Table | Main columns |
| --- | --- |
| `rooms` | id, rev, current_sheet, background, updated_at |
| `sheets` | id, room_id, name, position, view |
| `items` | id, sheet_id, position, type, data (jsonb), updated_at |
| `code_docs` | room_id, language, text, stdin, last_result |
| `images` | id, room_id, storage_key, bytes |

One row per item means a change writes one item, not the whole board. The camera view is saved
at most every few seconds.

## Proposed layout

```text
src/            React app (unchanged)
server/         room rules and protocol
  adapters/     postgres, storage, messaging, runner
  migrations/   numbered SQL
Dockerfile, compose.yaml   at the root
docker/         Caddyfile and other service config
infra/          Terraform, one module set per cloud
.github/        test, build, deploy, rollback
```

## Stages

| # | Stage | Done when |
| --- | --- | --- |
| 0 | Today's app in Docker Compose (done) | `docker compose up` serves the app and syncs a teacher to a viewer |
| 1 | Foundation: tables, migrations, item-level saving, Compose | `docker compose up` runs the app; a restart loses nothing; a failed save is never `ack`ed |
| 2 | Delivery: GitHub Actions | a merge tests, builds an image and deploys; rollback is tried |
| 3 | Production: Terraform, HTTPS, secrets, backups | a backup has been restored for real |
| 4 | Visibility: logs, metrics, dashboards, alerts | a stopped database raises an alert |
| 5 | Scale: k6 load tests, second app instance | published numbers; each room is owned by one instance |
| 6 | Portability: deploy to AWS or Azure | same images run there; data migration is written down |
| 7 | Own code runner | untrusted code cannot reach the network, host or database |

Stage 7 is last because running strangers' code is the riskiest part.
