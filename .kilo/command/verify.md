---
description: Run the full Live Board verification gate
agent: verify-app
subtask: true
---

Run the Live Board verification gate described in `.kilo/agent/verify-app.md`
against the current working tree.

Requirements:

- Read `AGENTS.md` and `.kilo/skills/verify-app/SKILL.md` first.
- Run static checks and `bun run build`.
- Start a clean local server (`bun run build && bun run local`) and run every
  available Playwright suite sequentially, restarting the server between suites
  that use fixed rooms.
- Exercise the desktop/phone/narrow browser matrix and the core flows in the
  skill, including room isolation, persistence/reconnect, code execution, CDN
  fallback, and the red-laser clear/undo behavior.
- If a suite or flow cannot be run, say so explicitly and reproduce it manually
  or with a new test; never claim a pass you did not observe.
- Report exact commands, pass/fail results, test defects vs app defects, changed
  files, risks, and recommended minimal fixes.
- Do not commit, push, merge, or deploy. Do not edit files. Do not read or print
  secrets.

If the user supplied specific scope, test that scope first, then run the
regression suites relevant to the changed areas.
