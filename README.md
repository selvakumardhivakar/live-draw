# Live Board — infinite whiteboard for teaching

A real-time, endless whiteboard. Open the link on your phone, enter teacher mode, and every
student who opens the same link sees your writing and follows your view live.

> **For maintainers and AI agents:** [AGENTS.md](AGENTS.md) is the authoritative technical
> contract (architecture, invariants, commands, production gaps, and the required verification
> gate). `.kilo/agent/verify-app.md` is a read-only verifier agent, `.kilo/command/verify.md`
> is the `/verify` command, and `.kilo/skills/verify-app/SKILL.md` is the verification runbook.
> Keep README user-facing; put engineering and harness details in AGENTS.md.

## Architecture

```mermaid
flowchart TB
  subgraph clients["Browser clients"]
    teacher["Teacher browser<br/>React UI (src/) + board engine<br/>Board tools + Monaco code editor"]
    student["Student browser<br/>React UI (src/) + board engine<br/>Read-only board + read-only code"]
  end

  subgraph vercel["Vercel deployment"]
    rewrite["vercel.json rewrite<br/>/room/:room to /index.html"]
    static["Vite build (dist/)<br/>HTML, JS, CSS, icons"]
    wsapi["api/ws.js<br/>Node HTTP + WebSocket server<br/>/api/ws?room=roomId"]
  end

  subgraph services["Storage and external services"]
    redis[("Redis / Upstash<br/>notepad:board[:room]<br/>notepad:watchers[:room]")]
    pubsub["Redis Pub/Sub<br/>channel: notepad:events"]
    cdn["jsDelivr CDN<br/>Monaco Editor 0.52.2"]
    compiler["OnlineCompiler.io API<br/>server-side code execution"]
  end

  teacher -->|"GET / or /room/N"| rewrite
  student -->|"GET / or /room/N"| rewrite
  rewrite --> static
  teacher <-->|"WSS live messages"| wsapi
  student <-->|"WSS live messages"| wsapi
  wsapi <-->|"GET / SET board, TTL 7 days"| redis
  wsapi -->|"PUBLISH sanitized event"| pubsub
  pubsub -->|"SUBSCRIBE to other instances"| wsapi
  wsapi -->|"init, role, count, takeover"| teacher
  wsapi -->|"init, role, count, live state"| student
  teacher -.->|"load editor and workers"| cdn
  student -.->|"load editor and workers"| cdn
  wsapi -->|"run code with ONLINECOMPILER_API_KEY"| compiler
```

### Components

| Component | Location | Responsibility |
| --- | --- | --- |
| Browser client | `src/` (`App.jsx`, `components/`, `board/engine.js`, `styles/app.css`) | React UI components (top bar, dock, overlays, dialogs, live code panel) backed by an imperative board engine for the dual-canvas whiteboard, tools, sheets, room menu, WebSocket sync, local backup, Monaco code editor and fallback |
| Routing / static hosting | `vercel.json`, `index.html`, `vite.config.js`, `public/` | Builds the React app with Vite into `dist/`, serves static assets/icons, and rewrites `/room/:room` to `index.html` |
| Realtime backend | `api/ws.js`, `server/` | `api/ws.js` is the thin Node/Vercel WebSocket adapter for `/api/ws`; `server/protocol.js` holds pure board/code rules, `server/store.js` abstracts Redis/memory persistence and pub/sub, `server/room-core.js` handles teacher auth, message ordering, room-scoped broadcasts, watcher counts and async code-run orchestration, and `server/runner/onlinecompiler.js` calls the compiler provider |
| Redis | Upstash / any Redis URL | Board snapshot per room, pub/sub between server instances, watcher-count heartbeat |
| Monaco CDN | jsDelivr (`monaco-editor@0.52.2`) | Syntax highlighting and editor models for C++, Java, and Python |
| Code runner | OnlineCompiler.io (`api.onlinecompiler.io`) | Compiles and runs C++ (`g++-15`), Java (`openjdk-25`), and Python (`python-3.14`) with the API key kept on the server |
| Local dev server | `dev.js` | Loads an optional local `.env`, serves the Vite build from `dist/`, and mounts `api/ws.js` on `http://localhost:3000` |

### Live update flow

```mermaid
sequenceDiagram
    autonumber
    participant T as Teacher browser
    participant A as api/ws.js
    participant R as Redis
    participant S as Student browser
    T->>T: Apply edit locally and update revision
    T->>A: WebSocket message (add / update / code / view / ...)
    A->>A: Check room, teacher token, allowed type
    A->>A: Validate and apply to room board state
    A->>R: Save board snapshot for persistent message types
    A->>R: Publish event on notepad:events
    R-->>A: Subscriber delivers event to each server instance
    A->>S: Broadcast to viewers in the same room only
    S->>S: Update board, camera, sheet, or code editor
```

## Application logic

### 1. Rooms and routing

- `/` is the main room. `/room/<number>` is rewritten to `/index.html` by `vercel.json`;
  the client reads the room number from the path. Valid room numbers are 1–12 digits;
  missing or invalid numbers fall back to the main room.
- Every WebSocket connection carries its room: `/api/ws` for `main`, or
  `/api/ws?room=<number>` for a numbered room. The server stores the validated room on the
  socket and derives Redis keys from it: `notepad:board` / `notepad:watchers` for the main
  room, `notepad:board:<room>` / `notepad:watchers:<room>` for other rooms.
- Room isolation happens on the server: each socket only receives broadcasts for its own
  room, and each room has its own board snapshot, watcher count, teacher lock, sheets,
  code documents, and revision counter. Local browser backups are also stored per room
  (`livenote` or `livenote:<room>` in `localStorage`). Undo/redo is client-side per
  sheet and is not shared with the server.
- The **Create / Join room** menu creates or opens a numbered room, joins one as a student,
  or starts/stops teaching in the current room. **Share class link** copies the room URL.

### 2. Connection, init, and teacher authentication

1. On load the client starts as a viewer, opens the WebSocket connection, and receives an
   `init` message containing the room's sheets, current sheet, camera view, revision, and
   code-editor state. Reconnects retry every second.
2. A viewer is read-only: the server ignores every message from a socket without a valid
   teacher token, and the client disables drawing and code editing.
3. Tapping **Start teaching here** prompts for the teacher password, which the client sends
   as `auth`. The server compares it with `TEACHER_KEY` (or the local default `teach123`
   outside Vercel) and rejects wrong passwords with a `role` message. On success it assigns
   a unique teacher token, publishes a takeover for that room (demoting any previous
   teacher in the same room to viewer), and sends the new teacher a `role` message plus the
   current board and code state. Other rooms are unaffected.
4. `leave` stops teaching and returns the socket to viewer mode. The password is kept only
   for the current tab session so a reconnect can re-authenticate.
5. Reconnect reconciliation uses the board revision: if the teacher's local revision is
   ahead of the server, the client resends its board via `init`; if the server is ahead,
   the client adopts the server state. If the server board is empty and the browser has a
   saved copy, the saved board is restored and sent to the server. A `role` message also
   carries `code` so reconnecting teachers and students restore the editor state.

### 3. Board state and synchronization

The server and client share this per-room board model:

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

- **Client role:** the browser renders two layered `<canvas>` elements (background dot grid
  and ink/content) in world coordinates through the camera `{ x, y, s }`. One finger/mouse
  drag draws; two fingers pan and pinch-zoom; the Select tool drags a marquee over any area to
  move, resize, or delete all selected items, while the Move tool selects/moves/resizes images
  and selects/moves/edits/duplicates/deletes text. Each edit updates local state
  immediately and sends a compact JSON message over the WebSocket.
- **Board background and ink visibility:** the board background is room-wide and synced to
  students (`white`, light-gray `gray` default, dusty blue `dustyblue`, dusty green
  `dustygreen`, or `black`). Stored ink colours keep their
  original values; rendering adapts them for contrast against the active background, so
  switching to the black board turns dark ink light and switching back restores the original
  colours. Preset swatches, the thickness preview, text caret, selection handles, and PNG
  export all use the same adaptive colours. Red laser marks stay red.
- **Messages:** `init`, `add`, `items`, `update`, `remove`, `draft`, `pts`, `view`,
  `leave`, `laser`, `sheet-new`, `sheet-cur`, `sheet-del`, `sheet-rename`, `code-open`,
  `code-lang`, `code`, `code-cursor`, `code-stdin`, `code-run`, `background`. The server
  emits `code-run-start`, `code-run-result`, `code-run-cancel`, and `code-run-reject` for
  execution state.
- **Server reducer:** `server/protocol.js` (invoked by `server/room-core.js` through
  `api/ws.js`) allows only known message types, rejects messages from non-teachers,
  sanitizes coordinates, view bounds, item fields, sheet names (60 chars), and code
  (200,000 chars per language), then updates the room board and revision. The
  `add`/`items` paths have weaker item-field validation than `update`; treat changes
  there as security-sensitive and add adversarial tests.
- **Persistence:** persistent message types (`init`, `add`, `items`, `update`, `remove`,
  `view`, sheet operations, code open/language/content/stdin, and `background`) save the
  full board snapshot to Redis with a 7-day TTL whenever the room changes. Finished code
  run results (verdict, stdout/stderr, exit code, time, memory, code hash) are saved with
  the board so reloads and late joiners see the last output. Ephemeral events (`draft`, `pts`,
  `laser`, `code-cursor`, `leave`) are never saved.
- **Broadcast:** after saving, the server publishes `{ room, msg }` on the Redis
  `notepad:events` channel. Every server instance subscribed to that channel delivers the
  message only to sockets in the matching room. Normally only viewers receive state
  messages; the teacher already applied the edit locally (the sender is not echoed state
  updates). Takeover notices and watcher counts are delivered to everyone in the room. If
  Redis is not available locally, an in-memory `Map` and direct delivery are used instead.
  On Vercel, Redis is required, but the current store falls back to per-process memory and
  local delivery when Redis errors. That fallback is dev-only and is not safe for
  multi-instance production: it can split a room across instances and lose writes when
  Redis returns. Production must fail closed for teacher auth/mutations when Redis is not
  ready and must never treat memory as a second source of truth. See [AGENTS.md](AGENTS.md)
  §10 P0.
- **Watcher counts:** each server instance writes its per-room viewer count to a Redis hash
  with a heartbeat; counts from instances seen within the last 30 seconds are summed and
  broadcast as `count` messages. Watcher keys expire after 60 seconds.
- **Sheets, undo/redo, and images:** each sheet owns its own items, camera view, and
  client-side undo/redo stack. Sheet duplicate/rename/delete are synced as board updates.
  Images are stored inside items (with the 8 MB WebSocket payload limit), and PNG export is
  generated locally from the current sheet. Red laser marks are saved items; the teacher's
  live laser pointer trail is ephemeral and fades out.
- **Camera following:** the teacher's view is stored on the active sheet and sent through
  `view` messages. Students follow that view (scaled to their screen) and in-progress
  strokes; if a student pans manually, following pauses until **Follow teacher** is tapped.

### 4. Live code editor logic

- **State:** code state lives inside the room board as
  `{ open, lang, docs: { cpp, java, python }, io: { cpp, java, python } }`, where each
  language has an independent document plus `{ stdin, result }`. Switching tabs preserves
  all three documents, inputs, and outputs. The client and server both normalize the shape
  and cap each document at 200,000 characters; the state is included in `init` and teacher
  `role` payloads and saved in the same Redis board object as the drawing.
- **Teacher flow:** the top-bar **Code** button toggles the panel. Opening/closing sends
  `code-open`; language tabs send `code-lang`; Monaco edits are debounced (140 ms) and sent
  as `code` with `{ lang, text, line, col }`. Switching tabs or closing the panel flushes
  any pending edit first. The server validates the language, stores the document and
  active language on the board, and broadcasts the saved text with cursor position.
- **Viewer flow:** students follow `code-open` and `code-lang` automatically, receive the
  full documents from `init`/`role` and incremental edits via `code`, and see the teacher's
  cursor and scroll position through ephemeral `code-cursor` messages. The viewer editor is
  forced read-only on the client (Monaco options and fallback textarea `readOnly`), and the
  server ignores any code messages sent by non-teachers.
- **Code execution:** the teacher sees a **Run** button and **Ctrl/Cmd+Enter** shortcut.
  Running flushes the current code and stdin first, then sends `code-run`. The server
  captures the code snapshot, rejects non-teachers, empty/oversized code (>100,000 UTF-8
  bytes), NULs, and stdin >16 KB, enforces one active run and a 20-runs/minute limit per
  server process and room (these counters are per instance, not global across multiple
  instances), and starts the provider call without blocking the per-client message queue.
  Production must move run locking and rate limits into shared Redis (or a single
  authoritative writer) so they hold across instances. See [AGENTS.md](AGENTS.md) §10 P0.
  OnlineCompiler.io runs with a 5-second time limit (HTTP timeout 14 seconds) and
  returns normalized verdicts: `ok`, `compile_error`, `runtime_error`, `timeout`, or
  `error`, with stdout, stderr/compiler errors, exit code, runtime ms, memory KB, and
  truncated flags. `code-run-start` is ephemeral (shown as Running to teacher and viewers);
  the final result is applied through the teacher's queue only after re-checking the
  teacher token and run id, then parked in that language's `io[lang].result` and published
  to viewers. Output metadata shows verdict, timing, memory, and exit code; editing the code
  after a run leaves the old output visible with a **Stale** badge until it is run again.
  Validation failures are shown as an error result. Only the teacher can provide stdin or
  run code; viewers get a read-only input and synchronized output. The API key
  (`ONLINECOMPILER_API_KEY`) is read only on the server and is never bundled into the client.
- **Editor loading and fallback:** Monaco Editor `0.52.2` is loaded from jsDelivr through
  its AMD loader with a blob worker proxy. If the CDN is blocked, times out (12 s), or fails
  to initialize, the panel automatically switches to a plain synchronized `<textarea>`
  fallback with a note; live code sync, language tabs, read-only viewing, and copy still
  work in fallback mode.
- **Static diagram analysis:** the teacher's **Analyze** button runs a deterministic,
  client-side analyzer (`src/board/code-diagram.js`) over the current code without executing
  it. It detects common data structures — arrays/strings, hash maps and sets, linked lists,
  stacks and queues, trees, graphs, tries, heaps, and DP tables — plus the literal sample
  values in the code, then draws a polished, card-style static preview on the current sheet
  using native whiteboard items (rounded panels, tinted nodes, soft shadows, lines/arrows,
  badges, and typography). The diagram is inserted as
  one undoable `items` batch, syncs to students, saves with the room, and can be moved,
  erased, cleared, or undone like any other board content. Repeated clicks place each new
  diagram to the right of existing content, and the camera focuses on it; on phones the code
  panel closes after generating so the diagram is immediately visible. The analyzer is
  best-effort: it reads literal initializers and recognizable patterns (and marks the output
  as a static preview, not a live runtime trace), so computed or input-driven values appear
  empty or generic. Viewers never see the Analyze button and the server only accepts board
  changes from the room's teacher.
- **Boilerplates, format, font size, theme:** `src/board/boilerplates.js` defines 10 DSA
  categories (Array & Strings, Linked List, Stack & Queue, Hashing, Tree, Graph, Trie, Heap,
  Dynamic Programming, Sorting & Searching) for C++, Java, and Python. The teacher's
  **Boilerplate** menu loads the selected category into the current language only (after a
  confirmation if the document is non-empty) and syncs live to viewers; viewer controls are
  hidden. **Format** re-indents the current document safely for C++/Java (brace-aware,
  ignoring strings/comments) and Python (normalizing indentation while preserving
  triple-quoted strings), is undoable in Monaco, syncs live, and is also bound to
  `Shift+Alt+F`. **Size** and **Theme** (Light, Dark, High contrast) are local per-user
  preferences stored in `localStorage` (`livedraw:codePrefs`); they update Monaco, the
  fallback textarea, the input/output dock, and the panel chrome without affecting other
  users.
- **Layout:** on desktop the code panel docks as a right-side panel (the whiteboard and dock
  shrink to make room); on phones it becomes a full-width panel below the top bar. The
  Input/Output dock sits below the editor and switches from two columns to stacked panes on
  narrow screens. Closing the panel never deletes code or the last output.

### 5. Reliability and security

- Only the room's authenticated teacher can mutate state or broadcast code/laser/cursor
  messages, provide stdin, or start code runs; all other sockets remain read-only viewers.
  Run results are checked against the teacher token and run id before being applied, saved,
  or published, so takeover/leave cancels stale runs.
- Code execution calls the compiler provider only from the server using
  `ONLINECOMPILER_API_KEY`; provider errors are normalized without exposing the key. Code
  snapshots are bounded to 100,000 UTF-8 bytes, stdin to 16 KB, output to 32 KB per stream,
  and only one run per room is allowed at a time with a 20/minute rate limit.
- Every incoming message is parsed defensively and normalized; unknown types are ignored,
  payloads are size-capped (`maxPayload` 8 MB, 200k characters per code doc), and board
  snapshots are migrated from older single-board/paginated formats to the current sheet
  model on load.
- Redis is optional locally (in-memory fallback) but required on Vercel: teacher login
  reports an error if `TEACHER_KEY` or Redis is missing. Pub/sub lets multiple serverless
  instances keep every room in sync.
- Server pings sockets every 10 seconds and terminates dead connections; the client
  reconnects automatically, restores unsynced teacher changes using revisions/local
  backups, and keeps the screen awake while teaching.
- CDN failure never blocks teaching: the fallback editor preserves the same WebSocket
  protocol, so students still receive code live. For production source of truth, add a
  local mirror of the Monaco build if offline use is required.

## Run with Docker

Runs the current app in one container. Rooms are kept in memory, so a restart clears them.

```bash
docker compose up -d --build
```

Open `http://localhost:3000`. Stop it with:

```bash
docker compose down
```

Compose reads `TEACHER_KEY`, `ONLINECOMPILER_API_KEY`, `PORT` and `BIND` from your shell or
`.env`. The port is open to this machine only. To reach it from a phone, set `BIND=0.0.0.0`
and your own `TEACHER_KEY`. Secrets are passed at run time and are not copied into the image.

## Production scale and hardening

The app works for classrooms today, but the current single-origin deployment is not
ready for millions of concurrent users. Treat these as release blockers for public
multi-tenant scale; [AGENTS.md](AGENTS.md) §10 has the full list and evidence.

- **Redis is the shared source of truth.** On Vercel, auth and mutations must fail closed
  when Redis is not ready/connected. The current store falls back to per-process memory and
  local pub/sub delivery, which can split a room across instances and lose writes when Redis
  recovers. Never mix memory and Redis for the same room.
- **WebSocket deployment.** Verify that the target host accepts `api/ws.js` (an `http.Server`
  with `WebSocketServer`) as a function/WS entry point and supports long-lived connections.
  If it does not, move `/api/ws` to a long-running Node/Deno host or a managed WebSocket
  service, keeping `server/*` protocol/store logic.
- **Shared limits and run locks.** Rate limits and active-run state are per process. Move
  them to Redis (or a single authoritative writer) so a room cannot have concurrent runs
  and the 20-runs/minute limit cannot be multiplied by instances.
- **Write/bandwidth envelope.** Every throttled camera move persists a full board snapshot
  and broadcasts it; undo/redo/clear/analysis send full `items` arrays; history keeps 100
  full snapshots per sheet in memory. Add server-side view debounce/persistence, delta/ops
  updates with periodic snapshots, bounded/compacted history, and load tests with large
  boards and many viewers. Do not advertise unlimited board size yet.
- **Bounded input.** Enforce strict item schemas, per-room board/item count and total size
  quotas, and image budgets. Images are currently data URLs (the client resizes to ~1600px
  and caps each data URL around 1.6M chars; server patches allow up to 3M chars). Object
  storage with URLs is the production path.
- **Abuse and identity.** Rooms are 1-12 digit numbers and viewers need no token; anyone
  who knows/guesses a room can watch. The teacher password is one shared key per deployment,
  with no per-teacher identity, auth rate limiting, audit log, or revocation. Add
  unguessable room tokens/links, optional viewer access control, per-teacher accounts or
  tokens, rate-limited auth, and audit/revocation if content can be sensitive. Document the
  current trust model and do not present rooms as private.
- **Observability and edge controls.** Add structured logs/metrics/alerts for connections,
  messages, run latency/failures, Redis errors, watcher counts, and cost; add per-connection
  and per-IP rate limits and edge/WAF abuse controls. Add a load/DoS test plan.
- **Headers/CSP.** Add HSTS, CSP, X-Content-Type-Options, Referrer-Policy, and
  frame-ancestors after reviewing inline/styles and the Monaco CDN/fallback; test that the
  canvas and editor still work.
- **Testing/CI.** Commit unit tests for protocol normalization/migrations, formatters, the
  analyzer, and runner normalization; commit isolated-room E2E tests and CI; add build/
  typecheck/lint scripts and load/soak tests. The current external Playwright suite is not
  part of the repo; restart the server between suites that share fixed rooms or the main
  room (`test-code` uses room 707, `test-background`/`test-redlaser` use `/`), or use
  unique rooms.

## What's new
- **Separate class rooms** — every teacher can teach in their own room at the same time
  without conflicts. Each room has its own board and sheets; undo/redo is local per client
  and sheet. Use the **Create / Join room** button in the top bar to create a room with a
  number you choose (numbers only) or join an existing room. Students open `/room/<number>`
  to join that room. Use **More → Share class link** to copy the exact link for students.
  Previous rooms stay saved at their own paths. The plain site link (`/`) stays the main room.
- **Live code editor** — open the **Code** button in the top bar to share syntax-highlighted
  C++, Java, and Python alongside the drawing board. Each language keeps its own document, so
  switching tabs never loses code. The teacher types in a Monaco editor and students see the
  code live, read-only, including the teacher's cursor position and scrolling. Load DSA
  boilerplates (Array & Strings, Linked List, Stack & Queue, Hashing, Tree, Graph, Trie,
  Heap, Dynamic Programming, Sorting & Searching) for the active language, format code, and
  adjust editor font size and theme (Light, Dark, High contrast). The editor loads from a CDN
  and automatically falls back to a simple text box if the CDN is blocked; code still syncs
  live in fallback mode. The teacher can also run C++, Java, and Python with optional
  stdin and **Ctrl/Cmd+Enter**; compile/runtime output, errors, verdict, timing, and memory
  appear in the Input & Output dock and sync live to students, with a stale indicator when
  the code changes after a run. Tap **Analyze** to turn the current C++/Java/Python code into
  a polished card-style data-structure diagram (arrays, hash maps/sets, linked lists,
  stacks/queues, trees, graphs, tries, heaps, DP tables) drawn on the whiteboard with sample
  literal values; the diagram syncs to students, is saved and undoable as one step, and can be
  annotated, moved, or erased like normal board content. Code, stdin, last output, the
  open/closed state, and
  the active language are saved per room with the board.
- **Infinite whiteboard** — pan and zoom forever; there are no edges. A subtle dot grid moves
  with the board so you always know where you are.
- **Multiple sheets** — open the **Sheets** chip (top-left) to add, switch, clear or delete
  sheets. Each sheet is its own endless canvas and students automatically follow the sheet
  the teacher has open.
- **Eraser** — removes what it passes over: strokes and outlines are cut, text and filled
  shapes go when you cross their middle. Images are removed only by the **Super** eraser.
- **Super eraser** — alongside the normal eraser, the **Super** tool wipes away a large area
  wherever you touch or drag, perfect for clearing space quickly on a phone.
- **Laser pointer** — use the **Laser** tool to point at anything on the board; students see
  a glowing live pointer trail that fades away and is never saved to the sheet.
- **Red laser marks** — the **Red** laser tool draws red-only glowing annotations that stay on
  the sheet (and sync live to students) until you clear them. Tap **Clear** in the dock or
  **Clear red laser** in the More menu to remove only the red laser marks; pen, shapes, images,
  and text are left untouched. Clearing is undoable.
- **Sheet tools** — duplicate a sheet, rename it, and switch sheets without losing each
  sheet's own undo/redo history.
- **Editable images** — with the **Move** tool, tap or drag an image to select and reposition it,
  drag any corner handle to resize while keeping its shape, or use the floating bar to replace
  or delete it. Image edits sync live to students and work with undo/redo.
- **Editable text** — tap any existing text note with the **Text** tool to edit it in place
  (great for updating code snippets while teaching). The **Move** tool selects and drags text
  blocks, with a floating bar to **Edit**, **Duplicate**, or **Delete** them. Text edits and
  moves sync live to students and support undo/redo.
- **Redesigned icons & mobile controls** — crisp SVG icons, a thumb-friendly bottom tool dock,
  colour swatches, a thickness slider, shape picker, and an overflow menu.
- **Eye-friendly board backgrounds** — switch between White, Light gray (default), Dusty
  blue, Dusty green, and Black in **More → Board background**. Ink, swatches, text, selection
  outlines, and PNG export adapt automatically for contrast, and the background syncs to
  students with the room.
- **Select tool** — use **Select** (`C`) to click an item or drag a marquee around any area.
  The selection can be moved by dragging, resized proportionally from any corner handle, or
  deleted with `Delete` / `Backspace` or the floating bar. Shift-click or Shift-drag adds to
  the selection; diagram panels stay grouped and keep their **+** action.
- **Made for phone → big screen** — students automatically follow the teacher's camera and see
  in-progress strokes as they are drawn. On larger displays the board scales up while keeping
  everything the teacher can see in view. Students can still pan/zoom to look around; a
  **Follow teacher** pill brings them back to the live view.
- **Fullscreen** — use the fullscreen button (or `F`). On browsers without page fullscreen
  (iPhone Safari), it switches to Focus mode, which hides the top bar. Add the page to your
  Home Screen for a true fullscreen app experience on iPhone/Android.
- **Undo / redo** for every change, including clear sheet, plus PNG export of the current sheet.

## Teaching from your phone
1. Open the site on your phone and tap **Create / Join room** → **Start teaching here**, then
   enter your teacher password. The status pill turns **Live**. If a student opens the link
   first, they see **Watching**.
2. Draw with one finger. Pan with two fingers, and pinch to zoom. Use the **Move** tool (hand)
   to pan with one finger. Use **Fit** to frame everything you have drawn.
3. Tap the **Live** button → **Stop teaching** to stop teaching. You then become a viewer
   like everyone else.
4. Only one device can teach a room at a time. If another device signs in as teacher in the
   same room, the first one is returned to viewer mode. Teachers in other rooms are unaffected.
5. To teach another class, tap **Create / Join room** → **Create room**, choose a room number
   (for example `101`), and share the link. Students open `/room/101` (shown in
   **Share class link**) and only ever see and receive updates from that room. Entering an
   existing room number reopens that room. **Join room** opens any room by its number as a
   student. Board data, local saves, and sheet undo history are kept separate per room.
6. Tap the **Code** button in the top bar to open the live code editor. Choose **C++**,
   **Java**, or **Python** and type; students see your code appear live and follow your
   cursor and scrolling. Students cannot edit the code, so the whole class always sees the
   same document. Code stays saved with the room when you close the editor or reload.
   Tap **Analyze** while code is open to add a static diagram of its data structures to the
   board for dry-run discussion; on phones the panel closes automatically so you can see and
   annotate the diagram right away.

### Gestures & shortcuts
| Action | Touch / mouse | Key |
| --- | --- | --- |
| Draw / write | 1 finger or left mouse drag | `P` pen · `H` highlighter · `E` eraser · `T` text |
| Super eraser | drag over an area to wipe it | `X` |
| Laser pointer | drag to point at something live | `S` |
| Red laser marks | Red tool: drag to mark the board; stays until cleared | `G` |
| Clear red laser only | **Clear** button in the dock, or **Clear red laser** in the More menu | — |
| Add image | Image button in the dock or More menu | `I` |
| Add / edit text | Text tool: tap empty space to add, tap existing text to edit | `T` (finish with `Ctrl/⌘+Enter`) |
| Select an area | Select tool: click an item or drag a marquee over the board | `C` (Select tool) |
| Move / resize / delete selection | Select tool: drag the selection to move, drag a corner handle to resize, press Delete | `C` (Select tool) · `Delete` / `Backspace` · `Esc` clears |
| Move / select text | Move tool: drag text blocks | `V` (Move tool) |
| Resize image | Move tool: drag corner handles | `V` (Move tool) |
| Move image | Move tool: drag the image | `V` (Move tool) |
| Replace / duplicate / delete selection | Floating bar above the dock | `Delete` removes selection · `Esc` closes selection |
| Change sheet | Sheets chip (top-left) | `[` previous · `]` next |
| Shapes | open the shape button in the dock | `L` line · `A` arrow · `R` rectangle · `O` ellipse |
| Move around | 2 fingers, or Move tool | `V` (Move tool), wheel to pan |
| Zoom | pinch, or Ctrl/⌘ + wheel | `+` / `−` |
| Fit everything | Fit button (top bar or menu) | `0` |
| Fullscreen | fullscreen button | `F` |
| Undo / redo | top-bar buttons | `Ctrl/⌘+Z` / `Ctrl/⌘+Shift+Z` or `Ctrl/⌘+Y` |
| Finish a text note | tap outside / switch tools | `Ctrl/⌘+Enter` (Esc cancels an empty note) |
| Live code editor | **Code** button in the top bar | — |
| Run code | **Run** in the code panel | `Ctrl/⌘+Enter` |
| Analyze code → board diagram | **Analyze** in the code panel | — |

Text notes support multiple lines; press `Tab` for indentation and use the `Aa` button in the
dock to switch between proportional and monospace text. The live code editor opens as a side
panel on larger screens and as a full-width panel below the top bar on phones, with separate
documents for C++, Java, and Python.

## Deploy to Vercel
1. In this folder run `bunx vercel` (log in, accept defaults; framework: Vite, build command
   `bun run build`, output `dist`), or push to GitHub and import the project at vercel.com/new.
2. In the Vercel project open **Storage**, add a **Redis** database (Upstash free tier works),
   and connect it to the project. Confirm that `REDIS_URL` or `KV_URL` appears under
   **Settings → Environment Variables** (it must start with `redis://` or `rediss://`).
3. Add `TEACHER_KEY` with your own password.
4. Add `ONLINECOMPILER_API_KEY` with your OnlineCompiler.io API key (server-side only —
   do not prefix it with `VITE_`; it is never sent to the browser). Without it, the Run
   button shows a clear configuration error in the output dock.
5. Redeploy with `bunx vercel --prod` (or **Redeploy** in the dashboard).

Share a room's class link (More → Share class link) with its students; they only watch.
Board content, code-editor documents, and the last camera position are stored per room in
Redis for 7 days and refreshed whenever that room's board changes. Room links use the path
`/room/<number>`, where the number is chosen by the teacher (1–12 digits). Each room's board
is stored separately, so classes do not share or overwrite each other's content.

### Notes
- WebSockets require Fluid compute (the default for projects created after April 2025).
- Vercel closes each connection when a function reaches its time limit. The page reconnects
  automatically; if you are teaching, it re-authenticates and restores unsynced local changes.
- Boards saved by older versions are converted automatically: a single-board save becomes
  Sheet 1, each page of an old paginated board becomes its own sheet, and older saves
  without a background use the light-gray default.
- `TEACHER_KEY` is checked on the server; students can only watch.
- Room isolation is enforced on the server: WebSocket connections, broadcasts, watcher
  counts, and Redis board keys are all scoped to the room number. Students visit
  `/room/<number>` (rewritten to `index.html` by `vercel.json`); invalid or missing room
  numbers fall back to the main room, preserving the original single-board link at `/`.
  Teachers can create or join a room from the **Create / Join room** menu in the top bar.
- Code editor live messages (`code-open`, `code-lang`, `code`, `code-cursor`, `code-stdin`,
  `code-run`) are accepted only from the room's teacher. Monaco Editor `0.52.2` is loaded
  from jsDelivr; if loading fails or is blocked, the editor automatically uses a plain
  read-only/multi-line fallback that keeps syncing code live and can still run code.
- Code execution uses OnlineCompiler.io from the server (the provider has no CORS headers,
  so browser calls are neither possible nor allowed). Keep `ONLINECOMPILER_API_KEY` in
  server environment variables only.

## Run locally
```bash
bun install
bun run build
# Optional: put ONLINECOMPILER_API_KEY=... in an untracked .env file (loaded by dev.js),
# or export it in your shell before starting the server.
bun run local
```

`bun run local` serves the production Vite build from `dist/` together with the WebSocket
backend on `http://localhost:3000`. For hot-reload UI work, keep `bun run local` running for
the backend and start `bun run dev` (Vite on `http://localhost:5173`, proxying `/api/ws` to
port 3000).

## Working on this codebase

- Read [AGENTS.md](AGENTS.md) before changing code. It covers architecture, invariants,
  production gaps, and the required verification gate.
- There is no test or lint/typecheck script in `package.json`. Use `bun run build`, `node
  --check` on the non-JSX entry files, and the Playwright runbook in
  `.kilo/skills/verify-app/SKILL.md`.
- The external Playwright suite used during development is not part of the repo. Restart
  the local server between fixed-room suites or use unique rooms; `test-code` uses room
  707 and `test-background`/`test-redlaser` use `/`. Port durable tests into `tests/` or
  `e2e/` with an isolated server/Redis per run.
- For a read-only verification pass, use the `/verify` command or the
  `.kilo/agent/verify-app.md` agent. Do not commit, push, or deploy without explicit
  permission.
