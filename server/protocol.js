import { randomUUID } from 'node:crypto';

export const STORE_VERSION = 4;
export const DEFAULT_ROOM = 'main';
export const BOARD_BACKGROUNDS = ['white', 'gray', 'dustyblue', 'dustygreen', 'black'];
export const DEFAULT_BACKGROUND = 'gray';
export const ROOM_RE = /^\d{1,12}$/;
export const SAVE_TYPES = new Set([
  'init',
  'add',
  'items',
  'update',
  'remove',
  'view',
  'sheet-new',
  'sheet-cur',
  'sheet-del',
  'sheet-rename',
  'code-open',
  'code-lang',
  'code',
  'code-stdin',
  'background',
]);
export const ALLOWED = new Set([
  'init',
  'add',
  'items',
  'update',
  'remove',
  'draft',
  'pts',
  'view',
  'leave',
  'laser',
  'sheet-new',
  'sheet-cur',
  'sheet-del',
  'sheet-rename',
  'code-open',
  'code-lang',
  'code',
  'code-cursor',
  'code-stdin',
  'code-run',
  'background',
]);
export const CODE_LANGS = ['cpp', 'java', 'python'];
export const STAGE_MAX = 64_000_000;
export const CODE_MAX = 200000;
export const CODE_RUN_MAX = 100000;
export const CODE_STDIN_MAX = 16384;
export const CODE_OUTPUT_MAX = 32768;
export const CODE_RUN_TIMEOUT_SEC = 5;
export const CODE_VERDICTS = ['ok', 'compile_error', 'runtime_error', 'timeout', 'error'];

export function codeHash(text) {
  let h = 0x811c9dc5;
  const s = typeof text === 'string' ? text : '';
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export const cleanBackground = (raw) => (BOARD_BACKGROUNDS.includes(raw) ? raw : DEFAULT_BACKGROUND);
export const cleanRoom = (raw) => {
  const room = String(raw || '').trim();
  return ROOM_RE.test(room) ? room : DEFAULT_ROOM;
};
export const roomFromRequest = (req) => {
  try { return cleanRoom(new URL(req.url, 'http://localhost').searchParams.get('room')); }
  catch { return DEFAULT_ROOM; }
};

/* ---------- board shape: { sheets: [{ id, name, items, view }], cur, rev } ----------
   Every sheet is its own infinite canvas with its own items and remembered camera view. */
export const cleanView = (v) => {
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

export const cleanItems = (list) => (Array.isArray(list) ? list.filter((it) => it && typeof it === 'object' && !Array.isArray(it)) : []);
const blankCodeIO = () => ({ stdin: '', result: null });
export const blankCode = () => ({
  open: false,
  lang: 'cpp',
  docs: { cpp: '', java: '', python: '' },
  io: { cpp: blankCodeIO(), java: blankCodeIO(), python: blankCodeIO() },
});
export const cleanRunResult = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const intOrNull = (v, min = null) => {
    const n = Number(v);
    if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return null;
    const n2 = Math.trunc(n);
    return min !== null && n2 < min ? min : n2;
  };
  const stdout = typeof raw.stdout === 'string' ? raw.stdout : '';
  const stderr = typeof raw.stderr === 'string' ? raw.stderr : '';
  return {
    runId: typeof raw.runId === 'string' ? raw.runId.slice(0, 80) : '',
    verdict: CODE_VERDICTS.includes(raw.verdict) ? raw.verdict : 'error',
    stdout: stdout.slice(0, CODE_OUTPUT_MAX),
    stderr: stderr.slice(0, CODE_OUTPUT_MAX),
    exitCode: intOrNull(raw.exitCode),
    timeMs: intOrNull(raw.timeMs, 0),
    memoryKb: intOrNull(raw.memoryKb, 0),
    truncated: !!raw.truncated || stdout.length > CODE_OUTPUT_MAX || stderr.length > CODE_OUTPUT_MAX,
    message: typeof raw.message === 'string' ? raw.message.slice(0, 1000) : '',
    codeHash: typeof raw.codeHash === 'string' ? raw.codeHash.slice(0, 16) : '',
    ranAt: intOrNull(raw.ranAt, 0) || 0,
  };
};
export const cleanCode = (raw) => {
  const out = blankCode();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  out.open = !!raw.open;
  if (CODE_LANGS.includes(raw.lang)) out.lang = raw.lang;
  const docs = raw.docs && typeof raw.docs === 'object' && !Array.isArray(raw.docs) ? raw.docs : {};
  const io = raw.io && typeof raw.io === 'object' && !Array.isArray(raw.io) ? raw.io : {};
  for (const lang of CODE_LANGS) {
    if (typeof docs[lang] === 'string') out.docs[lang] = docs[lang].slice(0, CODE_MAX);
    const src = io[lang] && typeof io[lang] === 'object' && !Array.isArray(io[lang]) ? io[lang] : null;
    out.io[lang] = {
      stdin: src && typeof src.stdin === 'string' ? src.stdin.slice(0, CODE_STDIN_MAX) : '',
      result: src ? cleanRunResult(src.result) : null,
    };
  }
  return out;
};
export function recordRunResult(board, lang, rawResult) {
  if (!board || !CODE_LANGS.includes(lang)) return null;
  const result = cleanRunResult(rawResult);
  if (!result) return null;
  board.code = cleanCode(board.code);
  board.code.io[lang].result = result;
  return { t: 'code-run-result', lang, result };
}
export const cleanItemPatch = (item, raw) => {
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
export const cleanName = (name, fallback) => {
  const s = typeof name === 'string' ? name.trim().slice(0, 60) : '';
  return s || fallback;
};
export const newSheet = (name, id, view) => ({
  id: typeof id === 'string' && id ? id.slice(0, 80) : randomUUID(),
  name: cleanName(name, 'Sheet 1'),
  items: [],
  view: cleanView(view),
});
export const cleanSheet = (raw, n) => {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 80) : randomUUID(),
    name: cleanName(raw.name, 'Sheet ' + n),
    items: cleanItems(raw.items),
    view: cleanView(raw.view),
  };
};
export const dedupeIds = (sheets) => {
  const seen = new Set();
  for (const s of sheets) {
    while (seen.has(s.id)) s.id = randomUUID();
    seen.add(s.id);
  }
};

/* Older boards (single { items, view, rev } or paginated { pages }) are upgraded in place. */
export function normalize(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rev = Number.isFinite(Number(raw.rev)) ? Math.max(0, Math.floor(Number(raw.rev))) : 0;
  if (Array.isArray(raw.sheets)) {
    const sheets = raw.sheets.map(cleanSheet).filter(Boolean);
    if (!sheets.length) sheets.push(newSheet('Sheet 1'));
    dedupeIds(sheets);
    const cur = sheets.some((s) => s.id === raw.cur) ? raw.cur : sheets[0].id;
    return { sheets, cur, rev, code: cleanCode(raw.code), bg: cleanBackground(raw.bg) };
  }
  if (Array.isArray(raw.items)) {
    const sheet = { id: 'sheet-1', name: 'Sheet 1', items: cleanItems(raw.items), view: cleanView(raw.view) };
    return { sheets: [sheet], cur: sheet.id, rev, code: cleanCode(raw.code), bg: cleanBackground(raw.bg) };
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
    return { sheets, cur: sheets[0].id, rev: rev || 1, code: cleanCode(raw.code), bg: cleanBackground(raw.bg) };
  }
  return null;
}

export const storedBoard = (b) => ({
  v: STORE_VERSION,
  sheets: (b.sheets || []).map((s) => ({ id: s.id, name: s.name, items: s.items || [], view: s.view || null })),
  cur: b.cur,
  rev: b.rev || 0,
  code: cleanCode(b.code),
  bg: cleanBackground(b.bg),
});
export const activeSheet = (b) => {
  if (!b || !Array.isArray(b.sheets) || !b.sheets.length) return null;
  return b.sheets.find((s) => s.id === b.cur) || b.sheets[0];
};
export const publicSheets = (b) => (b.sheets || []).map((s) => ({ id: s.id, name: s.name, items: s.items || [], view: s.view || null }));
export const nextRev = (sent, cur) => (Number.isFinite(Number(sent))
  ? Math.max(Math.floor(Number(sent)), (cur || 0) + 1)
  : (cur || 0) + 1);

/* Fills a large message's `{ staged: n }` placeholders with the items sent ahead of it.
   Returns null if any is missing, so a partial board is never applied. */
export function resolveStaged(m, stage) {
  let missing = false;
  const take = (list) => list.map((ref) => {
    const item = stage[ref?.staged];
    if (!item) missing = true;
    return item;
  });
  const out = { ...m };
  if (Array.isArray(m.items)) out.items = take(m.items);
  if (Array.isArray(m.sheets)) out.sheets = m.sheets.map((s) => ({ ...s, items: take(s?.items || []) }));
  if (Array.isArray(m.sheet?.items)) out.sheet = { ...m.sheet, items: take(m.sheet.items) };
  return missing ? null : out;
}

export function apply(board, m) {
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
      bg: cleanBackground(m.bg),
    };
  }
  if (m.t === 'laser') return board || { sheets: [newSheet('Sheet 1')], cur: null, rev: 0, draft: null, code: blankCode(), bg: DEFAULT_BACKGROUND };

  const b = board && Array.isArray(board.sheets) && board.sheets.length
    ? board
    : { sheets: [newSheet('Sheet 1')], cur: null, rev: 0, draft: null, code: blankCode(), bg: DEFAULT_BACKGROUND };
  if (!b.sheets.some((s) => s.id === b.cur)) b.cur = b.sheets[0].id;
  if (!('draft' in b)) b.draft = null;
  if (!b.code) b.code = blankCode();
  b.bg = cleanBackground(b.bg);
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
  } else if (m.t === 'background') {
    if (BOARD_BACKGROUNDS.includes(m.bg)) {
      b.bg = m.bg;
      b.rev = nextRev(m.rev, b.rev);
    }
  } else if (m.t === 'code-open') {
    b.code = cleanCode(b.code);
    b.code.open = !!m.open;
    b.rev = nextRev(m.rev, b.rev);
  } else if (m.t === 'code-lang') {
    if (CODE_LANGS.includes(m.lang)) {
      b.code = cleanCode(b.code);
      b.code.lang = m.lang;
      b.rev = nextRev(m.rev, b.rev);
    }
  } else if (m.t === 'code') {
    if (CODE_LANGS.includes(m.lang) && typeof m.text === 'string') {
      b.code = cleanCode(b.code);
      b.code.lang = m.lang;
      b.code.docs[m.lang] = m.text.slice(0, CODE_MAX);
      b.rev = nextRev(m.rev, b.rev);
    }
  } else if (m.t === 'code-stdin') {
    if (CODE_LANGS.includes(m.lang) && typeof m.text === 'string') {
      b.code = cleanCode(b.code);
      b.code.io[m.lang].stdin = m.text.slice(0, CODE_STDIN_MAX);
      b.rev = nextRev(m.rev, b.rev);
    }
  }
  return b;
}

export function outgoing(board, m) {
  const active = activeSheet(board);
  const cur = board.cur;
  if (m.t === 'init') return { t: 'init', sheets: publicSheets(board), cur, view: active?.view || null, rev: board.rev, code: cleanCode(board.code), bg: cleanBackground(board.bg) };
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
  if (m.t === 'background') return { t: 'background', bg: cleanBackground(board.bg), rev: board.rev };
  if (m.t === 'code-open') return { t: 'code-open', open: !!board.code?.open };
  if (m.t === 'code-lang') return { t: 'code-lang', lang: board.code?.lang || 'cpp' };
  if (m.t === 'code') {
    const lang = board.code?.lang || 'cpp';
    const line = Math.max(1, Math.min(100000, Math.floor(Number(m.line)) || 1));
    const col = Math.max(1, Math.min(1000, Math.floor(Number(m.col)) || 1));
    return { t: 'code', lang, text: board.code?.docs?.[lang] ?? '', line, col };
  }
  if (m.t === 'code-stdin') {
    const lang = CODE_LANGS.includes(m.lang) ? m.lang : 'cpp';
    return { t: 'code-stdin', lang, text: board.code?.io?.[lang]?.stdin ?? '' };
  }
  return null;
}
