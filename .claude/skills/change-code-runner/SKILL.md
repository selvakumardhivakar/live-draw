---
name: change-code-runner
description: Checklist for adding a language or changing code editing, formatting, running or diagram analysis in Live Board.
---

# Change the code editor or runner

## Add a language

- `src/board/constants.js`: `CODE_LANGS`, `CODE_LABELS`, `CODE_MONACO`.
- `server/protocol.js`: `CODE_LANGS`, `blankCode`.
- `server/runner/onlinecompiler.js`: compiler id (check the provider supports it) and a
  compile-error pattern.
- `engine.js`: `blankCode` and `ensureMonaco`.
- `formatters.js`, `boilerplates.js` (all 10 categories), `code-diagram.js`.
- Old saved rooms must load with the new language empty.

## Rules

- The compiler key stays on the server. Never read or print `.env`.
- Keep the size, time and rate limits in AGENTS.md section 5.
- A formatter must not change what a program does. Test multi-line strings, comments and
  braceless blocks (docs/BUGS.md B4, B5, B12).
- Real runs cost the user's quota; ask first. Elsewhere pass a fake `runCode` to
  `createRoomCore`.

Then run the `verify-app` skill.
