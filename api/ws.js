import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { createClient } from 'redis';

const ON_VERCEL = !!process.env.VERCEL;
const KEY = process.env.TEACHER_KEY || (ON_VERCEL ? '' : 'teach123');
const REDIS_URL = process.env.REDIS_URL || process.env.KV_URL;
const INSTANCE = randomUUID();
const BOARD = 'notepad:board', CHANNEL = 'notepad:events', WATCHERS = 'notepad:watchers';
const STORE_VERSION = 2;
const SAVE_TYPES = new Set(['init', 'add', 'items', 'view']);
const ALLOWED = new Set(['init', 'add', 'items', 'draft', 'pts', 'view', 'leave']);

const server = http.createServer((req, res) => {
  res.writeHead(426);
  res.end('WebSocket endpoint');
});
const wss = new WebSocketServer({ server, maxPayload: 8 * 1024 * 1024 });

const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const logError = (e) => console.error('Server error:', e?.message || e);

/* ---------- board shape: { items, view, rev } (view is the camera centre + zoom) ---------- */
const cleanView = (v) => {
  if (!v || typeof v !== 'object') return null;
  const x = Number(v.x), y = Number(v.y), s = Number(v.s);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(s)) return null;
  const out = { x, y, s: Math.min(8, Math.max(0.05, s)) };
  // Optional description of the teacher's visible canvas, so bigger displays can
  // scale the view up without losing anything the teacher can see. vx/vy is the
  // world point at the centre of that visible area.
  const rw = Number(v.rw), rh = Number(v.rh), vx = Number(v.vx), vy = Number(v.vy);
  if (Number.isFinite(rw) && Number.isFinite(rh) && rw > 0 && rh > 0) {
    out.rw = Math.min(20000, rw);
    out.rh = Math.min(20000, rh);
    if (Number.isFinite(vx) && Number.isFinite(vy)) { out.vx = vx; out.vy = vy; }
  }
  return out;
};

function shiftItem(item, dx) {
  if (!item || typeof item !== 'object') return null;
  const it = JSON.parse(JSON.stringify(item));
  if (Array.isArray(it.pts)) it.pts = it.pts.map((n, k) => (k % 2 === 0 ? n + dx : n));
  for (const k of ['x', 'x1', 'x2']) if (typeof it[k] === 'number') it[k] += dx;
  return it;
}

/* Boards saved by the old paginated version are flattened into one infinite board. */
function normalize(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw.items)) {
    return {
      items: raw.items,
      view: cleanView(raw.view),
      rev: Number.isFinite(raw.rev) ? Math.floor(raw.rev) : 0,
    };
  }
  if (Array.isArray(raw.pages)) {
    const items = [];
    let dx = 0;
    for (const pg of raw.pages) {
      if (!pg || !Array.isArray(pg.items)) continue;
      for (const item of pg.items) {
        const moved = shiftItem(item, dx);
        if (moved) items.push(moved);
      }
      dx += (Number(pg.w) || 1000) + 80;
    }
    return { items, view: null, rev: 1 };
  }
  return null;
}

const storedBoard = (b) => ({ v: STORE_VERSION, items: b.items || [], view: b.view || null, rev: b.rev || 0 });

/* ---------- Redis (or memory when running locally without Redis) ---------- */
let memory = null, pub = null, sub = null, ready = Promise.resolve();
if (REDIS_URL) {
  pub = createClient({ url: REDIS_URL });
  sub = pub.duplicate();
  pub.on('error', logError);
  sub.on('error', logError);
  ready = Promise.all([pub.connect(), sub.connect()]).then(() =>
    sub.subscribe(CHANNEL, (raw) => {
      try { deliver(JSON.parse(raw)); } catch (e) { logError(e); }
    })
  );
  ready.catch(logError);
}

const loadBoard = async () => {
  let raw = pub ? await pub.get(BOARD) : memory;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return null; }
  }
  return normalize(raw);
};
const saveBoard = async (board) => {
  const data = storedBoard(board);
  if (!pub) { memory = data; return; }
  await pub.set(BOARD, JSON.stringify(data), { EX: 60 * 60 * 24 * 7 });
};
const publish = async (event) => (pub ? pub.publish(CHANNEL, JSON.stringify(event)) : deliver(event));

function deliver({ msg, takeover }) {
  wss.clients.forEach((ws) => {
    if (takeover) {
      if (ws.teacher && ws.teacher !== takeover) {
        ws.teacher = null;
        ws.board = null;
        send(ws, { t: 'role', teacher: false, reason: 'Teaching moved to another device' });
      }
    } else if (!ws.teacher) {
      send(ws, msg);
    }
  });
}

function apply(board, m) {
  if (m.t === 'init') {
    return {
      items: Array.isArray(m.items) ? m.items : [],
      view: cleanView(m.view) || board?.view || null,
      rev: Number.isFinite(m.rev) ? Math.max(0, Math.floor(m.rev)) : (board?.rev || 0),
      draft: null,
    };
  }
  const b = board || { items: [], view: null, rev: 0, draft: null };
  if (m.t === 'add') {
    if (!m.item || typeof m.item !== 'object') return b;
    b.items.push(m.item);
    b.draft = null;
    b.rev = Number.isFinite(m.rev) ? Math.max(Math.floor(m.rev), b.rev + 1) : b.rev + 1;
  } else if (m.t === 'items') {
    if (!Array.isArray(m.items)) return b;
    b.items = m.items;
    b.draft = null;
    b.rev = Number.isFinite(m.rev) ? Math.max(Math.floor(m.rev), b.rev + 1) : b.rev + 1;
  } else if (m.t === 'draft') {
    b.draft = m.item && typeof m.item === 'object' ? m.item : null;
  } else if (m.t === 'pts') {
    if (b.draft && b.draft.id === m.id && Array.isArray(b.draft.pts) && Array.isArray(m.pts)) b.draft.pts.push(...m.pts);
  } else if (m.t === 'view') {
    const v = cleanView(m.view);
    if (v) b.view = v;
  }
  return b;
}

function outgoing(board, m) {
  if (m.t === 'init') return { t: 'init', items: board.items, view: board.view, rev: board.rev };
  if (m.t === 'add') return { t: 'add', item: m.item, rev: board.rev };
  if (m.t === 'items') return { t: 'items', items: board.items, rev: board.rev };
  if (m.t === 'view') return board.view ? { t: 'view', view: board.view } : null;
  // (stored view keeps the teacher's visible canvas size, rw/rh)
  if (m.t === 'draft') return { t: 'draft', item: board.draft };
  if (m.t === 'pts') return { t: 'pts', id: m.id, pts: m.pts };
  return null;
}

async function count() {
  let n = [...wss.clients].filter((ws) => ws.readyState === 1 && !ws.teacher).length;
  if (pub) {
    try {
      await pub.hSet(WATCHERS, INSTANCE, JSON.stringify({ n, at: Date.now() }));
      const all = Object.values(await pub.hGetAll(WATCHERS)).map((v) => JSON.parse(v));
      n = all.filter((e) => Date.now() - e.at < 30000).reduce((sum, e) => sum + e.n, 0);
      await pub.expire(WATCHERS, 60);
    } catch (e) { logError(e); }
  }
  wss.clients.forEach((ws) => send(ws, { t: 'count', n }));
}

async function handle(ws, data) {
  await ready;
  let m;
  try { m = JSON.parse(data); } catch { return; }
  if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;

  if (m.t === 'auth') {
    if (!KEY) return send(ws, { t: 'error', msg: 'Set TEACHER_KEY in Vercel, then redeploy.' });
    if (ON_VERCEL && !pub) return send(ws, { t: 'error', msg: 'Connect a Redis database in Vercel, then redeploy.' });
    if (m.key !== KEY) {
      ws.teacher = null;
      ws.board = null;
      return send(ws, { t: 'role', teacher: false, reason: 'Wrong password' });
    }
    ws.teacher = randomUUID();
    await publish({ takeover: ws.teacher });
    ws.board = await loadBoard();
    const b = ws.board;
    send(ws, {
      t: 'role',
      teacher: true,
      rev: b?.rev || 0,
      items: b?.items || [],
      view: b?.view || null,
      empty: !b || b.rev === 0,
    });
    return count();
  }

  if (!ws.teacher) return; // students can only watch
  if (m.t === 'leave') {
    ws.teacher = null;
    ws.board = null;
    send(ws, { t: 'role', teacher: false });
    return count();
  }
  if (!ALLOWED.has(m.t)) return;

  ws.board = apply(ws.board, m);
  const out = outgoing(ws.board, m);
  if (ws.board && SAVE_TYPES.has(m.t)) await saveBoard(ws.board);
  if (out) await publish({ msg: out });
}

wss.on('connection', (ws) => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});

  // One queue per socket keeps messages in order.
  let queue = ready.then(async () => {
    const board = await loadBoard();
    send(ws, { t: 'init', items: board?.items || [], view: board?.view || null, rev: board?.rev || 0 });
    await count();
  }).catch(logError);
  ws.on('message', (data) => { queue = queue.then(() => handle(ws, data)).catch(logError); });
  ws.on('close', () => { count().catch(logError); });
});

setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.alive) return ws.terminate();
    ws.alive = false;
    ws.ping();
  });
  if (wss.clients.size) count().catch(logError);
}, 10000).unref();

export default server;
