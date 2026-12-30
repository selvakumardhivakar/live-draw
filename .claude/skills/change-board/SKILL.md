---
name: change-board
description: Checklist for adding or changing a drawing tool, board item type, or WebSocket message in Live Board.
---

# Change the board

Read `AGENTS.md` sections 4 and 5 first.

## New tool

- `src/board/constants.js`: `SHORT_TOOL`, `TOOL_ORDER`, `SHAPES` if a shape.
- `src/components/Dock.jsx`: button. `index.html`: icon symbol. `Dialogs.jsx`: help row.
- `engine.js`: pointer down/move/up, `drawingWidth`, `drawItem`.

## New item type or field

Handle it in every one of these, or it half-works:

- draw: `drawItem`
- size: `boundsOfItem`, `selectionRawBounds`, `selectableHit`, `itemAt`
- move/resize: `updateSelectTransform`, `updateGroupTransform`
- patch: `cleanItemPatch` (server) and the `update` case in `receive` (client)
- duplicate sheet, undo, PNG export
- colours go through `inkColorFor`; never rewrite stored colours

## New message

`ALLOWED`, `SAVE_TYPES`, `apply`, `outgoing` (server); `send` and `receive` (client); bump
`rev` if it must survive reconnect; update AGENTS.md section 4 and README.

Then run the `verify-app` skill and ask the `sync-reviewer` agent to check protocol changes.
