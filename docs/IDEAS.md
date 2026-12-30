# Idea backlog

Proposals, not commitments. Size: S about a day, M a few days, L a week or more (rough human
effort). Fix the critical bugs in [BUGS.md](BUGS.md) first.

## Scratchpad first

| Idea | Why | Size |
| --- | --- | --- |
| Instant pad: "New scratchpad" gives a random private link you can write on with no password | Makes it a scratchpad, not only a classroom | M |
| Autosave locally first, for everyone, stored in IndexedDB | Nothing gets lost; lifts the storage quota | M |
| Paste from clipboard (screenshot, text, code) and drag-and-drop | The fastest way to get material in | S |
| Sticky notes and a typed Markdown notes tab beside the canvas | The "notepad" pillar is the weakest today | M |
| Search across sheets, notes and code | Find earlier scratch work | M |
| Sheet thumbnails and reordering | Easier to move around | S |

## Live coding and compiler (the special motive)

| Idea | Why | Size |
| --- | --- | --- |
| Test cases panel: several inputs with expected output, run all, pass/fail | Big step for DSA teaching and interviews | M |
| Multiple files or snippets per room, not one document per language | Keep earlier solutions | M |
| Run history with "restore this code" | Compare attempts | S |
| Error lines from the compiler highlighted in the editor | Faster debugging | S |
| More languages: JavaScript, C, Go, Rust (check provider support) | Wider use | S |
| "Send output / code to board" | Annotate with the pen | S |
| Real step-by-step trace for Python (line, variables, structures) | Turns Analyze from a guess into the truth | L |
| Draggable split between board and code | Pick what matters now | S |

## Together

| Idea | Why | Size |
| --- | --- | --- |
| Teacher hands the pen or keyboard to one student | Participation | M |
| Raise hand and questions | Feedback without leaving | S |
| Collaborative mode where everyone edits (needs a CRDT such as Yjs) | Pair programming, group work | L |
| Student "copy to my own scratchpad" and run their own code | Practice during class (watch compiler cost) | M |
| QR code in the share dialog | Join from a phone quickly | S |

## Keep and share

| Idea | Why | Size |
| --- | --- | --- |
| Export all sheets plus code and output as PDF or zip | Class notes | M |
| Save and open a board file | Backup beyond the 7-day TTL | S |
| Session replay timeline | Students who missed class | L |

## Drawing

Shape snapping from rough strokes (M), sticky connectors between shapes (M), LaTeX formulas
(M), diagram templates for arrays, trees and graphs without writing code (S), ruler and grid
snap (S), installable offline app (M).

## Suggested next three

1. Instant pad with local-first autosave.
2. Test cases panel.
3. Paste and drag-and-drop.
