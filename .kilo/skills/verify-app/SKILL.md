---
name: verify-app
description: Use after adding or changing a major feature in the Live Board app (rooms, whiteboard tools, sheets, images, text, lasers, live code editor, sync, persistence, UI) to verify the whole application locally and catch regressions before committing, pushing, or deploying.
---

# Verify App

Use this workflow whenever a new large feature or bug fix changes user-facing
behavior. The goal is to confirm the new feature works **and** that existing
flows still work, especially on phones (including iOS Safari behavior) and in
isolated rooms.

The architecture, invariants, production gaps, and commands are authoritative in
[AGENTS.md](../../../AGENTS.md). This skill is the execution runbook.

## Permission guard

- Never `git push`, deploy to Vercel (`vercel`, `vercel --prod`, preview links),
  or merge branches without explicit user permission. A request to fix code
  locally is not permission to deploy to production.
- If the user reports a production issue, inspect production read-only (fetch
  deployed assets or open the live URL) before assuming local behavior is
  identical.
- Do not read, print, or commit secrets (`ONLINECOMPILER_API_KEY`, `TEACHER_KEY`,
  Redis URLs). Keep them in host environment variables. `.env` is gitignored but
  may contain a live compiler key.

## 1. Scope and static checks

1. Inspect the changes: `git status --short` and `git diff --stat`.
2. List the affected flows and likely regressions (for example: new shortcut, new
   overlay, new form field, changed z-index, changed WebSocket payload, or new
   persisted state).
3. Run syntax checks and a production build:
   ```sh
   node --check src/board/engine.js && node --check src/board/constants.js \
     && node --check src/board/formatters.js && node --check src/board/boilerplates.js \
     && node --check src/board/colors.js && node --check src/board/code-diagram.js \
     && node --check server/protocol.js && node --check server/store.js \
     && node --check server/room-core.js \
     && node --check server/runner/onlinecompiler.js && node --check api/ws.js \
     && node --check dev.js
   bun run build
   ```
4. Confirm every element ID/selector used by `src/board/engine.js` and
   `src/components/` exists in the rendered React UI (`src/App.jsx` +
   `src/components/` + `index.html`). The engine and components rely on these
   IDs and `data-*` attributes; changing markup requires updating the verifier
   and any E2E selectors.
5. For any new input/textarea, confirm it remains editable on iOS:
   - `src/styles/app.css` disables selection on `body`; inputs/textareas must
     explicitly override with `-webkit-user-select: text; user-select: text;`.
   - Inputs on phones should use at least `font-size: 16px` to avoid Safari zoom.
   - Be suspicious of `<input>` / `<textarea>` rules that omit the user-select
     override (`room-input`, password, share link, code fallback).
6. Check for shortcut collisions: the global `keydown` handler must never fire
   while an `INPUT`, `TEXTAREA`, or `SELECT` is focused, and should not steal
   single-letter keys like `c` / `s` that can leak during text entry or mobile
   focus timing. It must also return early when a `<dialog>` is open.

## 2. Start a clean local app

```sh
# stop stale dev servers first
pkill -f "node dev.js" 2>/dev/null
bun run build
bun run local
```

For UI hot-reload work, keep `bun run local` running for the backend and start
`bun run dev` (Vite on `http://localhost:5173`, proxying `/api/ws` to port 3000).

Use `http://localhost:3000`. Local teacher password is `teach123` (unless
`TEACHER_KEY` overrides it). Test URLs:

- `/` — main room
- `/room/<number>` — numbered room

**State isolation:** the local server keeps in-memory boards when no Redis is
configured. Tests that use fixed rooms (for example room `707` in
`test-code.mjs`) fail if the server already has state for that room. Restart
the server between suites, or give each suite unique rooms. Prefer unique rooms
in durable tests. Do not run suites in parallel against one server when they
share a room or the main room.

## 3. Run automated regressions

- Run every existing regression suite and the newest feature's tests.
- In this workspace the Playwright suites live in
  `/private/var/folders/ph/xc0znys91d16dmgz0xp12p840000gn/T/opencode/pw`
  (outside the repo and ephemeral). Current files:
  - `test-code.mjs` — Monaco load, live code sync, language tabs, persistence,
    cursor following, CDN fallback, room isolation.
  - `test-editor-controls.mjs` — boilerplates, format, font size, theme,
    mobile layout, preference persistence, fallback controls.
  - `test-background.mjs` — backgrounds and adaptive ink.
  - `test-compiler.mjs` — run controls, stdin/stdout, verdicts, timeouts,
    stale output, fallback, permissions, mobile layout.
  - `test-select.mjs` — marquee, move/resize/delete, diagram grouping, mobile.
  - `test-redlaser.mjs` — persistent red marks, clear-only-red, undo/redo,
    multi-sheet isolation, mobile layout.
- `test-rooms.mjs` and `run-regressions.sh` are referenced by older docs but
  are **not present** in the current suite. Create or run equivalents for room
  isolation and core smoke before claiming those flows are covered.
- If the suites are unavailable, reproduce the same flows in a browser with
  Playwright/Chrome or manually. Do not skip regression coverage. If a suite
  fails, first determine whether it is a test defect (stale fixed room, shared
  server state, hardcoded Chrome path, parallel execution) before blaming the app.

**State isolation:** the local server keeps in-memory boards when no Redis is
configured. `test-code.mjs` uses fixed room 707, and main-room suites such as
`test-background.mjs` and `test-redlaser.mjs` assume a clean main room. Restart
the server between those suites or use unique rooms; leftover state makes a
passing app look broken. `test-redlaser.mjs` reloads the teacher, which
auto-restores the teacher session from `sessionStorage`, so it passes on a clean
server. Do not add a re-auth step after that reload; the page is already a
teacher. If a suite fails, check for stale room/shared-server state before
blaming the app.

## 4. Mandatory browser matrix

Test each changed flow in:

- Desktop viewport (`1100 × 800` or similar)
- Phone viewport (`390 × 844`, touch/mobile enabled)
- Narrow phone (`320`–`360` wide) for overflow/clipped controls

Collect console errors and `pageerror` events; finish with zero unexpected
errors. Block the Monaco CDN (`**/cdn.jsdelivr.net/**`) and verify the textarea
fallback. Test iOS input/select behavior where possible. Check that inputs and
textareas remain selectable/editable and that mobile controls do not overflow
or clip at 320px.

## 5. Core flows to re-check

1. **Create / Join room (critical regression surface)**
   - Tap **Create / Join room** in the top bar.
   - Open **Create room**; click/tap the room number input and **type with real
     keyboard events** (do not rely only on `page.fill`).
   - Digits appear as typed, non-digits are stripped, preview updates to
     `/room/<number>`.
   - Repeat for **Join room**.
   - Confirm the input works when the code panel is open and on mobile/touch.
   - Submitting creates/navigates to `/room/<number>?teach=1` for Create and
     `/room/<number>` for Join; teacher password prompt / student mode behaves
     correctly.
   - Start/stop teaching, share class link, and confirm room isolation against
     another room.
2. **Whiteboard**
   - Pen/highlighter/eraser/super eraser draw and sync in real time.
   - Shapes, text add/edit/move/duplicate/delete, images add/move/resize/
     replace/delete.
   - Laser pointer fades and is not persisted; red laser marks persist and clear
     only red marks; undo/redo works per sheet.
   - Board background White / Light gray / Black switches from **More**, syncs
     to viewers, persists on reload, and adapts ink/swatches/text/selection for
     contrast without mutating stored item colours (dark ink turns light on
     Black and returns on light boards).
   - Pan/zoom/fit; viewer follows teacher camera, manual pan shows Follow
     teacher.
3. **Sheets**
   - New/duplicate/rename/delete/clear sheet, per-sheet undo history, reload
     persistence, viewer follows active sheet.
4. **Live code editor** (when present)
   - Code button opens/closes panel and syncs open state to viewers.
   - C++, Java, Python tabs keep separate documents and syntax highlighting.
   - Teacher typing streams to read-only viewers; cursor/scroll follows.
   - Boilerplate menu loads the selected DSA category for the current language
     only (after confirm if non-empty), syncs to viewers, and viewers cannot see
     it. C++/Java/Python boilerplates should compile and run (verify C++ includes
     are portable, not GCC-only `<bits/stdc++.h>`).
   - Format button re-indents the current language safely, syncs live, is
     undoable, hidden/disabled for viewers, and is idempotent on every
     boilerplate.
   - Font size and theme controls apply locally (Monaco + fallback textarea +
     panel), persist in `localStorage`, and never change another user's view.
   - Reload restores open state, language, all three documents, font size, and
     theme; other rooms stay empty.
   - Block the Monaco CDN and verify fallback textarea still syncs live, stays
     read-only for viewers, and respects format/font size/theme/boilerplates.
5. **Persistence and reconnect**
   - Reload teacher and student: board, active sheet, camera, revision, and code
     survive.
   - Stop/restart local server or simulate reconnect: teacher re-authenticates,
     unsynced local changes reconcile, viewers receive current state.
   - Room A data never leaks into Room B, and room-local `localStorage` keys
     stay separate.
6. **Code execution**
   - Teacher can run C++/Java/Python with stdin; viewers cannot run or edit.
   - Verdicts and outputs sync; stale badge appears when code changes after a
     run; timeout/runtime/compile errors normalize correctly; one active run
     and rate limit behave.
   - Fallback editor runs and syncs; missing compiler key shows a clear error
     without leaking the key.
7. **Production-readiness checks when the change touches infrastructure**
   - Redis outage: no silent divergence/data loss on Vercel (fail closed).
   - Multi-instance: room isolation, watcher counts, run locks, and rate limits
     are global.
   - Large board/view update: payload and Redis write envelope are bounded.

## 6. Compare with production when a prod bug is reported

1. Fetch the deployed HTML/JS read-only and compare hashes or behavior with local.
2. Reproduce the exact user path (device/browser) rather than only happy-path
   headless Chromium. Mobile-only CSS issues (for example iOS `user-select`)
   often pass in Chromium.
3. Check all modified assets in production match the intended code before
   diagnosing.
4. For infrastructure/prod issues, verify the real deployed WebSocket URL and
   Redis configuration; do not infer behavior only from `bun run local`.

## 7. Fix and report

- Add or update regression coverage for every bug found (including keyboard
  typing into new fields, mobile/touch, fallback paths, and room isolation).
- Re-run static checks, the new feature tests, room tests, and all regressions
  after fixes. Restart the server between fixed-room suites or use unique rooms.
- Report what was tested, what failed, what changed, and any remaining risk.
  Include exact commands and results. Only commit, push, or deploy after
  explicit permission.
- If a suite is unavailable, say so explicitly and reproduce the flows manually
  or with a new test; never claim a pass you did not observe.
