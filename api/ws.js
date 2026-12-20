import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { createClient } from 'redis';

const ON_VERCEL = !!process.env.VERCEL;
const KEY = process.env.TEACHER_KEY || (ON_VERCEL ? '' : 'teach123');
const REDIS_URL = process.env.REDIS_URL || process.env.KV_URL;
const INSTANCE = randomUUID();
const BOARD = 'notepad:board', CHANNEL = 'notepad:events', WATCHERS = 'notepad:watchers';
const STORE_VERSION = 3;
const DEFAULT_ROOM = 'main';
const ROOM_RE = /^\d{1,12}$/;
const SAVE_TYPES = new Set(['init', 'add', 'items', 'update', 'remove', 'view', 'sheet-new', 'sheet-cur', 'sheet-del', 'sheet-rename', 'code-open', 'code-lang', 'code']);
const ALLOWED = new Set(['init', 'add', 'items', 'update', 'remove', 'draft', 'pts', 'view', 'leave', 'laser', 'sheet-new', 'sheet-cur', 'sheet-del', 'sheet-rename', 'code-open', 'code-lang', 'code', 'code-cursor']);
const CODE_LANGS = ['cpp', 'java', 'python'];
const CODE_MAX = 200000;

const cleanRoom = (raw) => {
  const room = String(raw || '').trim();
  return ROOM_RE.test(room) ? room : DEFAULT_ROOM;
};
const roomFromRequest = (req) => {
  try { return cleanRoom(new URL(req.url, 'http://localhost').searchParams.get('room')); }
  catch { return DEFAULT_ROOM; }
};
const boardKey = (room) => (room === DEFAULT_ROOM ? BOARD : BOARD + ':' + room);
const watchersKey = (room) => (room === DEFAULT_ROOM ? WATCHERS : WATCHERS + ':' + room);

const server = http.createServer((req, res) => {
  res.writeHead(426);
  res.end('WebSocket endpoint');
});
const wss = new WebSocketServer({ server, maxPayload: 8 * 1024 * 1024 });

const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const logError = (e) => console.error('Server error:', e?.message || e);

/* ---------- board shape: { sheets: [{ id, name, items, view }], cur, rev } ----------
   Every sheet is its own infinite canvas with its own items and remembered camera view. */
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

const cleanItems = (list) => (Array.isArray(list) ? list.filter((it) => it && typeof it === 'object' && !Array.isArray(it)) : []);
const blankCode = () => ({ open: false, lang: 'cpp', docs: { cpp: '', java: '', python: '' } });
const cleanCode = (raw) => {
  const out = blankCode();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  out.open = !!raw.open;
  if (CODE_LANGS.includes(raw.lang)) out.lang = raw.lang;
  const docs = raw.docs && typeof raw.docs === 'object' && !Array.isArray(raw.docs) ? raw.docs : {};
  for (const lang of CODE_LANGS) {
    if (typeof docs[lang] === 'string') out.docs[lang] = docs[lang].slice(0, CODE_MAX);
  }
  return out;
};
const cleanItemPatch = (item, raw) => {
  if (!item || !raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const patch = {};
  if (item.type === 'image') {
    for (const k of ['x', 'y', 'w', 'h']) {
      const v = Number(raw[k]);
      if (Number.isFinite(v)) patch[k] = k === 'w' || k === 'h' ? Math.min(20000, Math.max(1, v)) : v;
    }
    if (typeof raw.src === 'string' && raw.src.startsWith('data:image/') && raw.src.length < 3000000) patch.src = raw.src;
  } else if (item.type === 'text') {
    for (const k of ['x', 'y']) {
      const v = Number(raw[k]);
      if (Number.isFinite(v)) patch[k] = v;
    }
    const size = Number(raw.size);
    if (Number.isFinite(size)) patch.size = Math.min(240, Math.max(6, size));
    if (typeof raw.text === 'string') patch.text = raw.text.slice(0, 20000);
    if (typeof raw.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(raw.color)) patch.color = raw.color;
    if (typeof raw.mono === 'boolean') patch.mono = raw.mono;
  }
  return Object.keys(patch).length ? patch : null;
};
const cleanName = (name, fallback) => {
  const s = typeof name === 'string' ? name.trim().slice(0, 60) : '';
  return s || fallback;
};
const newSheet = (name, id, view) => ({
  id: typeof id === 'string' && id ? id.slice(0, 80) : randomUUID(),
  name: cleanName(name, 'Sheet 1'),
  items: [],
  view: cleanView(view),
});
const cleanSheet = (raw, n) => {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 80) : randomUUID(),
    name: cleanName(raw.name, 'Sheet ' + n),
    items: cleanItems(raw.items),
    view: cleanView(raw.view),
  };
};
const dedupeIds = (sheets) => {
  const seen = new Set();
  for (const s of sheets) {
    while (seen.has(s.id)) s.id = randomUUID();
    seen.add(s.id);
  }
};

/* Older boards (single { items, view, rev } or paginated { pages }) are upgraded in place. */
function normalize(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rev = Number.isFinite(Number(raw.rev)) ? Math.max(0, Math.floor(Number(raw.rev))) : 0;
  if (Array.isArray(raw.sheets)) {
    const sheets = raw.sheets.map(cleanSheet).filter(Boolean);
    if (!sheets.length) sheets.push(newSheet('Sheet 1'));
    dedupeIds(sheets);
    const cur = sheets.some((s) => s.id === raw.cur) ? raw.cur : sheets[0].id;
    return { sheets, cur, rev, code: cleanCode(raw.code) };
  }
  if (Array.isArray(raw.items)) {
    const sheet = { id: 'sheet-1', name: 'Sheet 1', items: cleanItems(raw.items), view: cleanView(raw.view) };
    return { sheets: [sheet], cur: sheet.id, rev, code: cleanCode(raw.code) };
  }
  if (Array.isArray(raw.pages)) {
    const sheets = [];
    for (const pg of raw.pages) {
      if (!pg || !Array.isArray(pg.items)) continue;
      sheets.push({
        id: 'sheet-' + (sheets.length + 1),
        name: cleanName(pg.name, 'Sheet ' + (sheets.length + 1)),
        items: cleanItems(pg.items),
        view: cleanView(pg.view),
      });
    }
    if (!sheets.length) sheets.push(newSheet('Sheet 1'));
    return { sheets, cur: sheets[0].id, rev: rev || 1, code: cleanCode(raw.code) };
  }
  return null;
}

const storedBoard = (b) => ({
  v: STORE_VERSION,
  sheets: (b.sheets || []).map((s) => ({ id: s.id, name: s.name, items: s.items || [], view: s.view || null })),
  cur: b.cur,
  rev: b.rev || 0,
  code: cleanCode(b.code),
});
const activeSheet = (b) => {
  if (!b || !Array.isArray(b.sheets) || !b.sheets.length) return null;
  return b.sheets.find((s) => s.id === b.cur) || b.sheets[0];
};
const publicSheets = (b) => (b.sheets || []).map((s) => ({ id: s.id, name: s.name, items: s.items || [], view: s.view || null }));
const nextRev = (sent, cur) => (Number.isFinite(Number(sent))
  ? Math.max(Math.floor(Number(sent)), (cur || 0) + 1)
  : (cur || 0) + 1);

/* ---------- Redis (or memory when running locally without Redis) ---------- */
const memory = new Map();
let pub = null, sub = null, ready = Promise.resolve();
const REDIS_TIMEOUT = 4000;
const redisUsable = () => !!(pub && pub.isReady);
if (REDIS_URL) {
  pub = createClient({ url: REDIS_URL });
  sub = pub.duplicate();
  pub.on('error', logError);
  sub.on('error', logError);
  const connected = Promise.allSettled([pub.connect(), sub.connect()]).then(async () => {
    if (sub.isReady) {
      try {
        await sub.subscribe(CHANNEL, (raw) => {
          try { deliver(JSON.parse(raw)); } catch (e) { logError(e); }
        });
      } catch (e) { logError(e); }
    }
  });
  const timeout = new Promise((resolve) => {
    const t = setTimeout(() => {
      logError(new Error('Redis did not connect in time; continuing without live storage'));
      resolve();
    }, REDIS_TIMEOUT);
    t.unref?.();
  });
  ready = Promise.race([connected, timeout]).catch(logError);
}

const loadBoard = async (room) => {
  let raw = memory.get(room);
  if (redisUsable()) {
    try { raw = await pub.get(boardKey(room)); }
    catch (e) { logError(e); raw = memory.get(room); }
  }
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return null; }
  }
  return normalize(raw);
};
const saveBoard = async (room, board) => {
  const data = storedBoard(board);
  if (!redisUsable()) { memory.set(room, data); return; }
  try { await pub.set(boardKey(room), JSON.stringify(data), { EX: 60 * 60 * 24 * 7 }); }
  catch (e) { logError(e); memory.set(room, data); }
};
const publish = async (room, event) => {
  const payload = { room, ...event };
  if (!redisUsable()) return deliver(payload);
  try { return await pub.publish(CHANNEL, JSON.stringify(payload)); }
  catch (e) { logError(e); return deliver(payload); }
};

function deliver({ room, msg, takeover }) {
  if (!room) return;
  wss.clients.forEach((ws) => {
    if (ws.room !== room) return;
    if (takeover) {
      if (ws.teacher && ws.teacher !== takeover) {
        ws.teacher = null;
        ws.board = null;
        send(ws, { t: 'role', teacher: false, reason: 'Teaching moved to another device in this room' });
      }
    } else if (!ws.teacher) {
      send(ws, msg);
    }
  });
}

function apply(board, m) {
  if (m.t === 'init') {
    let sheets = Array.isArray(m.sheets) ? m.sheets.map(cleanSheet).filter(Boolean) : [];
    if (!sheets.length) {
      sheets = [{ id: 'sheet-1', name: 'Sheet 1', items: cleanItems(m.items), view: cleanView(m.view) }];
    }
    dedupeIds(sheets);
    let cur = sheets.some((s) => s.id === m.cur) ? m.cur : sheets[0].id;
    const active = sheets.find((s) => s.id === cur);
    const initView = cleanView(m.view);
    if (initView) active.view = initView;
    return {
      sheets,
      cur,
      rev: Number.isFinite(Number(m.rev)) ? Math.max(0, Math.floor(Number(m.rev))) : 0,
      draft: null,
      code: cleanCode(m.code),
    };
  }
  if (m.t === 'laser') return board || { sheets: [newSheet('Sheet 1')], cur: null, rev: 0, draft: null, code: blankCode() };

  const b = board && Array.isArray(board.sheets) && board.sheets.length
    ? board
    : { sheets: [newSheet('Sheet 1')], cur: null, rev: 0, draft: null, code: blankCode() };
  if (!b.sheets.some((s) => s.id === b.cur)) b.cur = b.sheets[0].id;
  if (!('draft' in b)) b.draft = null;
  if (!b.code) b.code = blankCode();
  const active = activeSheet(b);

  if (m.t === 'add') {
    if (m.item && typeof m.item === 'object' && active) {
      active.items.push(m.item);
      b.draft = null;
      b.rev = nextRev(m.rev, b.rev);
    }
  } else if (m.t === 'items') {
    if (Array.isArray(m.items) && active) {
      active.items = cleanItems(m.items);
      b.draft = null;
      b.rev = nextRev(m.rev, b.rev);
    }
  } else if (m.t === 'update') {
    if (typeof m.id === 'string' && m.patch && typeof m.patch === 'object' && active) {
      const idx = active.items.findIndex((it) => it && it.id === m.id);
      const patch = idx >= 0 ? cleanItemPatch(active.items[idx], m.patch) : null;
      if (patch) {
        active.items[idx] = { ...active.items[idx], ...patch };
        b.rev = nextRev(m.rev, b.rev);
      }
    }
  } else if (m.t === 'remove') {
    if (typeof m.id === 'string' && active) {
      const idx = active.items.findIndex((it) => it && it.id === m.id);
      if (idx >= 0 && active.items[idx] && (active.items[idx].type === 'image' || active.items[idx].type === 'text')) {
        active.items.splice(idx, 1);
        b.draft = null;
        b.rev = nextRev(m.rev, b.rev);
      }
    }
  } else if (m.t === 'draft') {
    b.draft = m.item && typeof m.item === 'object' ? m.item : null;
  } else if (m.t === 'pts') {
    if (b.draft && b.draft.id === m.id && Array.isArray(b.draft.pts) && Array.isArray(m.pts)) b.draft.pts.push(...m.pts);
  } else if (m.t === 'view') {
    if (m.sheet && m.sheet !== b.cur) return b;
    const v = cleanView(m.view);
    if (v && active) active.view = v;
  } else if (m.t === 'sheet-new') {
    const src = m.sheet && typeof m.sheet === 'object' ? m.sheet : {};
    let id = typeof src.id === 'string' && src.id ? src.id.slice(0, 80) : randomUUID();
    if (b.sheets.some((s) => s.id === id)) id = randomUUID();
    const sh = {
      id,
      name: cleanName(src.name, 'Sheet ' + (b.sheets.length + 1)),
      items: cleanItems(src.items),
      view: cleanView(m.view) || { x: 0, y: 0, s: 1 },
    };
    b.sheets.push(sh);
    b.cur = sh.id;
    b.draft = null;
    b.rev = nextRev(m.rev, b.rev);
  } else if (m.t === 'sheet-rename') {
    if (typeof m.id === 'string') {
      const sh = b.sheets.find((s) => s.id === m.id);
      const name = typeof m.name === 'string' ? m.name.trim().slice(0, 60) : '';
      if (sh && name) {
        sh.name = name;
        b.rev = nextRev(m.rev, b.rev);
      }
    }
  } else if (m.t === 'sheet-cur') {
    if (typeof m.id === 'string' && b.sheets.some((s) => s.id === m.id)) {
      b.cur = m.id;
      const v = cleanView(m.view);
      if (v && activeSheet(b)) activeSheet(b).view = v;
      b.draft = null;
      b.rev = nextRev(m.rev, b.rev);
    }
  } else if (m.t === 'sheet-del') {
    if (b.sheets.length > 1 && typeof m.id === 'string') {
      const idx = b.sheets.findIndex((s) => s.id === m.id);
      if (idx >= 0) {
        const removed = b.sheets[idx].id;
        b.sheets.splice(idx, 1);
        if (b.cur === removed) {
          const next = b.sheets[Math.min(idx, b.sheets.length - 1)];
          b.cur = next.id;
          const v = cleanView(m.view);
          if (v) next.view = v;
          b.draft = null;
        }
        b.rev = nextRev(m.rev, b.rev);
      }
    }
  } else if (m.t === 'code-open') {
    b.code = cleanCode(b.code);
    b.code.open = !!m.open;
  } else if (m.t === 'code-lang') {
    if (CODE_LANGS.includes(m.lang)) {
      b.code = cleanCode(b.code);
      b.code.lang = m.lang;
    }
  } else if (m.t === 'code') {
    if (CODE_LANGS.includes(m.lang) && typeof m.text === 'string') {
      b.code = cleanCode(b.code);
      b.code.lang = m.lang;
      b.code.docs[m.lang] = m.text.slice(0, CODE_MAX);
    }
  }
  return b;
}

function outgoing(board, m) {
  const active = activeSheet(board);
  const cur = board.cur;
  if (m.t === 'init') return { t: 'init', sheets: publicSheets(board), cur, view: active?.view || null, rev: board.rev, code: cleanCode(board.code) };
  if (m.t === 'add') return { t: 'add', item: m.item, sheet: cur, rev: board.rev };
  if (m.t === 'items') return { t: 'items', items: active?.items || [], sheet: cur, rev: board.rev };
  if (m.t === 'update') {
    const idx = active ? active.items.findIndex((it) => it && it.id === m.id) : -1;
    const patch = idx >= 0 ? cleanItemPatch(active.items[idx], m.patch) : null;
    return patch ? { t: 'update', id: m.id, patch, sheet: cur, rev: board.rev } : null;
  }
  if (m.t === 'remove') return { t: 'remove', id: m.id, sheet: cur, rev: board.rev };
  if (m.t === 'view') return active?.view ? { t: 'view', view: active.view, sheet: cur } : null;
  if (m.t === 'draft') return { t: 'draft', item: board.draft, sheet: cur };
  if (m.t === 'pts') return { t: 'pts', id: m.id, pts: m.pts, sheet: cur };
  if (m.t === 'laser') {
    const x = Number(m.x), y = Number(m.y);
    if (typeof m.id !== 'string' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { t: 'laser', id: m.id, x, y, end: !!m.end };
  }
  if (m.t === 'sheet-new') {
    return {
      t: 'sheet-add',
      sheet: { id: active.id, name: active.name, items: active.items || [], view: active.view },
      cur,
      view: active.view,
      rev: board.rev,
    };
  }
  if (m.t === 'sheet-rename') {
    const sh = board.sheets.find((s) => s.id === m.id);
    return sh ? { t: 'sheet-rename', id: sh.id, name: sh.name, rev: board.rev } : null;
  }
  if (m.t === 'sheet-cur') return { t: 'sheet-cur', id: cur, view: active?.view || null, rev: board.rev };
  if (m.t === 'sheet-del') return { t: 'sheet-del', id: m.id, cur, view: active?.view || null, rev: board.rev };
  if (m.t === 'code-open') return { t: 'code-open', open: !!board.code?.open };
  if (m.t === 'code-lang') return { t: 'code-lang', lang: board.code?.lang || 'cpp' };
  if (m.t === 'code') {
    const lang = board.code?.lang || 'cpp';
    const line = Math.max(1, Math.min(100000, Math.floor(Number(m.line)) || 1));
    const col = Math.max(1, Math.min(1000, Math.floor(Number(m.col)) || 1));
    return { t: 'code', lang, text: board.code?.docs?.[lang] ?? '', line, col };
  }
  return null;
}

async function count(room) {
  if (!room) return;
  let n = [...wss.clients].filter((ws) => ws.readyState === 1 && !ws.teacher && ws.room === room).length;
  if (redisUsable()) {
    try {
      const key = watchersKey(room);
      await pub.hSet(key, INSTANCE, JSON.stringify({ n, at: Date.now() }));
      const all = Object.values(await pub.hGetAll(key)).map((v) => JSON.parse(v));
      n = all.filter((e) => Date.now() - e.at < 30000).reduce((sum, e) => sum + e.n, 0);
      await pub.expire(key, 60);
    } catch (e) { logError(e); }
  }
  wss.clients.forEach((ws) => { if (ws.room === room) send(ws, { t: 'count', n }); });
}

async function handle(ws, data) {
  await ready.catch(() => {});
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
    await publish(ws.room, { takeover: ws.teacher });
    ws.board = await loadBoard(ws.room);
    const b = ws.board;
    const active = activeSheet(b);
    send(ws, {
      t: 'role',
      teacher: true,
      room: ws.room,
      rev: b?.rev || 0,
      sheets: b ? publicSheets(b) : [],
      cur: b?.cur || null,
      view: active?.view || null,
      code: cleanCode(b?.code),
      empty: !b || b.rev === 0,
    });
    return count(ws.room);
  }

  if (!ws.teacher) return; // students can only watch
  if (m.t === 'leave') {
    ws.teacher = null;
    ws.board = null;
    send(ws, { t: 'role', teacher: false });
    return count(ws.room);
  }
  if (!ALLOWED.has(m.t)) return;
  if (m.t === 'code-cursor') {
    const lang = CODE_LANGS.includes(m.lang) ? m.lang : 'cpp';
    const line = Math.max(1, Math.min(100000, Math.floor(Number(m.line)) || 1));
    const col = Math.max(1, Math.min(1000, Math.floor(Number(m.col)) || 1));
    await publish(ws.room, { msg: { t: 'code-cursor', lang, line, col } });
    return;
  }

  ws.board = apply(ws.board, m);
  const out = outgoing(ws.board, m);
  if (ws.board && SAVE_TYPES.has(m.t)) await saveBoard(ws.room, ws.board);
  if (out) await publish(ws.room, { msg: out });
}

wss.on('connection', (ws, req) => {
  ws.alive = true;
  ws.room = roomFromRequest(req);
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});

  // One queue per socket keeps messages in order.
  let queue = ready.then(async () => {
    const board = await loadBoard(ws.room);
    const active = activeSheet(board);
    send(ws, {
      t: 'init',
      room: ws.room,
      sheets: board ? publicSheets(board) : [],
      cur: board?.cur || null,
      view: active?.view || null,
      rev: board?.rev || 0,
      code: cleanCode(board?.code),
    });
    await count(ws.room);
  }).catch(logError);
  ws.on('message', (data) => { queue = queue.then(() => handle(ws, data)).catch(logError); });
  ws.on('close', () => { count(ws.room).catch(logError); });
});

setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.alive) return ws.terminate();
    ws.alive = false;
    ws.ping();
  });
  const rooms = new Set([...wss.clients].map((ws) => ws.room).filter(Boolean));
  rooms.forEach((room) => count(room).catch(logError));
}, 10000).unref();

export default server;
