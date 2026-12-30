# Bugs and defects

Review of 2026-12-30. B1–B5 and B10 were fixed the same day; the rest are open.

**Evidence** column: `reproduced` means observed in the local app or by calling the module
directly; `code` means found by reading the source and not exercised.

Not covered by this review: real iPhone/Android devices, the deployed site, Redis, actual
compiler runs, and a line-by-line read of `code-diagram.js` and `boilerplates.js`.

## Fixed (2026-12-30, not yet deployed)

| ID | Was | Fix | Checked |
| --- | --- | --- | --- |
| B1 | The eraser painted a mask on top; the drawing stayed in the data. | `erase.js` removes what the eraser passes over. Strokes, lines and outlines are split; filled shapes and text go when their middle is crossed; images only with the super eraser. Old saved `eraser` items still render. | `tests/erase.test.js`, local app with a student tab |
| B2 | A board with images went past 8 MB and reconnected forever. | `wire.js` sends large messages as `stage` frames under 2 MB. The limit is unchanged. | `tests/sync.test.js` (19 MB), local app with 13 images |
| B3 | Reloading dropped drawings made while offline. | `reconcile.js` compares the backup's `rev` with the server's `ack`ed one. If both moved on, local work is added as "recovered" sheets. | `tests/reconcile.test.js`, local app: reload and reconnect |
| B4 | Python **Format** could move code out of its block. | Comments, bracket and backslash continuation lines no longer affect block levels; tabs count as Python counts them. | `tests/formatters.test.js`; syntax trees of 659 standard-library files unchanged |
| B5 | **Format** rewrote Java text blocks and C++ raw strings. | Lines inside any multi-line string are copied exactly. | `tests/formatters.test.js`; C++ output compared with g++; Java not run (no JDK here) |
| B10 | Code edits left `rev` at 0. | Code messages advance `rev`. | `tests/sync.test.js` |

## High

| ID | Bug | Where | Evidence |
| --- | --- | --- | --- |
| B23 | With Upstash, a board over 10 MB cannot be saved (request size limit). The save error falls back to instance memory and the teacher is still `ack`ed, so the work can vanish on reconnect. The B2 fix lets such boards reach the server. | `store.js` `saveBoard`, `room-core.js` `handle` | code, Upstash docs |
| B6 | Between 761 and 899 px wide the code panel covers the dock (226 px at 820) and its bar overflows, hiding the close button. | `app.css` code panel media queries | reproduced |
| B7 | Each drag step (about every 35 ms) sends the whole sheet and the server saves it each time. Since the B2 fix, sheets with over 1 MB of images are only sent when the drag or erase ends, so students do not see it move. | `engine.js` `updateSelectTransform`, `updateGroupTransform` | code |
| B8 | On Safari there is no WebP encoding, so photos become large PNG data URLs. The last resize attempt (now up to 10) is returned even when over the size limit. | `engine.js` `prepareImage` | code |
| B9 | Replacing an image with a source over 3,000,000 characters is silently dropped by the server: the teacher sees the new image, students the old one. | `protocol.js` `cleanItemPatch` | code |
| B10 | Writing only code leaves `rev` at 0, so the server room counts as empty and a new teacher device with an old local backup overwrites its drawing with that backup. | `protocol.js` `apply`, `room-core.js` `empty` | reproduced (rev), code (overwrite) |

## Medium

| ID | Bug | Where | Evidence |
| --- | --- | --- | --- |
| B11 | A single tap with a shape tool saves an invisible item and an undo step. | `engine.js` `pointerUp` | reproduced |
| B12 | Brace **Format** flattens braceless `for`/`if` bodies and `case` bodies. | `formatters.js` | reproduced |
| B13 | **Analyze** guesses wrong: an array loop using names `left`, `right`, `node` is drawn as a binary tree. | `code-diagram.js` | reproduced |
| B14 | The browser backup holds images and can exceed storage quota. The teacher is now warned, but offline changes on such a board can still be lost on reload. | `engine.js` `persistLocal` | code |
| B15 | In the fallback editor, Tab leaves the editor instead of indenting. | `engine.js` `attach` | code |
| B16 | The client has no heartbeat, so a half-dead mobile connection can keep showing Live. | `engine.js` `connect` | code |
| B17 | Sheet delete cannot be undone, unlike clear sheet. | `engine.js` `deleteSheetNow` | code |
| B21 | Sheets or items deleted while offline come back if another device changed the room meanwhile, because both copies are kept. | `reconcile.js` | code |
| B22 | A board over 64 MB is not synced at all; the teacher sees a warning. | `wire.js` `frameMessage` | code |

## Low

| ID | Bug | Evidence |
| --- | --- | --- |
| B18 | A student joining mid-stroke sees nothing until the stroke ends. | code |
| B19 | A student who opens another language tab is not told the teacher is typing elsewhere. | code |
| B20 | If Monaco fails to load once, it is not retried until reload. | code |

## Security and scale

Details are in [AGENTS.md](../AGENTS.md) section 10. Short form:

- `add` and `items` store fields unchecked (reproduced: junk fields are saved).
- One shared teacher password with no attempt limit; `teach123` default outside Vercel.
- Room numbers are guessable and anyone can watch.
- Redis errors fall back to per-process memory, which can split a room.
- Run limits are per process. No security headers.

## Suggested order

B23, then B6.
