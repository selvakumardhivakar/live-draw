# Live Draw Board — infinite whiteboard for teaching

A real-time, endless whiteboard. Open the link on your phone, enter teacher mode, and every
student who opens the same link sees your writing and follows your view live.

## What's new
- **Infinite whiteboard** — pan and zoom forever; there are no pages or edges. A subtle dot
  grid moves with the board so you always know where you are.
- **Redesigned icons & mobile controls** — crisp SVG icons, a thumb-friendly bottom tool dock,
  colour swatches, a thickness slider, shape picker, and an overflow menu.
- **Made for phone → big screen** — students automatically follow the teacher's camera and see
  in-progress strokes as they are drawn. On larger displays the board scales up while keeping
  everything the teacher can see in view. Students can still pan/zoom to look around; a
  **Follow teacher** pill brings them back to the live view.
- **Fullscreen** — use the fullscreen button (or `F`). On browsers without page fullscreen
  (iPhone Safari), it switches to Focus mode, which hides the top bar. Add the page to your
  Home Screen for a true fullscreen app experience on iPhone/Android.
- **Undo / redo** for every change, including Clear board, plus PNG export of the whole board.

## Teaching from your phone
1. Open the site on your phone and tap **Teach** (lock icon). Enter your teacher password.
   The status pill turns **Live**. If a student opens the link first, they see **Watching**.
2. Draw with one finger. Pan with two fingers, and pinch to zoom. Use the **Move** tool (hand)
   to pan with one finger. Use **Fit** to frame everything you have drawn.
3. Tap the **Live** button to stop teaching. You then become a viewer like everyone else.
4. Only one device can teach at a time. If another device signs in as teacher, the first one
   is returned to viewer mode.

### Gestures & shortcuts
| Action | Touch / mouse | Key |
| --- | --- | --- |
| Draw / write | 1 finger or left mouse drag | `P` pen · `H` highlighter · `E` eraser · `T` text |
| Shapes | open the shape button in the dock | `L` line · `A` arrow · `R` rectangle · `O` ellipse |
| Move around | 2 fingers, or Move tool | `V` (Move tool), wheel to pan |
| Zoom | pinch, or Ctrl/⌘ + wheel | `+` / `−` |
| Fit everything | Fit button (top bar or menu) | `0` |
| Fullscreen | fullscreen button | `F` |
| Undo / redo | top-bar buttons | `Ctrl/⌘+Z` / `Ctrl/⌘+Shift+Z` or `Ctrl/⌘+Y` |
| Finish a text note | tap outside / switch tools | `Ctrl/⌘+Enter` (Esc cancels an empty note) |

Text notes support multiple lines; press `Tab` for indentation and use the `Aa` button in the
dock to switch between proportional and monospace text.

## Deploy to Vercel
1. In this folder run `npx vercel` (log in, accept defaults; framework: Other), or push to
   GitHub and import the project at vercel.com/new.
2. In the Vercel project open **Storage**, add a **Redis** database (Upstash free tier works),
   and connect it to the project. Confirm that `REDIS_URL` or `KV_URL` appears under
   **Settings → Environment Variables** (it must start with `redis://` or `rediss://`).
3. Add `TEACHER_KEY` with your own password.
4. Redeploy with `npx vercel --prod` (or **Redeploy** in the dashboard).

Share the production URL with students; they only watch. Board content and the last camera
position are stored in Redis for 7 days and refreshed whenever the board changes.

### Notes
- WebSockets require Fluid compute (the default for projects created after April 2025).
- Vercel closes each connection when a function reaches its time limit. The page reconnects
  automatically; if you are teaching, it re-authenticates and restores unsynced local changes.
- Boards saved by the old paginated version are converted automatically: all pages are placed
  side by side on the infinite board.
- `TEACHER_KEY` is checked on the server; students can only watch.

## Run locally
```bash
npm install
npm run local
```
Open http://localhost:3000. Local password: `teach123` (no Redis needed; data stays in memory
while the server runs).
