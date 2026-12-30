# Project: idea and current state

Read this first, then [AGENTS.md](../AGENTS.md) (technical contract), [BUGS.md](BUGS.md) and
[IDEAS.md](IDEAS.md).

## The idea

A **live scratchpad** in the browser: draw, take notes and write code in one place, and have
other people see it as it happens.

The three pillars, in the owner's words: **draw + notepad + coding**. The special motive is
**live coding with a connected compiler**.

What "scratchpad" means for design decisions:

- Fast to start. Opening it and writing should take seconds.
- Rough work is welcome. Erasing, moving and throwing things away must be reliable.
- Nothing typed or drawn should get lost.
- Code is a first-class citizen next to the drawing, not an add-on.

The first use case built was teaching: one teacher writes, students watch read-only.

The "scratchpad" framing is newer than the code. The app still behaves as a classroom board:
you start as a viewer and need a password to write anything.

## What is done (as of 2026-12-30)

| Area | Done |
| --- | --- |
| Board | Infinite canvas, pen, highlighter, eraser, super eraser, shapes (line, arrow, rect, oval), text notes, images, select/move/resize, undo/redo per sheet, PNG export |
| Pointing | Fading laser pointer, persistent red laser marks |
| Sheets | New, duplicate, rename, clear, delete |
| Look | 5 board backgrounds with ink contrast adaptation, fullscreen / focus mode, phone layout |
| Live sync | Numbered rooms, one teacher per room, viewers follow camera and sheet, watcher count, reconnect |
| Code | Monaco editor (textarea fallback) for C++, Java, Python; live streaming with cursor; 10 boilerplate categories; format; themes and font size |
| Compiler | Run with stdin through OnlineCompiler.io from the server; verdict, output, time, memory |
| Analyze | Static data-structure diagram drawn on the board from the code |
| Storage | Redis (7-day TTL) or memory locally; per-room browser backup |

## What is not done

- Browser tests, lint, CI. `bun run test` covers only erasing, reconciliation, large-message
  sync and Format. The Playwright suite that older docs mention no longer exists.
- Typed notes as their own surface (text is only items placed on the canvas).
- Writing without the teacher password; collaborative editing.
- Paste from clipboard, drag-and-drop files.
- Accounts, private rooms, offline support.
- Production hardening: see AGENTS.md section 10.

## Known broken

Read [BUGS.md](BUGS.md) before building on any of this. Erasing, offline changes and large
image boards were fixed on 2026-12-30. The most serious open one: the code panel covers the toolbar on
mid-width screens.

## Keeping this current

After a change, update the tables here, remove or add entries in BUGS.md, and move finished
ideas out of IDEAS.md.
