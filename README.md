# Live Draw Board — infinite whiteboard for teaching

A real-time, endless whiteboard. Open the link on your phone, enter teacher mode, and every
student who opens the same link sees your writing and follows your view live.

## What's new
- **Separate class rooms** — every teacher can teach in their own room at the same time
  without conflicts. Each room has its own board, sheets, students, and undo history. Use the
  **Create / Join room** button in the top bar to create a room with a number you choose
  (numbers only) or join an existing room. Students open `/room/<number>` to join that room.
  Use **More → Share class link** to copy the exact link for students. Previous rooms stay
  saved at their own paths. The plain site link (`/`) stays the main room.
- **Live code editor** — open the **Code** button in the top bar to share syntax-highlighted
  C++, Java, and Python alongside the drawing board. Each language keeps its own document, so
  switching tabs never loses code. The teacher types in a Monaco editor and students see the
  code live, read-only, including the teacher's cursor position and scrolling. The editor
  loads from a CDN and automatically falls back to a simple text box if the CDN is blocked;
  code still syncs live in fallback mode. Code, the open/closed state, and the active language
  are saved per room with the board.
- **Infinite whiteboard** — pan and zoom forever; there are no edges. A subtle dot grid moves
  with the board so you always know where you are.
- **Multiple sheets** — open the **Sheets** chip (top-left) to add, switch, clear or delete
  sheets. Each sheet is its own endless canvas and students automatically follow the sheet
  the teacher has open.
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

Text notes support multiple lines; press `Tab` for indentation and use the `Aa` button in the
dock to switch between proportional and monospace text. The live code editor opens as a side
panel on larger screens and as a full-width panel below the top bar on phones, with separate
documents for C++, Java, and Python.

## Deploy to Vercel
1. In this folder run `npx vercel` (log in, accept defaults; framework: Other), or push to
   GitHub and import the project at vercel.com/new.
2. In the Vercel project open **Storage**, add a **Redis** database (Upstash free tier works),
   and connect it to the project. Confirm that `REDIS_URL` or `KV_URL` appears under
   **Settings → Environment Variables** (it must start with `redis://` or `rediss://`).
3. Add `TEACHER_KEY` with your own password.
4. Redeploy with `npx vercel --prod` (or **Redeploy** in the dashboard).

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
  Sheet 1, and each page of an old paginated board becomes its own sheet.
- `TEACHER_KEY` is checked on the server; students can only watch.
- Room isolation is enforced on the server: WebSocket connections, broadcasts, watcher
  counts, and Redis board keys are all scoped to the room number. Students visit
  `/room/<number>` (rewritten to `index.html` by `vercel.json`); invalid or missing room
  numbers fall back to the main room, preserving the original single-board link at `/`.
  Teachers can create or join a room from the **Create / Join room** menu in the top bar.
- Code editor live messages (`code-open`, `code-lang`, `code`, `code-cursor`) are accepted
  only from the room's teacher. Monaco Editor `0.52.2` is loaded from jsDelivr; if loading
  fails or is blocked, the editor automatically uses a plain read-only/multi-line fallback
  that keeps syncing code live.

## Run locally
```bash
npm install
npm run local
```
