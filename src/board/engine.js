import { CODE_BOILERPLATES } from './boilerplates.js';
import {
  CODE_LANGS,
  CODE_LABELS,
  CODE_MONACO,
  CODE_MAX,
  CODE_STDIN_MAX,
  CODE_FONT_SIZES,
  CODE_THEMES,
  CODE_THEME_ATTR,
  DEFAULT_BACKGROUND,
  DEFAULT_ROOM,
  MONACO_BASE,
  PRESET_COLORS,
  RED_LASER,
  ROOM_RE,
  SHAPES,
  SHORT_TOOL,
} from './constants.js';
import { formatCodeText, loadCodePrefs, saveCodePrefs } from './formatters.js';
import { analyzeCodeDiagram, buildPanel, nextPanelSpec } from './code-diagram.js';
import { eraseAlong } from './erase.js';
import { reconcile } from './reconcile.js';
import { frameMessage, isHeavy } from './wire.js';
import { backgroundSpec, inkColorFor, normalizeBackground } from './colors.js';

if (typeof window !== 'undefined') window.CODE_BOILERPLATES = CODE_BOILERPLATES;

export function createBoardEngine() {
  const $ = (id) => document.getElementById(id);
  let stage = null;
  let bg = null;
  let ink = null;
  let bx = null;
  let cx = null;
  let editor = null;
  let attached = false;
  let destroyed = false;
  let abortController = null;
  let resizeObserver = null;

  const TAU = Math.PI * 2;
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const W_ = () => (stage ? stage.clientWidth : 0);
  const H_ = () => (stage ? stage.clientHeight : 0);

  function roomFromLocation() {
    try {
      const m = location.pathname.match(/^\/room\/([^/]+)\/?$/);
      const room = m ? decodeURIComponent(m[1]).trim() : '';
      return ROOM_RE.test(room) ? room : DEFAULT_ROOM;
    } catch (e) {
      return DEFAULT_ROOM;
    }
  }
  const roomId = roomFromLocation();
  const storageKey = (base) => (roomId === DEFAULT_ROOM ? base : base + ':' + roomId);
  let wantTeach = (() => {
    try {
      return new URLSearchParams(location.search).get('teach') === '1';
    } catch (e) {
      return false;
    }
  })();

  /* ---------- reactive UI state ---------- */
  const listeners = new Set();
  let popover = null;
  let dialog = null;
  let toastState = { msg: '', warn: false, show: false };
  let toastTimer = 0;
  let snapshot = null;

  function buildSnapshot() {
    const active = activeSheet();
    const idx = Math.max(0, sheets.findIndex((s) => s.id === active.id));
    const count = sheets.length;
    const focusMode = document.body.classList.contains('focus-mode');
    const fullscreenActive = !!(document.fullscreenElement || document.webkitFullscreenElement) || focusMode;
    const roomLabel = roomId === DEFAULT_ROOM ? 'main room' : 'room ' + roomId;
    let status;
    if (!connected) {
      status = { cls: 'offline', text: 'Offline', extra: '', title: 'Connection lost — reconnecting…' };
    } else if (!isViewer) {
      status = {
        cls: 'live',
        text: 'Live',
        extra: '· ' + watching + ' watching',
        title: 'You are live in ' + roomLabel + ' · ' + watching + ' watching',
      };
    } else {
      status = {
        cls: 'watch',
        text: 'Watching',
        extra: '· ' + watching + ' online',
        title: 'Following the live board in ' + roomLabel + ' · ' + watching + ' online',
      };
    }
    const sheetTitle = isViewer
      ? 'Following: ' + active.name + ' (' + (idx + 1) + ' of ' + count + ')'
      : 'Sheets — ' + active.name + ' (' + (idx + 1) + ' of ' + count + ')';
    return {
      roomId,
      background: boardBg,
      isViewer,
      status,
      watching,
      tool,
      lastShape,
      color,
      strokeSize,
      mono,
      canUndo: history.undo.length > 0,
      canRedo: history.redo.length > 0,
      redLaserCount: isViewer ? 0 : redLaserCount(),
      selectedImage: !!(selectedId && selectedItem()),
      selectedText: !!(selectedTextId && selectedText()),
      selectedCount: selectionCount(),
      showFollow: !!(isViewer && !following && teacherCam),
      sheet: {
        name: active.name,
        index: idx + 1,
        count,
        title: sheetTitle,
        ariaLabel: 'Sheets: ' + active.name + ', ' + (idx + 1) + ' of ' + count,
      },
      sheets: sheets.map((s, i) => ({
        id: s.id,
        name: s.name,
        count: Array.isArray(s.items) ? s.items.length : 0,
        active: s.id === active.id,
        index: i + 1,
      })),
      popover,
      dialog,
      toast: toastState,
      fullscreen: { active: fullscreenActive, focusMode },
      code: (() => {
        const lang = codeState.lang;
        const io = codeState.io?.[lang] || { stdin: '', result: null };
        const text = codeTextFor(lang);
        const result = io.result || null;
        return {
          open: !!codeState.open,
          lang,
          live: !isViewer,
          mode: !isViewer ? 'Editing live' : 'Following teacher',
          prefs: { ...codePrefs },
          fallback: codeFallbackMode,
          hostHidden: codeFallbackMode,
          fallbackHidden: !codeFallbackMode,
          noteHidden: codeNoteHidden,
          note: codeNoteText,
          stdin: io.stdin || '',
          result,
          running: codeRunning ? { ...codeRunning } : null,
          stale: !!(result && result.codeHash && result.codeHash !== codeHash(text)),
        };
      })(),
    };
  }

  function publish(patch) {
    if (patch) {
      if (Object.prototype.hasOwnProperty.call(patch, 'popover')) popover = patch.popover;
      if (Object.prototype.hasOwnProperty.call(patch, 'dialog')) dialog = patch.dialog;
      if (Object.prototype.hasOwnProperty.call(patch, 'toast')) toastState = patch.toast;
    }
    snapshot = buildSnapshot();
    for (const fn of [...listeners]) fn();
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }
  function getSnapshot() {
    return snapshot;
  }

  /* ---------- state ---------- */
  function blankSheet(name, id) {
    return { id: id || uid(), name: name || 'Sheet 1', items: [], view: null };
  }
  let sheets = [blankSheet('Sheet 1')];
  let cur = sheets[0].id;
  let items = sheets[0].items;
  let draft = null;
  let rev = 0;
  let ackRev = 0;
  let gotInit = false;
  let tool = 'pen';
  let lastShape = 'line';
  let color = '#111827';
  let boardBg = DEFAULT_BACKGROUND;
  let strokeSize = 4;
  let mono = false;

  function activeSheet() {
    return sheets.find((s) => s.id === cur) || sheets[0];
  }
  function setItems(next) {
    items = Array.isArray(next) ? next : [];
    const s = activeSheet();
    if (s) s.items = items;
  }
  function syncActiveSheetView() {
    const s = activeSheet();
    if (s && !isViewer) s.view = { x: cam.x, y: cam.y, s: cam.s };
  }
  let cam = { x: 0, y: 0, s: 1 };
  let history = { undo: [], redo: [] };
  const sheetHistories = new Map();
  let isViewer = true;
  let wasTeacher = false;
  let teacherCam = null;
  let following = true;
  let watching = 0;
  let connected = false;
  let key = '';
  try {
    key = sessionStorage.getItem('livenote-key') || '';
  } catch (e) {
    // Ignore storage failures.
  }

  /* ---------- live code editor state ---------- */
  const CODE_TEMPLATES = CODE_BOILERPLATES;
  function codeHash(text) {
    let h = 0x811c9dc5;
    const s = typeof text === 'string' ? text : '';
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  function blankCodeIO() {
    return { stdin: '', result: null };
  }
  function blankCode() {
    return {
      open: false,
      lang: 'cpp',
      docs: { cpp: '', java: '', python: '' },
      io: { cpp: blankCodeIO(), java: blankCodeIO(), python: blankCodeIO() },
    };
  }
  function cleanRunResult(raw) {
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
      verdict: ['ok', 'compile_error', 'runtime_error', 'timeout', 'error'].includes(raw.verdict) ? raw.verdict : 'error',
      stdout: stdout.slice(0, 32768),
      stderr: stderr.slice(0, 32768),
      exitCode: intOrNull(raw.exitCode),
      timeMs: intOrNull(raw.timeMs, 0),
      memoryKb: intOrNull(raw.memoryKb, 0),
      truncated: !!raw.truncated || stdout.length > 32768 || stderr.length > 32768,
      message: typeof raw.message === 'string' ? raw.message.slice(0, 1000) : '',
      codeHash: typeof raw.codeHash === 'string' ? raw.codeHash.slice(0, 16) : '',
      ranAt: intOrNull(raw.ranAt, 0) || 0,
    };
  }
  function cleanCode(raw) {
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
  }
  let codeState = blankCode();
  let codeRunning = null;
  let codeStdinTimer = 0;
  let codeEditor = null;
  let codeModels = null;
  let codeMonaco = null;
  let codeLoadPromise = null;
  let codeFallbackMode = false;
  let codeApplying = false;
  let codeSendTimer = 0;
  let codeCursorTimer = 0;
  let codeCursor = { lang: 'cpp', line: 1, col: 1 };
  let codeNoteText = 'Loading code editor…';
  let codeNoteHidden = false;
  let codeFormatRegistered = false;
  let codePrefs = loadCodePrefs();

  /* ---------- saved copy (used as a backup / when the server board is empty) ---------- */
  function cleanClientSheet(raw, n) {
    if (!raw || typeof raw !== 'object') return null;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : 'Sheet ' + n;
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 80) : uid(),
      name,
      items: Array.isArray(raw.items) ? raw.items.filter((it) => it && typeof it === 'object' && !Array.isArray(it)) : [],
      view: validCam(raw.view),
    };
  }
  function migrateLegacy(saved) {
    if (!saved || typeof saved !== 'object') return null;
    if (Array.isArray(saved.sheets)) {
      const list = saved.sheets.map((s, i) => cleanClientSheet(s, i + 1)).filter(Boolean);
      if (!list.length) return null;
      const curId = list.some((s) => s.id === saved.cur) ? saved.cur : list[0].id;
      return { sheets: list, cur: curId, rev: Number(saved.rev) || 0, bg: normalizeBackground(saved.bg) };
    }
    if (Array.isArray(saved.items)) {
      const s = {
        id: 'sheet-1',
        name: 'Sheet 1',
        items: saved.items.filter((it) => it && typeof it === 'object'),
        view: validCam(saved.view),
      };
      return { sheets: [s], cur: s.id, rev: Number(saved.rev) || 0, bg: normalizeBackground(saved.bg) };
    }
    if (Array.isArray(saved.pages)) {
      const list = [];
      for (const pg of saved.pages) {
        if (!pg || !Array.isArray(pg.items)) continue;
        list.push({
          id: uid(),
          name: typeof pg.name === 'string' && pg.name.trim() ? pg.name.trim().slice(0, 60) : 'Sheet ' + (list.length + 1),
          items: pg.items.filter((it) => it && typeof it === 'object'),
          view: validCam(pg.view),
        });
      }
      if (!list.length) return null;
      return { sheets: list, cur: list[0].id, rev: 1, bg: normalizeBackground(saved.bg) };
    }
    return null;
  }
  function readBackup() {
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey('livenote')));
      const board = migrateLegacy(raw);
      if (!board) return null;
      // Backups written before acknowledgements existed count as already synced.
      board.ackRev = Number.isFinite(raw.ackRev) ? raw.ackRev : board.rev;
      board.code = raw.code ? cleanCode(raw.code) : null;
      return board;
    } catch (e) {
      return null;
    }
  }
  let saveTimer = 0;
  let backupWarned = false;
  function writeBackup() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (isViewer) return;
    syncActiveSheetView();
    try {
      localStorage.setItem(storageKey('livenote'), JSON.stringify({ sheets, cur, rev, ackRev, bg: boardBg, code: codeState }));
    } catch (e) {
      if (backupWarned) return;
      backupWarned = true;
      toast('Browser backup is full — changes made while offline may not survive a reload', true, 5200);
    }
  }
  function persistLocal() {
    if (isViewer) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(writeBackup, 350);
  }

  /* ---------- camera: cam.x / cam.y is the world point at the centre of the screen ---------- */
  function validCam(v) {
    if (!v || typeof v !== 'object') return null;
    const x = Number(v.x);
    const y = Number(v.y);
    const s = Number(v.s);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(s)) return null;
    const out = { x, y, s: clamp(s, 0.08, 8) };
    const rw = Number(v.rw);
    const rh = Number(v.rh);
    const vx = Number(v.vx);
    const vy = Number(v.vy);
    if (Number.isFinite(rw) && Number.isFinite(rh) && rw > 0 && rh > 0) {
      out.rw = rw;
      out.rh = rh;
      if (Number.isFinite(vx) && Number.isFinite(vy)) {
        out.vx = vx;
        out.vy = vy;
      }
    }
    return out;
  }
  const rawCam = (v) => ({ x: v.x, y: v.y, s: clamp(v.s, 0.08, 8) });
  // On larger displays, gently scale up so the teacher's canvas fills more of the
  // screen, while keeping the teacher's whole visible area in view.
  function viewerCamFor(v) {
    if (!(v.rw > 0 && v.rh > 0 && Number.isFinite(v.vx) && Number.isFinite(v.vy))) {
      return { x: v.x, y: v.y, s: clamp(v.s, 0.08, 8) };
    }
    const area = visibleRect();
    const W = W_();
    const H = H_();
    const k = clamp(Math.min(area.cw / v.rw, area.ch / v.rh), 1, 2.2);
    const s = clamp(v.s * k, 0.08, 8);
    return { x: v.vx - (area.cx - W / 2) / s, y: v.vy - (area.cy - H / 2) / s, s };
  }
  function viewPayload() {
    const area = visibleRect();
    const W = W_();
    const H = H_();
    return {
      x: cam.x,
      y: cam.y,
      s: cam.s,
      vx: cam.x + (area.cx - W / 2) / cam.s,
      vy: cam.y + (area.cy - H / 2) / cam.s,
      rw: Math.round(area.cw),
      rh: Math.round(area.ch),
    };
  }
  const toWorld = (px, py) => ({ x: cam.x + (px - W_() / 2) / cam.s, y: cam.y + (py - H_() / 2) / cam.s });
  const toScreen = (wx, wy) => ({ x: W_() / 2 + (wx - cam.x) * cam.s, y: H_() / 2 + (wy - cam.y) * cam.s });
  const local = (e) => {
    const r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  let viewTimer = 0;
  let lastViewAt = 0;
  let cameraMoved = false;
  function queueView(immediate) {
    if (isViewer) return;
    if (immediate) {
      if (viewTimer) {
        clearTimeout(viewTimer);
        viewTimer = 0;
      }
      lastViewAt = performance.now();
      cameraMoved = false;
      send({ t: 'view', view: viewPayload() });
      return;
    }
    cameraMoved = true;
    if (viewTimer) return;
    const wait = Math.max(0, 85 - (performance.now() - lastViewAt));
    viewTimer = setTimeout(() => {
      viewTimer = 0;
      lastViewAt = performance.now();
      cameraMoved = false;
      send({ t: 'view', view: viewPayload() });
    }, wait);
  }

  function setFollowing(v) {
    following = v;
    updateFollowUI();
  }
  function updateFollowUI() {
    publish();
  }
  function followTeacher() {
    following = true;
    if (teacherCam) {
      cam = viewerCamFor(teacherCam);
      render();
      if (textItem) placeEditor();
    }
    updateFollowUI();
  }
  function setCamera(next, opts = {}) {
    const isLocal = opts.local !== false;
    cam = { x: next.x, y: next.y, s: clamp(next.s, 0.08, 8) };
    if (isLocal) {
      if (isViewer) {
        if (following) setFollowing(false);
        else updateFollowUI();
      } else {
        syncActiveSheetView();
        queueView(false);
        persistLocal();
      }
    }
    render();
    if (textItem) placeEditor();
  }

  /* ---------- bounds & fit ---------- */
  const measureCtx = document.createElement('canvas').getContext('2d');
  function fontOf(i) {
    const sans = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",system-ui,sans-serif';
    const display = '"Avenir Next","SF Pro Display",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif';
    const mono = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
    const family = i.family === 'mono' || i.mono ? mono : i.family === 'display' ? display : sans;
    const weight = i.weight ? String(i.weight) + ' ' : '';
    return weight + i.size + 'px ' + family;
  }
  function boundsOfItem(i) {
    if (!i || typeof i !== 'object') return null;
    if (i.type === 'eraser' || i.type === 'supereraser') return null; // erased marks don't grow the board
    if (Array.isArray(i.pts) && i.pts.length >= 2) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let k = 0; k < i.pts.length; k += 2) {
        const x = i.pts[k];
        const y = i.pts[k + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const pad = i.type === 'redlaser' ? Math.max(4, (i.width || 3) * 2.6 + 2) : (i.width || 1) / 2 + 2;
      return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
    }
    if (i.type === 'image' && [i.x, i.y, i.w, i.h].every(Number.isFinite) && i.w > 0 && i.h > 0) {
      return { minX: i.x, minY: i.y, maxX: i.x + i.w, maxY: i.y + i.h };
    }
    if (i.type === 'text') {
      const size = i.size || 24;
      measureCtx.font = fontOf(i);
      const lines = String(i.text || '').split('\n');
      let w = size * 0.6;
      for (const t of lines) w = Math.max(w, measureCtx.measureText(t.replace(/\t/g, '    ')).width);
      return { minX: i.x, minY: i.y, maxX: i.x + w + size * 0.15, maxY: i.y + lines.length * size * 1.3 + size * 0.2 };
    }
    if (typeof i.x1 === 'number' && typeof i.x2 === 'number' && typeof i.y1 === 'number' && typeof i.y2 === 'number') {
      const pad = (i.width || 1) / 2 + 3 + (i.type === 'arrow' ? 12 + (i.width || 1) * 2 : 0);
      return {
        minX: Math.min(i.x1, i.x2) - pad,
        minY: Math.min(i.y1, i.y2) - pad,
        maxX: Math.max(i.x1, i.x2) + pad,
        maxY: Math.max(i.y1, i.y2) + pad,
      };
    }
    return null;
  }
  function bounds() {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let any = false;
    for (const it of items) {
      const b = boundsOfItem(it);
      if (!b) continue;
      any = true;
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    return any ? { minX, minY, maxX, maxY } : null;
  }
  function visibleRect() {
    const W = W_();
    const H = H_();
    let top = 12;
    let bottom = H - 12;
    const tb = $('topbar');
    if (tb && getComputedStyle(tb).display !== 'none') {
      const r = tb.getBoundingClientRect();
      if (r.height) top = Math.max(top, r.bottom + 8);
    }
    if (!document.body.classList.contains('viewer')) {
      const d = $('dock');
      if (d) {
        const dr = d.getBoundingClientRect();
        if (dr.height) bottom = Math.min(bottom, dr.top - 8);
      }
    }
    const cy = (top + bottom) / 2;
    return { left: 12, right: W - 12, top, bottom, cx: W / 2, cy, cw: W - 24, ch: Math.max(60, bottom - top) };
  }
  function fitToContent(opts = {}) {
    const localCam = opts.local !== false;
    const W = W_();
    const H = H_();
    const area = visibleRect();
    const b = bounds();
    let next;
    if (!b) {
      next = { x: 0, y: 0, s: 1 };
    } else {
      const bw = Math.max(b.maxX - b.minX, 40);
      const bh = Math.max(b.maxY - b.minY, 40);
      const pad = 18;
      const s = clamp(Math.min((area.cw - pad * 2) / bw, (area.ch - pad * 2) / bh), 0.08, 1.8);
      const cxWorld = (b.minX + b.maxX) / 2;
      const cyWorld = (b.minY + b.maxY) / 2;
      next = { x: cxWorld - (area.cx - W / 2) / s, y: cyWorld - (area.cy - H / 2) / s, s };
    }
    cam = next;
    if (localCam) {
      if (isViewer) {
        if (following) setFollowing(false);
        else updateFollowUI();
      } else {
        syncActiveSheetView();
        queueView(false);
        persistLocal();
        if (opts.immediate) queueView(true);
      }
    }
    render();
    if (textItem) placeEditor();
  }
  function focusBounds(b, opts = {}) {
    if (!b) return;
    const W = W_();
    const H = H_();
    const area = visibleRect();
    const pad = opts.pad ?? 26;
    const maxScale = opts.maxScale ?? 1.35;
    const bw = Math.max(b.maxX - b.minX, 40);
    const bh = Math.max(b.maxY - b.minY, 40);
    const s = clamp(Math.min((area.cw - pad * 2) / bw, (area.ch - pad * 2) / bh), 0.08, maxScale);
    const cxWorld = (b.minX + b.maxX) / 2;
    const cyWorld = (b.minY + b.maxY) / 2;
    cam = { x: cxWorld - (area.cx - W / 2) / s, y: cyWorld - (area.cy - H / 2) / s, s };
    if (isViewer) {
      if (following) setFollowing(false);
      else updateFollowUI();
    } else {
      syncActiveSheetView();
      queueView(true);
      persistLocal();
    }
    render();
    if (textItem) placeEditor();
  }
  function zoomBy(f) {
    setCamera({ x: cam.x, y: cam.y, s: cam.s * f }, { local: true });
    if (!isViewer) queueView(true);
  }

  /* ---------- rendering ---------- */
  const imageCache = new Map();
  function imageFor(i) {
    if (!i || !i.src) return null;
    const k = i.id || i.src;
    let img = imageCache.get(k);
    if (!img || img._src !== i.src) {
      img = new Image();
      img.decoding = 'async';
      img._src = i.src;
      img.onload = () => render();
      img.onerror = () => {};
      img.src = i.src;
      imageCache.set(k, img);
    }
    return img.complete && img.naturalWidth ? img : null;
  }

  let queued = false;
  let dpr = 1;
  let bgKey = '';
  function render() {
    if (destroyed) return;
    if (!queued) {
      queued = true;
      requestAnimationFrame(paint);
    }
  }
  function syncCanvas() {
    const W = W_();
    const H = H_();
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const pw = Math.max(1, Math.round(W * dpr));
    const ph = Math.max(1, Math.round(H * dpr));
    if (bg.width !== pw || bg.height !== ph) {
      bg.width = pw;
      bg.height = ph;
      ink.width = pw;
      ink.height = ph;
    }
  }
  function drawGrid(g, W, H, s) {
    let step = 32;
    while (step * s < 20) step *= 2;
    while (step * s > 76) step /= 2;
    const tl = toWorld(0, 0);
    const br = toWorld(W, H);
    const startX = Math.floor(tl.x / step) * step;
    const startY = Math.floor(tl.y / step) * step;
    g.fillStyle = backgroundSpec(boardBg).dot;
    for (let x = startX; x <= br.x; x += step) {
      const px = W / 2 + (x - cam.x) * s;
      for (let y = startY; y <= br.y; y += step) {
        const py = H / 2 + (y - cam.y) * s;
        g.beginPath();
        g.arc(px, py, 1.15, 0, TAU);
        g.fill();
      }
    }
  }
  function paint() {
    if (!attached || !bg || !ink) return;
    queued = false;
    updateLaserClearUI();
    syncCanvas();
    const W = W_();
    const H = H_();
    const d = dpr;
    const s = cam.s;
    const key = W + ',' + H + ',' + d + ',' + cam.x + ',' + cam.y + ',' + s + ',' + boardBg;
    if (key !== bgKey) {
      bgKey = key;
      bx.setTransform(d, 0, 0, d, 0, 0);
      bx.fillStyle = backgroundSpec(boardBg).fill;
      bx.fillRect(0, 0, W, H);
      drawGrid(bx, W, H, s);
    }
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.clearRect(0, 0, ink.width, ink.height);
    cx.setTransform(d * s, 0, 0, d * s, d * (W / 2 - cam.x * s), d * (H / 2 - cam.y * s));
    for (const it of items) drawItem(cx, it);
    if (draft) drawItem(cx, draft);
    cx.setTransform(d, 0, 0, d, 0, 0);
    drawLasers(cx, performance.now());
    drawSelection(cx);
    if (erasing) {
      const c = toScreen(erasing.last.x, erasing.last.y);
      cx.save();
      cx.strokeStyle = backgroundSpec(boardBg).dark ? '#94a3b8' : '#64748b';
      cx.lineWidth = 1.5;
      cx.beginPath();
      cx.arc(c.x, c.y, erasing.radius * s, 0, TAU);
      cx.stroke();
      cx.restore();
    }
  }
  function roundRectPath(g, x1, y1, x2, y2, radius) {
    const x = Math.min(x1, x2);
    const y = Math.min(y1, y2);
    const w = Math.abs(x2 - x1);
    const h = Math.abs(y2 - y1);
    const r = Math.max(0, Math.min(Number(radius) || 0, w / 2, h / 2));
    g.beginPath();
    if (!r) {
      g.rect(x, y, w, h);
      return;
    }
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  function drawItem(g, i) {
    if (!i || typeof i !== 'object') return;
    g.save();
    g.lineCap = g.lineJoin = 'round';
    const fixed = i.fixed === true;
    const paint = fixed ? i.color || '#111827' : inkColorFor(i.color || '#111827', boardBg);
    g.strokeStyle = g.fillStyle = paint;
    g.lineWidth = Math.max(0.5, i.width || 1);
    if (i.opacity != null) {
      const op = Number(i.opacity);
      if (Number.isFinite(op)) g.globalAlpha *= Math.max(0, Math.min(1, op));
    }
    if (i.type === 'image') {
      const img = imageFor(i);
      if (img) g.drawImage(img, i.x, i.y, i.w, i.h);
      g.restore();
      return;
    }
    if (i.type === 'redlaser') {
      // Persistent red laser marks: always red, glowing, and kept until explicitly cleared.
      const p = Array.isArray(i.pts) ? i.pts : [];
      if (p.length < 2) {
        g.restore();
        return;
      }
      const lw = Math.max(1, i.width || 3);
      if (p.length === 2) {
        const layers = [
          ['rgba(239,68,68,.16)', lw * 2.6],
          ['rgba(239,68,68,.4)', lw * 1.25],
          ['rgba(239,68,68,.96)', lw * 0.6],
          ['rgba(254,202,202,.8)', lw * 0.24],
        ];
        for (const [fill, r] of layers) {
          g.fillStyle = fill;
          g.beginPath();
          g.arc(p[0], p[1], r, 0, TAU);
          g.fill();
        }
        g.restore();
        return;
      }
      const trace = () => {
        g.beginPath();
        g.moveTo(p[0], p[1]);
        for (let k = 2; k < p.length - 2; k += 2) {
          g.quadraticCurveTo(p[k], p[k + 1], (p[k] + p[k + 2]) / 2, (p[k + 1] + p[k + 3]) / 2);
        }
        g.lineTo(p[p.length - 2], p[p.length - 1]);
      };
      const layers = [
        ['rgba(239,68,68,.16)', lw * 5],
        ['rgba(239,68,68,.38)', lw * 2.3],
        ['rgba(239,68,68,.96)', lw],
        ['rgba(254,202,202,.72)', lw * 0.34],
      ];
      for (const [stroke, width] of layers) {
        g.strokeStyle = stroke;
        g.lineWidth = Math.max(0.5, width);
        trace();
        g.stroke();
      }
      g.restore();
      return;
    }
    if (i.type === 'marker') g.globalAlpha = 0.35;
    if (i.type === 'eraser' || i.type === 'supereraser') g.globalCompositeOperation = 'destination-out';
    if (Array.isArray(i.pts) && i.pts.length >= 2) {
      const p = i.pts;
      if (p.length === 2) {
        g.beginPath();
        g.arc(p[0], p[1], Math.max(0.35, g.lineWidth / 2), 0, TAU);
        g.fill();
      } else {
        g.beginPath();
        g.moveTo(p[0], p[1]);
        for (let k = 2; k < p.length - 2; k += 2) {
          g.quadraticCurveTo(p[k], p[k + 1], (p[k] + p[k + 2]) / 2, (p[k + 1] + p[k + 3]) / 2);
        }
        g.lineTo(p[p.length - 2], p[p.length - 1]);
        g.stroke();
      }
    } else if (i.type === 'text') {
      g.font = fontOf(i);
      g.textBaseline = 'top';
      String(i.text || '')
        .split('\n')
        .forEach((t, n) => g.fillText(t.replace(/\t/g, '    '), i.x, i.y + n * i.size * 1.3 + i.size * 0.15));
    } else {
      const x1 = i.x1;
      const y1 = i.y1;
      const x2 = i.x2;
      const y2 = i.y2;
      const area = i.type === 'rect' || i.type === 'ellipse';
      const shape = () => {
        if (i.type === 'rect') roundRectPath(g, x1, y1, x2, y2, i.radius);
        else {
          g.beginPath();
          g.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, TAU);
        }
      };
      if (area && i.fill) {
        g.save();
        if (i.shadow) {
          g.shadowColor = i.shadowColor || 'rgba(15,23,42,.16)';
          g.shadowBlur = Number(i.shadowBlur) || 16;
          g.shadowOffsetX = Number(i.shadowOffsetX) || 0;
          g.shadowOffsetY = Number(i.shadowOffsetY) || 6;
        }
        if (Array.isArray(i.fill) && i.fill.length >= 2) {
          const gx1 = Math.min(x1, x2);
          const gy1 = Math.min(y1, y2);
          const gx2 = Math.max(x1, x2);
          const gy2 = Math.max(y1, y2);
          const grad = g.createLinearGradient(gx1, gy1, gx2, gy2);
          grad.addColorStop(0, i.fill[0]);
          grad.addColorStop(1, i.fill[1]);
          g.fillStyle = grad;
        } else {
          g.fillStyle = i.fill;
        }
        shape();
        g.fill();
        g.restore();
      }
      g.strokeStyle = paint;
      g.lineWidth = Math.max(0.5, i.width || 1);
      if (Array.isArray(i.dash) && i.dash.length) g.setLineDash(i.dash);
      if (area) {
        shape();
        g.stroke();
      } else {
        g.beginPath();
        g.moveTo(x1, y1);
        g.lineTo(x2, y2);
        g.stroke();
        if (i.type === 'arrow') {
          g.setLineDash([]);
          const a = Math.atan2(y2 - y1, x2 - x1);
          if (i.head === 'triangle') {
            const h = Math.max(6, Number(i.headSize) || 10 + g.lineWidth * 2);
            g.beginPath();
            g.moveTo(x2, y2);
            g.lineTo(x2 - h * Math.cos(a - 0.42), y2 - h * Math.sin(a - 0.42));
            g.lineTo(x2 - h * Math.cos(a + 0.42), y2 - h * Math.sin(a + 0.42));
            g.closePath();
            g.fillStyle = paint;
            g.fill();
          } else {
            const h = 12 + g.lineWidth * 2;
            for (const d of [-0.5, 0.5]) {
              g.moveTo(x2, y2);
              g.lineTo(x2 - h * Math.cos(a + d), y2 - h * Math.sin(a + d));
            }
            g.stroke();
          }
        }
      }
    }
    g.restore();
  }

  /* ---------- toast & dialogs ---------- */
  function toast(msg, warn, ms) {
    toastState = { msg, warn: !!warn, show: true };
    publish();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = 0;
      toastState = { ...toastState, show: false };
      publish();
    }, ms || 2800);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    toastTimer = 0;
    if (!toastState.show) return;
    toastState = { ...toastState, show: false };
    publish();
  }
  function closeDialog() {
    if (dialog) publish({ dialog: null });
  }
  function setDialogError(msg) {
    if (dialog) publish({ dialog: { ...dialog, error: msg } });
  }
  function clearDialogError() {
    if (dialog && dialog.error) publish({ dialog: { ...dialog, error: '' } });
  }

  /* ---------- history & local edits (teacher) ---------- */
  function updateHistoryButtons() {
    publish();
  }
  function pushHistory() {
    history.undo.push(items.slice());
    if (history.undo.length > 100) history.undo.shift();
    history.redo = [];
    updateHistoryButtons();
  }
  function bumpRev() {
    rev = Math.max(0, Number(rev) || 0) + 1;
  }
  function commit(item) {
    pushHistory();
    items.push(item);
    draft = null;
    bumpRev();
    send({ t: 'add', item, rev });
    persistLocal();
    render();
  }
  function changeItems(fn) {
    pushHistory();
    fn(items);
    draft = null;
    bumpRev();
    send({ t: 'items', items, rev });
    persistLocal();
    render();
  }
  function stepHistory(from, to) {
    finishErase();
    finishText();
    if (transform) finishImageTransform();
    if (drawing) {
      drawing = null;
      draft = null;
      send({ t: 'draft', item: null });
    }
    if (!history[from].length) return;
    history[to].push(items.slice());
    setItems(history[from].pop());
    draft = null;
    bumpRev();
    send({ t: 'items', items, rev });
    persistLocal();
    render();
    updateSelectionBars();
    updateHistoryButtons();
  }
  function undo() {
    stepHistory('undo', 'redo');
  }
  function redo() {
    stepHistory('redo', 'undo');
  }

  /* ---------- text tool ---------- */
  let textItem = null;
  let textEdit = null;
  function showTextEditor() {
    editor.style.display = 'block';
    editor.style.color = 'transparent';
    editor.style.caretColor = textItem.fixed ? textItem.color : inkColorFor(textItem.color, boardBg);
    placeEditor();
    setTimeout(() => {
      try {
        editor.focus({ preventScroll: true });
      } catch (e) {
        editor.focus();
      }
      if (!textEdit || textEdit.isNew) return;
      try {
        const n = editor.value.length;
        editor.setSelectionRange(n, n);
      } catch (e) {
        // Ignore selection errors.
      }
    }, 0);
  }
  function startText(x, y) {
    finishText();
    textItem = { id: uid(), type: 'text', x, y, color, size: 14 + strokeSize * 3, mono, text: '' };
    textEdit = { id: textItem.id, isNew: true, changed: false, original: null, reselect: false };
    editor.value = '';
    showTextEditor();
  }
  function editTextItem(hit, reselect) {
    if (!hit || hit.type !== 'text' || isViewer) return;
    finishText();
    const idx = items.findIndex((it) => it && it.id === hit.id);
    if (idx < 0) return;
    const curItem = items[idx];
    if (reselect) {
      selectedId = null;
      selectedTextId = null;
      updateSelectionBars();
    }
    textEdit = { id: curItem.id, isNew: false, changed: false, original: { ...curItem }, reselect: !!reselect };
    textItem = { ...curItem };
    draft = null;
    editor.value = textItem.text || '';
    showTextEditor();
    render();
  }
  function placeEditor() {
    if (!textItem) return;
    const i = textItem;
    const sp = toScreen(i.x, i.y);
    const lines = i.text.split('\n');
    cx.save();
    cx.font = fontOf(i);
    const w = Math.max(i.size * 6, ...lines.map((t) => cx.measureText(t.replace(/\t/g, '    ')).width + i.size));
    cx.restore();
    Object.assign(editor.style, {
      left: sp.x + 'px',
      top: sp.y + 'px',
      font: fontOf(i),
      lineHeight: '1.3',
      caretColor: i.fixed ? i.color : inkColorFor(i.color, boardBg),
      width: w + 'px',
      height: lines.length * i.size * 1.3 + 4 + 'px',
      transform: 'scale(' + cam.s + ')',
      tabSize: '4',
    });
  }
  function finishText() {
    if (!textItem) return;
    const i = textItem;
    const te = textEdit;
    textItem = null;
    textEdit = null;
    editor.style.display = 'none';
    editor.blur();
    if (te && !te.isNew) {
      const idx = items.findIndex((it) => it && it.id === te.id);
      if (!i.text.trim()) {
        if (idx >= 0) {
          if (!te.changed) {
            pushHistory();
            te.changed = true;
          }
          items.splice(idx, 1);
          draft = null;
          bumpRev();
          send({ t: 'remove', id: te.id, rev });
          persistLocal();
          updateSheetUI();
          render();
        }
        if (selectedTextId === te.id) selectedTextId = null;
      } else {
        if (te.reselect && idx >= 0) selectedTextId = te.id;
        if (te.changed) {
          persistLocal();
          updateSheetUI();
        }
        render();
      }
      updateSelectionBars();
      return;
    }
    if (i.text.trim()) {
      draft = null;
      commit(i);
    } else {
      draft = null;
      send({ t: 'draft', item: null });
      render();
    }
  }

  /* ---------- transient laser pointer (never saved to the board) ---------- */
  const lasers = new Map();
  let laserStroke = null;
  let laserRaf = 0;

  function pruneLasers(now) {
    let any = false;
    for (const [id, L] of lasers) {
      if (L.endedAt != null) {
        if (now - L.endedAt >= 900) {
          lasers.delete(id);
          continue;
        }
        any = true;
      } else {
        if (now - (L.lastAt || now) > 4000) L.endedAt = now;
        any = true;
      }
    }
    return any;
  }
  function laserTick() {
    laserRaf = 0;
    if (destroyed) return;
    const any = pruneLasers(performance.now());
    render();
    if (any) laserRaf = requestAnimationFrame(laserTick);
  }
  function scheduleLaserFade() {
    if (!laserRaf) laserRaf = requestAnimationFrame(laserTick);
  }
  function endLaser() {
    if (!laserStroke) return;
    const st = laserStroke;
    laserStroke = null;
    const L = lasers.get(st.id);
    if (!L) return;
    L.endedAt = performance.now();
    const last = L.pts[L.pts.length - 1];
    if (last) send({ t: 'laser', id: st.id, x: last.x, y: last.y, end: true });
    scheduleLaserFade();
    render();
  }
  function clearLasers() {
    endLaser();
    lasers.clear();
    render();
  }
  function drawLasers(g, now) {
    if (!lasers.size) return;
    for (const L of lasers.values()) {
      const pts = L.pts;
      if (!pts.length) continue;
      let fade = 1;
      if (L.endedAt != null) {
        fade = clamp(1 - (now - L.endedAt) / 900, 0, 1);
        if (fade <= 0) continue;
      }
      const sp = pts.map((p) => toScreen(p.x, p.y));
      g.save();
      g.globalAlpha = fade;
      g.lineCap = g.lineJoin = 'round';
      if (sp.length > 1) {
        const trace = () => {
          g.beginPath();
          g.moveTo(sp[0].x, sp[0].y);
          for (let k = 1; k < sp.length; k++) g.lineTo(sp[k].x, sp[k].y);
          g.stroke();
        };
        g.strokeStyle = 'rgba(248,113,113,.22)';
        g.lineWidth = 16;
        trace();
        g.strokeStyle = 'rgba(239,68,68,.65)';
        g.lineWidth = 4.5;
        trace();
      }
      const last = sp[sp.length - 1];
      const r = 24 * (1 + 0.1 * Math.sin(now / 150));
      const grad = g.createRadialGradient(last.x, last.y, 0, last.x, last.y, r);
      grad.addColorStop(0, 'rgba(255,255,255,.95)');
      grad.addColorStop(0.18, 'rgba(254,202,202,.92)');
      grad.addColorStop(0.42, 'rgba(239,68,68,.75)');
      grad.addColorStop(1, 'rgba(239,68,68,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(last.x, last.y, r, 0, TAU);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,.95)';
      g.beginPath();
      g.arc(last.x, last.y, 3.5, 0, TAU);
      g.fill();
      g.restore();
    }
  }

  /* ---------- selection: move/resize images, move/edit/duplicate/delete text ---------- */
  let selectedId = null;
  let selectedTextId = null;
  let selectedGroupId = null;
  let selectedIds = new Set();
  let marquee = null;
  let transform = null;
  let imagePickerMode = null;

  function selectedItem() {
    if (!selectedId) return null;
    const it = items.find((x) => x && x.id === selectedId);
    return it && it.type === 'image' ? it : null;
  }
  function selectedText() {
    if (!selectedTextId) return null;
    const it = items.find((x) => x && x.id === selectedTextId);
    return it && it.type === 'text' ? it : null;
  }
  function groupItems(gid) {
    if (!gid) return [];
    return items.filter((it) => it && it.gid === gid);
  }
  function groupBounds(gid) {
    const list = groupItems(gid);
    if (!list.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let any = false;
    for (const it of list) {
      let b = null;
      if (typeof it.x1 === 'number' && typeof it.x2 === 'number' && typeof it.y1 === 'number' && typeof it.y2 === 'number') {
        b = {
          minX: Math.min(it.x1, it.x2),
          minY: Math.min(it.y1, it.y2),
          maxX: Math.max(it.x1, it.x2),
          maxY: Math.max(it.y1, it.y2),
        };
      } else if (it.type === 'text') {
        b = textBox(it);
      }
      if (!b) continue;
      any = true;
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    return any ? { minX, minY, maxX, maxY } : null;
  }
  function groupSpec(gid) {
    const list = groupItems(gid);
    for (const it of list) {
      if (it && it.panelSpec && typeof it.panelSpec === 'object') return it.panelSpec;
    }
    return null;
  }
  function hitInItem(w, it) {
    if (!it) return false;
    if (typeof it.x1 === 'number' && typeof it.x2 === 'number' && typeof it.y1 === 'number' && typeof it.y2 === 'number') {
      const pad = 6 / cam.s;
      if (it.type === 'line' || it.type === 'arrow') {
        const dx = it.x2 - it.x1;
        const dy = it.y2 - it.y1;
        const len2 = dx * dx + dy * dy || 1;
        let t = ((w.x - it.x1) * dx + (w.y - it.y1) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        return Math.hypot(w.x - (it.x1 + t * dx), w.y - (it.y1 + t * dy)) <= 9 / cam.s;
      }
      return (
        w.x >= Math.min(it.x1, it.x2) - pad &&
        w.x <= Math.max(it.x1, it.x2) + pad &&
        w.y >= Math.min(it.y1, it.y2) - pad &&
        w.y <= Math.max(it.y1, it.y2) + pad
      );
    }
    if (it.type === 'text') {
      const b = textBox(it);
      const pad = 6 / cam.s;
      return w.x >= b.x - pad && w.x <= b.x + b.w + pad && w.y >= b.y - pad && w.y <= b.y + b.h + pad;
    }
    return false;
  }
  function groupAt(w) {
    for (let k = items.length - 1; k >= 0; k--) {
      const it = items[k];
      if (!it || !it.gid) continue;
      if (hitInItem(w, it)) return it.gid;
    }
    return null;
  }
  function selectableItem(it) {
    return !!(it && typeof it === 'object' && it.id && it.type !== 'eraser' && it.type !== 'supereraser');
  }
  function selectionRawBounds(it) {
    if (!it || typeof it !== 'object') return null;
    if (Array.isArray(it.pts) && it.pts.length >= 2) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let k = 0; k < it.pts.length; k += 2) {
        const x = it.pts[k];
        const y = it.pts[k + 1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
      const pad = Math.max(1, (it.width || 1) / 2);
      return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
    }
    if (it.type === 'image' && [it.x, it.y, it.w, it.h].every(Number.isFinite) && it.w > 0 && it.h > 0) {
      return { minX: it.x, minY: it.y, maxX: it.x + it.w, maxY: it.y + it.h };
    }
    if (it.type === 'text') {
      const b = textBox(it);
      return { minX: b.x, minY: b.y, maxX: b.x + b.w, maxY: b.y + b.h };
    }
    if (typeof it.x1 === 'number' && typeof it.x2 === 'number' && typeof it.y1 === 'number' && typeof it.y2 === 'number') {
      const pad = Math.max(1, (it.width || 1) / 2);
      return {
        minX: Math.min(it.x1, it.x2) - pad,
        minY: Math.min(it.y1, it.y2) - pad,
        maxX: Math.max(it.x1, it.x2) + pad,
        maxY: Math.max(it.y1, it.y2) + pad,
      };
    }
    return null;
  }
  function selectionBounds() {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let any = false;
    if (!selectedIds.size) return null;
    for (const it of items) {
      if (!it || !selectedIds.has(it.id)) continue;
      const b = selectionRawBounds(it);
      if (!b) continue;
      any = true;
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    return any ? { minX, minY, maxX, maxY } : null;
  }
  function selectionCount() {
    const groups = new Set();
    let n = 0;
    for (const it of items) {
      if (!it || !selectedIds.has(it.id)) continue;
      if (it.gid) {
        if (!groups.has(it.gid)) {
          groups.add(it.gid);
          n++;
        }
      } else {
        n++;
      }
    }
    return n;
  }
  function selectedSingleGroupId() {
    if (!selectedIds.size) return null;
    const groups = new Set();
    for (const it of items) {
      if (!it || !selectedIds.has(it.id)) continue;
      if (!it.gid) return null;
      groups.add(it.gid);
    }
    if (groups.size !== 1) return null;
    const gid = [...groups][0];
    const all = groupItems(gid);
    if (!all.length) return null;
    for (const it of all) if (!selectedIds.has(it.id)) return null;
    return gid;
  }
  function addSelectableGroup(out, it) {
    if (!it) return;
    if (it.gid) {
      for (const x of items) if (x && x.gid === it.gid && x.id) out.add(x.id);
    } else if (it.id) {
      out.add(it.id);
    }
  }
  function pointSegmentDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((px - x1) * dx + (py - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }
  function selectableHit(w, it) {
    const pad = 8 / cam.s;
    if (Array.isArray(it.pts) && it.pts.length >= 2) {
      const p = it.pts;
      const r = Math.max(pad, (it.width || 1) / 2 + 6 / cam.s);
      if (p.length === 2) return Math.hypot(w.x - p[0], w.y - p[1]) <= r;
      for (let k = 0; k < p.length - 2; k += 2) {
        if (pointSegmentDist(w.x, w.y, p[k], p[k + 1], p[k + 2], p[k + 3]) <= r) return true;
      }
      return false;
    }
    if (
      (it.type === 'line' || it.type === 'arrow') &&
      typeof it.x1 === 'number' &&
      typeof it.x2 === 'number' &&
      typeof it.y1 === 'number' &&
      typeof it.y2 === 'number'
    ) {
      return pointSegmentDist(w.x, w.y, it.x1, it.y1, it.x2, it.y2) <= Math.max(10 / cam.s, (it.width || 1) / 2 + 6 / cam.s);
    }
    const b = selectionRawBounds(it);
    if (!b) return false;
    return w.x >= b.minX - pad && w.x <= b.maxX + pad && w.y >= b.minY - pad && w.y <= b.maxY + pad;
  }
  function selectHitAt(w) {
    for (let k = items.length - 1; k >= 0; k--) {
      const it = items[k];
      if (!selectableItem(it)) continue;
      if (selectableHit(w, it)) return it;
    }
    return null;
  }
  function screenPointInBounds(p, gb, pad) {
    const a = toScreen(gb.minX, gb.minY);
    const b = toScreen(gb.maxX, gb.maxY);
    const m = pad || 0;
    const l = Math.min(a.x, b.x) - m;
    const r = Math.max(a.x, b.x) + m;
    const t = Math.min(a.y, b.y) - m;
    const bt = Math.max(a.y, b.y) + m;
    return p.x >= l && p.x <= r && p.y >= t && p.y <= bt;
  }
  function updateSelectionBars() {
    const img = selectedItem();
    const txt = selectedText();
    if (!img && !transform) selectedId = null;
    if (!txt) selectedTextId = null;
    if (selectedGroupId && !groupBounds(selectedGroupId)) selectedGroupId = null;
    if (selectedIds.size) {
      const live = new Set();
      for (const it of items) if (it && it.id) live.add(it.id);
      for (const id of [...selectedIds]) if (!live.has(id)) selectedIds.delete(id);
    }
    publish();
  }
  function clearSelection() {
    const hadMarquee = !!marquee;
    if (marquee) {
      marquee = null;
      document.body.classList.remove('selecting');
    }
    if (!selectedId && !selectedTextId && !selectedGroupId && !selectedIds.size && !transform) {
      if (hadMarquee) render();
      updateSelectionBars();
      return;
    }
    if (transform) finishImageTransform();
    selectedId = null;
    selectedTextId = null;
    selectedGroupId = null;
    selectedIds.clear();
    updateSelectionBars();
    render();
  }
  function textBox(it) {
    const size = it.size || 24;
    measureCtx.font = fontOf(it);
    const lines = String(it.text || '').split('\n');
    let w = size * 0.6;
    for (const t of lines) w = Math.max(w, measureCtx.measureText(t.replace(/\t/g, '    ')).width);
    return { x: it.x, y: it.y, w: w + size * 0.15, h: lines.length * size * 1.3 + size * 0.2 };
  }
  function selectionHandles(it) {
    const a = toScreen(it.x, it.y);
    const b = toScreen(it.x + it.w, it.y + it.h);
    const l = Math.min(a.x, b.x);
    const r = Math.max(a.x, b.x);
    const t = Math.min(a.y, b.y);
    const bt = Math.max(a.y, b.y);
    return [
      { key: 'nw', x: l - 4, y: t - 4, anchor: { x: it.x + it.w, y: it.y + it.h }, corner: { x: it.x, y: it.y } },
      { key: 'ne', x: r + 4, y: t - 4, anchor: { x: it.x, y: it.y + it.h }, corner: { x: it.x + it.w, y: it.y } },
      { key: 'sw', x: l - 4, y: bt + 4, anchor: { x: it.x + it.w, y: it.y }, corner: { x: it.x, y: it.y + it.h } },
      { key: 'se', x: r + 4, y: bt + 4, anchor: { x: it.x, y: it.y }, corner: { x: it.x + it.w, y: it.y + it.h } },
    ];
  }
  function hitImageHandle(p, it) {
    let best = null;
    let bestD = 22;
    for (const h of selectionHandles(it)) {
      const d = Math.hypot(p.x - h.x, p.y - h.y);
      if (d <= bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }
  function itemAt(w) {
    const pad = 10 / cam.s;
    for (let k = items.length - 1; k >= 0; k--) {
      const it = items[k];
      if (!it) continue;
      if (it.type === 'image') {
        if (w.x >= it.x && w.x <= it.x + it.w && w.y >= it.y && w.y <= it.y + it.h) return it;
      } else if (it.type === 'text') {
        const b = textBox(it);
        if (w.x >= b.x - pad && w.x <= b.x + b.w + pad && w.y >= b.y - pad && w.y <= b.y + b.h + pad) return it;
      }
    }
    return null;
  }
  function groupHandles(gb) {
    const a = toScreen(gb.minX, gb.minY);
    const b = toScreen(gb.maxX, gb.maxY);
    const l = Math.min(a.x, b.x);
    const r = Math.max(a.x, b.x);
    const t = Math.min(a.y, b.y);
    const bt = Math.max(a.y, b.y);
    return [
      { key: 'nw', x: l - 4, y: t - 4, anchor: { x: gb.maxX, y: gb.maxY } },
      { key: 'ne', x: r + 4, y: t - 4, anchor: { x: gb.minX, y: gb.maxY } },
      { key: 'sw', x: l - 4, y: bt + 4, anchor: { x: gb.maxX, y: gb.minY } },
      { key: 'se', x: r + 4, y: bt + 4, anchor: { x: gb.minX, y: gb.minY } },
    ];
  }
  function groupPlusPoint(gb) {
    const b = toScreen(gb.maxX, gb.minY);
    return { x: b.x + 20, y: b.y - 20 };
  }
  function hitGroupHandle(p, gb) {
    let best = null;
    let bestD = 22;
    for (const h of groupHandles(gb)) {
      const d = Math.hypot(p.x - h.x, p.y - h.y);
      if (d <= bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }
  function drawSelection(g) {
    if (isViewer) return;
    const selColor = inkColorFor('#2563eb', boardBg);
    if (selectedGroupId) {
      const gb = groupBounds(selectedGroupId);
      if (gb) {
        const a = toScreen(gb.minX, gb.minY);
        const b = toScreen(gb.maxX, gb.maxY);
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        const w = Math.abs(b.x - a.x);
        const h = Math.abs(b.y - a.y);
        g.save();
        g.strokeStyle = selColor;
        g.lineWidth = 1.5;
        g.setLineDash([6, 4]);
        g.strokeRect(x - 5, y - 5, w + 10, h + 10);
        g.setLineDash([]);
        for (const hd of groupHandles(gb)) {
          g.beginPath();
          g.arc(hd.x, hd.y, 7.5, 0, TAU);
          g.fillStyle = '#ffffff';
          g.fill();
          g.strokeStyle = selColor;
          g.lineWidth = 2;
          g.stroke();
          g.beginPath();
          g.arc(hd.x, hd.y, 2.2, 0, TAU);
          g.fillStyle = selColor;
          g.fill();
        }
        const pp = groupPlusPoint(gb);
        g.beginPath();
        g.arc(pp.x, pp.y, 13, 0, TAU);
        g.fillStyle = selColor;
        g.fill();
        g.strokeStyle = '#ffffff';
        g.lineWidth = 2;
        g.stroke();
        g.strokeStyle = '#ffffff';
        g.lineWidth = 2.4;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(pp.x - 5.5, pp.y);
        g.lineTo(pp.x + 5.5, pp.y);
        g.moveTo(pp.x, pp.y - 5.5);
        g.lineTo(pp.x, pp.y + 5.5);
        g.stroke();
        g.restore();
      }
    }
    const it = selectedItem();
    if (it) {
      const a = toScreen(it.x, it.y);
      const b = toScreen(it.x + it.w, it.y + it.h);
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      g.save();
      g.strokeStyle = selColor;
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.strokeRect(x - 4, y - 4, w + 8, h + 8);
      g.setLineDash([]);
      for (const hd of selectionHandles(it)) {
        g.beginPath();
        g.arc(hd.x, hd.y, 7.5, 0, TAU);
        g.fillStyle = '#ffffff';
        g.fill();
        g.strokeStyle = selColor;
        g.lineWidth = 2;
        g.stroke();
        g.beginPath();
        g.arc(hd.x, hd.y, 2.2, 0, TAU);
        g.fillStyle = selColor;
        g.fill();
      }
      g.restore();
    }
    const txt = selectedText();
    if (txt) {
      const b = textBox(txt);
      const a = toScreen(b.x, b.y);
      const c = toScreen(b.x + b.w, b.y + b.h);
      const x = Math.min(a.x, c.x);
      const y = Math.min(a.y, c.y);
      const w = Math.abs(c.x - a.x);
      const h = Math.abs(c.y - a.y);
      g.save();
      g.strokeStyle = selColor;
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.strokeRect(x - 6, y - 6, w + 12, h + 12);
      g.restore();
    }
    if (selectedIds.size) {
      const gb = selectionBounds();
      if (gb) {
        const a = toScreen(gb.minX, gb.minY);
        const b = toScreen(gb.maxX, gb.maxY);
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        const w = Math.abs(b.x - a.x);
        const h = Math.abs(b.y - a.y);
        g.save();
        g.strokeStyle = selColor;
        g.lineWidth = 1.5;
        g.setLineDash([6, 4]);
        g.strokeRect(x - 5, y - 5, w + 10, h + 10);
        g.setLineDash([]);
        for (const hd of groupHandles(gb)) {
          g.beginPath();
          g.arc(hd.x, hd.y, 7.5, 0, TAU);
          g.fillStyle = '#ffffff';
          g.fill();
          g.strokeStyle = selColor;
          g.lineWidth = 2;
          g.stroke();
          g.beginPath();
          g.arc(hd.x, hd.y, 2.2, 0, TAU);
          g.fillStyle = selColor;
          g.fill();
        }
        if (selectedSingleGroupId()) {
          const pp = groupPlusPoint(gb);
          g.beginPath();
          g.arc(pp.x, pp.y, 13, 0, TAU);
          g.fillStyle = selColor;
          g.fill();
          g.strokeStyle = '#ffffff';
          g.lineWidth = 2;
          g.stroke();
          g.lineWidth = 2.4;
          g.lineCap = 'round';
          g.beginPath();
          g.moveTo(pp.x - 5.5, pp.y);
          g.lineTo(pp.x + 5.5, pp.y);
          g.moveTo(pp.x, pp.y - 5.5);
          g.lineTo(pp.x, pp.y + 5.5);
          g.stroke();
        }
        g.restore();
      }
    }
    if (marquee) {
      const minX = Math.min(marquee.x0, marquee.x1);
      const maxX = Math.max(marquee.x0, marquee.x1);
      const minY = Math.min(marquee.y0, marquee.y1);
      const maxY = Math.max(marquee.y0, marquee.y1);
      const a = toScreen(minX, minY);
      const b = toScreen(maxX, maxY);
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      g.save();
      g.fillStyle = selColor;
      g.globalAlpha = 0.12;
      g.fillRect(x, y, w, h);
      g.globalAlpha = 1;
      g.strokeStyle = selColor;
      g.lineWidth = 1.4;
      g.setLineDash([5, 4]);
      g.strokeRect(x, y, w, h);
      g.restore();
    }
  }
  function startGroupTransform(mode, gid, hd, w, pointerId) {
    const gb = groupBounds(gid);
    if (!gb) return;
    const snap = [];
    for (const it of items) {
      if (it && it.gid === gid && it.id) snap.push({ id: it.id, raw: { ...it } });
    }
    transform = {
      mode: mode === 'resize' ? 'group-resize' : 'group-move',
      gid,
      pointerId,
      start: { ...gb },
      snap,
      handle: hd ? hd.key : '',
      anchor: hd ? { ...hd.anchor } : null,
      p0: { x: w.x, y: w.y },
      lastKey: '',
      lastSend: 0,
      changed: false,
    };
    document.body.classList.add('dragging');
  }
  function updateGroupTransform(w) {
    if (!transform) return;
    const t = transform;
    const gb = t.start;
    let scale = 1;
    let dx = 0;
    let dy = 0;
    if (t.mode === 'group-move') {
      dx = w.x - t.p0.x;
      dy = w.y - t.p0.y;
    } else {
      const anchor = t.anchor;
      const cx = t.handle.includes('e') ? gb.maxX : gb.minX;
      const cy = t.handle.includes('s') ? gb.maxY : gb.minY;
      const vx = cx - anchor.x;
      const vy = cy - anchor.y;
      const len2 = vx * vx + vy * vy || 1;
      const delta = (w.x - t.p0.x) * vx + (w.y - t.p0.y) * vy;
      const minScale = Math.min(1, Math.max(24 / Math.max(gb.maxX - gb.minX, 1), 24 / Math.max(gb.maxY - gb.minY, 1)));
      scale = clamp(1 + delta / len2, minScale, 30);
    }
    const key = scale.toFixed(4) + ':' + dx.toFixed(1) + ':' + dy.toFixed(1);
    if (key === t.lastKey) return;
    t.lastKey = key;
    const r1 = (v) => Math.round(v * 10) / 10;
    const mapX = (x) => (t.mode === 'group-move' ? x + dx : t.anchor.x + (x - t.anchor.x) * scale);
    const mapY = (y) => (t.mode === 'group-move' ? y + dy : t.anchor.y + (y - t.anchor.y) * scale);
    const nextById = new Map();
    for (const s of t.snap) {
      const raw = s.raw;
      const copy = { ...raw };
      if (typeof raw.x1 === 'number') {
        copy.x1 = r1(mapX(raw.x1));
        copy.y1 = r1(mapY(raw.y1));
        copy.x2 = r1(mapX(raw.x2));
        copy.y2 = r1(mapY(raw.y2));
        if (raw.radius) copy.radius = r1(Math.max(0, raw.radius * scale));
        if (raw.headSize) copy.headSize = r1(Math.max(2, raw.headSize * scale));
        if (raw.shadowBlur) copy.shadowBlur = r1(Math.max(0, raw.shadowBlur * scale));
        if (raw.shadowOffsetY) copy.shadowOffsetY = r1(raw.shadowOffsetY * scale);
      } else if (raw.type === 'text') {
        copy.x = r1(mapX(raw.x));
        copy.y = r1(mapY(raw.y));
        if (t.mode === 'group-resize' && raw.size) copy.size = r1(Math.max(6, raw.size * scale));
      }
      nextById.set(s.id, copy);
    }
    ensureTransformHistory();
    let any = false;
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      if (!it || !it.gid || it.gid !== t.gid) continue;
      const next = nextById.get(it.id);
      if (next) {
        items[k] = next;
        any = true;
      }
    }
    if (!any) return;
    const now = performance.now();
    if (!isHeavy(items) && now - t.lastSend > 35) {
      t.lastSend = now;
      bumpRev();
      send({ t: 'items', items, rev });
    }
    render();
  }
  function cloneTransformItem(it) {
    const copy = { ...it };
    if (Array.isArray(it.pts)) copy.pts = it.pts.slice();
    return copy;
  }
  function startSelectTransform(mode, hd, w, pointerId) {
    const gb = selectionBounds();
    if (!gb) return;
    const snap = [];
    for (const it of items) {
      if (it && selectedIds.has(it.id)) snap.push({ id: it.id, raw: cloneTransformItem(it) });
    }
    if (!snap.length) return;
    transform = {
      mode: mode === 'resize' ? 'select-resize' : 'select-move',
      pointerId,
      start: { ...gb },
      snap,
      handle: hd ? hd.key : '',
      anchor: hd ? { ...hd.anchor } : null,
      p0: { x: w.x, y: w.y },
      lastKey: '',
      lastSend: 0,
      changed: false,
    };
    document.body.classList.add('dragging');
  }
  function updateSelectTransform(w) {
    if (!transform) return;
    const t = transform;
    const gb = t.start;
    let scale = 1;
    let dx = 0;
    let dy = 0;
    if (t.mode === 'select-move') {
      dx = w.x - t.p0.x;
      dy = w.y - t.p0.y;
    } else {
      const anchor = t.anchor;
      const cx = t.handle.includes('e') ? gb.maxX : gb.minX;
      const cy = t.handle.includes('s') ? gb.maxY : gb.minY;
      const vx = cx - anchor.x;
      const vy = cy - anchor.y;
      const len2 = vx * vx + vy * vy || 1;
      const delta = (w.x - t.p0.x) * vx + (w.y - t.p0.y) * vy;
      const minScale = Math.min(1, Math.max(24 / Math.max(gb.maxX - gb.minX, 1), 24 / Math.max(gb.maxY - gb.minY, 1)));
      scale = clamp(1 + delta / len2, minScale, 30);
    }
    const key = scale.toFixed(4) + ':' + dx.toFixed(1) + ':' + dy.toFixed(1);
    if (key === t.lastKey) return;
    t.lastKey = key;
    const r1 = (v) => Math.round(v * 10) / 10;
    const mapX = (x) => (t.mode === 'select-move' ? x + dx : t.anchor.x + (x - t.anchor.x) * scale);
    const mapY = (y) => (t.mode === 'select-move' ? y + dy : t.anchor.y + (y - t.anchor.y) * scale);
    const nextById = new Map();
    for (const s of t.snap) {
      const raw = s.raw;
      const copy = { ...raw };
      if (Array.isArray(raw.pts) && raw.pts.length >= 2) {
        const pts = new Array(raw.pts.length);
        for (let k = 0; k < raw.pts.length; k += 2) {
          pts[k] = r1(mapX(raw.pts[k]));
          pts[k + 1] = r1(mapY(raw.pts[k + 1]));
        }
        copy.pts = pts;
      } else if (raw.type === 'image') {
        if (t.mode === 'select-move') {
          copy.x = r1(raw.x + dx);
          copy.y = r1(raw.y + dy);
        } else {
          const xa = mapX(raw.x);
          const ya = mapY(raw.y);
          const xb = mapX(raw.x + raw.w);
          const yb = mapY(raw.y + raw.h);
          copy.x = r1(Math.min(xa, xb));
          copy.y = r1(Math.min(ya, yb));
          copy.w = r1(Math.max(1, Math.abs(xb - xa)));
          copy.h = r1(Math.max(1, Math.abs(yb - ya)));
        }
      } else if (raw.type === 'text') {
        copy.x = r1(mapX(raw.x));
        copy.y = r1(mapY(raw.y));
        if (t.mode === 'select-resize' && raw.size) copy.size = r1(Math.max(6, raw.size * scale));
      } else if (
        typeof raw.x1 === 'number' &&
        typeof raw.x2 === 'number' &&
        typeof raw.y1 === 'number' &&
        typeof raw.y2 === 'number'
      ) {
        copy.x1 = r1(mapX(raw.x1));
        copy.y1 = r1(mapY(raw.y1));
        copy.x2 = r1(mapX(raw.x2));
        copy.y2 = r1(mapY(raw.y2));
        if (raw.radius) copy.radius = r1(Math.max(0, raw.radius * scale));
        if (raw.headSize) copy.headSize = r1(Math.max(2, raw.headSize * scale));
        if (raw.shadowBlur) copy.shadowBlur = r1(Math.max(0, raw.shadowBlur * scale));
        if (raw.shadowOffsetY) copy.shadowOffsetY = r1(raw.shadowOffsetY * scale);
      } else if (typeof raw.x === 'number' && typeof raw.y === 'number') {
        copy.x = r1(mapX(raw.x));
        copy.y = r1(mapY(raw.y));
      }
      nextById.set(s.id, copy);
    }
    ensureTransformHistory();
    let any = false;
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      if (!it || !selectedIds.has(it.id)) continue;
      const next = nextById.get(it.id);
      if (next) {
        items[k] = next;
        any = true;
      }
    }
    if (!any) return;
    const now = performance.now();
    if (!isHeavy(items) && now - t.lastSend > 35) {
      t.lastSend = now;
      bumpRev();
      send({ t: 'items', items, rev });
    }
    render();
  }
  function startSelectInteraction(p, pointerId, additive) {
    if (isViewer) return false;
    const w = toWorld(p.x, p.y);
    const gb = selectionBounds();
    if (gb && selectedIds.size) {
      const onlyGid = selectedSingleGroupId();
      if (onlyGid) {
        const pp = groupPlusPoint(gb);
        if (Math.hypot(p.x - pp.x, p.y - pp.y) <= 17) {
          addGroupRow(onlyGid);
          return true;
        }
      }
      const hd = hitGroupHandle(p, gb);
      if (hd) {
        startSelectTransform('resize', hd, w, pointerId);
        return true;
      }
      if (screenPointInBounds(p, gb, 8)) {
        startSelectTransform('move', null, w, pointerId);
        return true;
      }
    }
    const hit = selectHitAt(w);
    if (hit) {
      if (additive) {
        const ids = new Set();
        addSelectableGroup(ids, hit);
        let allOn = true;
        for (const id of ids) {
          if (!selectedIds.has(id)) {
            allOn = false;
            break;
          }
        }
        if (allOn) for (const id of ids) selectedIds.delete(id);
        else for (const id of ids) selectedIds.add(id);
        selectedId = null;
        selectedTextId = null;
        selectedGroupId = null;
        updateSelectionBars();
        render();
        return true;
      }
      if (!selectedIds.has(hit.id)) {
        const ids = new Set();
        addSelectableGroup(ids, hit);
        selectedIds = ids;
      }
      selectedId = null;
      selectedTextId = null;
      selectedGroupId = null;
      updateSelectionBars();
      startSelectTransform('move', null, w, pointerId);
      render();
      return true;
    }
    if (!additive) {
      selectedIds = new Set();
      selectedId = null;
      selectedTextId = null;
      selectedGroupId = null;
      updateSelectionBars();
    }
    marquee = {
      pointerId,
      x0: w.x,
      y0: w.y,
      x1: w.x,
      y1: w.y,
      additive: !!additive,
      startIds: additive ? [...selectedIds] : [],
      moved: false,
    };
    document.body.classList.add('selecting');
    render();
    return true;
  }
  function finishMarquee() {
    if (!marquee) return;
    const m = marquee;
    marquee = null;
    document.body.classList.remove('selecting');
    if (!m.moved) {
      render();
      return;
    }
    const minX = Math.min(m.x0, m.x1);
    const maxX = Math.max(m.x0, m.x1);
    const minY = Math.min(m.y0, m.y1);
    const maxY = Math.max(m.y0, m.y1);
    const out = new Set(m.additive ? m.startIds : []);
    for (const it of items) {
      if (!selectableItem(it)) continue;
      const b = selectionRawBounds(it);
      if (!b) continue;
      if (b.maxX < minX || b.minX > maxX || b.maxY < minY || b.minY > maxY) continue;
      addSelectableGroup(out, it);
    }
    selectedIds = out;
    selectedId = null;
    selectedTextId = null;
    selectedGroupId = null;
    updateSelectionBars();
    render();
  }
  function addGroupRow(gid) {
    if (isViewer || !gid) return;
    const gb = groupBounds(gid);
    if (!gb) return;
    const spec = groupSpec(gid);
    let next = nextPanelSpec(spec);
    let built = next ? buildPanel(next) : null;
    let stampGid = gid;
    let ox = gb.minX;
    let oy = gb.minY;
    let message = 'Row added';
    if (!built) {
      const arraySpec = {
        kind: 'array',
        title: 'Array · new',
        values: ['?', '?', '?'],
        subtitle: '3 elements · added to the board',
        stringMode: false,
      };
      built = buildPanel(arraySpec);
      if (!built) return;
      next = arraySpec;
      stampGid = 'dg-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e8).toString(36);
      ox = Math.round(gb.maxX + 48);
      oy = gb.minY;
      message = 'New array added';
    }
    const r1 = (v) => Math.round(v * 10) / 10;
    const builtItems = built.items.map((it) => {
      const copy = { ...it, id: uid(), gid: stampGid };
      if (it.card) copy.panelSpec = next;
      if (typeof copy.x1 === 'number') {
        copy.x1 = r1(copy.x1 + ox);
        copy.y1 = r1(copy.y1 + oy);
        copy.x2 = r1(copy.x2 + ox);
        copy.y2 = r1(copy.y2 + oy);
      } else {
        copy.x = r1(copy.x + ox);
        copy.y = r1(copy.y + oy);
      }
      return copy;
    });
    const grow = stampGid === gid ? Math.max(0, Math.round((built.height - (gb.maxY - gb.minY)) * 10) / 10) : 0;
    changeItems((a) => {
      if (stampGid === gid) {
        const kept = [];
        for (const it of a) {
          if (!it || it.gid === gid) continue;
          if (grow > 0) {
            const box =
              typeof it.x1 === 'number' && typeof it.x2 === 'number'
                ? {
                    minX: Math.min(it.x1, it.x2),
                    maxX: Math.max(it.x1, it.x2),
                    minY: Math.min(it.y1, it.y2),
                  }
                : it.type === 'text'
                  ? {
                      minX: it.x,
                      maxX: it.x + Math.max(20, String(it.text || '').length * (it.size || 14) * 0.55),
                      minY: it.y,
                    }
                  : null;
            if (
              box &&
              box.minY >= gb.maxY - 2 &&
              box.maxX >= gb.minX - 40 &&
              box.minX <= gb.maxX + 40
            ) {
              if (typeof it.x1 === 'number') {
                kept.push({ ...it, y1: Math.round((it.y1 + grow) * 10) / 10, y2: Math.round((it.y2 + grow) * 10) / 10 });
              } else {
                kept.push({ ...it, y: Math.round((it.y + grow) * 10) / 10 });
              }
              continue;
            }
          }
          kept.push(it);
        }
        a.length = 0;
        a.push(...kept);
      }
      a.push(...builtItems);
    });
    selectedId = null;
    selectedTextId = null;
    if (tool === 'select') {
      selectedGroupId = null;
      selectedIds = new Set();
      for (const it of items) if (it && it.gid === stampGid && it.id) selectedIds.add(it.id);
    } else {
      selectedGroupId = stampGid;
      selectedIds = new Set();
    }
    updateSelectionBars();
    updateSheetUI();
    render();
    toast(message);
  }
  function startImageInteraction(p, pointerId) {
    if (isViewer) return false;
    const w = toWorld(p.x, p.y);
    if (selectedGroupId) {
      const gb = groupBounds(selectedGroupId);
      if (gb) {
        const pp = groupPlusPoint(gb);
        if (Math.hypot(p.x - pp.x, p.y - pp.y) <= 17) {
          addGroupRow(selectedGroupId);
          return true;
        }
        const ghd = hitGroupHandle(p, gb);
        if (ghd) {
          startGroupTransform('resize', selectedGroupId, ghd, w, pointerId);
          return true;
        }
      }
    }
    const sel = selectedItem();
    if (sel) {
      const hd = hitImageHandle(p, sel);
      if (hd) {
        const v0 = { x: hd.corner.x - hd.anchor.x, y: hd.corner.y - hd.anchor.y };
        transform = {
          mode: 'resize',
          handle: hd.key,
          id: sel.id,
          pointerId,
          start: { ...sel },
          anchor: hd.anchor,
          v0,
          p0: w,
          lastSend: 0,
          sentKey: '',
          changed: false,
          lastPatch: null,
        };
        document.body.classList.add('dragging');
        return true;
      }
    }
    const gid = groupAt(w);
    if (gid) {
      selectedGroupId = gid;
      selectedId = null;
      selectedTextId = null;
      updateSelectionBars();
      startGroupTransform('move', gid, null, w, pointerId);
      render();
      return true;
    }
    const hit = itemAt(w);
    if (hit && (hit.type === 'image' || hit.type === 'text')) {
      selectedGroupId = null;
      if (hit.type === 'image') {
        selectedId = hit.id;
        selectedTextId = null;
      } else {
        selectedTextId = hit.id;
        selectedId = null;
      }
      updateSelectionBars();
      transform = {
        mode: hit.type === 'text' ? 'text-move' : 'move',
        id: hit.id,
        pointerId,
        start: { ...hit },
        offset: { x: w.x - hit.x, y: w.y - hit.y },
        lastSend: 0,
        sentKey: '',
        changed: false,
        lastPatch: null,
      };
      document.body.classList.add('dragging');
      render();
      return true;
    }
    clearSelection();
    return false;
  }
  function ensureTransformHistory() {
    if (transform && !transform.changed) {
      pushHistory();
      transform.changed = true;
    }
  }
  function sendTransformPatch(patch) {
    if (!transform) return;
    const k = JSON.stringify(patch);
    if (k === transform.sentKey) return;
    transform.sentKey = k;
    transform.lastPatch = patch;
    bumpRev();
    send({ t: 'update', id: transform.id, patch, rev });
  }
  function updateImageTransform(w) {
    if (!transform) return;
    if (transform.mode === 'group-move' || transform.mode === 'group-resize') {
      updateGroupTransform(w);
      return;
    }
    if (transform.mode === 'select-move' || transform.mode === 'select-resize') {
      updateSelectTransform(w);
      return;
    }
    const idx = items.findIndex((it) => it && it.id === transform.id);
    if (idx < 0) return;
    let patch;
    if (transform.mode === 'move' || transform.mode === 'text-move') {
      patch = {
        x: Math.round((w.x - transform.offset.x) * 10) / 10,
        y: Math.round((w.y - transform.offset.y) * 10) / 10,
      };
    } else {
      const st = transform.start;
      const v0 = transform.v0;
      const len2 = v0.x * v0.x + v0.y * v0.y || 1;
      const delta = (w.x - transform.p0.x) * v0.x + (w.y - transform.p0.y) * v0.y;
      const minScale = Math.max(24 / Math.max(st.w, 1), 24 / Math.max(st.h, 1));
      const scale = clamp(1 + delta / len2, minScale, 30);
      const nw = Math.round(st.w * scale * 10) / 10;
      const nh = Math.round(st.h * scale * 10) / 10;
      const anchor = transform.anchor;
      const hkey = transform.handle || '';
      const x = hkey.includes('w') ? anchor.x - nw : anchor.x;
      const y = hkey.includes('n') ? anchor.y - nh : anchor.y;
      patch = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, w: nw, h: nh };
    }
    ensureTransformHistory();
    const next = { ...items[idx], ...patch };
    if (items[idx].x === next.x && items[idx].y === next.y && items[idx].w === next.w && items[idx].h === next.h) return;
    items[idx] = next;
    transform.lastPatch = patch;
    const now = performance.now();
    if (now - transform.lastSend > 35) {
      transform.lastSend = now;
      sendTransformPatch(patch);
    }
    render();
  }
  function finishImageTransform() {
    if (!transform) return;
    const t = transform;
    transform = null;
    if (
      t.mode === 'group-move' ||
      t.mode === 'group-resize' ||
      t.mode === 'select-move' ||
      t.mode === 'select-resize'
    ) {
      if (t.changed) {
        bumpRev();
        send({ t: 'items', items, rev });
        persistLocal();
      }
      render();
      return;
    }
    if (t.lastPatch && t.changed) {
      const old = t.sentKey;
      const k = JSON.stringify(t.lastPatch);
      if (k !== old) {
        bumpRev();
        send({ t: 'update', id: t.id, patch: t.lastPatch, rev });
      }
      persistLocal();
    }
    render();
  }
  function deleteSelectedImage() {
    const it = selectedItem();
    if (!it || isViewer) return;
    if (transform) finishImageTransform();
    pushHistory();
    const idx = items.findIndex((x) => x && x.id === it.id);
    if (idx >= 0) items.splice(idx, 1);
    selectedId = null;
    draft = null;
    bumpRev();
    send({ t: 'remove', id: it.id, rev });
    persistLocal();
    updateSelectionBars();
    updateSheetUI();
    render();
    toast('Image deleted');
  }
  function deleteSelectedText() {
    if (isViewer) return;
    if (textItem) finishText();
    const it = selectedText();
    if (!it) return;
    if (transform) finishImageTransform();
    pushHistory();
    const idx = items.findIndex((x) => x && x.id === it.id);
    if (idx >= 0) items.splice(idx, 1);
    selectedTextId = null;
    draft = null;
    bumpRev();
    send({ t: 'remove', id: it.id, rev });
    persistLocal();
    updateSelectionBars();
    updateSheetUI();
    render();
    toast('Text deleted');
  }
  function deleteSelectedGroup() {
    if (isViewer || !selectedGroupId) return;
    if (transform) finishImageTransform();
    const gid = selectedGroupId;
    pushHistory();
    for (let k = items.length - 1; k >= 0; k--) {
      if (items[k] && items[k].gid === gid) items.splice(k, 1);
    }
    selectedGroupId = null;
    draft = null;
    bumpRev();
    send({ t: 'items', items, rev });
    persistLocal();
    updateSelectionBars();
    updateSheetUI();
    render();
    toast('Diagram removed');
  }
  function deleteSelectedSelection() {
    if (isViewer || !selectedIds.size) return;
    if (transform) finishImageTransform();
    const n = selectionCount();
    pushHistory();
    for (let k = items.length - 1; k >= 0; k--) {
      if (items[k] && selectedIds.has(items[k].id)) items.splice(k, 1);
    }
    selectedIds = new Set();
    draft = null;
    bumpRev();
    send({ t: 'items', items, rev });
    persistLocal();
    updateSelectionBars();
    updateSheetUI();
    render();
    toast(n <= 1 ? 'Selection deleted' : n + ' items deleted');
  }
  function duplicateSelectedText() {
    if (isViewer) return;
    if (textItem) finishText();
    const it = selectedText();
    if (!it) return;
    if (transform) finishImageTransform();
    const copy = { ...it, id: uid(), x: it.x + 24, y: it.y + 24 };
    commit(copy);
    selectedId = null;
    selectedTextId = copy.id;
    updateSelectionBars();
    updateSheetUI();
    render();
    toast('Text duplicated');
  }
  function editSelectedText() {
    if (isViewer) return;
    const it = selectedText();
    if (it) editTextItem(it, true);
  }

  /* ---------- pointer input: one finger draws, two fingers pan + pinch zoom ---------- */
  const pointers = new Map();
  let drawing = null;
  let pinch = null;
  let pan = null;
  let sent = 0;
  let lastSend = 0;
  let erasing = null;

  function eraseStep(w) {
    const e = erasing;
    const next = eraseAlong(items, e.last, w, e.radius, { superErase: e.superErase, makeId: uid, textBox });
    e.last = w;
    if (next) {
      if (!e.changed) {
        pushHistory();
        e.changed = true;
      }
      setItems(next);
      draft = null;
      if (!isHeavy(items) && Date.now() - e.lastSend > 60) {
        e.lastSend = Date.now();
        bumpRev();
        send({ t: 'items', items, rev });
      }
    }
    render();
  }
  function finishErase() {
    if (!erasing) return;
    const e = erasing;
    erasing = null;
    if (e.changed) {
      bumpRev();
      send({ t: 'items', items, rev });
      persistLocal();
      updateSelectionBars();
      updateSheetUI();
    }
    render();
  }

  function startPinch() {
    const [a, b] = [...pointers.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    pinch = { w: toWorld(mid.x, mid.y), d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: cam.s };
  }
  function flushDraft() {
    lastSend = Date.now();
    if (!drawing) return;
    if (drawing.pts) {
      send({ t: 'pts', id: drawing.id, pts: drawing.pts.slice(sent) });
      sent = drawing.pts.length;
    } else {
      send({ t: 'draft', item: drawing });
    }
  }
  function onInkPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    try {
      ink.setPointerCapture(e.pointerId);
    } catch (err) {
      // Ignore capture failures.
    }
    const p = local(e);
    pointers.set(e.pointerId, p);

    if (pointers.size === 2) {
      finishErase();
      endLaser();
      if (marquee) {
        marquee = null;
        document.body.classList.remove('selecting');
      }
      if (transform) finishImageTransform();
      if (drawing) {
        drawing = null;
        draft = null;
        if (!isViewer) send({ t: 'draft', item: null });
      }
      pan = null;
      startPinch();
      document.body.classList.add('dragging');
      render();
      return;
    }
    if (pointers.size > 2) return;

    if (isViewer || e.button === 1) {
      pan = { x: p.x, y: p.y };
      document.body.classList.add('dragging');
      return;
    }
    if (tool === 'hand') {
      finishText();
      if (e.button === 0 && startImageInteraction(p, e.pointerId)) return;
      pan = { x: p.x, y: p.y };
      document.body.classList.add('dragging');
      return;
    }
    if (tool === 'select') {
      finishText();
      if (e.button !== 0) return;
      startSelectInteraction(p, e.pointerId, e.shiftKey);
      return;
    }
    if (e.button !== 0) return;
    const w = toWorld(p.x, p.y);
    if (tool === 'text') {
      const hit = itemAt(w);
      if (hit && hit.type === 'text') editTextItem(hit, false);
      else startText(w.x, w.y);
      return;
    }
    if (tool === 'laser') {
      finishText();
      const lid = uid();
      const now = performance.now();
      const L = { id: lid, pts: [{ x: w.x, y: w.y, t: now }], endedAt: null, lastAt: now };
      lasers.set(lid, L);
      laserStroke = { id: lid, pointerId: e.pointerId, lastSent: now };
      document.body.classList.add('dragging');
      send({ t: 'laser', id: lid, x: w.x, y: w.y });
      scheduleLaserFade();
      render();
      return;
    }
    finishText();
    const dw = drawingWidth(tool);
    if (tool === 'eraser' || tool === 'supereraser') {
      erasing = { pointerId: e.pointerId, last: w, radius: dw / 2, superErase: tool === 'supereraser', changed: false, lastSend: 0 };
      eraseStep(w);
      return;
    }
    drawing = { id: uid(), type: tool, color: tool === 'redlaser' ? RED_LASER : color, width: dw };
    if (['pen', 'marker', 'redlaser'].includes(tool)) drawing.pts = [w.x, w.y];
    else Object.assign(drawing, { x1: w.x, y1: w.y, x2: w.x, y2: w.y });
    draft = drawing;
    sent = drawing.pts ? drawing.pts.length : 0;
    lastSend = Date.now();
    send({ t: 'draft', item: drawing });
    render();
  }
  function drawingWidth(t) {
    if (t === 'supereraser') return Math.max(160, strokeSize * 20);
    if (t === 'eraser') return strokeSize * 5;
    if (t === 'marker') return strokeSize * 4;
    if (t === 'redlaser') return Math.max(2, strokeSize);
    return strokeSize;
  }
  function onInkPointerMove(e) {
    if (!pointers.has(e.pointerId)) return;
    const p = local(e);
    pointers.set(e.pointerId, p);

    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const s = clamp(pinch.s * (d / pinch.d), 0.08, 8);
      setCamera({ x: pinch.w.x - (mid.x - W_() / 2) / s, y: pinch.w.y - (mid.y - H_() / 2) / s, s }, { local: true });
      return;
    }
    if (marquee && marquee.pointerId === e.pointerId) {
      const w = toWorld(p.x, p.y);
      marquee.x1 = w.x;
      marquee.y1 = w.y;
      if (
        Math.abs(marquee.x1 - marquee.x0) * cam.s > 3 ||
        Math.abs(marquee.y1 - marquee.y0) * cam.s > 3
      ) {
        marquee.moved = true;
      }
      render();
      return;
    }
    if (transform && transform.pointerId === e.pointerId) {
      updateImageTransform(toWorld(p.x, p.y));
      return;
    }
    if (pan) {
      const dx = p.x - pan.x;
      const dy = p.y - pan.y;
      if (dx || dy) {
        pan.x = p.x;
        pan.y = p.y;
        setCamera({ x: cam.x - dx / cam.s, y: cam.y - dy / cam.s, s: cam.s }, { local: true });
      }
      return;
    }
    if (laserStroke && laserStroke.pointerId === e.pointerId) {
      const L = lasers.get(laserStroke.id);
      if (L) {
        const w = toWorld(p.x, p.y);
        const now = performance.now();
        const last = L.pts[L.pts.length - 1];
        if (!last || Math.hypot(w.x - last.x, w.y - last.y) > 0.5 / cam.s) {
          L.pts.push({ x: w.x, y: w.y, t: now });
          if (L.pts.length > 180) L.pts.shift();
        }
        L.lastAt = now;
        if (now - laserStroke.lastSent > 30) {
          laserStroke.lastSent = now;
          send({ t: 'laser', id: L.id, x: w.x, y: w.y });
        }
      }
      scheduleLaserFade();
      render();
      return;
    }
    if (erasing && erasing.pointerId === e.pointerId) {
      eraseStep(toWorld(p.x, p.y));
      return;
    }
    if (!drawing) return;
    const w = toWorld(p.x, p.y);
    if (drawing.pts) drawing.pts.push(Math.round(w.x * 10) / 10, Math.round(w.y * 10) / 10);
    else {
      drawing.x2 = w.x;
      drawing.y2 = w.y;
    }
    if (Date.now() - lastSend > 45) flushDraft();
    render();
  }
  function pointerUp(e) {
    if (!pointers.delete(e.pointerId)) return;
    if (laserStroke && laserStroke.pointerId === e.pointerId) endLaser();
    if (erasing && erasing.pointerId === e.pointerId) finishErase();
    if (marquee && marquee.pointerId === e.pointerId) finishMarquee();
    if (transform && transform.pointerId === e.pointerId) finishImageTransform();
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      pan = null;
      document.body.classList.remove('dragging');
      if (!isViewer && cameraMoved) queueView(true);
      if (drawing) {
        const d = drawing;
        drawing = null;
        commit(d);
      }
    }
  }
  function onStageWheel(e) {
    e.preventDefault();
    const p = local(e);
    if (e.ctrlKey || e.metaKey) {
      const w = toWorld(p.x, p.y);
      const s = clamp(cam.s * Math.exp(-e.deltaY * 0.0025), 0.08, 8);
      setCamera({ x: w.x - (p.x - W_() / 2) / s, y: w.y - (p.y - H_() / 2) / s, s }, { local: true });
    } else {
      const k = e.deltaMode === 1 ? 16 : 1;
      setCamera({ x: cam.x + (e.deltaX * k) / cam.s, y: cam.y + (e.deltaY * k) / cam.s, s: cam.s }, { local: true });
    }
  }

  /* ---------- toolbar ---------- */
  function closePopovers() {
    if (popover !== null) publish({ popover: null });
  }
  function togglePopover(name) {
    if (popover === name) closePopovers();
    else publish({ popover: name });
  }
  function setTool(t) {
    finishErase();
    finishText();
    if (marquee) {
      marquee = null;
      document.body.classList.remove('selecting');
    }
    if (t !== 'hand' || tool === 'select' || t === 'select') clearSelection();
    if (t !== 'laser') endLaser();
    if (SHAPES.includes(t)) lastShape = t;
    tool = t;
    document.body.classList.toggle('tool-hand', t === 'hand');
    document.body.classList.toggle('tool-select', t === 'select');
    document.body.classList.toggle('tool-text', t === 'text');
    document.body.classList.toggle('tool-laser', t === 'laser');
    document.body.classList.toggle('tool-redlaser', t === 'redlaser');
    popover = null;
    publish();
  }
  function setColor(c) {
    c = String(c || '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(c)) c = '#111827';
    color = c;
    publish();
  }
  function setBackground(next) {
    if (isViewer) return;
    next = normalizeBackground(next);
    if (next === boardBg) return;
    finishText();
    boardBg = next;
    bumpRev();
    send({ t: 'background', bg: boardBg, rev });
    persistLocal();
    publish();
    render();
  }
  function setStrokeSize(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return;
    strokeSize = clamp(v, 1, 30);
    publish();
  }
  function toggleMono() {
    mono = !mono;
    publish();
  }

  /* ---------- persistent red laser marks: clear only these, never other drawings ---------- */
  let laserClearState = null;
  function redLaserCount() {
    let n = 0;
    for (const it of items) if (it && it.type === 'redlaser') n++;
    return n;
  }
  function updateLaserClearUI() {
    const n = isViewer ? 0 : redLaserCount();
    if (n === laserClearState) return;
    laserClearState = n;
    publish();
  }
  function clearRedLasers() {
    if (isViewer) return;
    finishText();
    if (!items.some((it) => it && it.type === 'redlaser')) {
      toast('No red laser marks to clear');
      return;
    }
    closePopovers();
    clearSelection();
    changeItems((a) => {
      for (let k = a.length - 1; k >= 0; k--) if (a[k] && a[k].type === 'redlaser') a.splice(k, 1);
    });
    updateLaserClearUI();
    updateSheetUI();
    toast('Red laser cleared — other drawings kept');
  }

  /* ---------- class rooms: teacher-chosen room number is the student URL path ---------- */
  function roomShareUrl(id) {
    const u = new URL(location.href);
    u.pathname = id === DEFAULT_ROOM ? '/' : '/room/' + id;
    u.searchParams.delete('teach');
    u.searchParams.delete('room');
    u.hash = '';
    return u.toString();
  }
  function openRoomDialog(mode) {
    closePopovers();
    const create = mode !== 'join';
    publish({ dialog: { type: 'room', mode: create ? 'create' : 'join', error: '' } });
  }
  function submitRoomDialog(mode, rawId) {
    const create = mode !== 'join';
    const id = String(rawId || '').trim();
    if (!ROOM_RE.test(id)) {
      setDialogError('Enter a room number using 1–12 digits.');
      return;
    }
    if (create && id === roomId && !isViewer) {
      closeDialog();
      toast('You are teaching in room ' + id);
      return;
    }
    if (!create && id === roomId && isViewer) {
      closeDialog();
      toast('You are in room ' + id);
      return;
    }
    if (
      !isViewer &&
      roomId !== id &&
      sheets.some((s) => Array.isArray(s.items) && s.items.length) &&
      !confirm('Open room ' + id + '? This room stays saved and can be reopened from its link.')
    ) {
      return;
    }
    closeDialog();
    const u = new URL(location.href);
    u.pathname = '/room/' + id;
    u.search = create ? '?teach=1' : '';
    u.hash = '';
    location.href = u.toString();
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(
        () => true,
        () => false,
      );
    }
    return Promise.resolve(false);
  }
  function shareClassLink() {
    closePopovers();
    const url = roomShareUrl(roomId);
    publish({ dialog: { type: 'share', url } });
  }
  async function copyShareLink() {
    if (!dialog || dialog.type !== 'share') return;
    if (await copyText(dialog.url)) toast('Class link copied');
    else toast('Select and copy the class link', true);
  }
  function clearTeachParam() {
    wantTeach = false;
    try {
      const u = new URL(location.href);
      if (u.searchParams.get('teach') !== '1') return;
      u.searchParams.delete('teach');
      window.history.replaceState(null, '', u.toString());
    } catch (e) {
      // Ignore history failures.
    }
  }

  /* ---------- live code editor (Monaco, teacher -> students) ---------- */
  function applyCodePrefs() {
    if (codeMonaco && codeMonaco.editor && codeMonaco.editor.setTheme) {
      try {
        codeMonaco.editor.setTheme(codePrefs.theme);
      } catch (e) {
        // Ignore theme failures.
      }
    }
    if (codeEditor) {
      try {
        codeEditor.updateOptions({
          fontSize: codePrefs.fontSize,
          lineHeight: Math.round(codePrefs.fontSize * 1.55),
        });
        codeEditor.layout();
      } catch (e) {
        // Ignore editor option failures.
      }
    }
  }
  function setCodePref(key, value) {
    if (key === 'fontSize') {
      const size = Number(value);
      if (!CODE_FONT_SIZES.includes(size)) return;
      codePrefs = { ...codePrefs, fontSize: size };
    } else if (key === 'theme') {
      if (!CODE_THEMES.includes(value)) return;
      codePrefs = { ...codePrefs, theme: value };
    } else {
      return;
    }
    saveCodePrefs(codePrefs);
    applyCodePrefs();
    publish();
  }
  function formatCurrentCode() {
    if (isViewer) return;
    const lang = codeState.lang;
    const before = codeEditorText();
    if (!before.trim()) {
      toast('Nothing to format');
      return;
    }
    const after = formatCodeText(before, lang);
    if (after === before) {
      toast('Code is already formatted');
      return;
    }
    if (codeEditor && codeModels && codeModels[lang]) {
      const model = codeModels[lang];
      let pos = null;
      let view = null;
      try {
        pos = codeEditor.getPosition();
        view = codeEditor.saveViewState();
      } catch (e) {
        // Ignore view state errors.
      }
      try {
        codeEditor.pushUndoStop();
        codeEditor.executeEdits('format-code', [{ range: model.getFullModelRange(), text: after }]);
        codeEditor.pushUndoStop();
        if (pos) {
          const line = Math.min(pos.lineNumber, model.getLineCount());
          codeEditor.setPosition({ lineNumber: line, column: Math.min(pos.column, model.getLineMaxColumn(line)) });
        }
        if (view) codeEditor.restoreViewState(view);
      } catch (e) {
        // Ignore edit failures.
      }
      codeState.docs[lang] = model.getValue();
      sendCodeNow();
    } else if (codeFallbackMode) {
      const fb = $('codeFallback');
      if (fb) fb.value = after;
      codeState.docs[lang] = after;
      sendCodeNow();
    } else {
      codeState.docs[lang] = after;
      sendCodeNow();
    }
    toast('Formatted ' + CODE_LABELS[lang]);
  }
  function registerCodeFormatting() {
    if (codeFormatRegistered || !codeMonaco || !codeMonaco.languages) return;
    codeFormatRegistered = true;
    for (const lang of CODE_LANGS) {
      try {
        codeMonaco.languages.registerDocumentFormattingEditProvider(CODE_MONACO[lang], {
          provideDocumentFormattingEdits(model) {
            if (isViewer) return [];
            const before = model.getValue();
            const after = formatCodeText(before, lang);
            if (after === before) return [];
            return [{ range: model.getFullModelRange(), text: after }];
          },
        });
      } catch (e) {
        // Ignore provider registration failures.
      }
    }
  }
  function codeTextFor(lang) {
    return (codeState.docs && codeState.docs[lang]) || '';
  }
  function codeEditorText() {
    if (codeEditor && codeModels && codeModels[codeState.lang]) return codeModels[codeState.lang].getValue();
    if (codeFallbackMode) {
      const fb = $('codeFallback');
      if (fb) return fb.value;
    }
    return codeTextFor(codeState.lang);
  }
  function renderCodeMode() {
    // Derived from isViewer in the React snapshot; kept for call-site compatibility.
  }
  function loadCodeTemplate(key) {
    if (isViewer) return;
    const tpl = CODE_TEMPLATES[key];
    if (!tpl || typeof tpl[codeState.lang] !== 'string') return;
    const lang = codeState.lang;
    const text = tpl[lang];
    const current = codeEditorText();
    if (current.trim() && !confirm('Replace the current ' + CODE_LABELS[lang] + ' code with the ' + tpl.label + ' boilerplate?')) return;
    clearTimeout(codeSendTimer);
    codeSendTimer = 0;
    codeApplying = true;
    try {
      codeState.docs[lang] = text;
      if (codeModels && codeModels[lang] && codeModels[lang].getValue() !== text) {
        codeModels[lang].setValue(text);
      }
      if (codeFallbackMode) {
        const fb = $('codeFallback');
        if (fb) {
          fb.value = text;
          fb.scrollTop = 0;
        }
      }
      if (codeEditor) {
        try {
          codeEditor.setPosition({ lineNumber: 1, column: 1 });
          codeEditor.revealLine(1);
        } catch (e) {
          // Ignore editor positioning errors.
        }
      }
    } finally {
      codeApplying = false;
    }
    codeCursor = { lang, line: 1, col: 1 };
    send({ t: 'code', lang, text, line: 1, col: 1 });
    toast('Loaded ' + tpl.label + ' boilerplate (' + CODE_LABELS[lang] + ')');
  }
  function updateCodeAccess() {
    renderCodeMode();
    if (codeEditor) codeEditor.updateOptions({ readOnly: isViewer, domReadOnly: isViewer });
    const fb = $('codeFallback');
    if (fb) fb.readOnly = isViewer;
  }
  function renderCodePanel() {
    const open = !!codeState.open;
    document.body.classList.toggle('code-open', open);
    publish();
    if (!open) return;
    requestAnimationFrame(() => {
      ensureMonaco().catch(() => {});
      if (codeEditor) {
        try {
          codeEditor.layout();
        } catch (e) {
          // Ignore layout failures.
        }
      }
    });
  }
  function syncCodeModels() {
    if (!codeModels || !codeMonaco) return;
    codeApplying = true;
    try {
      for (const lang of CODE_LANGS) {
        const model = codeModels[lang];
        if (!model) continue;
        const text = codeTextFor(lang);
        if (model.getValue() !== text) model.setValue(text);
        codeMonaco.editor.setModelLanguage(model, CODE_MONACO[lang]);
      }
    } finally {
      codeApplying = false;
    }
  }
  function renderCodeLang() {
    if (codeEditor && codeModels) {
      const model = codeModels[codeState.lang];
      if (model && codeEditor.getModel() !== model) codeEditor.setModel(model);
      codeEditor.updateOptions({ readOnly: isViewer, domReadOnly: isViewer });
      if (model) codeMonaco.editor.setModelLanguage(model, CODE_MONACO[codeState.lang]);
      if (codeState.open) {
        requestAnimationFrame(() => {
          try {
            codeEditor.layout();
            if (isViewer) revealCodeCursor(codeCursor);
          } catch (e) {
            // Ignore layout failures.
          }
        });
      }
    }
    if (codeFallbackMode) {
      const fb = $('codeFallback');
      if (fb) fb.value = codeTextFor(codeState.lang);
    }
    publish();
  }
  function applyCodeState(raw) {
    codeState = cleanCode(raw);
    codeSignature = codeSignatureNow();
    syncCodeModels();
    renderCodeLang();
    renderCodePanel();
    updateCodeAccess();
  }
  function setCodeOpen(open, broadcast) {
    open = !!open;
    if (open === codeState.open) {
      renderCodePanel();
      return;
    }
    if (!open) {
      sendCodeNow();
      sendStdinNow();
    }
    codeState.open = open;
    if (broadcast && !isViewer) send({ t: 'code-open', open });
    renderCodePanel();
  }
  function setCodeLang(lang, broadcast) {
    if (!CODE_LANGS.includes(lang) || lang === codeState.lang) {
      renderCodeLang();
      return;
    }
    sendCodeNow();
    sendStdinNow();
    codeState.lang = lang;
    if (broadcast && !isViewer) send({ t: 'code-lang', lang });
    renderCodeLang();
  }
  function sendCodeNow() {
    clearTimeout(codeSendTimer);
    codeSendTimer = 0;
    if (isViewer) return;
    const lang = codeState.lang;
    const text = codeEditorText();
    codeState.docs[lang] = text;
    const pos = codeCursorNow();
    if (pos) codeCursor = { lang, line: pos.line, col: pos.col };
    send({ t: 'code', lang, text, line: codeCursor.line, col: codeCursor.col });
  }
  function sendStdinNow() {
    clearTimeout(codeStdinTimer);
    codeStdinTimer = 0;
    if (isViewer) return;
    const lang = codeState.lang;
    const text = codeState.io?.[lang]?.stdin || '';
    send({ t: 'code-stdin', lang, text });
  }
  function setCodeStdin(value) {
    if (isViewer) return;
    const lang = codeState.lang;
    const text = String(value ?? '').slice(0, CODE_STDIN_MAX);
    if (!codeState.io) codeState.io = blankCode().io;
    if (!codeState.io[lang]) codeState.io[lang] = blankCodeIO();
    if (codeState.io[lang].stdin === text) return;
    codeState.io[lang].stdin = text;
    clearTimeout(codeStdinTimer);
    codeStdinTimer = setTimeout(() => {
      codeStdinTimer = 0;
      sendStdinNow();
    }, 140);
    publish();
  }
  function runCurrentCode() {
    if (isViewer) return;
    if (!connected || !ws || ws.readyState !== 1) {
      toast('Still connecting — try again in a moment', true);
      return;
    }
    if (codeRunning) {
      toast('A run is already in progress');
      return;
    }
    const lang = codeState.lang;
    const text = codeEditorText();
    codeState.docs[lang] = text;
    sendCodeNow();
    sendStdinNow();
    codeRunning = { runId: '', lang, startedAt: Date.now(), pending: true };
    send({ t: 'code-run', lang });
    publish();
  }
  function setCodeRunning(raw) {
    if (!raw || typeof raw !== 'object' || !CODE_LANGS.includes(raw.lang)) {
      codeRunning = null;
      return;
    }
    codeRunning = {
      runId: typeof raw.runId === 'string' ? raw.runId.slice(0, 80) : '',
      lang: raw.lang,
      startedAt: Number.isFinite(Number(raw.startedAt)) ? Number(raw.startedAt) : Date.now(),
      pending: false,
    };
  }
  function applyRunResult(lang, raw) {
    if (!CODE_LANGS.includes(lang) || !raw || typeof raw !== 'object') return;
    if (!codeState.io) codeState.io = blankCode().io;
    if (!codeState.io[lang]) codeState.io[lang] = blankCodeIO();
    const result = cleanRunResult(raw);
    if (!result) return;
    codeState.io[lang].result = result;
    if (codeRunning && codeRunning.lang === lang && (codeRunning.pending || !codeRunning.runId || codeRunning.runId === result.runId)) {
      codeRunning = null;
    }
    publish();
  }
  function scheduleCodeSend() {
    if (isViewer) return;
    clearTimeout(codeSendTimer);
    codeSendTimer = setTimeout(() => {
      codeSendTimer = 0;
      if (isViewer) return;
      const lang = codeState.lang;
      const text = codeEditorText();
      codeState.docs[lang] = text;
      const pos = codeCursorNow();
      if (pos) codeCursor = { lang, line: pos.line, col: pos.col };
      send({ t: 'code', lang, text, line: codeCursor.line, col: codeCursor.col });
    }, 140);
  }
  function codeCursorNow() {
    if (!codeEditor) return null;
    try {
      const p = codeEditor.getPosition();
      return p ? { line: p.lineNumber, col: p.column } : null;
    } catch (e) {
      return null;
    }
  }
  function revealCodeCursor(m) {
    if (!m || !codeEditor || !codeModels || m.lang !== codeState.lang) return;
    const model = codeEditor.getModel();
    if (!model) return;
    const line = Math.max(1, Math.min(model.getLineCount(), Math.floor(Number(m.line)) || 1));
    const col = Math.max(1, Math.min(model.getLineMaxColumn(line), Math.floor(Number(m.col)) || 1));
    const pos = { lineNumber: line, column: col };
    try {
      codeEditor.setPosition(pos);
      codeEditor.revealPositionInCenterIfOutsideViewport(pos, codeMonaco.editor.ScrollType.Smooth);
    } catch (e) {
      // Ignore cursor reveal failures.
    }
  }
  function useCodeFallback() {
    codeFallbackMode = true;
    codeNoteHidden = false;
    codeNoteText = 'Simple editor — code still syncs live.';
    const fb = $('codeFallback');
    if (fb) {
      fb.readOnly = isViewer;
      fb.value = codeTextFor(codeState.lang);
    }
    publish();
  }
  function ensureMonaco() {
    if (codeEditor) return Promise.resolve(codeEditor);
    if (codeFallbackMode) return Promise.resolve(null);
    if (codeLoadPromise) return codeLoadPromise;
    codeLoadPromise = new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        useCodeFallback();
        reject(err || new Error('Monaco failed to load'));
      };
      const ok = () => {
        if (settled) return;
        try {
          if (!window.monaco) throw new Error('Monaco unavailable');
          codeMonaco = window.monaco;
          codeModels = {};
          for (const lang of CODE_LANGS) {
            codeModels[lang] = codeMonaco.editor.createModel(codeTextFor(lang), CODE_MONACO[lang]);
          }
          codeEditor = codeMonaco.editor.create($('codeHost'), {
            model: codeModels[codeState.lang],
            theme: codePrefs.theme,
            automaticLayout: true,
            readOnly: isViewer,
            domReadOnly: isViewer,
            minimap: { enabled: false },
            fontSize: codePrefs.fontSize,
            lineHeight: Math.round(codePrefs.fontSize * 1.55),
            fontFamily: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
            wordWrap: 'on',
            scrollBeyondLastLine: false,
            smoothScrolling: true,
            cursorBlinking: 'smooth',
            renderLineHighlight: 'all',
            padding: { top: 12, bottom: 12 },
            tabSize: 4,
            insertSpaces: true,
            detectIndentation: false,
            formatOnPaste: true,
            bracketPairColorization: { enabled: true },
            guides: { bracketPairs: true },
            scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            quickSuggestions: true,
          });
          codeEditor.onDidChangeModelContent(() => {
            if (codeApplying || isViewer) return;
            const lang = codeState.lang;
            codeState.docs[lang] = codeEditor.getValue();
            scheduleCodeSend();
            publish();
          });
          codeEditor.addCommand(
            codeMonaco.KeyMod.CtrlCmd | codeMonaco.KeyCode.Enter,
            () => { runCurrentCode(); },
          );
          codeEditor.onDidChangeCursorPosition((e) => {
            if (isViewer || codeApplying) return;
            codeCursor = { lang: codeState.lang, line: e.position.lineNumber, col: e.position.column };
            clearTimeout(codeCursorTimer);
            codeCursorTimer = setTimeout(() => {
              codeCursorTimer = 0;
              if (isViewer || !codeEditor) return;
              send({ t: 'code-cursor', lang: codeCursor.lang, line: codeCursor.line, col: codeCursor.col });
            }, 80);
          });
          registerCodeFormatting();
          applyCodePrefs();
          codeNoteHidden = true;
          updateCodeAccess();
          publish();
          setTimeout(() => {
            try {
              codeEditor.layout();
              if (isViewer) revealCodeCursor(codeCursor);
            } catch (e) {
              // Ignore layout failures.
            }
          }, 0);
          settled = true;
          resolve(codeEditor);
        } catch (e) {
          fail(e);
        }
      };
      if (window.monaco) {
        ok();
        return;
      }
      try {
        window.MonacoEnvironment = {
          getWorkerUrl() {
            const proxy =
              'self.MonacoEnvironment={baseUrl:' +
              JSON.stringify(MONACO_BASE.replace(/\/vs$/, '/')) +
              '};' +
              'importScripts(' +
              JSON.stringify(MONACO_BASE + '/base/worker/workerMain.js') +
              ');';
            return URL.createObjectURL(new Blob([proxy], { type: 'text/javascript' }));
          },
        };
      } catch (e) {
        // Ignore worker setup failures.
      }
      const s = document.createElement('script');
      s.src = MONACO_BASE + '/loader.js';
      s.onload = () => {
        try {
          window.require.config({ paths: { vs: MONACO_BASE } });
          window.require(['vs/editor/editor.main'], ok, fail);
        } catch (e) {
          fail(e);
        }
      };
      s.onerror = () => fail(new Error('Monaco loader failed'));
      document.head.appendChild(s);
      setTimeout(() => {
        if (!settled) fail(new Error('Monaco load timed out'));
      }, 12000);
    });
    return codeLoadPromise;
  }
  function receiveCode(m) {
    if (m.t === 'code-open') {
      codeState.open = !!m.open;
      renderCodePanel();
      return;
    }
    if (m.t === 'code-lang') {
      if (CODE_LANGS.includes(m.lang)) {
        codeState.lang = m.lang;
        renderCodeLang();
      }
      return;
    }
    if (m.t === 'code-cursor') {
      if (CODE_LANGS.includes(m.lang)) {
        codeCursor = { lang: m.lang, line: Number(m.line) || 1, col: Number(m.col) || 1 };
        if (isViewer) revealCodeCursor(codeCursor);
      }
      return;
    }
    if (m.t === 'code') {
      if (!CODE_LANGS.includes(m.lang) || typeof m.text !== 'string') return;
      codeState.docs[m.lang] = m.text.slice(0, CODE_MAX);
      codeCursor = { lang: m.lang, line: Number(m.line) || 1, col: Number(m.col) || 1 };
      if (m.lang === codeState.lang) {
        if (codeModels && codeModels[m.lang]) {
          const model = codeModels[m.lang];
          if (model.getValue() !== codeState.docs[m.lang]) {
            codeApplying = true;
            try {
              model.setValue(codeState.docs[m.lang]);
            } finally {
              codeApplying = false;
            }
          }
          if (isViewer) revealCodeCursor(codeCursor);
        } else if (codeFallbackMode) {
          const fb = $('codeFallback');
          if (fb && fb.value !== codeState.docs[m.lang]) fb.value = codeState.docs[m.lang];
        }
      }
      publish();
      return;
    }
    if (m.t === 'code-stdin') {
      if (!CODE_LANGS.includes(m.lang) || typeof m.text !== 'string') return;
      if (!codeState.io) codeState.io = blankCode().io;
      if (!codeState.io[m.lang]) codeState.io[m.lang] = blankCodeIO();
      codeState.io[m.lang].stdin = m.text.slice(0, CODE_STDIN_MAX);
      publish();
      return;
    }
    if (m.t === 'code-run-start') {
      setCodeRunning(m);
      publish();
      return;
    }
    if (m.t === 'code-run-result') {
      applyRunResult(m.lang, m.result);
      return;
    }
    if (m.t === 'code-run-cancel') {
      if (codeRunning && (!m.runId || codeRunning.pending || codeRunning.runId === m.runId)) {
        codeRunning = null;
        publish();
      }
      return;
    }
    if (m.t === 'code-run-reject') {
      if (codeRunning && codeRunning.pending) {
        codeRunning = null;
        publish();
      }
      if (m.message) toast(String(m.message).slice(0, 200), true, 3600);
    }
  }
  function toggleCodeOpen() {
    setCodeOpen(!codeState.open, true);
  }
  function closeCodePanel() {
    setCodeOpen(false, true);
  }
  async function copyCode() {
    const text = codeEditorText();
    if (!text.trim()) {
      toast('No code to copy yet');
      return;
    }
    if (await copyText(text)) toast('Code copied');
    else toast('Could not copy code', true);
  }
  function analyzeCurrentCode() {
    if (isViewer) return;
    const lang = codeState.lang;
    const text = codeEditorText();
    if (!text.trim()) {
      toast('Write some code first — analysis needs code to inspect', true, 3200);
      return;
    }
    let result = null;
    try {
      result = analyzeCodeDiagram({ code: text, lang });
    } catch (e) {
      result = null;
    }
    if (!result || !result.items || !result.items.length) {
      toast(
        'No data structures found — try arrays, strings, hashes, trees, graphs, stacks, queues, heaps or tries',
        true,
        4200,
      );
      return;
    }
    finishText();
    const existing = bounds();
    let ox;
    let oy;
    if (existing) {
      ox = Math.round(existing.maxX + 160);
      oy = Math.round(existing.minY);
    } else {
      const area = visibleRect();
      const center = toWorld(area.cx, area.cy);
      ox = Math.round(center.x - result.width / 2);
      oy = Math.round(center.y - result.height / 2);
    }
    const added = result.items.map((it) => {
      const base = { ...it, id: uid() };
      if (typeof it.x1 === 'number') {
        return {
          ...base,
          x1: Math.round((it.x1 + ox) * 10) / 10,
          y1: Math.round((it.y1 + oy) * 10) / 10,
          x2: Math.round((it.x2 + ox) * 10) / 10,
          y2: Math.round((it.y2 + oy) * 10) / 10,
        };
      }
      return {
        ...base,
        x: Math.round((it.x + ox) * 10) / 10,
        y: Math.round((it.y + oy) * 10) / 10,
      };
    });
    clearSelection();
    changeItems((a) => {
      a.push(...added);
    });
    updateSheetUI();
    focusBounds({ minX: ox, minY: oy, maxX: ox + result.width, maxY: oy + result.height });
    // On phones the code panel covers the board, so reveal the new diagram immediately.
    if (window.matchMedia('(max-width: 760px)').matches) setCodeOpen(false, true);
    const label = String(result.summary || 'Diagram').replace(/\s+/g, ' ').trim();
    toast('Diagram added — ' + (label.length > 110 ? label.slice(0, 107) + '…' : label), false, 3400);
  }

  let autoTeachTried = false;
  function maybeAutoTeach() {
    if (!wantTeach || autoTeachTried || !connected || !isViewer) return;
    autoTeachTried = true;
    startTeaching();
  }

  /* ---------- sheets ---------- */
  function nextSheetName() {
    let max = 0;
    for (const s of sheets) {
      const m = /^Sheet (\d+)$/.exec(s.name || '');
      if (m) max = Math.max(max, Number(m[1]));
    }
    return 'Sheet ' + Math.max(max + 1, sheets.length + 1);
  }
  function updateSheetUI() {
    publish();
  }
  function rememberHistory() {
    const s = activeSheet();
    if (s) sheetHistories.set(s.id, history);
  }
  function restoreHistory(id) {
    return sheetHistories.get(id) || { undo: [], redo: [] };
  }
  function stopDraftForSheetChange() {
    finishErase();
    finishText();
    clearSelection();
    endLaser();
    if (drawing) {
      drawing = null;
      draft = null;
      if (!isViewer) send({ t: 'draft', item: null });
    }
    if (viewTimer) {
      clearTimeout(viewTimer);
      viewTimer = 0;
      cameraMoved = false;
    }
  }
  function switchSheet(id) {
    if (isViewer || id === cur) return;
    const target = sheets.find((s) => s.id === id);
    if (!target) return;
    stopDraftForSheetChange();
    clearLasers();
    syncActiveSheetView();
    rememberHistory();
    cur = target.id;
    setItems(Array.isArray(target.items) ? target.items : (target.items = []));
    draft = null;
    history = restoreHistory(cur);
    updateHistoryButtons();
    const v = validCam(target.view);
    cam = v ? rawCam(v) : { x: 0, y: 0, s: 1 };
    target.view = viewPayload();
    bumpRev();
    send({ t: 'sheet-cur', id: cur, view: target.view, rev });
    persistLocal();
    updateSheetUI();
    render();
    if (textItem) placeEditor();
  }
  function createSheet() {
    if (isViewer) return;
    stopDraftForSheetChange();
    clearLasers();
    syncActiveSheetView();
    rememberHistory();
    const s = blankSheet(nextSheetName());
    sheets.push(s);
    cur = s.id;
    setItems(s.items);
    draft = null;
    history = { undo: [], redo: [] };
    sheetHistories.set(s.id, history);
    updateHistoryButtons();
    cam = { x: 0, y: 0, s: 1 };
    s.view = viewPayload();
    bumpRev();
    send({ t: 'sheet-new', sheet: { id: s.id, name: s.name }, view: s.view, rev });
    persistLocal();
    updateSheetUI();
    render();
    toast(s.name + ' added');
  }
  function duplicateActiveSheet() {
    if (isViewer) return;
    const src = activeSheet();
    stopDraftForSheetChange();
    clearLasers();
    syncActiveSheetView();
    rememberHistory();
    const copy = blankSheet(nextSheetName());
    try {
      copy.items = src.items.map((it) => {
        const cloned = JSON.parse(JSON.stringify(it));
        cloned.id = uid();
        return cloned;
      });
    } catch (e) {
      toast('Could not duplicate this sheet', true);
      return;
    }
    sheets.push(copy);
    cur = copy.id;
    setItems(copy.items);
    draft = null;
    history = { undo: [], redo: [] };
    sheetHistories.set(copy.id, history);
    updateHistoryButtons();
    copy.view = viewPayload();
    bumpRev();
    send({ t: 'sheet-new', sheet: { id: copy.id, name: copy.name, items: copy.items }, view: copy.view, rev });
    persistLocal();
    updateSheetUI();
    render();
    toast(src.name + ' duplicated as ' + copy.name);
  }
  function renameSheet(id, rawName) {
    if (isViewer) return;
    const s = sheets.find((x) => x.id === id);
    if (!s) return;
    const name = String(rawName == null ? '' : rawName)
      .trim()
      .slice(0, 60);
    if (!name || name === s.name) return;
    s.name = name;
    bumpRev();
    send({ t: 'sheet-rename', id, name, rev });
    persistLocal();
    updateSheetUI();
    toast('Renamed to ' + name);
  }
  function requestRenameActiveSheet() {
    if (isViewer) return;
    const s = activeSheet();
    const name = prompt('Rename sheet', s.name);
    if (name != null) renameSheet(s.id, name);
  }
  function cycleSheet(dir) {
    if (isViewer || sheets.length < 2) return;
    const i = Math.max(0, sheets.findIndex((s) => s.id === cur));
    const next = sheets[(i + dir + sheets.length) % sheets.length];
    if (next) switchSheet(next.id);
  }
  function deleteSheetNow(id) {
    if (isViewer) return;
    if (sheets.length <= 1) {
      toast('Keep at least one sheet — clear it instead', true, 3200);
      return;
    }
    const idx = sheets.findIndex((s) => s.id === id);
    if (idx < 0) return;
    stopDraftForSheetChange();
    clearLasers();
    const wasActive = cur === id;
    const removedName = sheets[idx].name;
    if (wasActive) rememberHistory();
    sheets.splice(idx, 1);
    sheetHistories.delete(id);
    if (wasActive) {
      const nextSheet = sheets[Math.min(idx, sheets.length - 1)];
      cur = nextSheet.id;
      setItems(Array.isArray(nextSheet.items) ? nextSheet.items : (nextSheet.items = []));
      draft = null;
      history = restoreHistory(cur);
      updateHistoryButtons();
      const v = validCam(nextSheet.view);
      cam = v ? rawCam(v) : { x: 0, y: 0, s: 1 };
      nextSheet.view = viewPayload();
    }
    bumpRev();
    send({ t: 'sheet-del', id, view: wasActive ? activeSheet().view : undefined, rev });
    persistLocal();
    updateSheetUI();
    render();
    toast(removedName + ' deleted');
  }
  function requestDeleteActiveSheet() {
    if (isViewer) return;
    if (sheets.length <= 1) {
      toast('Keep at least one sheet — clear it instead', true, 3200);
      return;
    }
    const s = activeSheet();
    if (!confirm('Delete "' + s.name + '"' + (s.items.length ? ' and its drawings' : '') + '?')) return;
    deleteSheetNow(s.id);
  }
  function clearActiveSheet() {
    closePopovers();
    finishText();
    const s = activeSheet();
    if (!items.length) {
      toast('This sheet is already empty');
      return;
    }
    if (confirm('Clear everything on "' + s.name + '" for everyone? You can undo this.')) {
      clearSelection();
      changeItems((a) => {
        a.length = 0;
      });
      updateSheetUI();
      toast('Sheet cleared — tap Undo to bring it back');
    }
  }
  function openSheetPanel() {
    closePopovers();
    if (isViewer) return;
    publish({ dialog: { type: 'sheets' } });
  }
  function selectSheetFromDialog(id) {
    closeDialog();
    if (id !== cur) switchSheet(id);
  }
  function sheetDialogNew() {
    closeDialog();
    createSheet();
  }
  function sheetDialogDup() {
    closeDialog();
    duplicateActiveSheet();
  }
  function sheetDialogRename() {
    closeDialog();
    requestRenameActiveSheet();
  }
  function sheetDialogClear() {
    closeDialog();
    clearActiveSheet();
  }
  function sheetDialogDelete() {
    closeDialog();
    requestDeleteActiveSheet();
  }
  function sheetChipClick() {
    closePopovers();
    if (isViewer) {
      toast("Following your teacher's sheet", false, 1600);
      return;
    }
    openSheetPanel();
  }

  /* ---------- image uploads ---------- */
  function openImagePicker(mode) {
    closePopovers();
    if (isViewer) return;
    if (mode === 'replace' && !selectedItem()) return;
    imagePickerMode = mode === 'replace' ? 'replace' : 'add';
    finishText();
    const input = $('imageInput');
    if (input) {
      input.value = '';
      input.click();
    }
  }
  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Could not read image'));
      };
      img.src = url;
    });
  }
  async function prepareImage(file) {
    const img = await loadImageFromFile(file);
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    if (!nw || !nh) throw new Error('Invalid image');
    let maxSide = 1600;
    let quality = 0.86;
    let last = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const k = Math.min(1, maxSide / Math.max(nw, nh));
      const cw = Math.max(1, Math.round(nw * k));
      const ch = Math.max(1, Math.round(nh * k));
      const c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, cw, ch);
      let src;
      try {
        src = c.toDataURL('image/webp', quality);
      } catch (e) {
        src = '';
      }
      if (!src || !src.startsWith('data:image/webp')) src = c.toDataURL('image/png');
      last = { src, w: cw, h: ch };
      if (src.length <= 1600000) return last;
      quality = Math.max(0.55, quality - 0.12);
      maxSide = Math.round(maxSide * 0.8);
    }
    return last;
  }
  async function addImageFiles(fileList) {
    if (isViewer) return;
    const files = [...fileList].filter((f) => f && /^image\//.test(f.type));
    if (!files.length) {
      toast('Choose an image file', true);
      return;
    }
    finishText();
    let added = 0;
    for (const file of files) {
      try {
        const data = await prepareImage(file);
        if (!data || !data.src) continue;
        const area = visibleRect();
        const W = W_();
        const H = H_();
        const vw = area.cw / cam.s;
        const vh = area.ch / cam.s;
        const k = Math.min((vw * 0.72) / data.w, (vh * 0.68) / data.h, 1);
        const w = Math.max(1, Math.round(data.w * k));
        const h = Math.max(1, Math.round(data.h * k));
        const off = (added % 5) * 26;
        const cxw = cam.x + (area.cx - W / 2) / cam.s + off;
        const cyw = cam.y + (area.cy - H / 2) / cam.s + off;
        commit({ id: uid(), type: 'image', x: cxw - w / 2, y: cyw - h / 2, w, h, src: data.src });
        added++;
      } catch (e) {
        // Skip unreadable files.
      }
    }
    if (added) toast(added === 1 ? 'Image added — use Move to drag or resize it' : added + ' images added to the board');
    else toast('Could not add that image', true);
  }
  async function replaceSelectedImage(file) {
    const it = selectedItem();
    if (!it || isViewer) return;
    if (!file || !/^image\//.test(file.type)) {
      toast('Choose an image file', true);
      return;
    }
    try {
      const data = await prepareImage(file);
      const curSel = selectedItem();
      if (!curSel || curSel.id !== it.id || !data || !data.src) return;
      const k = Math.min(curSel.w / data.w, curSel.h / data.h);
      const nw = Math.max(1, Math.round(data.w * k * 10) / 10);
      const nh = Math.max(1, Math.round(data.h * k * 10) / 10);
      const x = Math.round((curSel.x + (curSel.w - nw) / 2) * 10) / 10;
      const y = Math.round((curSel.y + (curSel.h - nh) / 2) * 10) / 10;
      const idx = items.findIndex((x2) => x2 && x2.id === curSel.id);
      if (idx < 0) return;
      pushHistory();
      items[idx] = { ...items[idx], src: data.src, x, y, w: nw, h: nh };
      draft = null;
      bumpRev();
      send({ t: 'update', id: curSel.id, patch: { src: data.src, x, y, w: nw, h: nh }, rev });
      persistLocal();
      render();
      toast('Image replaced');
    } catch (e) {
      toast('Could not replace that image', true);
    }
  }
  function onImageInputChange(e) {
    const files = e.target.files ? [...e.target.files] : [];
    const mode = imagePickerMode;
    imagePickerMode = null;
    e.target.value = '';
    if (!files.length) return;
    if (mode === 'replace') replaceSelectedImage(files[0]);
    else addImageFiles(files);
  }

  function exportPNG() {
    finishText();
    const b = bounds();
    if (!b) {
      toast('Nothing to download yet — add something to the board first');
      return;
    }
    const pad = 40;
    const w = Math.max(1, b.maxX - b.minX + pad * 2);
    const h = Math.max(1, b.maxY - b.minY + pad * 2);
    let scale = Math.max(w, h) < 1400 ? 2 : 1;
    scale = Math.min(scale, 4096 / w, 4096 / h, Math.sqrt(12e6 / (w * h)));
    if (!Number.isFinite(scale) || scale < 0.05) {
      toast('This board is too large to export as a single image', true);
      return;
    }
    const lw = Math.max(1, Math.ceil(w * scale));
    const lh = Math.max(1, Math.ceil(h * scale));
    try {
      const layer = document.createElement('canvas');
      layer.width = lw;
      layer.height = lh;
      const lg = layer.getContext('2d');
      lg.setTransform(scale, 0, 0, scale, (pad - b.minX) * scale, (pad - b.minY) * scale);
      for (const it of items) drawItem(lg, it);
      const out = document.createElement('canvas');
      out.width = lw;
      out.height = lh;
      const og = out.getContext('2d');
      og.fillStyle = backgroundSpec(boardBg).fill;
      og.fillRect(0, 0, lw, lh);
      og.drawImage(layer, 0, 0);
      out.toBlob((blob) => {
        if (!blob) {
          toast('Could not create the image', true);
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        a.download =
          'live-board-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.png';
        a.href = url;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        toast('Image downloaded');
      }, 'image/png');
    } catch (e) {
      toast('Could not create the image', true);
    }
  }

  function showHelp() {
    closePopovers();
    publish({ dialog: { type: 'help' } });
  }

  /* ---------- fullscreen (with focus-mode fallback for iPhone Safari) ---------- */
  const fsEl = document.documentElement;
  const nativeFs = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const fsSupported = () => !!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen);
  function updateFsUI() {
    publish();
  }
  async function leaveFullscreen() {
    if (document.body.classList.contains('focus-mode')) {
      document.body.classList.remove('focus-mode');
      updateFsUI();
      render();
      return;
    }
    if (nativeFs()) {
      try {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } catch (e) {
        // Ignore fullscreen exit failures.
      }
    }
  }
  async function toggleFullscreen() {
    if (document.body.classList.contains('focus-mode') || nativeFs()) {
      await leaveFullscreen();
      return;
    }
    if (fsSupported()) {
      try {
        if (fsEl.requestFullscreen) await fsEl.requestFullscreen({ navigationUI: 'hide' });
        else fsEl.webkitRequestFullscreen();
        return;
      } catch (e) {
        // Fall back to focus mode.
      }
    }
    document.body.classList.add('focus-mode');
    updateFsUI();
    toast('Focus mode on — add to Home Screen for true fullscreen', false, 4200);
    render();
  }

  /* ---------- keyboard ---------- */
  function onKeyDown(e) {
    const dlg = $('dlg');
    if (dlg && dlg.open) return;
    if (e.key === 'Escape') {
      closePopovers();
      if (selectedId || selectedTextId || selectedGroupId || selectedIds.size || marquee) {
        e.preventDefault();
        clearSelection();
      }
      return;
    }
    if (textItem) return;
    const ae = document.activeElement;
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (mod) {
      if (isViewer) return;
      if (k === 'enter' && codeState.open) {
        e.preventDefault();
        runCurrentCode();
        return;
      }
      if (k === 'a' && tool === 'select') {
        e.preventDefault();
        const ids = new Set();
        for (const it of items) if (selectableItem(it)) addSelectableGroup(ids, it);
        selectedIds = ids;
        selectedId = null;
        selectedTextId = null;
        selectedGroupId = null;
        updateSelectionBars();
        render();
        return;
      }
      if (k === 'z') {
        e.preventDefault();
        e.shiftKey ? stepHistory('redo', 'undo') : stepHistory('undo', 'redo');
      } else if (k === 'y') {
        e.preventDefault();
        stepHistory('redo', 'undo');
      }
      return;
    }
    if (e.altKey) return;
    if (k === 'f') {
      e.preventDefault();
      toggleFullscreen();
      return;
    }
    if (k === '0') {
      e.preventDefault();
      fitToContent({ local: true, immediate: true });
      return;
    }
    if (k === '+' || k === '=') {
      e.preventDefault();
      zoomBy(1.25);
      return;
    }
    if (k === '-' || k === '_') {
      e.preventDefault();
      zoomBy(0.8);
      return;
    }
    if (isViewer) return;
    if (k === 'delete' || k === 'backspace') {
      if (selectedIds.size) {
        e.preventDefault();
        deleteSelectedSelection();
        return;
      }
      if (selectedId) {
        e.preventDefault();
        deleteSelectedImage();
        return;
      }
      if (selectedTextId) {
        e.preventDefault();
        deleteSelectedText();
        return;
      }
      if (selectedGroupId) {
        e.preventDefault();
        deleteSelectedGroup();
        return;
      }
    }
    if (SHORT_TOOL[k]) {
      e.preventDefault();
      setTool(SHORT_TOOL[k]);
      return;
    }
    if (k === 'i') {
      e.preventDefault();
      openImagePicker('add');
      return;
    }
    if (k === '[' || k === ']') {
      e.preventDefault();
      cycleSheet(k === ']' ? 1 : -1);
      return;
    }
    if (k === 'm') {
      e.preventDefault();
      toggleMono();
    }
  }

  /* ---------- broadcasting (WebSocket) ---------- */
  let ws = null;
  let reconnectTimer = 0;

  let codeSignature = '';
  const codeSignatureNow = () =>
    JSON.stringify([codeState.open, codeState.lang, codeState.docs, CODE_LANGS.map((l) => codeState.io?.[l]?.stdin || '')]);
  let tooLargeWarned = false;
  function send(msg) {
    if (isViewer) return;
    // Code edits advance the revision too, so ones made offline are not treated as synced.
    if (msg.t === 'code' || msg.t === 'code-lang' || msg.t === 'code-open' || msg.t === 'code-stdin') {
      const next = codeSignatureNow();
      if (next !== codeSignature) {
        codeSignature = next;
        bumpRev();
        persistLocal();
      }
      msg = { ...msg, rev };
    }
    if (!ws || ws.readyState !== 1) return;
    const frames = frameMessage(msg);
    if (!frames) {
      if (!tooLargeWarned) toast('This board is too large to sync — remove some images', true, 5200);
      tooLargeWarned = true;
      return;
    }
    tooLargeWarned = false;
    for (const frame of frames) ws.send(frame);
  }
  function updateStatus() {
    publish();
  }
  function updateTeachButton() {
    // Derived from isViewer in the React snapshot.
  }
  function setRole(teacher) {
    if (!teacher) {
      endLaser();
      clearSelection();
      drawing = null;
      erasing = null;
      draft = null;
      pinch = null;
      pan = null;
      pointers.clear();
      if (textItem) {
        textItem = null;
        textEdit = null;
        editor.style.display = 'none';
        editor.blur();
      }
      document.body.classList.remove('dragging');
      following = true;
      updateFollowUI();
    }
    isViewer = !teacher;
    document.body.classList.toggle('viewer', isViewer);
    updateTeachButton();
    updateCodeAccess();
    setTool(tool);
    updateLaserClearUI();
    updateFollowUI();
    updateHistoryButtons();
    updateSheetUI();
    updateStatus();
    publish();
  }

  function adoptBoard(m) {
    let list = [];
    if (Array.isArray(m.sheets)) list = m.sheets.map((s, i) => cleanClientSheet(s, i + 1)).filter(Boolean);
    else if (Array.isArray(m.items)) {
      list = [cleanClientSheet({ id: 'sheet-1', name: 'Sheet 1', items: m.items, view: m.view }, 1)];
    }
    if (!list.length) list = [blankSheet('Sheet 1')];
    const seen = new Set();
    for (const s of list) {
      while (seen.has(s.id)) s.id = uid();
      seen.add(s.id);
    }
    sheets = list;
    cur = sheets.some((s) => s.id === m.cur) ? m.cur : sheets[0].id;
    const active = activeSheet();
    const v = validCam(m.view);
    if (v) active.view = v;
    setItems(active.items);
    rev = Number.isFinite(Number(m.rev)) ? Number(m.rev) : 0;
    ackRev = rev;
    boardBg = normalizeBackground(m.bg);
    draft = null;
    selectedId = null;
    selectedTextId = null;
    selectedGroupId = null;
    selectedIds = new Set();
    marquee = null;
    document.body.classList.remove('selecting');
    transform = null;
    updateSelectionBars();
    history = { undo: [], redo: [] };
    sheetHistories.clear();
    gotInit = true;
    updateHistoryButtons();
    updateSheetUI();
  }
  function sendInit() {
    send({
      t: 'init',
      sheets: sheets.map((s) => ({ id: s.id, name: s.name, items: s.items, view: validCam(s.view) })),
      cur,
      rev,
      code: codeState,
      bg: boardBg,
    });
  }

  function handleInit(m) {
    // While reconnecting as teacher we keep our local copy; role will reconcile revisions.
    if (wasTeacher && !isViewer) return;
    adoptBoard(m);
    applyCodeState(m.code);
    setCodeRunning(m.running);
    const v = validCam(m.view);
    if (v) {
      teacherCam = { ...v };
      if (following) cam = viewerCamFor(v);
    } else if (items.length) {
      fitToContent({ local: false });
    } else if (isViewer) {
      teacherCam = null;
      cam = { x: 0, y: 0, s: 1 };
    }
    render();
    if (textItem) placeEditor();
    updateFollowUI();
  }

  function followSheetView(view) {
    const v = validCam(view);
    if (!v) return false;
    teacherCam = { ...v };
    if (isViewer && following) {
      cam = viewerCamFor(v);
      render();
      if (textItem) placeEditor();
    }
    updateFollowUI();
    return true;
  }

  function receive(m) {
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'init':
        handleInit(m);
        break;
      case 'background':
        if (isViewer) {
          const next = normalizeBackground(m.bg);
          if (next !== boardBg) {
            boardBg = next;
            publish();
            render();
            if (textItem) placeEditor();
          }
        }
        break;
      case 'code-open':
      case 'code-lang':
      case 'code':
      case 'code-cursor':
      case 'code-stdin':
      case 'code-run-start':
      case 'code-run-result':
      case 'code-run-cancel':
      case 'code-run-reject':
        receiveCode(m);
        break;
      case 'ack': {
        const n = Number(m.rev);
        if (!isViewer && Number.isFinite(n)) {
          ackRev = n;
          rev = Math.max(rev, n);
          persistLocal();
        }
        break;
      }
      case 'count':
        watching = Math.max(0, Number(m.n) || 0);
        updateStatus();
        break;
      case 'role': {
        if (m.teacher) {
          const resume = wasTeacher;
          // Read before anything can overwrite it: this is what was drawn but maybe never sent.
          const local = resume ? { sheets, cur, rev, ackRev, bg: boardBg, code: codeState } : readBackup();
          wasTeacher = true;
          setRole(true);
          clearTeachParam();
          hideToast();
          try {
            sessionStorage.setItem('livenote-key', key);
          } catch (e) {
            // Ignore storage failures.
          }
          gotInit = true;
          setCodeRunning(m.running);
          const server = {
            sheets: Array.isArray(m.sheets) ? m.sheets : [],
            cur: m.cur,
            bg: m.bg,
            rev: Number(m.rev) || 0,
            empty: !!m.empty,
            code: cleanCode(m.code),
          };
          const outcome = reconcile(local, server, uid);
          const showCamera = () => {
            const v = validCam(activeSheet().view);
            if (v) cam = rawCam(v);
            else if (items.length) fitToContent({ local: true });
            else cam = { x: 0, y: 0, s: 1 };
          };
          if (outcome.action === 'server') {
            // A reconnect with nothing new on either side keeps the board and its undo history.
            if (!resume || server.rev !== rev) {
              adoptBoard(m);
              applyCodeState(m.code);
              showCamera();
              if (!resume && (m.empty || !validCam(m.view))) {
                sendInit();
                queueView(true);
              }
            } else {
              ackRev = rev;
              queueView(true);
            }
          } else {
            const state = outcome.state;
            if (resume && outcome.action === 'local') {
              rev = state.rev;
              applyCodeState(state.code);
            } else {
              adoptBoard(state);
              applyCodeState(state.code);
              showCamera();
            }
            // Not confirmed until the server acknowledges it.
            ackRev = server.rev;
            sendInit();
            queueView(true);
            if (outcome.action === 'merge') toast('Unsent work was kept in "recovered" sheets', true, 5200);
            else if (!resume) toast('Restored your unsent changes');
          }
          gotInit = true;
          persistLocal();
          updateHistoryButtons();
          updateSheetUI();
          keepAwake();
          render();
          if (textItem) placeEditor();
        } else {
          codeRunning = null;
          setRole(false);
          wasTeacher = false;
          key = '';
          try {
            sessionStorage.removeItem('livenote-key');
          } catch (e) {
            // Ignore storage failures.
          }
          teacherCam = rawCam(cam);
          following = true;
          updateFollowUI();
          if (m.reason) toast(m.reason, true, 4200);
          if (wantTeach) setTimeout(maybeAutoTeach, 250);
        }
        updateStatus();
        break;
      }
      case 'error':
        key = '';
        try {
          sessionStorage.removeItem('livenote-key');
        } catch (e) {
          // Ignore storage failures.
        }
        toast(m.msg || 'Something went wrong', true, 5200);
        break;
      case 'view': {
        if (m.sheet && m.sheet !== cur) break;
        followSheetView(m.view);
        break;
      }
      case 'add':
        if (isViewer) {
          if (m.sheet && m.sheet !== cur) break;
          if (m.item) items.push(m.item);
          draft = null;
          if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
          updateSheetUI();
          render();
        }
        break;
      case 'items':
        if (isViewer) {
          if (m.sheet && m.sheet !== cur) break;
          setItems(Array.isArray(m.items) ? m.items : []);
          draft = null;
          if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
          updateSheetUI();
          render();
        }
        break;
      case 'update':
        if (isViewer && (!m.sheet || m.sheet === cur) && typeof m.id === 'string' && m.patch && typeof m.patch === 'object') {
          const idx = items.findIndex((it) => it && it.id === m.id);
          if (idx >= 0) {
            const curItem = items[idx];
            const next = { ...curItem };
            for (const k of ['x', 'y']) {
              const v = Number(m.patch[k]);
              if (Number.isFinite(v)) next[k] = v;
            }
            if (curItem.type === 'image') {
              for (const k of ['w', 'h']) {
                const v = Number(m.patch[k]);
                if (Number.isFinite(v)) next[k] = Math.min(20000, Math.max(1, v));
              }
              if (typeof m.patch.src === 'string' && m.patch.src.startsWith('data:image/')) next.src = m.patch.src;
            } else if (curItem.type === 'text') {
              if (typeof m.patch.text === 'string') next.text = m.patch.text;
              if (typeof m.patch.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(m.patch.color)) next.color = m.patch.color;
              if (typeof m.patch.mono === 'boolean') next.mono = m.patch.mono;
              const size = Number(m.patch.size);
              if (Number.isFinite(size)) next.size = Math.min(240, Math.max(6, size));
            }
            items[idx] = next;
            if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
            render();
          }
        }
        break;
      case 'remove':
        if (isViewer && (!m.sheet || m.sheet === cur) && typeof m.id === 'string') {
          const idx = items.findIndex((it) => it && it.id === m.id);
          if (idx >= 0) {
            items.splice(idx, 1);
            draft = null;
            if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
            updateSheetUI();
            render();
          }
        }
        break;
      case 'draft':
        if (isViewer) {
          if (m.sheet && m.sheet !== cur) break;
          draft = m.item || null;
          render();
        }
        break;
      case 'pts':
        if (isViewer && (!m.sheet || m.sheet === cur) && draft && draft.id === m.id && Array.isArray(m.pts)) {
          draft.pts.push(...m.pts);
          render();
        }
        break;
      case 'laser':
        if (isViewer && typeof m.id === 'string') {
          const x = Number(m.x);
          const y = Number(m.y);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            const now = performance.now();
            let L = lasers.get(m.id);
            if (!L) {
              L = { id: m.id, pts: [], endedAt: null, lastAt: now };
              lasers.set(m.id, L);
            }
            L.pts.push({ x, y, t: now });
            if (L.pts.length > 180) L.pts.shift();
            L.lastAt = now;
            if (m.end) L.endedAt = now;
            scheduleLaserFade();
            render();
          }
        }
        break;
      case 'sheet-add':
        if (isViewer) {
          clearLasers();
          const sh = cleanClientSheet(m.sheet, sheets.length + 1);
          if (sh && !sheets.some((s) => s.id === sh.id)) sheets.push(sh);
          if (m.cur && sheets.some((s) => s.id === m.cur)) {
            cur = m.cur;
            setItems(activeSheet().items);
            draft = null;
          }
          if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
          followSheetView(m.view);
          updateSheetUI();
          render();
        }
        break;
      case 'sheet-rename':
        if (isViewer && typeof m.id === 'string') {
          const sh = sheets.find((s) => s.id === m.id);
          const name = typeof m.name === 'string' ? m.name.trim().slice(0, 60) : '';
          if (sh && name) {
            sh.name = name;
            if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
            updateSheetUI();
          }
        }
        break;
      case 'sheet-cur':
        if (isViewer) {
          if (m.id && sheets.some((s) => s.id === m.id)) {
            clearLasers();
            cur = m.id;
            setItems(activeSheet().items);
            draft = null;
            if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
            followSheetView(m.view);
            updateSheetUI();
            render();
          }
        }
        break;
      case 'sheet-del':
        if (isViewer) {
          clearLasers();
          const idx = sheets.findIndex((s) => s.id === m.id);
          if (idx >= 0 && sheets.length > 1) {
            const wasCur = cur === m.id;
            sheets.splice(idx, 1);
            if (wasCur || !sheets.some((s) => s.id === cur)) {
              cur = sheets.some((s) => s.id === m.cur) ? m.cur : sheets[Math.min(idx, sheets.length - 1)].id;
              setItems(activeSheet().items);
              draft = null;
              if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
              followSheetView(m.view);
            }
          }
          if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
          updateSheetUI();
          render();
        }
        break;
      default:
        break;
    }
  }

  function connect() {
    if (destroyed) return;
    if (location.protocol === 'file:') {
      publish();
      return;
    }
    clearTimeout(reconnectTimer);
    const wsUrl =
      (location.protocol === 'https:' ? 'wss://' : 'ws://') +
      location.host +
      '/api/ws' +
      (roomId === DEFAULT_ROOM ? '' : '?room=' + encodeURIComponent(roomId));
    ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      connected = true;
      updateStatus();
      if (key) ws.send(JSON.stringify({ t: 'auth', key }));
      else if (wantTeach) setTimeout(maybeAutoTeach, 200);
    };
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch (err) {
        return;
      }
      receive(m);
    };
    ws.onclose = () => {
      connected = false;
      codeRunning = null;
      updateStatus();
      if (!destroyed) reconnectTimer = setTimeout(connect, 1000);
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch (e) {
        // Ignore close failures.
      }
    };
  }

  function stopTeaching() {
    finishText();
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'leave' }));
    else {
      key = '';
      wasTeacher = false;
      setRole(false);
      teacherCam = rawCam(cam);
      following = true;
      updateFollowUI();
    }
  }
  function startTeaching() {
    if (!isViewer) return;
    if (!ws || ws.readyState !== 1) {
      toast('Still connecting — try again in a moment', true);
      return;
    }
    closePopovers();
    publish({ dialog: { type: 'teacher', error: '' } });
  }
  function submitTeacherPassword(pw) {
    if (!ws || ws.readyState !== 1) {
      setDialogError('Still connecting — try again in a moment.');
      return;
    }
    if (!pw) {
      setDialogError('Please enter the password.');
      return;
    }
    key = pw;
    ws.send(JSON.stringify({ t: 'auth', key }));
    closeDialog();
  }
  function teachHereAction() {
    closePopovers();
    if (isViewer) startTeaching();
    else stopTeaching();
  }

  /* ---------- wake lock, resize, init ---------- */
  let wakeLock = null;
  async function keepAwake() {
    if (isViewer || !('wakeLock' in navigator)) return;
    try {
      if (wakeLock && !wakeLock.released) return;
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
      });
    } catch (e) {
      // Ignore wake lock failures.
    }
  }

  function attach() {
    if (attached || destroyed) return;
    attached = true;
    abortController = new AbortController();
    const signal = abortController.signal;
    stage = $('stage');
    bg = $('bg');
    ink = $('ink');
    editor = $('editor');
    bx = bg.getContext('2d');
    cx = ink.getContext('2d');

    ink.addEventListener('pointerdown', onInkPointerDown, { signal });
    ink.addEventListener('pointermove', onInkPointerMove, { signal });
    ink.addEventListener('pointerup', pointerUp, { signal });
    ink.addEventListener('pointercancel', pointerUp, { signal });
    ink.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    stage.addEventListener('wheel', onStageWheel, { passive: false, signal });

    editor.addEventListener(
      'input',
      () => {
        if (!textItem) return;
        textItem.text = editor.value;
        placeEditor();
        if (textEdit && !textEdit.isNew) {
          const idx = items.findIndex((it) => it && it.id === textEdit.id);
          if (idx < 0) return;
          if (!textEdit.changed) {
            pushHistory();
            textEdit.changed = true;
          }
          draft = null;
          items[idx] = {
            ...items[idx],
            text: textItem.text,
            color: textItem.color,
            size: textItem.size,
            mono: textItem.mono,
            x: textItem.x,
            y: textItem.y,
          };
          bumpRev();
          send({
            t: 'update',
            id: textItem.id,
            rev,
            patch: {
              text: textItem.text,
              color: textItem.color,
              size: textItem.size,
              mono: textItem.mono,
              x: textItem.x,
              y: textItem.y,
            },
          });
          persistLocal();
          render();
          return;
        }
        draft = textItem;
        send({ t: 'draft', item: textItem });
        render();
      },
      { signal },
    );
    editor.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          finishText();
          return;
        }
        if (e.key === 'Tab') {
          e.preventDefault();
          editor.setRangeText('    ', editor.selectionStart, editor.selectionEnd, 'end');
          editor.dispatchEvent(new Event('input'));
        }
      },
      { signal },
    );

    document.addEventListener(
      'pointerdown',
      (e) => {
        if (!e.target.closest('.pop-wrap,.menu-wrap')) closePopovers();
      },
      { capture: true, signal },
    );
    document.addEventListener('fullscreenchange', () => {
      updateFsUI();
      render();
    }, { signal });
    document.addEventListener('webkitfullscreenchange', () => {
      updateFsUI();
      render();
    }, { signal });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) keepAwake();
    }, { signal });
    window.addEventListener('keydown', onKeyDown, { signal });
    window.addEventListener('pagehide', () => {
      if (saveTimer) writeBackup();
    }, { signal });

    const codeFallback = $('codeFallback');
    if (codeFallback) {
      codeFallback.addEventListener(
        'input',
        () => {
          if (isViewer) return;
          const lang = codeState.lang;
          codeState.docs[lang] = codeFallback.value.slice(0, CODE_MAX);
          scheduleCodeSend();
          publish();
        },
        { signal },
      );
      codeFallback.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            runCurrentCode();
          }
        },
        { signal },
      );
    }
    const imageInput = $('imageInput');
    if (imageInput) imageInput.addEventListener('change', onImageInputChange, { signal });

    resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        if (textItem) placeEditor();
        render();
      });
    });
    resizeObserver.observe(stage);

    document.body.classList.add('viewer');
    document.body.dataset.bg = boardBg;
    document.body.classList.remove('tool-hand');
    setTool('pen');
    setColor(color);
    updateFsUI();
    updateTeachButton();
    updateFollowUI();
    updateSheetUI();
    updateStatus();
    render();
    connect();
  }
  let resizeRaf = 0;

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    attached = false;
    if (abortController) abortController.abort();
    if (resizeObserver) resizeObserver.disconnect();
    cancelAnimationFrame(resizeRaf);
    cancelAnimationFrame(laserRaf);
    clearTimeout(toastTimer);
    clearTimeout(saveTimer);
    clearTimeout(viewTimer);
    clearTimeout(codeSendTimer);
    clearTimeout(codeStdinTimer);
    clearTimeout(codeCursorTimer);
    clearTimeout(reconnectTimer);
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      try {
        ws.close();
      } catch (e) {
        // Ignore close failures.
      }
      ws = null;
    }
    listeners.clear();
  }

  snapshot = buildSnapshot();

  return {
    subscribe,
    getSnapshot,
    attach,
    destroy,
    actions: {
      togglePopover,
      closePopovers,
      setTool,
      setColor,
      setBackground,
      setStrokeSize,
      toggleMono,
      undo,
      redo,
      fitBoard: () => {
        closePopovers();
        fitToContent({ local: true, immediate: true });
      },
      zoomIn: () => {
        closePopovers();
        zoomBy(1.25);
      },
      zoomOut: () => {
        closePopovers();
        zoomBy(0.8);
      },
      clearActiveSheet,
      clearRedLasers,
      shareClassLink,
      copyShareLink,
      exportPNG: () => {
        closePopovers();
        exportPNG();
      },
      showHelp,
      followTeacher,
      sheetChipClick,
      createSheet: () => {
        closePopovers();
        createSheet();
      },
      requestDeleteActiveSheet: () => {
        closePopovers();
        requestDeleteActiveSheet();
      },
      selectSheetFromDialog,
      sheetDialogNew,
      sheetDialogDup,
      sheetDialogRename,
      sheetDialogClear,
      sheetDialogDelete,
      openImagePicker,
      deleteSelectedImage,
      deleteSelectedSelection,
      clearSelection,
      editSelectedText,
      duplicateSelectedText,
      deleteSelectedText,
      toggleFullscreen,
      leaveFullscreen,
      openRoomDialog,
      submitRoomDialog,
      clearDialogError,
      closeDialog,
      startTeaching,
      submitTeacherPassword,
      teachHereAction,
      toggleCodeOpen,
      closeCodePanel,
      setCodeLang: (lang) => setCodeLang(lang, true),
      copyCode,
      analyzeCode: analyzeCurrentCode,
      formatCurrentCode,
      loadCodeTemplate,
      setCodePref,
      setCodeStdin,
      runCode: runCurrentCode,
    },
  };
}
