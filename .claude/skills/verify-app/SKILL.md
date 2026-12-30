---
name: verify-app
description: Verify Live Board locally after any user-facing change - build, syntax checks, safe local server, browser checks and known-bug probes.
---

# Verify Live Board

Full checklist of flows and viewports: `.kilo/skills/verify-app/SKILL.md` sections 4 and 5.
The test suites it names are gone, and ignore its `pkill` step. Use this to run things.

## 1. Static

```sh
bun run test
bun run build
for f in src/board/{engine,constants,formatters,boilerplates,colors,code-diagram,erase,wire,reconcile}.js server/{protocol,store,room-core}.js server/runner/onlinecompiler.js api/ws.js dev.js; do node --check "$f" || echo FAIL "$f"; done
```

## 2. Safe local server

`dev.js` loads `.env`, which may hold a live compiler key or a production Redis URL. The
`live-board-local` entry in `.claude/launch.json` blanks them and serves port 3217. Start it
with `preview_start`. Rebuild first; restart it to clear rooms. Password: the local default in
README. Use a new room number for each check.

Run no real compiler calls unless the user agrees (it uses their API key).

## 3. Quick probes (docs/BUGS.md; B1-B5 are fixed, check they stay fixed)

- B1: draw, super-erase it all, Select-drag the blank area. Nothing should reappear.
- B2: add about 13 large noisy images, then undo. Socket must not close with 1009.
- B3: override `WebSocket.prototype.send` with a no-op, draw, reload. Drawing should survive.
- B4/B5: run `formatCodeText` in node on indented comments and multi-line strings.
- B6: 820 px wide with the code panel open; dock and close button must be usable.

`localStorage['livenote:<room>']` shows the teacher's saved items.

## 4. Report

State what ran, what passed, what failed and what was skipped. Update `docs/BUGS.md`.
