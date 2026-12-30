# AGENTS.md — Live Board

Live Board is a real-time infinite whiteboard for teaching. This file is the
working contract for AI agents and new maintainers. The user-facing manual is
[README.md](README.md). The verification runbook lives in
[.kilo/skills/verify-app/SKILL.md](.kilo/skills/verify-app/SKILL.md) and the
read-only verifier agent in [.kilo/agent/verify-app.md](.kilo/agent/verify-app.md).

## 0. Start here

- [docs/PROJECT.md](docs/PROJECT.md): the idea, what is done, what is not.
- [docs/BUGS.md](docs/BUGS.md): known defects. Check it before building on a feature.
- [docs/IDEAS.md](docs/IDEAS.md): proposed features.
- [docs/architecture/](docs/architecture/README.md): architecture options (branch `feat/diff-arc`). `main` keeps the
  existing Vercel + Upstash design; the chosen portable Docker design is not built yet.

The idea in one line: a live scratchpad for drawing, notes and code, with a connected
compiler. Live coding plus running it is the headline feature. Teaching is the first use case.

Keep these three files current as part of any change.

## 1. Product and production bar

- What it is: a teacher draws on an endless canvas; students opening the same room
  link see the board, sheets, camera, and live C++/Java/Python code read-only.
  One teacher per room; a new teacher takeover demotes the previous teacher.
- Rooms: `/` is the main room; `/room/<1-12 digits>` is a numbered room. Room
  numbers are chosen by the teacher and are not secrets today.
- Production goal: run for thousands to millions of concurrent users without
  cross-room leakage, lost board/code state, runaway cost, or silent divergence.
  The current architecture is a single-origin Vite app plus a Node WebSocket
  endpoint with optional Redis. It is horizontally scalable only if every
  instance shares the same Redis and the deployment model is validated. It is
  not a multi-region, globally distributed service yet.
- Quality bar: room isolation, teacher authorization, deterministic state,
  bounded resources, graceful failure, and observable behavior. A feature that
  cannot be verified in a browser matrix and under failure injection is not done.

## 2. Repository map

| Path | Responsibility |
| --- | --- |
| `src/App.jsx` | React root; creates the imperative engine, syncs UI state, owns the `<dialog>` and canvases |
| `src/board/engine.js` | Board state, camera, rendering, input, tools, sheets, history, WebSocket lifecycle, code editor orchestration, local backup, analysis insertion |
| `src/board/protocol` equivalent (client) | Client-side cleaning/migration helpers inside `engine.js` (`cleanCode`, `cleanClientSheet`, `migrateLegacy`, `validCam`) |
| `src/board/constants.js` | Tools, colors, backgrounds, code limits, Monaco URL, storage key |
| `src/board/colors.js` | Adaptive ink/background contrast; stored item colors are never mutated |
| `src/board/formatters.js` | C++/Java brace-aware and Python indentation formatters; code preferences |
| `src/board/boilerplates.js` | DSA starter code for C++/Java/Python (10 categories) |
| `src/board/erase.js` | Geometric eraser: splits or removes the items it passes over |
| `src/board/wire.js` | Splits large client messages into `stage` frames under 2 MB |
| `src/board/reconcile.js` | Chooses between local backup and server board after reload/reconnect |
| `tests/` | `node --test` unit tests (`bun run test`) |
| `src/board/code-diagram.js` | Deterministic static data-structure diagram analyzer and item builder |
| `src/components/*.jsx` | Top bar, dock, code panel, dialogs, overlays; presentational, driven by engine snapshot |
| `src/styles/app.css` | Layout, mobile/focus modes, canvas and editor styles |
| `server/protocol.js` | Pure protocol: message allow-lists, validation/normalization, board migrations, reducers (`apply`, `outgoing`) |
| `server/room-core.js` | Per-socket queue, auth/takeover, room delivery, watcher counts, code-run orchestration, rate/active-run state |
| `server/store.js` | Redis or memory persistence, pub/sub, watcher hashes, key/TTL policy |
| `server/runner/onlinecompiler.js` | Compiler provider call, timeout/auth/HTTP handling, verdict normalization |
| `api/ws.js` | Vercel/Node HTTP + WebSocket entry point; constructs the room core |
| `dev.js` | Local static server for `dist/` plus the WebSocket endpoint on port 3000 |
| `vercel.json`, `vite.config.js`, `index.html` | Build/routing/static hosting; `/room/:room` rewrite to `index.html` |
| `docs/` | Idea and status, bug list, idea backlog |
| `AGENTS.md`, `CLAUDE.md`, `.claude/**`, `.kilo/**` | Agent contract, agents, skills, commands (harness files) |

`bun run test` covers erasing, reconciliation, large-message sync and Format only; there is
no browser suite and no lint/typecheck script. Add tests with every change.

## 3. Runtime and data flow

```mermaid
flowchart TB
  client["Browser client<br/>React + canvas engine + Monaco/fallback"]
  edge["Vercel static build<br/>dist/ + /room/:room rewrite"]
  ws["api/ws.js<br/>Node HTTP + WebSocket"]
  core["server/room-core.js<br/>auth, queues, delivery, runs"]
  proto["server/protocol.js<br/>validation + reducers"]
  store["server/store.js<br/>Redis or memory"]
  redis[("Redis<br/>boards, watchers, pub/sub")]
  compiler["OnlineCompiler.io<br/>server-side execution"]

  client -->|"static assets"| edge
  client <-->|"WSS /api/ws?room=..."| ws
  ws --> core
  core --> proto
  core --> store
  store --> redis
  core -->|"run code with server key"| compiler
```

- The client loads the production build or runs Vite; `/api/ws` is proxied in
  dev and handled by `api/ws.js` in the deployed Node function.
- Each WebSocket connection carries one room (`main` or a validated digit
  string). Redis keys are `notepad:board` / `notepad:board:<room>` and
  `notepad:watchers` / `notepad:watchers:<room>`; the pub/sub channel is
  `notepad:events`.
- `api/ws.js` builds the core once per process with `TEACHER_KEY`,
  `REDIS_URL`/`KV_URL`, `ONLINECOMPILER_API_KEY`, and `requireRedis` (true only
  when `VERCEL` is set). Outside Vercel the default teacher key is `teach123`.
- A socket has `room`, `teacher` token, and its own `board` copy. Viewers are
  read-only; the server ignores all non-auth messages from them.
- Teacher auth: `auth` with the password, compared to `TEACHER_KEY`; success
  assigns a random token, publishes a takeover, cancels the room's active run,
  loads the board, and replies `role` with sheets/code/view/rev/empty/running.
  The client keeps the password in `sessionStorage` only for the tab and re-auths
  on reconnect. A takeover publishes `takeover` and demotes other teacher
  sockets in that room.
- Board writes: teacher messages are validated and applied by `protocol.apply`,
  then persisted (for `SAVE_TYPES`) and published as `outgoing`. The sender is
  not echoed its own state update; viewers receive the published message.
  `draft`, `pts`, and `laser` are ephemeral and never persisted.
- Reconnect: the server sends `init` on connect. After teacher auth, `role` carries
  the board and `reconcile.js` compares it with the local state (backup on reload).
  Every saved message except `view` is answered with `ack {rev}`. If local `rev` is
  above the acked one and the server has not moved, local wins and is sent as `init`;
  if both moved, the server board is kept and local work is added as "recovered"
  sheets. All client edits, code included, advance `rev`.
- Large messages: above 2 MB the client sends items first in `stage` frames and then
  the real message with `{ "staged": n }` placeholders. The server applies it only if
  every item arrived (total capped at about 64 MB per message).
- Watchers: each instance writes its local viewer count to a Redis hash with a
  timestamp; counts from entries younger than 30s are summed and broadcast as
  `count`. Keys expire after 60s. This is per-room and approximate.
- Code execution: only the teacher can run. The server snapshots code/stdin,
  enforces per-process limits and one active run per process/room, calls the
  compiler server-side, then applies the normalized result only if the token and
  run id still match. Results are saved with the board and published to viewers.
- Rendering: two stacked canvases (grid/background and ink) in world coordinates
  through camera `{x,y,s}`; `rw/rh/vx/vy` describe the teacher's visible area so
  larger student screens can scale without losing content. Stored ink colors stay
  original; `inkColorFor` adapts them per background at render time. Undo/redo,
  sheet history, and the local backup are client-side.

## 4. Board, items, and code model

Per-room board shape (version 4 today):

```json
{
  "v": 4,
  "rev": 42,
  "cur": "sheet-id",
  "bg": "gray",
  "sheets": [
    { "id": "sheet-id", "name": "Sheet 1", "items": [], "view": { "x": 0, "y": 0, "s": 1 } }
  ],
  "code": {
    "open": false,
    "lang": "cpp",
    "docs": { "cpp": "", "java": "", "python": "" },
    "io": {
      "cpp": { "stdin": "", "result": null },
      "java": { "stdin": "", "result": null },
      "python": { "stdin": "", "result": null }
    }
  }
}
```

- Sheets are independent canvases with their own items and camera view. The
  active sheet is `cur`; viewers follow the teacher's active sheet.
- Item types used by the engine: strokes (`pen`, `marker`, `eraser`,
  `supereraser`, `redlaser`) with flat `pts` pairs, shapes (`line`, `arrow`,
  `rect`, `ellipse`) with `x1/y1/x2/y2` and optional fill/dash/head/radius, text
  (`text`) with `x/y/text/size/color/mono/family/weight/opacity`, and images
  (`image`) with `x/y/w/h/src` (data URL). Analyzer/group content may carry a
  `gid` for grouped selection. The eraser tools delete or split items
  (`erase.js`) and add nothing; `eraser`/`supereraser` items exist only in boards saved
  before that and must keep rendering. Red laser marks are saved items and clear only themselves.
- `view` includes optional `rw/rh/vx/vy` for visible-area scaling. Clamp and
  normalize every camera value on both sides; reject non-finite values.
- Code docs are capped at 200,000 characters per language. Run input is capped
  at 100,000 UTF-8 bytes, stdin at 16,384 bytes, and output at 32,768 characters
  per stream with a `truncated` flag. Verdicts are `ok`, `compile_error`,
  `runtime_error`, `timeout`, `error`.
- The server migrates old single-board (`items`/`view`) and paginated (`pages`)
  boards to the sheet model on load. Preserve that behavior when touching
  normalization; add migrations rather than breaking old saves.

### Message protocol (names are contractual)

Client -> server (teacher-only unless noted): `init` (reconciliation), `add`,
`items`, `update`, `remove`, `draft`, `pts`, `view`, `leave`, `laser`,
`sheet-new`, `sheet-cur`, `sheet-del`, `sheet-rename`, `code-open`, `code-lang`,
`code`, `code-cursor`, `code-stdin`, `code-run`, `background`, `auth`, `stage`.

Server -> client: `init`, `role`, `count`, `add`, `items`, `update`, `remove`,
`view`, `draft`, `pts`, `laser`, `sheet-add`, `sheet-rename`, `sheet-cur`,
`sheet-del`, `background`, `code-open`, `code-lang`, `code`, `code-cursor`,
`code-stdin`, `code-run-start`, `code-run-result`, `code-run-cancel`,
`code-run-reject`, `ack`.

`server/protocol.js` translates some client operations before publishing
(for example `sheet-new` becomes `sheet-add` to viewers, `code` includes the
cursor position). Do not rename a message type without updating the client,
server, tests, and this file. Unknown types are ignored; malformed JSON is
dropped.

## 5. Invariants agents must preserve

1. **Room isolation is server-side.** A socket only ever receives/acts on its
   validated room. Redis keys, broadcasts, watcher counts, and local backups
   must be room-scoped. Never let a room id from a message override the socket's
   room.
2. **Only the authenticated teacher mutates board/code/run state.** Viewers are
   read-only. The server must not trust a client-supplied role or token; auth
   issues the token.
3. **Validate every payload at the boundary.** Unknown types ignored, shapes
   normalized, numeric fields finite/clamped, code text length-capped, image
   sources limited to `data:image/`, board objects not arrays. The current
   `add`/`items` paths are the weakest validation point: `items` replaces a
   sheet and `add` pushes an item with less field-level validation than
   `update`. Treat any change here as security-sensitive and add tests.
4. **Persist only deliberate state.** `SAVE_TYPES` includes init/add/items/
   update/remove/view/sheet operations/code open/lang/content/stdin/background.
   `draft`/`pts`/`laser` are ephemeral. Do not persist transient pointer data
   or turn ephemeral events into full snapshots unnecessarily.
5. **Redis is the shared source of truth in production.** Local dev may use an
   in-memory Map, but on Vercel (`requireRedis`) a missing/unready Redis must
   fail closed for teacher auth/mutations, not silently run on a per-instance
   memory Map. Never mix memory and Redis for the same room. The current store
   has a fail-open memory fallback and a `hasRedisClient()` check that only
   tests whether a client object exists, not whether it is ready/connected.
   See §10 P0.
6. **Code execution stays server-side.** `ONLINECOMPILER_API_KEY` must never
   reach the browser or be bundled. Normalize provider errors without exposing
   the key. Keep run idempotency via run id and re-check the teacher token and
   ownership before saving/publishing a result.
7. **History is client-side and per sheet.** Undo/redo is not in the board
   snapshot and is not shared with the server. Do not claim server-side undo.
   Full-sheet `items` updates and 100-entry in-memory snapshots make history a
   scalability concern; see §10.
8. **Adaptive color is render-time only.** Store original item colors and adapt
   for the active background. Switching backgrounds must be lossless and must
   not rewrite every item.
9. **Keep the UI/IDs contract.** Engine and components rely on element IDs and
   `data-*` attributes. Changing markup requires updating the verifier checks
   and any E2E selectors.
10. **Mobile/iOS behavior is part of correctness.** Inputs/textareas must remain
    editable and selectable; avoid global `user-select: none` leaking into
    fields; use 16px+ inputs to prevent zoom; test touch, 320px width, and
    iOS Safari behaviors. The app intentionally disables pinch zoom in the meta
    viewport; do not remove that without considering accessibility and testing.
11. **Do not widen security limits casually.** `maxPayload` 8 MB, code 200k
    chars, run 100k bytes, stdin 16k, output 32k, 5s provider timeout, 14s HTTP
    timeout, 20 runs/minute per process/room, one active run per process/room.
    Raising any of these requires an abuse/cost review and a global (not
    per-process) limit.
12. **No secrets in the repository or client.** `.env` is gitignored but may
    contain a live compiler key. Do not read/print it in tool output. Use
    environment variables on the host; `VITE_`-prefixed values are public.

## 6. Environment and commands

- Package manager: Bun 1.4 (`packageManager`). Runtime engine: Node 22.x in
  `package.json`; this machine has Node 25 and Bun 1.4, and the production build
  passes with both. Use Node 22 in CI/containers unless a change requires more.
- Install: `bun install` (commit `bun.lock`).
- Build: `bun run build` (Vite -> `dist/`; `dist` is gitignored).
- Local full stack: `bun run local` serves `dist/` and the WebSocket server on
  `http://localhost:3000`. Run `bun run build` first.
- UI hot reload: keep `bun run local` for the backend and run `bun run dev`
  (Vite on 5173, proxying `/api/ws` to 3000).
- Local teacher password: `teach123` unless `TEACHER_KEY` is set. Local Redis is
  optional; without `REDIS_URL`/`KV_URL` the store uses memory. For realistic
  multi-instance tests, provide Redis and run two servers/instances.
- Static syntax checks (ESM, non-JSX):
  `node --check` on `src/board/engine.js`, `constants.js`, `formatters.js`,
  `boilerplates.js`, `colors.js`, `code-diagram.js`, `server/protocol.js`,
  `server/store.js`, `server/room-core.js`,
  `server/runner/onlinecompiler.js`, `api/ws.js`, `dev.js`. `bun run build`
  also validates JSX/modules.
- Unit tests: `bun run test`. There is no committed browser suite. The external Playwright suite used during
  development is not part of the repo and lives in a temporary directory. Do
  not make future work depend on that path. Copy/port durable tests into
  `tests/` or `e2e/` with a Playwright config, isolated rooms, and an isolated
  server/Redis per run.

## 7. Verification gate (required before calling a change done)

1. Inspect the diff; list affected flows and likely regressions. Run syntax
   checks and `bun run build`.
2. Start a clean local server (`bun run build && bun run local`). Restart the
   server between suites that use fixed room ids, or give each suite unique
   rooms; the local server keeps in-memory boards and the current external
   suite has state leakage across suites.
3. Run every available E2E suite. Current passing scripts (on a clean/restarted
   server, sequentially): `test-code.mjs`, `test-editor-controls.mjs`,
   `test-background.mjs`, `test-compiler.mjs`, `test-select.mjs`,
   `test-redlaser.mjs`. `test-code` uses fixed room 707, and main-room suites
   such as `test-background`/`test-redlaser` need a clean server; restart between
   those suites or give each suite a unique room. Some suites require Chrome at
   the hardcoded path; adapt paths to the environment. There is no committed
   `test-rooms.mjs` or `run-regressions.sh` despite older references; create
   equivalents for room isolation and core smoke.
4. Browser matrix: desktop ~1100x800, phone 390x844 with touch, narrow 320-360.
   Collect console errors and `pageerror`; zero unexpected errors. Block the
   Monaco CDN to exercise the textarea fallback. Test iOS input/select behavior
   where possible.
5. Re-check core flows: create/join room and teacher auth/stop; room isolation
   (A never leaks into B, separate localStorage keys); pen/marker/eraser/super
   and live sync; shapes/text add-edit-move-duplicate-delete; images add/move/
   resize/replace/delete; laser fade vs persistent red marks and clear-only-red;
   undo/redo per sheet; backgrounds (white/gray/dusty blue/green/black) with
   lossless color adaptation; sheets new/duplicate/rename/delete/clear and
   viewer follow; camera fit/follow/manual-pan behavior; code open/lang/tabs/
   live sync/cursor/stale/run/stdin/compile/runtime/timeout/fallback/preferences;
   persistence and reconnect/revision reconciliation; watcher counts if
   practical.
6. Production-reported bug: fetch deployed assets read-only, compare hashes, and
   reproduce the exact device/browser before assuming local behavior matches.
7. Fixes: add/update regression coverage for every bug (keyboard typing into
   new fields, mobile/touch, fallback paths, room isolation, reconnect). Re-run
   static checks, build, all suites, and the matrix. Report what was tested,
   what failed, what changed, and remaining risk. Do not commit, push, or deploy
   without explicit user permission.

## 8. Change workflow

1. Read this file, the relevant source, and the README section affected. Find
   the exact code path before editing; prefer minimal, reviewable diffs.
2. For protocol/state changes, update `server/protocol.js`, the client helpers,
   the engine message handling, tests, and this file/README together. Keep old
   shapes migratable; bump `STORE_VERSION` only with a migration story.
3. For UI changes, check desktop/mobile, focus/zoom, keyboard shortcuts, dialog
   behavior, and that shortcuts do not fire while an input/textarea/select is
   focused or a dialog is open.
4. For code-run changes, cover teacher/viewer permissions, size limits, stale
   results, takeover/leave cancellation, fallback editor, and provider error
   normalization without leaking the key.
5. Run the verification gate. If a suite is unavailable, say so explicitly and
   reproduce the flows manually or with a new test; never claim a pass you did
   not observe.
6. Update docs when behavior, env vars, limits, or deployment steps change.
   Keep README user-facing and this file technical; avoid duplicating secrets.
7. Report with evidence (commands, pass/fail, files changed, risks). Ask before
   any deploy/push/merge or production data action.

## 9. Documentation and harness conventions

- `AGENTS.md` is the canonical agent contract. Keep it accurate; delete stale
  claims instead of leaving contradictory ones.
- Claude Code loads `CLAUDE.md` (which imports this file), `.claude/agents/` and
  `.claude/skills/`. Other tools should read this file.
- `.kilo/agent/verify-app.md` is a read-only verifier subagent; it should run
  checks and report, not silently edit production code.
- `.kilo/command/verify.md` is the `/verify` command entry point.
- `.kilo/skills/verify-app/SKILL.md` is the loaded skill; keep its frontmatter
  `name`/`description` and link back to this file for architecture.
- The legacy `.opencode/skills/verify-app/SKILL.md` is not loaded by Kilo
  (Kilo loads `.kilo`, `.kilocode`, and global config; it does not load
  `.opencode`). If it is kept, treat it as a mirror and update it only when
  deliberately supporting OpenCode.
- Do not add comments to code unless the repo convention requires them; the
  current codebase uses sparse comments for non-obvious invariants. Documentation
  comments in docs are fine.

## 10. Production readiness: current gaps and required direction

These are observations from the code and deployment model, not feature requests
for a small offline demo. P0 items are release blockers for public multi-tenant
scale.

### P0 — fix before broad public exposure

1. **Redis fail-open / split-brain.** `server/store.js` falls back to a per-process
   `Map` and local pub/sub delivery when Redis is unavailable; `api/ws.js` only
   checks that a Redis client object exists (`hasRedisClient`), not that it is
   ready/connected. On Vercel this can let a teacher auth and mutate on one
   instance while another instance serves stale Redis or memory; boards can
   diverge and writes can be lost when Redis recovers. Required: on Vercel,
   require a ready/connected Redis (ping or ready gate) for auth and mutations;
   fail closed with a clear client error/retry; treat memory as a dev-only
   cache, never as a second source of truth; add a Redis-outage test that
   verifies no silent divergence and no data loss.
2. **WebSocket deployment entry point.** `api/ws.js` exports an `http.Server`
   and attaches `WebSocketServer`. Verify the target host accepts that as a
   function/WS entry point and supports the required idle/connection lifetime.
   If not, move `/api/ws` to a long-running Node/Deno host or a managed
   WebSocket service while keeping `server/*` protocol/store logic. Add a smoke
   test against the real deployed URL, not only localhost.
3. **Per-process limits and run state.** `rateBuckets` and `activeRuns` are
   per process, and one active run is per process/room. With multiple instances,
   the 20/minute limit multiplies and two instances can run code for one room
   concurrently. Required: Redis-backed rate counters and a per-room run lock
   (with owner/run id/TTL), or route all room mutations/runs through a single
   authoritative writer. Add a multi-instance concurrency test.
4. **Full-board writes and broadcast storms.** Every throttled camera move
   (~85ms) sends `view`, which is persisted as a full board snapshot and
   published to every viewer. Undo/redo/clear/analysis also send full `items`
   arrays, and history keeps up to 100 full snapshots per sheet in memory. For
   large boards this is O(n) per action and expensive in Redis/bandwidth/memory.
   Required: server-side debounce/coalesce view persistence (e.g., idle/interval)
   and/or a separate ephemeral view channel; delta/ops-based updates with
   periodic snapshots; bounded history and compaction; load test with large
   boards and many viewers. Until then, document the envelope and avoid
   advertising unlimited board size.
5. **Unbounded board/image size and schema validation.** `add`/`items` are not
   field-validated like `update`; images can be data URLs up to 3M chars in
   patches, and there is no total board/item count/size cap. Redis snapshots can
   grow without a bound, and data URLs are wasteful. Required: strict item
   schema, per-room board size/count quotas, image upload to object storage with
   URLs (or a hard per-image/board budget), and limits on snapshot size. Add
   adversarial tests for oversized/invalid items and code.
6. **Room identity and access control.** Rooms are 1-12 digit numbers and any
   viewer who knows/guesses one can watch; there is no viewer token/passcode,
   per-teacher identity, auth rate limit/lockout, audit log, or fine-grained
   revocation. The teacher password is a single shared key across rooms. If
   boards/code can contain sensitive classroom data, required: unguessable room
   tokens/links, optional viewer access control, per-teacher accounts or tokens,
   rate-limited auth, and audit/revocation. At minimum, document the current
   trust model and do not present rooms as private.
7. **Observability and abuse controls.** There are no structured logs/metrics/
   alerts for connections, messages, run latency/failures, Redis errors, watcher
   counts, or cost; no connection/message rate limits per IP/token; no WAF/edge
   abuse controls. Required: structured logs with room/action/outcome (no secrets),
   metrics/alerts, per-connection and per-IP limits, edge rate limiting, and a
   load/DoS test plan.
8. **Security headers/CSP.** `vercel.json` has only a rewrite. Add appropriate
   response headers (HSTS, CSP, X-Content-Type-Options, Referrer-Policy,
   frame-ancestors) after reviewing the app's inline/styled requirements, and
   test that the Monaco CDN/fallback and canvas still work.

### P1 — before high-stakes/regulated use

- Multi-region/regional routing, sticky connection behavior, Redis latency/HA
  and cross-region event consistency; define what happens on region failover.
- Code execution: confirm provider isolation/quota/time/memory behavior; add
  global per-tenant quotas and circuit breakers; keep outputs bounded; never
  expose the key or provider internals.
- Data retention/privacy: 7-day board TTL, watcher keys, local backups, and any
  analytics/retention policy; provide deletion/export if required. Local
  `localStorage` backups are per-browser and not a server-side guarantee.
- Test/CI: commit unit tests for protocol normalization/migrations, formatters,
  analyzer, and runner normalization; commit E2E tests with isolated rooms and
  CI; add build/typecheck/lint scripts; run load and soak tests.
- Accessibility: revisit the disabled pinch-zoom viewport, keyboard/screen-reader
  coverage for canvas-based drawing, focus management in dialogs, and color
  contrast for custom inks/backgrounds.

### P2 — scale/quality roadmap

- Compression/binary or batched transport for pointer/draft/laser traffic; per-
  room fan-out optimizations; consider whether ephemeral strokes need to reach
  every viewer at full rate.
- Offline/PWA behavior (the manifest exists, but there is no service worker or
  offline sync); clarify home-screen/fullscreen expectations.
- CRDT/OT or explicit conflict policy for concurrent edits (currently a teacher
  is the sole mutator per room, and takeovers serialize authority; multiple
  teacher tabs are demoted, but client-side drafts/presence need explicit rules).
- Metrics dashboards, cost per room/viewer/run, and capacity planning.

## 11. Current verified state (2026-12-30)

- `bun run build` and `node --check` on the non-JSX entry files pass.
- `bun run test` passes (27 tests). There are no browser tests. The external Playwright suites named in §7 and in the `.kilo` files no
  longer exist on this machine; do not report them as run.
- Eraser, image reconnect loop and offline loss were fixed and checked in a local browser
  (not on real phones, Safari, Redis or a deployment).
- Open defects are in [docs/BUGS.md](docs/BUGS.md).

## 12. Do not

- Do not deploy, push, merge, or run production migrations/commands without
  explicit user permission.
- Do not read, print, commit, or paste secrets (`ONLINECOMPILER_API_KEY`,
  `TEACHER_KEY`, Redis URLs). Keep them in host environment variables.
- Do not bypass Redis fail-closed behavior or add a local-only fallback in the
  production path.
- Do not change the message protocol, room keys, store versioning, or auth
  model without updating the client, server, tests, and docs.
- Do not claim tests/build pass unless the commands were run in this task and
  their output is reported accurately.
- Do not depend on the external temporary Playwright directory for durable
  coverage; port tests into the repo.
