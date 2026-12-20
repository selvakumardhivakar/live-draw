(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const stage = $('stage'), bg = $('bg'), ink = $('ink'), bx = bg.getContext('2d'), cx = ink.getContext('2d'), editor = $('editor');
  const TAU = Math.PI * 2;
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const W_ = () => stage.clientWidth;
  const H_ = () => stage.clientHeight;

  const PRESET_COLORS = ['#111827', '#dc2626', '#2563eb', '#059669'];
  const SHAPES = ['line', 'arrow', 'rect', 'ellipse'];
  const SHAPE_LABELS = { line: 'Line', arrow: 'Arrow', rect: 'Rect', ellipse: 'Oval' };
  const SHORT_TOOL = { p: 'pen', h: 'marker', e: 'eraser', x: 'supereraser', t: 'text', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', v: 'hand', s: 'laser', g: 'redlaser' };
  const RED_LASER = '#ef4444';
  const DEFAULT_ROOM = 'main';
  const ROOM_RE = /^\d{1,12}$/;
  function roomFromLocation() {
    try {
      const m = location.pathname.match(/^\/room\/([^/]+)\/?$/);
      const room = m ? decodeURIComponent(m[1]).trim() : '';
      return ROOM_RE.test(room) ? room : DEFAULT_ROOM;
    } catch (e) { return DEFAULT_ROOM; }
  }
  const roomId = roomFromLocation();
  const storageKey = (base) => (roomId === DEFAULT_ROOM ? base : base + ':' + roomId);
  let wantTeach = (() => {
    try { return new URLSearchParams(location.search).get('teach') === '1'; } catch (e) { return false; }
  })();
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- state ---------- */
  function blankSheet(name, id) {
    return { id: id || uid(), name: name || 'Sheet 1', items: [], view: null };
  }
  let sheets = [blankSheet('Sheet 1')];
  let cur = sheets[0].id;
  let items = sheets[0].items;
  let draft = null, rev = 0, gotInit = false;
  let tool = 'pen', lastShape = 'line', color = '#111827', strokeSize = 4, mono = false;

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
  let isViewer = true, wasTeacher = false;
  let teacherCam = null, following = true;
  let watching = 0, connected = false;
  let key = '';
  try { key = sessionStorage.getItem('livenote-key') || ''; } catch (e) {}

  /* ---------- live code editor state ---------- */
  const CODE_LANGS = ['cpp', 'java', 'python'];
  const CODE_LABELS = { cpp: 'C++', java: 'Java', python: 'Python' };
  const CODE_MONACO = { cpp: 'cpp', java: 'java', python: 'python' };
  const CODE_TEMPLATES = window.CODE_BOILERPLATES || {};
  const CODE_MAX = 200000;
  function blankCode() { return { open: false, lang: 'cpp', docs: { cpp: '', java: '', python: '' } }; }
  function cleanCode(raw) {
    const out = blankCode();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    out.open = !!raw.open;
    if (CODE_LANGS.includes(raw.lang)) out.lang = raw.lang;
    const docs = raw.docs && typeof raw.docs === 'object' && !Array.isArray(raw.docs) ? raw.docs : {};
    for (const lang of CODE_LANGS) {
      if (typeof docs[lang] === 'string') out.docs[lang] = docs[lang].slice(0, CODE_MAX);
    }
    return out;
  }
  let codeState = blankCode();
  let codeEditor = null, codeModels = null, codeMonaco = null;
  let codeLoadPromise = null, codeFallbackMode = false, codeApplying = false;
  let codeSendTimer = 0, codeCursorTimer = 0;
  let codeCursor = { lang: 'cpp', line: 1, col: 1 };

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
      return { sheets: list, cur: curId, rev: Number(saved.rev) || 0 };
    }
    if (Array.isArray(saved.items)) {
      const s = { id: 'sheet-1', name: 'Sheet 1', items: saved.items.filter((it) => it && typeof it === 'object'), view: validCam(saved.view) };
      return { sheets: [s], cur: s.id, rev: Number(saved.rev) || 0 };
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
      return { sheets: list, cur: list[0].id, rev: 1 };
    }
    return null;
  }
  let saved = null;
  try { saved = migrateLegacy(JSON.parse(localStorage.getItem(storageKey('livenote')))); } catch (e) {}
  let saveTimer = 0;
  function persistLocal() {
    if (isViewer) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      syncActiveSheetView();
      try { localStorage.setItem(storageKey('livenote'), JSON.stringify({ sheets, cur, rev })); } catch (e) {}
    }, 350);
  }

  /* ---------- camera: cam.x / cam.y is the world point at the centre of the screen ---------- */
  function validCam(v) {
    if (!v || typeof v !== 'object') return null;
    const x = Number(v.x), y = Number(v.y), s = Number(v.s);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(s)) return null;
    const out = { x, y, s: clamp(s, 0.08, 8) };
    const rw = Number(v.rw), rh = Number(v.rh), vx = Number(v.vx), vy = Number(v.vy);
    if (Number.isFinite(rw) && Number.isFinite(rh) && rw > 0 && rh > 0) {
      out.rw = rw; out.rh = rh;
      if (Number.isFinite(vx) && Number.isFinite(vy)) { out.vx = vx; out.vy = vy; }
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
    const area = visibleRect(), W = W_(), H = H_();
    const k = clamp(Math.min(area.cw / v.rw, area.ch / v.rh), 1, 2.2);
    const s = clamp(v.s * k, 0.08, 8);
    return { x: v.vx - (area.cx - W / 2) / s, y: v.vy - (area.cy - H / 2) / s, s };
  }
  function viewPayload() {
    const area = visibleRect(), W = W_(), H = H_();
    return {
      x: cam.x, y: cam.y, s: cam.s,
      vx: cam.x + (area.cx - W / 2) / cam.s, vy: cam.y + (area.cy - H / 2) / cam.s,
      rw: Math.round(area.cw), rh: Math.round(area.ch),
    };
  }
  const toWorld = (px, py) => ({ x: cam.x + (px - W_() / 2) / cam.s, y: cam.y + (py - H_() / 2) / cam.s });
  const toScreen = (wx, wy) => ({ x: W_() / 2 + (wx - cam.x) * cam.s, y: H_() / 2 + (wy - cam.y) * cam.s });
  const local = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  let viewTimer = 0, lastViewAt = 0, cameraMoved = false;
  function queueView(immediate) {
    if (isViewer) return;
    if (immediate) {
      if (viewTimer) { clearTimeout(viewTimer); viewTimer = 0; }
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
    $('followBtn').hidden = !(isViewer && !following && teacherCam);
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
      if (isViewer) { if (following) setFollowing(false); else updateFollowUI(); }
      else { syncActiveSheetView(); queueView(false); persistLocal(); }
    }
    render();
    if (textItem) placeEditor();
  }

  /* ---------- bounds & fit ---------- */
  const measureCtx = document.createElement('canvas').getContext('2d');
  function fontOf(i) {
    return i.size + 'px ' + (i.mono ? 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace' : '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif');
  }
  function boundsOfItem(i) {
    if (!i || typeof i !== 'object') return null;
    if (i.type === 'eraser' || i.type === 'supereraser') return null; // erased marks don't grow the board
    if (Array.isArray(i.pts) && i.pts.length >= 2) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let k = 0; k < i.pts.length; k += 2) {
        const x = i.pts[k], y = i.pts[k + 1];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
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
        minX: Math.min(i.x1, i.x2) - pad, minY: Math.min(i.y1, i.y2) - pad,
        maxX: Math.max(i.x1, i.x2) + pad, maxY: Math.max(i.y1, i.y2) + pad,
      };
    }
    return null;
  }
  function bounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, any = false;
    for (const it of items) {
      const b = boundsOfItem(it);
      if (!b) continue;
      any = true;
      if (b.minX < minX) minX = b.minX; if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX; if (b.maxY > maxY) maxY = b.maxY;
    }
    return any ? { minX, minY, maxX, maxY } : null;
  }
  function visibleRect() {
    const W = W_(), H = H_();
    let top = 12, bottom = H - 12;
    const tb = $('topbar');
    if (tb && getComputedStyle(tb).display !== 'none') {
      const r = tb.getBoundingClientRect();
      if (r.height) top = Math.max(top, r.bottom + 8);
    }
    if (!document.body.classList.contains('viewer')) {
      const d = $('dock').getBoundingClientRect();
      if (d.height) bottom = Math.min(bottom, d.top - 8);
    }
    const cy = (top + bottom) / 2;
    return { left: 12, right: W - 12, top, bottom, cx: W / 2, cy, cw: W - 24, ch: Math.max(60, bottom - top) };
  }
  function fitToContent(opts = {}) {
    const localCam = opts.local !== false;
    const W = W_(), H = H_(), area = visibleRect(), b = bounds();
    let next;
    if (!b) {
      next = { x: 0, y: 0, s: 1 };
    } else {
      const bw = Math.max(b.maxX - b.minX, 40), bh = Math.max(b.maxY - b.minY, 40);
      const pad = 18;
      const s = clamp(Math.min((area.cw - pad * 2) / bw, (area.ch - pad * 2) / bh), 0.08, 1.8);
      const cxWorld = (b.minX + b.maxX) / 2, cyWorld = (b.minY + b.maxY) / 2;
      next = { x: cxWorld - (area.cx - W / 2) / s, y: cyWorld - (area.cy - H / 2) / s, s };
    }
    cam = next;
    if (localCam) {
      if (isViewer) { if (following) setFollowing(false); else updateFollowUI(); }
      else { syncActiveSheetView(); queueView(false); persistLocal(); if (opts.immediate) queueView(true); }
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

  let queued = false, dpr = 1, bgKey = '';
  function render() {
    if (!queued) { queued = true; requestAnimationFrame(paint); }
  }
  function syncCanvas() {
    const W = W_(), H = H_();
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const pw = Math.max(1, Math.round(W * dpr)), ph = Math.max(1, Math.round(H * dpr));
    if (bg.width !== pw || bg.height !== ph) { bg.width = pw; bg.height = ph; ink.width = pw; ink.height = ph; }
  }
  function drawGrid(g, W, H, s) {
    let step = 32;
    while (step * s < 20) step *= 2;
    while (step * s > 76) step /= 2;
    const tl = toWorld(0, 0), br = toWorld(W, H);
    const startX = Math.floor(tl.x / step) * step, startY = Math.floor(tl.y / step) * step;
    g.fillStyle = '#d2d9e5';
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
    queued = false;
    updateLaserClearUI();
    syncCanvas();
    const W = W_(), H = H_(), d = dpr, s = cam.s;
    const key = W + ',' + H + ',' + d + ',' + cam.x + ',' + cam.y + ',' + s;
    if (key !== bgKey) {
      bgKey = key;
      bx.setTransform(d, 0, 0, d, 0, 0);
      bx.fillStyle = '#ffffff';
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
  }
  function drawItem(g, i) {
    if (!i || typeof i !== 'object') return;
    g.save();
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = g.fillStyle = i.color || '#111827';
    g.lineWidth = Math.max(0.5, i.width || 1);
    if (i.type === 'image') {
      const img = imageFor(i);
      if (img) g.drawImage(img, i.x, i.y, i.w, i.h);
      g.restore();
      return;
    }
    if (i.type === 'redlaser') {
      // Persistent red laser marks: always red, glowing, and kept until explicitly cleared.
      const p = Array.isArray(i.pts) ? i.pts : [];
      if (p.length < 2) { g.restore(); return; }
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
          g.beginPath(); g.arc(p[0], p[1], r, 0, TAU); g.fill();
        }
        g.restore();
        return;
      }
      const trace = () => {
        g.beginPath();
        g.moveTo(p[0], p[1]);
        for (let k = 2; k < p.length - 2; k += 2) g.quadraticCurveTo(p[k], p[k + 1], (p[k] + p[k + 2]) / 2, (p[k + 1] + p[k + 3]) / 2);
        g.lineTo(p[p.length - 2], p[p.length - 1]);
      };
      const layers = [
        ['rgba(239,68,68,.16)', lw * 5],
        ['rgba(239,68,68,.38)', lw * 2.3],
        ['rgba(239,68,68,.96)', lw],
        ['rgba(254,202,202,.72)', lw * 0.34],
      ];
      for (const [stroke, width] of layers) {
        g.strokeStyle = stroke; g.lineWidth = Math.max(0.5, width);
        trace(); g.stroke();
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
        for (let k = 2; k < p.length - 2; k += 2) g.quadraticCurveTo(p[k], p[k + 1], (p[k] + p[k + 2]) / 2, (p[k + 1] + p[k + 3]) / 2);
        g.lineTo(p[p.length - 2], p[p.length - 1]);
        g.stroke();
      }
    } else if (i.type === 'text') {
      g.font = fontOf(i);
      g.textBaseline = 'top';
      String(i.text || '').split('\n').forEach((t, n) => g.fillText(t.replace(/\t/g, '    '), i.x, i.y + n * i.size * 1.3 + i.size * 0.15));
    } else {
      const x1 = i.x1, y1 = i.y1, x2 = i.x2, y2 = i.y2;
      g.beginPath();
      if (i.type === 'rect') g.rect(x1, y1, x2 - x1, y2 - y1);
      else if (i.type === 'ellipse') g.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, TAU);
      else {
        g.moveTo(x1, y1); g.lineTo(x2, y2);
        if (i.type === 'arrow') {
          const a = Math.atan2(y2 - y1, x2 - x1), h = 12 + g.lineWidth * 2;
          for (const d of [-0.5, 0.5]) { g.moveTo(x2, y2); g.lineTo(x2 - h * Math.cos(a + d), y2 - h * Math.sin(a + d)); }
        }
      }
      g.stroke();
    }
    g.restore();
  }

  /* ---------- toast & dialogs ---------- */
  let toastTimer = 0;
  function toast(msg, warn, ms) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.toggle('warn', !!warn);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms || 2800);
  }
  function openDialog(html, cls) {
    const d = $('dlg');
    d.className = cls || '';
    d.innerHTML = html;
    if (!d.open) d.showModal();
    return d;
  }
  function closeDialogs() { const d = $('dlg'); if (d.open) d.close(); }

  /* ---------- history & local edits (teacher) ---------- */
  function updateHistoryButtons() {
    $('undo').disabled = !history.undo.length;
    $('redo').disabled = !history.redo.length;
  }
  function pushHistory() {
    history.undo.push(items.slice());
    if (history.undo.length > 100) history.undo.shift();
    history.redo = [];
    updateHistoryButtons();
  }
  function bumpRev() { rev = Math.max(0, Number(rev) || 0) + 1; }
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
    finishText();
    if (transform) finishImageTransform();
    if (drawing) { drawing = null; draft = null; send({ t: 'draft', item: null }); }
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

  /* ---------- text tool ---------- */
  let textItem = null, textEdit = null;
  function showTextEditor() {
    editor.style.display = 'block';
    editor.style.color = 'transparent';
    editor.style.caretColor = textItem.color;
    placeEditor();
    setTimeout(() => {
      try { editor.focus({ preventScroll: true }); } catch (e) { editor.focus(); }
      if (!textEdit || textEdit.isNew) return;
      try { const n = editor.value.length; editor.setSelectionRange(n, n); } catch (e) {}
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
    const cur = items[idx];
    if (reselect) { selectedId = null; selectedTextId = null; updateSelectionBars(); }
    textEdit = { id: cur.id, isNew: false, changed: false, original: { ...cur }, reselect: !!reselect };
    textItem = { ...cur };
    draft = null;
    editor.value = textItem.text || '';
    showTextEditor();
    render();
  }
  function placeEditor() {
    if (!textItem) return;
    const i = textItem, sp = toScreen(i.x, i.y), lines = i.text.split('\n');
    cx.save();
    cx.font = fontOf(i);
    const w = Math.max(i.size * 6, ...lines.map((t) => cx.measureText(t.replace(/\t/g, '    ')).width + i.size));
    cx.restore();
    Object.assign(editor.style, {
      left: sp.x + 'px', top: sp.y + 'px', font: fontOf(i), lineHeight: '1.3',
      caretColor: i.color, width: w + 'px', height: (lines.length * i.size * 1.3 + 4) + 'px',
      transform: 'scale(' + cam.s + ')', tabSize: '4',
    });
  }
  function finishText() {
    if (!textItem) return;
    const i = textItem, te = textEdit;
    textItem = null;
    textEdit = null;
    editor.style.display = 'none';
    editor.blur();
    if (te && !te.isNew) {
      const idx = items.findIndex((it) => it && it.id === te.id);
      if (!i.text.trim()) {
        if (idx >= 0) {
          if (!te.changed) { pushHistory(); te.changed = true; }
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
        if (te.changed) { persistLocal(); updateSheetUI(); }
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
  editor.addEventListener('input', () => {
    if (!textItem) return;
    textItem.text = editor.value;
    placeEditor();
    if (textEdit && !textEdit.isNew) {
      const idx = items.findIndex((it) => it && it.id === textEdit.id);
      if (idx < 0) return;
      if (!textEdit.changed) { pushHistory(); textEdit.changed = true; }
      draft = null;
      items[idx] = {
        ...items[idx], text: textItem.text, color: textItem.color, size: textItem.size,
        mono: textItem.mono, x: textItem.x, y: textItem.y,
      };
      bumpRev();
      send({
        t: 'update', id: textItem.id, rev,
        patch: { text: textItem.text, color: textItem.color, size: textItem.size, mono: textItem.mono, x: textItem.x, y: textItem.y },
      });
      persistLocal();
      render();
      return;
    }
    draft = textItem;
    send({ t: 'draft', item: textItem });
    render();
  });
  editor.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); finishText(); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      editor.setRangeText('    ', editor.selectionStart, editor.selectionEnd, 'end');
      editor.dispatchEvent(new Event('input'));
    }
  });

  /* ---------- transient laser pointer (never saved to the board) ---------- */
  const lasers = new Map();
  let laserStroke = null, laserRaf = 0;

  function pruneLasers(now) {
    let any = false;
    for (const [id, L] of lasers) {
      if (L.endedAt != null) {
        if (now - L.endedAt >= 900) { lasers.delete(id); continue; }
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
        g.strokeStyle = 'rgba(248,113,113,.22)'; g.lineWidth = 16; trace();
        g.strokeStyle = 'rgba(239,68,68,.65)'; g.lineWidth = 4.5; trace();
      }
      const last = sp[sp.length - 1];
      const r = 24 * (1 + 0.1 * Math.sin(now / 150));
      const grad = g.createRadialGradient(last.x, last.y, 0, last.x, last.y, r);
      grad.addColorStop(0, 'rgba(255,255,255,.95)');
      grad.addColorStop(.18, 'rgba(254,202,202,.92)');
      grad.addColorStop(.42, 'rgba(239,68,68,.75)');
      grad.addColorStop(1, 'rgba(239,68,68,0)');
      g.fillStyle = grad;
      g.beginPath(); g.arc(last.x, last.y, r, 0, TAU); g.fill();
      g.fillStyle = 'rgba(255,255,255,.95)';
      g.beginPath(); g.arc(last.x, last.y, 3.5, 0, TAU); g.fill();
      g.restore();
    }
  }

  /* ---------- selection: move/resize images, move/edit/duplicate/delete text ---------- */
  let selectedId = null, selectedTextId = null, transform = null, imagePickerMode = null;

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
  function updateSelectionBars() {
    const img = selectedItem(), txt = selectedText();
    if (!img && !transform) selectedId = null;
    if (!txt) selectedTextId = null;
    const ib = $('imgBar'), tb = $('textBar');
    if (ib) ib.hidden = !(!isViewer && img);
    if (tb) tb.hidden = !(!isViewer && txt);
  }
  function clearSelection() {
    if (!selectedId && !selectedTextId && !transform) { updateSelectionBars(); return; }
    if (transform) finishImageTransform();
    selectedId = null;
    selectedTextId = null;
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
    const a = toScreen(it.x, it.y), b = toScreen(it.x + it.w, it.y + it.h);
    const l = Math.min(a.x, b.x), r = Math.max(a.x, b.x), t = Math.min(a.y, b.y), bt = Math.max(a.y, b.y);
    return [
      { key: 'nw', x: l - 4, y: t - 4, anchor: { x: it.x + it.w, y: it.y + it.h }, corner: { x: it.x, y: it.y } },
      { key: 'ne', x: r + 4, y: t - 4, anchor: { x: it.x, y: it.y + it.h }, corner: { x: it.x + it.w, y: it.y } },
      { key: 'sw', x: l - 4, y: bt + 4, anchor: { x: it.x + it.w, y: it.y }, corner: { x: it.x, y: it.y + it.h } },
      { key: 'se', x: r + 4, y: bt + 4, anchor: { x: it.x, y: it.y }, corner: { x: it.x + it.w, y: it.y + it.h } },
    ];
  }
  function hitImageHandle(p, it) {
    let best = null, bestD = 22;
    for (const h of selectionHandles(it)) {
      const d = Math.hypot(p.x - h.x, p.y - h.y);
      if (d <= bestD) { bestD = d; best = h; }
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
  function drawSelection(g) {
    if (isViewer) return;
    const it = selectedItem();
    if (it) {
      const a = toScreen(it.x, it.y), b = toScreen(it.x + it.w, it.y + it.h);
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
      g.save();
      g.strokeStyle = '#2563eb';
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.strokeRect(x - 4, y - 4, w + 8, h + 8);
      g.setLineDash([]);
      for (const hd of selectionHandles(it)) {
        g.beginPath();
        g.arc(hd.x, hd.y, 7.5, 0, TAU);
        g.fillStyle = '#ffffff';
        g.fill();
        g.strokeStyle = '#2563eb';
        g.lineWidth = 2;
        g.stroke();
        g.beginPath();
        g.arc(hd.x, hd.y, 2.2, 0, TAU);
        g.fillStyle = '#2563eb';
        g.fill();
      }
      g.restore();
    }
    const txt = selectedText();
    if (txt) {
      const b = textBox(txt), a = toScreen(b.x, b.y), c = toScreen(b.x + b.w, b.y + b.h);
      const x = Math.min(a.x, c.x), y = Math.min(a.y, c.y), w = Math.abs(c.x - a.x), h = Math.abs(c.y - a.y);
      g.save();
      g.strokeStyle = '#2563eb';
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.strokeRect(x - 6, y - 6, w + 12, h + 12);
      g.restore();
    }
  }
  function startImageInteraction(p, pointerId) {
    if (isViewer) return false;
    const w = toWorld(p.x, p.y);
    const sel = selectedItem();
    if (sel) {
      const hd = hitImageHandle(p, sel);
      if (hd) {
        const v0 = { x: hd.corner.x - hd.anchor.x, y: hd.corner.y - hd.anchor.y };
        transform = {
          mode: 'resize', handle: hd.key, id: sel.id, pointerId, start: { ...sel }, anchor: hd.anchor, v0,
          p0: w, lastSend: 0, sentKey: '', changed: false, lastPatch: null,
        };
        document.body.classList.add('dragging');
        return true;
      }
    }
    const hit = itemAt(w);
    if (hit && (hit.type === 'image' || hit.type === 'text')) {
      if (hit.type === 'image') { selectedId = hit.id; selectedTextId = null; }
      else { selectedTextId = hit.id; selectedId = null; }
      updateSelectionBars();
      transform = {
        mode: hit.type === 'text' ? 'text-move' : 'move', id: hit.id, pointerId, start: { ...hit },
        offset: { x: w.x - hit.x, y: w.y - hit.y },
        lastSend: 0, sentKey: '', changed: false, lastPatch: null,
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
    const key = JSON.stringify(patch);
    if (key === transform.sentKey) return;
    transform.sentKey = key;
    transform.lastPatch = patch;
    bumpRev();
    send({ t: 'update', id: transform.id, patch, rev });
  }
  function updateImageTransform(w) {
    if (!transform) return;
    const idx = items.findIndex((it) => it && it.id === transform.id);
    if (idx < 0) return;
    let patch;
    if (transform.mode === 'move' || transform.mode === 'text-move') {
      patch = {
        x: Math.round((w.x - transform.offset.x) * 10) / 10,
        y: Math.round((w.y - transform.offset.y) * 10) / 10,
      };
    } else {
      const st = transform.start, v0 = transform.v0;
      const len2 = v0.x * v0.x + v0.y * v0.y || 1;
      const delta = (w.x - transform.p0.x) * v0.x + (w.y - transform.p0.y) * v0.y;
      const minScale = Math.max(24 / Math.max(st.w, 1), 24 / Math.max(st.h, 1));
      const scale = clamp(1 + delta / len2, minScale, 30);
      const nw = Math.round(st.w * scale * 10) / 10, nh = Math.round(st.h * scale * 10) / 10;
      const anchor = transform.anchor;
      const hkey = transform.handle || '';
      const x = (hkey.includes('w')) ? anchor.x - nw : anchor.x;
      const y = (hkey.includes('n')) ? anchor.y - nh : anchor.y;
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
    if (t.lastPatch && t.changed) {
      const old = t.sentKey;
      const key = JSON.stringify(t.lastPatch);
      if (key !== old) {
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
  let drawing = null, pinch = null, pan = null, sent = 0, lastSend = 0;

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

  ink.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    try { ink.setPointerCapture(e.pointerId); } catch (err) {}
    const p = local(e);
    pointers.set(e.pointerId, p);

    if (pointers.size === 2) {
      endLaser();
      if (transform) finishImageTransform();
      if (drawing) {
        drawing = null; draft = null;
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
      const lid = uid(), now = performance.now();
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
    drawing = { id: uid(), type: tool, color: tool === 'redlaser' ? RED_LASER : color, width: dw };
    if (['pen', 'marker', 'eraser', 'supereraser', 'redlaser'].includes(tool)) drawing.pts = [w.x, w.y];
    else Object.assign(drawing, { x1: w.x, y1: w.y, x2: w.x, y2: w.y });
    draft = drawing;
    sent = drawing.pts ? drawing.pts.length : 0;
    lastSend = Date.now();
    send({ t: 'draft', item: drawing });
    render();
  });

  function drawingWidth(t) {
    if (t === 'supereraser') return Math.max(160, strokeSize * 20);
    if (t === 'eraser') return strokeSize * 5;
    if (t === 'marker') return strokeSize * 4;
    if (t === 'redlaser') return Math.max(2, strokeSize);
    return strokeSize;
  }

  ink.addEventListener('pointermove', (e) => {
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
    if (transform && transform.pointerId === e.pointerId) {
      updateImageTransform(toWorld(p.x, p.y));
      return;
    }
    if (pan) {
      const dx = p.x - pan.x, dy = p.y - pan.y;
      if (dx || dy) {
        pan.x = p.x; pan.y = p.y;
        setCamera({ x: cam.x - dx / cam.s, y: cam.y - dy / cam.s, s: cam.s }, { local: true });
      }
      return;
    }
    if (laserStroke && laserStroke.pointerId === e.pointerId) {
      const L = lasers.get(laserStroke.id);
      if (L) {
        const w = toWorld(p.x, p.y), now = performance.now();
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
    if (!drawing) return;
    const w = toWorld(p.x, p.y);
    if (drawing.pts) drawing.pts.push(Math.round(w.x * 10) / 10, Math.round(w.y * 10) / 10);
    else { drawing.x2 = w.x; drawing.y2 = w.y; }
    if (Date.now() - lastSend > 45) flushDraft();
    render();
  });

  function pointerUp(e) {
    if (!pointers.delete(e.pointerId)) return;
    if (laserStroke && laserStroke.pointerId === e.pointerId) endLaser();
    if (transform && transform.pointerId === e.pointerId) finishImageTransform();
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      pan = null;
      document.body.classList.remove('dragging');
      if (!isViewer && cameraMoved) queueView(true);
      if (drawing) { const d = drawing; drawing = null; commit(d); }
    }
  }
  ink.addEventListener('pointerup', pointerUp);
  ink.addEventListener('pointercancel', pointerUp);
  ink.addEventListener('contextmenu', (e) => e.preventDefault());

  stage.addEventListener('wheel', (e) => {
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
  }, { passive: false });

  /* ---------- toolbar ---------- */
  function closePopovers() {
    $('shapePop').hidden = true; $('shapeBtn').setAttribute('aria-expanded', 'false');
    $('sizePop').hidden = true; $('sizeBtn').setAttribute('aria-expanded', 'false');
    $('moreMenu').hidden = true; $('more').setAttribute('aria-expanded', 'false');
    $('roomMenu').hidden = true; $('teach').setAttribute('aria-expanded', 'false');
  }
  function openPopover(pop, btn) {
    closePopovers();
    pop.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    // Keep the popover inside the screen and point its notch at the trigger.
    const ar = btn.getBoundingClientRect(), pr = pop.getBoundingClientRect();
    const left = clamp(ar.left + ar.width / 2 - pr.width / 2, 8, Math.max(8, innerWidth - 8 - pr.width));
    const parent = btn.offsetParent || document.body;
    const par = parent.getBoundingClientRect();
    pop.style.left = (left - par.left) + 'px';
    pop.style.setProperty('--arrow-x', clamp(ar.left + ar.width / 2 - left, 18, pr.width - 18) + 'px');
  }
  function setTool(t) {
    finishText();
    if (t !== 'hand') clearSelection();
    if (t !== 'laser') endLaser();
    if (SHAPES.includes(t)) lastShape = t;
    tool = t;
    document.querySelectorAll('.tool[data-tool]').forEach((b) => {
      const on = b.dataset.tool === t;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const shapeOn = SHAPES.includes(t);
    $('shapeBtn').classList.toggle('on', shapeOn);
    $('shapeBtn').setAttribute('aria-pressed', shapeOn ? 'true' : 'false');
    const shownShape = shapeOn ? t : lastShape;
    $('shapeIcon').setAttribute('href', '#i-' + shownShape);
    $('shapeLabel').textContent = SHAPE_LABELS[shownShape];
    document.querySelectorAll('.shape-opt').forEach((b) => b.classList.toggle('on', b.dataset.shape === shownShape));
    document.body.classList.toggle('tool-hand', t === 'hand');
    document.body.classList.toggle('tool-text', t === 'text');
    document.body.classList.toggle('tool-laser', t === 'laser');
    document.body.classList.toggle('tool-redlaser', t === 'redlaser');
    updateSizeUI();
    closePopovers();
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
    const btn = $('clearLaser'), mi = $('menuClearLaser');
    if (btn) btn.hidden = n === 0;
    if (mi) mi.disabled = n === 0;
  }
  function clearRedLasers() {
    if (isViewer) return;
    finishText();
    if (!items.some((it) => it && it.type === 'redlaser')) { toast('No red laser marks to clear'); return; }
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
    const d = openDialog(
      '<h2 id="dlgTitle"><svg class="ic"><use href="#i-' + (create ? 'plus' : 'broadcast') + '"/></svg>' + (create ? 'Create class room' : 'Join class room') + '</h2>' +
      '<p>' + (create
        ? 'Choose a room number for your class. Students open its link to join, and you enter as the teacher. If the room already exists, you open that room.'
        : 'Enter the room number your teacher shared. You will join as a student and follow the board live.') + '</p>' +
      '<label for="roomNum">Room number (numbers only)</label>' +
      '<input id="roomNum" class="room-input" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="12" autocomplete="off" placeholder="e.g. 101">' +
      '<div class="room-preview">Student path: <strong id="roomPreview">/room/</strong></div>' +
      '<div class="dlg-err" id="roomErr"></div>' +
      '<div class="dlg-actions"><button class="btn" type="button" data-close>Cancel</button>' +
      '<button class="btn primary" type="button" id="roomGo"><svg class="ic"><use href="#i-' + (create ? 'plus' : 'broadcast') + '"/></svg>' + (create ? 'Create room' : 'Join room') + '</button></div>'
    );
    const input = d.querySelector('#roomNum'), err = d.querySelector('#roomErr'), preview = d.querySelector('#roomPreview');
    const sync = () => { preview.textContent = '/room/' + input.value.trim(); };
    input.oninput = () => {
      input.value = input.value.replace(/\D+/g, '').slice(0, 12);
      err.textContent = '';
      sync();
    };
    const go = () => {
      const id = input.value.trim();
      if (!ROOM_RE.test(id)) { err.textContent = 'Enter a room number using 1–12 digits.'; input.focus(); return; }
      if (create && id === roomId && !isViewer) { d.close(); toast('You are teaching in room ' + id); return; }
      if (!create && id === roomId && isViewer) { d.close(); toast('You are in room ' + id); return; }
      if (!isViewer && roomId !== id && sheets.some((s) => Array.isArray(s.items) && s.items.length) &&
          !confirm('Open room ' + id + '? This room stays saved and can be reopened from its link.')) return;
      d.close();
      const u = new URL(location.href);
      u.pathname = '/room/' + id;
      u.search = create ? '?teach=1' : '';
      u.hash = '';
      location.href = u.toString();
    };
    d.querySelector('#roomGo').onclick = go;
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
    setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) {} }, 30);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(() => true, () => false);
    }
    return Promise.resolve(false);
  }
  function shareClassLink() {
    closePopovers();
    const url = roomShareUrl(roomId);
    const d = openDialog(
      '<h2 id="dlgTitle"><svg class="ic"><use href="#i-broadcast"/></svg>Share class link</h2>' +
      '<p>Each class room has its own board and teacher. Students who open this link only see this room.</p>' +
      '<label for="shareLink">Class link</label>' +
      '<input id="shareLink" class="share-link" type="text" readonly value="' + esc(url) + '">' +
      '<div class="dlg-actions"><button class="btn" type="button" data-close>Done</button>' +
      '<button class="btn primary" type="button" id="shareCopy"><svg class="ic"><use href="#i-copy"/></svg>Copy link</button></div>'
    );
    const input = d.querySelector('#shareLink');
    input.onclick = () => input.select();
    d.querySelector('#shareCopy').onclick = async () => {
      if (await copyText(url)) toast('Class link copied');
      else { input.focus(); input.select(); toast('Select and copy the class link', true); }
    };
    setTimeout(() => { try { input.focus({ preventScroll: true }); input.select(); } catch (e) {} }, 30);
  }
  function clearTeachParam() {
    wantTeach = false;
    try {
      const u = new URL(location.href);
      if (u.searchParams.get('teach') !== '1') return;
      u.searchParams.delete('teach');
      window.history.replaceState(null, '', u.toString());
    } catch (e) {}
  }

  /* ---------- live code editor (Monaco, teacher -> students) ---------- */
  const MONACO_VERSION = '0.52.2';
  const MONACO_BASE = 'https://cdn.jsdelivr.net/npm/monaco-editor@' + MONACO_VERSION + '/min/vs';
  const CODE_PREF_KEY = 'livedraw:codePrefs';
  const CODE_FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20, 22, 24];
  const CODE_THEMES = ['vs', 'vs-dark', 'hc-black'];
  const CODE_THEME_ATTR = { vs: 'light', 'vs-dark': 'dark', 'hc-black': 'hc' };
  function loadCodePrefs() {
    const prefs = { fontSize: 14, theme: 'vs' };
    try {
      const raw = JSON.parse(localStorage.getItem(CODE_PREF_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        const size = Number(raw.fontSize);
        if (CODE_FONT_SIZES.includes(size)) prefs.fontSize = size;
        if (CODE_THEMES.includes(raw.theme)) prefs.theme = raw.theme;
      }
    } catch (e) {}
    return prefs;
  }
  let codePrefs = loadCodePrefs();
  function saveCodePrefs() {
    try { localStorage.setItem(CODE_PREF_KEY, JSON.stringify(codePrefs)); } catch (e) {}
  }
  function syncCodePrefUI() {
    const panel = $('codePanel');
    if (!panel) return;
    panel.style.setProperty('--code-font-size', codePrefs.fontSize + 'px');
    panel.dataset.codeTheme = CODE_THEME_ATTR[codePrefs.theme] || 'light';
    const size = $('codeFontSize');
    if (size) size.value = String(codePrefs.fontSize);
    const theme = $('codeTheme');
    if (theme) theme.value = codePrefs.theme;
  }
  function applyCodePrefs() {
    syncCodePrefUI();
    if (codeMonaco && codeMonaco.editor && codeMonaco.editor.setTheme) {
      try { codeMonaco.editor.setTheme(codePrefs.theme); } catch (e) {}
    }
    if (codeEditor) {
      try {
        codeEditor.updateOptions({
          fontSize: codePrefs.fontSize,
          lineHeight: Math.round(codePrefs.fontSize * 1.55),
        });
        codeEditor.layout();
      } catch (e) {}
    }
  }
  function countCodeBraceDelta(line, state) {
    let delta = 0, i = 0, quote = '';
    while (i < line.length) {
      const ch = line[i], next = line[i + 1];
      if (state.inBlock) {
        if (ch === '*' && next === '/') { state.inBlock = false; i += 2; } else i++;
        continue;
      }
      if (quote) {
        if (ch === '\\') { i += 2; continue; }
        if (ch === quote) quote = '';
        i++;
        continue;
      }
      if (ch === '/' && next === '/') break;
      if (ch === '/' && next === '*') { state.inBlock = true; i += 2; continue; }
      if (ch === '"' || ch === "'") { quote = ch; i++; continue; }
      if (ch === '{') delta++;
      else if (ch === '}') delta--;
      i++;
    }
    return delta;
  }
  function formatBraceCode(text, lang) {
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    const state = { inBlock: false };
    const out = [];
    let depth = 0;
    for (const raw of lines) {
      const line = raw.replace(/[ \t]+$/, '').trimStart();
      if (!line) { out.push(''); continue; }
      let indent = Math.max(0, depth - (!state.inBlock && line[0] === '}' ? 1 : 0));
      if (lang === 'cpp' && /^(public|private|protected)\s*:/.test(line)) indent = Math.max(0, depth - 1);
      out.push('    '.repeat(indent) + line);
      depth = Math.max(0, depth + countCodeBraceDelta(line, state));
    }
    const body = out.join('\n').replace(/\s+$/, '');
    return body ? body + '\n' : '';
  }
  function scanPythonTriple(line, open) {
    let triple = open || '', quote = '', i = 0;
    while (i < line.length) {
      const ch = line[i];
      if (triple) {
        if (ch === '\\') { i += 2; continue; }
        if (line.startsWith(triple, i)) { triple = ''; i += 3; continue; }
        i++;
        continue;
      }
      if (quote) {
        if (ch === '\\') { i += 2; continue; }
        if (ch === quote) quote = '';
        i++;
        continue;
      }
      if (ch === '#') break;
      if ((ch === '"' || ch === "'") && line.startsWith(ch + ch + ch, i)) {
        triple = ch + ch + ch;
        i += 3;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; i++; continue; }
      i++;
    }
    return triple;
  }
  function formatPythonCode(text) {
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    const levels = [0];
    let triple = '';
    for (const raw of lines) {
      if (triple) {
        out.push(raw);
        triple = scanPythonTriple(raw, triple);
        continue;
      }
      const line = raw.replace(/[ \t]+$/, '');
      if (!line.trim()) { out.push(''); continue; }
      const lead = line.match(/^[ \t]*/)[0];
      let width = 0;
      for (const ch of lead) width = ch === '\t' ? width + 4 : width + 1;
      while (levels.length > 1 && width < levels[levels.length - 1]) levels.pop();
      if (width > levels[levels.length - 1]) levels.push(width);
      const body = line.trimStart();
      out.push('    '.repeat(levels.length - 1) + body);
      triple = scanPythonTriple(body, '');
    }
    const body = out.join('\n').replace(/\s+$/, '');
    return body ? body + '\n' : '';
  }
  function formatCodeText(text, lang) {
    return lang === 'python' ? formatPythonCode(text) : formatBraceCode(text, lang);
  }
  function formatCurrentCode() {
    if (isViewer) return;
    const lang = codeState.lang;
    const before = codeEditorText();
    if (!before.trim()) { toast('Nothing to format'); return; }
    const after = formatCodeText(before, lang);
    if (after === before) { toast('Code is already formatted'); return; }
    if (codeEditor && codeModels && codeModels[lang]) {
      const model = codeModels[lang];
      let pos = null, view = null;
      try { pos = codeEditor.getPosition(); view = codeEditor.saveViewState(); } catch (e) {}
      try {
        codeEditor.pushUndoStop();
        codeEditor.executeEdits('format-code', [{ range: model.getFullModelRange(), text: after }]);
        codeEditor.pushUndoStop();
        if (pos) {
          const line = Math.min(pos.lineNumber, model.getLineCount());
          codeEditor.setPosition({ lineNumber: line, column: Math.min(pos.column, model.getLineMaxColumn(line)) });
        }
        if (view) codeEditor.restoreViewState(view);
      } catch (e) {}
      codeState.docs[lang] = model.getValue();
      sendCodeNow();
    } else if (codeFallbackMode) {
      const fb = $('codeFallback');
      fb.value = after;
      codeState.docs[lang] = after;
      fb.dispatchEvent(new Event('input', { bubbles: true }));
      sendCodeNow();
    } else {
      codeState.docs[lang] = after;
      sendCodeNow();
    }
    toast('Formatted ' + CODE_LABELS[lang]);
  }
  let codeFormatRegistered = false;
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
      } catch (e) {}
    }
  }
  function codeTextFor(lang) { return (codeState.docs && codeState.docs[lang]) || ''; }
  function codeEditorText() {
    if (codeEditor && codeModels && codeModels[codeState.lang]) return codeModels[codeState.lang].getValue();
    if (codeFallbackMode) return $('codeFallback').value;
    return codeTextFor(codeState.lang);
  }
  function codeTabButtons() { return document.querySelectorAll('#codeTabs button[data-lang]'); }
  function renderCodeTabs() {
    codeTabButtons().forEach((b) => {
      const on = b.dataset.lang === codeState.lang;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }
  function renderCodeMode() {
    const live = !isViewer;
    const mode = $('codeMode');
    if (!mode) return;
    mode.textContent = live ? 'Editing live' : 'Following teacher';
    mode.classList.toggle('live', live);
    $('codeBtn').title = live ? 'Live code editor' : 'Watch live code';
  }
  function codeTemplateOptions() {
    const sel = $('codeTemplate');
    if (!sel || sel.dataset.ready === '1') return sel;
    for (const [key, tpl] of Object.entries(CODE_TEMPLATES)) {
      if (!tpl || typeof tpl.label !== 'string') continue;
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = tpl.label;
      sel.appendChild(opt);
    }
    sel.dataset.ready = '1';
    return sel;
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
        $('codeFallback').value = text;
        $('codeFallback').scrollTop = 0;
      }
      if (codeEditor) {
        try {
          codeEditor.setPosition({ lineNumber: 1, column: 1 });
          codeEditor.revealLine(1);
        } catch (e) {}
      }
    } finally { codeApplying = false; }
    codeCursor = { lang, line: 1, col: 1 };
    send({ t: 'code', lang, text, line: 1, col: 1 });
    toast('Loaded ' + tpl.label + ' boilerplate (' + CODE_LABELS[lang] + ')');
  }
  function updateCodeAccess() {
    renderCodeMode();
    if (codeEditor) codeEditor.updateOptions({ readOnly: isViewer, domReadOnly: isViewer });
    const fb = $('codeFallback');
    if (fb) fb.readOnly = isViewer;
    const tpl = $('codeTemplate');
    if (tpl) tpl.disabled = isViewer;
    const fmt = $('codeFormat');
    if (fmt) fmt.disabled = isViewer;
  }
  function renderCodePanel() {
    const open = !!codeState.open;
    $('codePanel').hidden = !open;
    $('codeBtn').setAttribute('aria-pressed', open ? 'true' : 'false');
    document.body.classList.toggle('code-open', open);
    if (!open) return;
    requestAnimationFrame(() => {
      ensureMonaco().catch(() => {});
      if (codeEditor) { try { codeEditor.layout(); } catch (e) {} }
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
    } finally { codeApplying = false; }
  }
  function renderCodeLang() {
    renderCodeTabs();
    if (codeEditor && codeModels) {
      const model = codeModels[codeState.lang];
      if (model && codeEditor.getModel() !== model) codeEditor.setModel(model);
      codeEditor.updateOptions({ readOnly: isViewer, domReadOnly: isViewer });
      if (model) codeMonaco.editor.setModelLanguage(model, CODE_MONACO[codeState.lang]);
      if (codeState.open) requestAnimationFrame(() => {
        try {
          codeEditor.layout();
          if (isViewer) revealCodeCursor(codeCursor);
        } catch (e) {}
      });
    }
    if (codeFallbackMode) $('codeFallback').value = codeTextFor(codeState.lang);
  }
  function applyCodeState(raw) {
    codeState = cleanCode(raw);
    syncCodeModels();
    renderCodeLang();
    renderCodePanel();
    updateCodeAccess();
  }
  function setCodeOpen(open, broadcast) {
    open = !!open;
    const visible = !$('codePanel').hidden;
    if (open === codeState.open && visible === open) { renderCodePanel(); return; }
    if (!open) sendCodeNow();
    codeState.open = open;
    if (broadcast && !isViewer) send({ t: 'code-open', open });
    renderCodePanel();
  }
  function setCodeLang(lang, broadcast) {
    if (!CODE_LANGS.includes(lang) || lang === codeState.lang) { renderCodeLang(); return; }
    sendCodeNow();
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
  function scheduleCodeSend() {
    if (isViewer) return;
    clearTimeout(codeSendTimer);
    codeSendTimer = setTimeout(() => {
      codeSendTimer = 0;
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
    } catch (e) { return null; }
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
    } catch (e) {}
  }
  function useCodeFallback() {
    codeFallbackMode = true;
    $('codeHost').hidden = true;
    $('codeFallback').hidden = false;
    $('codeNote').hidden = false;
    $('codeNote').textContent = 'Simple editor — code still syncs live.';
    $('codeFallback').readOnly = isViewer;
    $('codeFallback').value = codeTextFor(codeState.lang);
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
          });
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
          $('codeHost').hidden = false;
          $('codeFallback').hidden = true;
          $('codeNote').hidden = true;
          updateCodeAccess();
          setTimeout(() => {
            try {
              codeEditor.layout();
              if (isViewer) revealCodeCursor(codeCursor);
            } catch (e) {}
          }, 0);
          settled = true;
          resolve(codeEditor);
        } catch (e) { fail(e); }
      };
      if (window.monaco) { ok(); return; }
      try {
        window.MonacoEnvironment = {
          getWorkerUrl() {
            const proxy = 'self.MonacoEnvironment={baseUrl:' + JSON.stringify(MONACO_BASE.replace(/\/vs$/, '/')) + '};' +
              'importScripts(' + JSON.stringify(MONACO_BASE + '/base/worker/workerMain.js') + ');';
            return URL.createObjectURL(new Blob([proxy], { type: 'text/javascript' }));
          },
        };
      } catch (e) {}
      const s = document.createElement('script');
      s.src = MONACO_BASE + '/loader.js';
      s.onload = () => {
        try {
          window.require.config({ paths: { vs: MONACO_BASE } });
          window.require(['vs/editor/editor.main'], ok, fail);
        } catch (e) { fail(e); }
      };
      s.onerror = () => fail(new Error('Monaco loader failed'));
      document.head.appendChild(s);
      setTimeout(() => { if (!settled) fail(new Error('Monaco load timed out')); }, 12000);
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
      if (CODE_LANGS.includes(m.lang)) { codeState.lang = m.lang; renderCodeLang(); }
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
            try { model.setValue(codeState.docs[m.lang]); } finally { codeApplying = false; }
          }
          if (isViewer) revealCodeCursor(codeCursor);
        } else if (codeFallbackMode && $('codeFallback').value !== codeState.docs[m.lang]) {
          $('codeFallback').value = codeState.docs[m.lang];
        }
      }
    }
  }
  $('codeBtn').onclick = () => setCodeOpen(!codeState.open, true);
  $('codeClose').onclick = () => setCodeOpen(false, true);
  codeTabButtons().forEach((b) => { b.onclick = () => setCodeLang(b.dataset.lang, true); });
  $('codeCopy').onclick = async () => {
    const text = codeEditorText();
    if (!text.trim()) { toast('No code to copy yet'); return; }
    if (await copyText(text)) toast('Code copied');
    else toast('Could not copy code', true);
  };
  $('codeFallback').addEventListener('input', () => {
    if (isViewer) return;
    const lang = codeState.lang;
    codeState.docs[lang] = $('codeFallback').value.slice(0, CODE_MAX);
    scheduleCodeSend();
  });
  const codeTemplateSelect = codeTemplateOptions();
  if (codeTemplateSelect) {
    codeTemplateSelect.addEventListener('change', () => {
      const key = codeTemplateSelect.value;
      codeTemplateSelect.value = '';
      if (key) loadCodeTemplate(key);
    });
  }
  syncCodePrefUI();
  const codeFontSelect = $('codeFontSize');
  if (codeFontSelect) codeFontSelect.addEventListener('change', () => {
    const size = Number(codeFontSelect.value);
    if (!CODE_FONT_SIZES.includes(size)) { syncCodePrefUI(); return; }
    codePrefs.fontSize = size;
    saveCodePrefs();
    applyCodePrefs();
  });
  const codeThemeSelect = $('codeTheme');
  if (codeThemeSelect) codeThemeSelect.addEventListener('change', () => {
    const theme = codeThemeSelect.value;
    if (!CODE_THEMES.includes(theme)) { syncCodePrefUI(); return; }
    codePrefs.theme = theme;
    saveCodePrefs();
    applyCodePrefs();
  });
  const codeFormatBtn = $('codeFormat');
  if (codeFormatBtn) codeFormatBtn.addEventListener('click', formatCurrentCode);
  let autoTeachTried = false;
  function maybeAutoTeach() {
    if (!wantTeach || autoTeachTried || !connected || !isViewer) return;
    autoTeachTried = true;
    startTeaching();
  }

  function setColor(c) {
    c = String(c || '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(c)) c = '#111827';
    color = c;
    $('color').value = c;
    let preset = false;
    document.querySelectorAll('.sw[data-color]').forEach((b) => {
      const on = b.dataset.color.toLowerCase() === c;
      preset = preset || on;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const custom = $('customSw');
    custom.classList.toggle('on', !preset);
    custom.style.background = !preset ? c : '';
    updateSizeUI();
  }
  function updateSizeUI() {
    $('sizeNum').textContent = strokeSize;
    $('sizeOut').textContent = strokeSize;
    const dot = $('sizeDot');
    const d = Math.round(clamp(5 + strokeSize * 0.58, 6, 22));
    const tone = tool === 'redlaser' ? RED_LASER : color;
    dot.style.width = dot.style.height = d + 'px';
    dot.style.background = tone;
    $('sizeBtn').style.setProperty('--c', tone);
    $('sizePreview').style.height = clamp(strokeSize, 2, 30) + 'px';
    $('sizePreview').style.background = tone;
    $('sizePreview').style.opacity = tool === 'marker' ? (0.5 + (strokeSize - 1) / 58) : (tool === 'eraser' || tool === 'supereraser') ? ((strokeSize - 1) / 50) : '1';
    const title = $('sizePop').querySelector('.pop-title span');
    if (title) title.textContent = tool === 'text' ? 'Text size' : tool === 'supereraser' ? 'Super eraser size' : tool === 'eraser' ? 'Eraser size' : 'Thickness';
  }

  document.querySelectorAll('.tool[data-tool]').forEach((b) => { b.onclick = () => setTool(b.dataset.tool); });
  document.querySelectorAll('.shape-opt').forEach((b) => { b.onclick = () => setTool(b.dataset.shape); });
  document.querySelectorAll('.sw[data-color]').forEach((b) => { b.onclick = () => setColor(b.dataset.color); });
  $('color').addEventListener('input', (e) => setColor(e.target.value));
  $('size').addEventListener('input', (e) => { strokeSize = +e.target.value; updateSizeUI(); });
  $('mono').onclick = () => {
    mono = !mono;
    $('mono').setAttribute('aria-pressed', mono ? 'true' : 'false');
    $('mono').title = mono ? 'Proportional text (M)' : 'Monospace text (M)';
  };
  $('shapeBtn').onclick = () => {
    if ($('shapePop').hidden) openPopover($('shapePop'), $('shapeBtn')); else closePopovers();
  };
  $('sizeBtn').onclick = () => {
    if ($('sizePop').hidden) openPopover($('sizePop'), $('sizeBtn')); else closePopovers();
  };
  $('more').onclick = () => {
    const open = $('moreMenu').hidden;
    closePopovers();
    if (open) { $('moreMenu').hidden = false; $('more').setAttribute('aria-expanded', 'true'); }
  };
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.pop-wrap,.menu-wrap')) closePopovers();
  }, true);

  $('undo').onclick = () => stepHistory('undo', 'redo');
  $('redo').onclick = () => stepHistory('redo', 'undo');
  $('fit').onclick = () => { closePopovers(); fitToContent({ local: true, immediate: true }); };
  $('menuFit').onclick = () => { closePopovers(); fitToContent({ local: true, immediate: true }); };
  $('zoomIn').onclick = () => { closePopovers(); zoomBy(1.25); };
  $('zoomOut').onclick = () => { closePopovers(); zoomBy(0.8); };
  $('clear').onclick = () => { closePopovers(); clearActiveSheet(); };
  $('clearLaser').onclick = clearRedLasers;
  $('menuClearLaser').onclick = clearRedLasers;
  $('shareRoom').onclick = shareClassLink;
  $('save').onclick = () => { closePopovers(); exportPNG(); };
  $('helpBtn').onclick = () => { closePopovers(); showHelp(); };
  $('followBtn').onclick = followTeacher;
  $('sheetChip').onclick = () => {
    closePopovers();
    if (isViewer) { toast('Following your teacher\'s sheet', false, 1600); return; }
    openSheetPanel();
  };
  $('newSheet').onclick = () => { closePopovers(); createSheet(); };
  $('deleteSheet').onclick = () => { closePopovers(); requestDeleteActiveSheet(); };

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
    const s = activeSheet();
    if (!s) return;
    const idx = Math.max(0, sheets.findIndex((x) => x.id === s.id));
    const nameEl = $('sheetName'), countEl = $('sheetCount'), chip = $('sheetChip');
    if (nameEl) nameEl.textContent = s.name;
    if (countEl) countEl.textContent = (idx + 1) + '/' + sheets.length;
    if (chip) {
      chip.title = isViewer
        ? 'Following: ' + s.name + ' (' + (idx + 1) + ' of ' + sheets.length + ')'
        : 'Sheets — ' + s.name + ' (' + (idx + 1) + ' of ' + sheets.length + ')';
      chip.setAttribute('aria-label', 'Sheets: ' + s.name + ', ' + (idx + 1) + ' of ' + sheets.length);
    }
  }
  function rememberHistory() {
    const s = activeSheet();
    if (s) sheetHistories.set(s.id, history);
  }
  function restoreHistory(id) {
    return sheetHistories.get(id) || { undo: [], redo: [] };
  }
  function stopDraftForSheetChange() {
    finishText();
    clearSelection();
    endLaser();
    if (drawing) { drawing = null; draft = null; if (!isViewer) send({ t: 'draft', item: null }); }
    if (viewTimer) { clearTimeout(viewTimer); viewTimer = 0; cameraMoved = false; }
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
    } catch (e) { toast('Could not duplicate this sheet', true); return; }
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
    const name = String(rawName == null ? '' : rawName).trim().slice(0, 60);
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
    if (sheets.length <= 1) { toast('Keep at least one sheet — clear it instead', true, 3200); return; }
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
    if (sheets.length <= 1) { toast('Keep at least one sheet — clear it instead', true, 3200); return; }
    const s = activeSheet();
    if (!confirm('Delete "' + s.name + '"' + (s.items.length ? ' and its drawings' : '') + '?')) return;
    deleteSheetNow(s.id);
  }
  function clearActiveSheet() {
    closePopovers();
    finishText();
    const s = activeSheet();
    if (!items.length) { toast('This sheet is already empty'); return; }
    if (confirm('Clear everything on "' + s.name + '" for everyone? You can undo this.')) {
      clearSelection();
      changeItems((a) => { a.length = 0; });
      updateSheetUI();
      toast('Sheet cleared — tap Undo to bring it back');
    }
  }
  function openSheetPanel() {
    closePopovers();
    if (isViewer) return;
    const rows = sheets.map((s) => {
      const on = s.id === cur;
      const n = Array.isArray(s.items) ? s.items.length : 0;
      return '<button type="button" class="sheet-row' + (on ? ' on' : '') + '" data-sheet="' + esc(s.id) + '">' +
        '<span class="sheet-ic"><svg class="ic"><use href="#i-sheets"/></svg></span>' +
        '<span class="sheet-meta"><strong>' + esc(s.name) + '</strong><small>' + n + (n === 1 ? ' item' : ' items') + '</small></span>' +
        (on ? '<span class="sheet-check">Current</span>' : '<span class="sheet-open">Open</span>') +
        '</button>';
    }).join('');
    const d = openDialog(
      '<h2 id="dlgTitle"><svg class="ic"><use href="#i-sheets"/></svg>Sheets</h2>' +
      '<p>Every sheet is its own endless canvas. Students follow the sheet you open.</p>' +
      '<div class="sheet-list">' + rows + '</div>' +
      '<div class="sheet-actions">' +
        '<button class="btn primary" type="button" id="sheetNew"><svg class="ic"><use href="#i-plus"/></svg>New sheet</button>' +
        '<button class="btn" type="button" id="sheetDup">Duplicate</button>' +
        '<button class="btn" type="button" id="sheetRename">Rename</button>' +
        '<button class="btn" type="button" id="sheetClear">Clear sheet</button>' +
        '<button class="btn danger" type="button" id="sheetDelete"' + (sheets.length <= 1 ? ' disabled' : '') + '>Delete sheet</button>' +
      '</div>' +
      '<div class="dlg-actions"><button class="btn" type="button" data-close>Done</button></div>',
      'sheet-dialog'
    );
    d.querySelectorAll('[data-sheet]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.sheet;
        d.close();
        if (id !== cur) switchSheet(id);
      };
    });
    d.querySelector('#sheetNew').onclick = () => { d.close(); createSheet(); };
    d.querySelector('#sheetDup').onclick = () => { d.close(); duplicateActiveSheet(); };
    d.querySelector('#sheetRename').onclick = () => { d.close(); requestRenameActiveSheet(); };
    d.querySelector('#sheetClear').onclick = () => { d.close(); clearActiveSheet(); };
    d.querySelector('#sheetDelete').onclick = () => { d.close(); requestDeleteActiveSheet(); };
  }

  /* ---------- image uploads ---------- */
  function openImagePicker(mode) {
    closePopovers();
    if (isViewer) return;
    if (mode === 'replace' && !selectedItem()) return;
    imagePickerMode = mode === 'replace' ? 'replace' : 'add';
    finishText();
    $('imageInput').value = '';
    $('imageInput').click();
  }
  $('imageBtn').onclick = () => openImagePicker('add');
  $('addImage').onclick = () => openImagePicker('add');
  $('imgReplace').onclick = () => openImagePicker('replace');
  $('imgDelete').onclick = deleteSelectedImage;
  $('imgDone').onclick = clearSelection;
  $('txtEdit').onclick = editSelectedText;
  $('txtDup').onclick = duplicateSelectedText;
  $('txtDelete').onclick = deleteSelectedText;
  $('txtDone').onclick = clearSelection;

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read image')); };
      img.src = url;
    });
  }
  async function prepareImage(file) {
    const img = await loadImageFromFile(file);
    const nw = img.naturalWidth || img.width, nh = img.naturalHeight || img.height;
    if (!nw || !nh) throw new Error('Invalid image');
    let maxSide = 1600, quality = 0.86, last = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const k = Math.min(1, maxSide / Math.max(nw, nh));
      const cw = Math.max(1, Math.round(nw * k)), ch = Math.max(1, Math.round(nh * k));
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, cw, ch);
      let src;
      try { src = c.toDataURL('image/webp', quality); } catch (e) { src = ''; }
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
    if (!files.length) { toast('Choose an image file', true); return; }
    finishText();
    let added = 0;
    for (const file of files) {
      try {
        const data = await prepareImage(file);
        if (!data || !data.src) continue;
        const area = visibleRect(), W = W_(), H = H_();
        const vw = area.cw / cam.s, vh = area.ch / cam.s;
        const k = Math.min((vw * 0.72) / data.w, (vh * 0.68) / data.h, 1);
        const w = Math.max(1, Math.round(data.w * k)), h = Math.max(1, Math.round(data.h * k));
        const off = (added % 5) * 26;
        const cx = cam.x + (area.cx - W / 2) / cam.s + off;
        const cy = cam.y + (area.cy - H / 2) / cam.s + off;
        commit({ id: uid(), type: 'image', x: cx - w / 2, y: cy - h / 2, w, h, src: data.src });
        added++;
      } catch (e) {}
    }
    if (added) toast(added === 1 ? 'Image added — use Move to drag or resize it' : added + ' images added to the board');
    else toast('Could not add that image', true);
  }
  async function replaceSelectedImage(file) {
    const it = selectedItem();
    if (!it || isViewer) return;
    if (!file || !/^image\//.test(file.type)) { toast('Choose an image file', true); return; }
    try {
      const data = await prepareImage(file);
      const cur = selectedItem();
      if (!cur || cur.id !== it.id || !data || !data.src) return;
      const k = Math.min(cur.w / data.w, cur.h / data.h);
      const nw = Math.max(1, Math.round(data.w * k * 10) / 10);
      const nh = Math.max(1, Math.round(data.h * k * 10) / 10);
      const x = Math.round((cur.x + (cur.w - nw) / 2) * 10) / 10;
      const y = Math.round((cur.y + (cur.h - nh) / 2) * 10) / 10;
      const idx = items.findIndex((x2) => x2 && x2.id === cur.id);
      if (idx < 0) return;
      pushHistory();
      items[idx] = { ...items[idx], src: data.src, x, y, w: nw, h: nh };
      draft = null;
      bumpRev();
      send({ t: 'update', id: cur.id, patch: { src: data.src, x, y, w: nw, h: nh }, rev });
      persistLocal();
      render();
      toast('Image replaced');
    } catch (e) {
      toast('Could not replace that image', true);
    }
  }
  $('imageInput').addEventListener('change', (e) => {
    const files = e.target.files ? [...e.target.files] : [];
    const mode = imagePickerMode;
    imagePickerMode = null;
    e.target.value = '';
    if (!files.length) return;
    if (mode === 'replace') replaceSelectedImage(files[0]);
    else addImageFiles(files);
  });

  function exportPNG() {
    finishText();
    const b = bounds();
    if (!b) { toast('Nothing to download yet — add something to the board first'); return; }
    const pad = 40;
    const w = Math.max(1, b.maxX - b.minX + pad * 2), h = Math.max(1, b.maxY - b.minY + pad * 2);
    let scale = Math.max(w, h) < 1400 ? 2 : 1;
    scale = Math.min(scale, 4096 / w, 4096 / h, Math.sqrt(12e6 / (w * h)));
    if (!Number.isFinite(scale) || scale < 0.05) { toast('This board is too large to export as a single image', true); return; }
    const lw = Math.max(1, Math.ceil(w * scale)), lh = Math.max(1, Math.ceil(h * scale));
    try {
      const layer = document.createElement('canvas');
      layer.width = lw; layer.height = lh;
      const lg = layer.getContext('2d');
      lg.setTransform(scale, 0, 0, scale, (pad - b.minX) * scale, (pad - b.minY) * scale);
      for (const it of items) drawItem(lg, it);
      const out = document.createElement('canvas');
      out.width = lw; out.height = lh;
      const og = out.getContext('2d');
      og.fillStyle = '#ffffff';
      og.fillRect(0, 0, lw, lh);
      og.drawImage(layer, 0, 0);
      out.toBlob((blob) => {
        if (!blob) { toast('Could not create the image', true); return; }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const d = new Date(), p = (n) => String(n).padStart(2, '0');
        a.download = 'live-board-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.png';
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
    openDialog(
      '<h2 id="dlgTitle"><svg class="ic"><use href="#i-help"/></svg>Gestures &amp; shortcuts</h2>' +
      '<p>Everything lives on one endless canvas. Use the buttons, or these quick controls.</p>' +
      '<div class="help-h">Touch</div><div class="help-list">' +
      '<div class="help-row"><span>Draw or write</span><kbd>1 finger</kbd></div>' +
      '<div class="help-row"><span>Move around the board</span><kbd>2 fingers</kbd></div>' +
      '<div class="help-row"><span>Zoom in / out</span><kbd>Pinch</kbd></div>' +
      '<div class="help-row"><span>Move board / select image</span><kbd>Move tool</kbd></div>' +
      '<div class="help-row"><span>Resize selected image</span><kbd>Corner handles</kbd></div>' +
      '<div class="help-row"><span>Edit existing text</span><kbd>Text tool tap</kbd></div>' +
      '<div class="help-row"><span>Select / move / duplicate text</span><kbd>Move tool</kbd></div>' +
      '</div><div class="help-h">Mouse &amp; trackpad</div><div class="help-list">' +
      '<div class="help-row"><span>Pan the board</span><kbd>Scroll / wheel</kbd></div>' +
      '<div class="help-row"><span>Zoom</span><kbd>Ctrl / ⌘ + wheel</kbd></div>' +
      '<div class="help-row"><span>Fit everything on screen</span><kbd>0</kbd></div>' +
      '<div class="help-row"><span>Fullscreen</span><kbd>F</kbd></div>' +
      '</div><div class="help-h">Tools</div><div class="help-list">' +
      '<div class="help-row"><span>Pen · Marker · Eraser</span><kbd>P · H · E</kbd></div>' +
      '<div class="help-row"><span>Super eraser (big area)</span><kbd>X</kbd></div>' +
      '<div class="help-row"><span>Laser pointer (live only)</span><kbd>S</kbd></div>' +
      '<div class="help-row"><span>Red laser (stays until cleared)</span><kbd>G</kbd></div>' +
      '<div class="help-row"><span>Clear red laser only (keeps other drawings)</span><kbd>Clear</kbd></div>' +
      '<div class="help-row"><span>Text note</span><kbd>T</kbd></div>' +
      '<div class="help-row"><span>Line · Arrow · Rect · Oval</span><kbd>L · A · R · O</kbd></div>' +
      '<div class="help-row"><span>Add image from device</span><kbd>I</kbd></div>' +
      '<div class="help-row"><span>Move tool</span><kbd>V</kbd></div>' +
      '<div class="help-row"><span>Previous / next sheet</span><kbd>[ · ]</kbd></div>' +
      '<div class="help-row"><span>Undo / Redo</span><kbd>⌘/Ctrl + Z</kbd></div>' +
      '</div><div class="help-h">Class rooms</div><div class="help-list">' +
      '<div class="help-row"><span>Create or join a class room</span><kbd>Create / Join room</kbd></div>' +
      '<div class="help-row"><span>Give your class a room number</span><kbd>Create room</kbd></div>' +
      '<div class="help-row"><span>Students join at</span><kbd>/room/&lt;number&gt;</kbd></div>' +
      '<div class="help-row"><span>Teach in the current room</span><kbd>Start teaching here</kbd></div>' +
      '<div class="help-row"><span>Share the current room link</span><kbd>More → Share class link</kbd></div>' +
      '</div><div class="help-h">Live code editor</div><div class="help-list">' +
      '<div class="help-row"><span>Open the live code editor</span><kbd>Code button (top bar)</kbd></div>' +
      '<div class="help-row"><span>Switch language (C++, Java, Python)</span><kbd>C++ · Java · Python tabs</kbd></div>' +
      '<div class="help-row"><span>Load DSA starter code</span><kbd>Boilerplate menu</kbd></div>' +
      '<div class="help-row"><span>Boilerplate categories</span><kbd>Array &amp; Strings · Linked List · Tree · Graph · Trie · more</kbd></div>' +
      '<div class="help-row"><span>Format the current code</span><kbd>Format · Shift+Alt+F</kbd></div>' +
      '<div class="help-row"><span>Change editor font size / theme</span><kbd>Size / Theme menus</kbd></div>' +
      '<div class="help-row"><span>Broadcast code to students</span><kbd>Type in the editor</kbd></div>' +
      '<div class="help-row"><span>Copy the current code</span><kbd>Copy</kbd></div>' +
      '<div class="help-row"><span>Students</span><kbd>Read-only live view</kbd></div>' +
      '</div><div class="dlg-actions"><button class="btn primary" type="button" data-close>Got it</button></div>'
    );
  }
  $('dlg').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeDialogs();
  });

  /* ---------- fullscreen (with focus-mode fallback for iPhone Safari) ---------- */
  const fsEl = document.documentElement;
  const nativeFs = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const fsSupported = () => !!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen);
  function updateFsUI() {
    const active = !!nativeFs() || document.body.classList.contains('focus-mode');
    $('fsIcon').setAttribute('href', active ? '#i-collapse' : '#i-expand');
    $('fullscreen').setAttribute('aria-pressed', active ? 'true' : 'false');
    $('fullscreen').setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
    $('fullscreen').title = (active ? 'Exit fullscreen' : 'Fullscreen') + ' (F)';
    $('fsExit').hidden = !document.body.classList.contains('focus-mode');
  }
  async function leaveFullscreen() {
    if (document.body.classList.contains('focus-mode')) {
      document.body.classList.remove('focus-mode');
      updateFsUI();
      render();
      return;
    }
    if (nativeFs()) {
      try { if (document.exitFullscreen) await document.exitFullscreen(); else if (document.webkitExitFullscreen) document.webkitExitFullscreen(); } catch (e) {}
    }
  }
  async function toggleFullscreen() {
    if (document.body.classList.contains('focus-mode') || nativeFs()) { await leaveFullscreen(); return; }
    if (fsSupported()) {
      try {
        if (fsEl.requestFullscreen) await fsEl.requestFullscreen({ navigationUI: 'hide' });
        else fsEl.webkitRequestFullscreen();
        return;
      } catch (e) {}
    }
    document.body.classList.add('focus-mode');
    updateFsUI();
    toast('Focus mode on — add to Home Screen for true fullscreen', false, 4200);
    render();
  }
  $('fullscreen').onclick = toggleFullscreen;
  $('fsExit').onclick = leaveFullscreen;
  document.addEventListener('fullscreenchange', () => { updateFsUI(); render(); });
  document.addEventListener('webkitfullscreenchange', () => { updateFsUI(); render(); });

  /* ---------- keyboard ---------- */
  addEventListener('keydown', (e) => {
    if ($('dlg').open) return;
    if (e.key === 'Escape') { closePopovers(); if (selectedId || selectedTextId) { e.preventDefault(); clearSelection(); } return; }
    if (textItem) return;
    const ae = document.activeElement;
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (mod) {
      if (isViewer) return;
      if (k === 'z') { e.preventDefault(); e.shiftKey ? stepHistory('redo', 'undo') : stepHistory('undo', 'redo'); }
      else if (k === 'y') { e.preventDefault(); stepHistory('redo', 'undo'); }
      return;
    }
    if (e.altKey) return;
    if (k === 'f') { e.preventDefault(); toggleFullscreen(); return; }
    if (k === '0') { e.preventDefault(); fitToContent({ local: true, immediate: true }); return; }
    if (k === '+' || k === '=') { e.preventDefault(); zoomBy(1.25); return; }
    if (k === '-' || k === '_') { e.preventDefault(); zoomBy(0.8); return; }
    if (isViewer) return;
    if (k === 'delete' || k === 'backspace') {
      if (selectedId) { e.preventDefault(); deleteSelectedImage(); return; }
      if (selectedTextId) { e.preventDefault(); deleteSelectedText(); return; }
    }
    if (SHORT_TOOL[k]) { e.preventDefault(); setTool(SHORT_TOOL[k]); return; }
    if (k === 'i') { e.preventDefault(); openImagePicker('add'); return; }
    if (k === '[' || k === ']') { e.preventDefault(); cycleSheet(k === ']' ? 1 : -1); return; }
    if (k === 'm') { e.preventDefault(); $('mono').click(); }
  });

  /* ---------- broadcasting (WebSocket) ---------- */
  let ws = null, reconnectTimer = 0;

  function send(msg) {
    if (!isViewer && ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  }
  function updateStatus() {
    const st = $('status'), txt = $('statusText'), extra = $('statusExtra');
    const cls = ['connecting', 'live', 'watch', 'offline'];
    if (!connected) {
      st.classList.remove(...cls); st.classList.add('offline');
      txt.textContent = 'Offline'; extra.textContent = '';
      st.title = 'Connection lost — reconnecting…';
      return;
    }
    st.classList.remove(...cls);
    const roomLabel = roomId === DEFAULT_ROOM ? 'main room' : 'room ' + roomId;
    if (!isViewer) {
      st.classList.add('live');
      txt.textContent = 'Live';
      extra.textContent = '· ' + watching + ' watching';
      st.title = 'You are live in ' + roomLabel + ' · ' + watching + ' watching';
    } else {
      st.classList.add('watch');
      txt.textContent = 'Watching';
      extra.textContent = '· ' + watching + ' online';
      st.title = 'Following the live board in ' + roomLabel + ' · ' + watching + ' online';
    }
  }
  function updateTeachButton() {
    const live = !isViewer;
    $('teach').classList.toggle('live', live);
    $('teachIcon').setAttribute('href', '#i-broadcast');
    $('teachLabel').textContent = live ? 'Live' : 'Create / Join room';
    $('teach').title = live ? 'Live — room options' : 'Create or join a class room';
    $('teach').setAttribute('aria-label', live ? 'Live — room options' : 'Create or join a class room');
    const here = $('teachHere');
    if (here) {
      here.classList.toggle('danger', live);
      $('teachHereLabel').textContent = live ? 'Stop teaching' : 'Start teaching here';
      $('teachHereIcon').setAttribute('href', live ? '#i-x' : '#i-lock');
    }
  }
  function setRole(teacher) {
    if (!teacher) {
      endLaser();
      clearSelection();
      drawing = null; draft = null; pinch = null; pan = null; pointers.clear();
      if (textItem) { textItem = null; textEdit = null; editor.style.display = 'none'; editor.blur(); }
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
  }

  function adoptBoard(m) {
    let list = [];
    if (Array.isArray(m.sheets)) list = m.sheets.map((s, i) => cleanClientSheet(s, i + 1)).filter(Boolean);
    else if (Array.isArray(m.items)) list = [cleanClientSheet({ id: 'sheet-1', name: 'Sheet 1', items: m.items, view: m.view }, 1)];
    if (!list.length) list = [blankSheet('Sheet 1')];
    const seen = new Set();
    for (const s of list) { while (seen.has(s.id)) s.id = uid(); seen.add(s.id); }
    sheets = list;
    cur = sheets.some((s) => s.id === m.cur) ? m.cur : sheets[0].id;
    const active = activeSheet();
    const v = validCam(m.view);
    if (v) active.view = v;
    setItems(active.items);
    rev = Number.isFinite(Number(m.rev)) ? Number(m.rev) : 0;
    draft = null;
    selectedId = null;
    selectedTextId = null;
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
    });
  }

  function handleInit(m) {
    // While reconnecting as teacher we keep our local copy; role will reconcile revisions.
    if (wasTeacher && !isViewer) return;
    adoptBoard(m);
    applyCodeState(m.code);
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
      case 'init': handleInit(m); break;
      case 'code-open': case 'code-lang': case 'code': case 'code-cursor': receiveCode(m); break;
      case 'count':
        watching = Math.max(0, Number(m.n) || 0);
        updateStatus();
        break;
      case 'role': {
        if (m.teacher) {
          const resume = wasTeacher;
          wasTeacher = true;
          setRole(true);
          clearTeachParam();
          $('toast').classList.remove('show');
          try { sessionStorage.setItem('livenote-key', key); } catch (e) {}
          gotInit = true;
          if (!resume) {
            const useSaved = !!(m.empty && saved && Array.isArray(saved.sheets)
              && saved.sheets.some((s) => Array.isArray(s.items) && s.items.length));
            if (useSaved) {
              adoptBoard({
                sheets: JSON.parse(JSON.stringify(saved.sheets)),
                cur: saved.cur,
                rev: Math.max(0, Number(saved.rev) || 0),
              });
              applyCodeState(m.code);
              const v = validCam(activeSheet().view);
              cam = v ? rawCam(v) : { x: 0, y: 0, s: 1 };
              if (!v) fitToContent({ local: true });
              sendInit();
              queueView(true);
              toast('Restored your saved board');
            } else {
              adoptBoard(m);
              applyCodeState(m.code);
              const v = validCam(m.view);
              if (v) cam = rawCam(v);
              else if (items.length) fitToContent({ local: true });
              else cam = { x: 0, y: 0, s: 1 };
              if (m.empty || !v) { sendInit(); queueView(true); }
            }
          } else {
            const serverRev = Number(m.rev) || 0;
            if (rev > serverRev) {
              sendInit();
              queueView(true);
            } else if (rev < serverRev) {
              adoptBoard(m);
              const v = validCam(m.view);
              if (v) cam = rawCam(v);
              else if (items.length) fitToContent({ local: true });
              else cam = { x: 0, y: 0, s: 1 };
            } else {
              sendInit();
              queueView(true);
            }
          }
          gotInit = true;
          persistLocal();
          updateHistoryButtons();
          updateSheetUI();
          keepAwake();
          render();
          if (textItem) placeEditor();
        } else {
          setRole(false);
          wasTeacher = false;
          key = '';
          try { sessionStorage.removeItem('livenote-key'); } catch (e) {}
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
        try { sessionStorage.removeItem('livenote-key'); } catch (e) {}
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
            const curItem = items[idx], next = { ...curItem };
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
        if (isViewer && (!m.sheet || m.sheet === cur) && draft && draft.id === m.id && Array.isArray(m.pts)) { draft.pts.push(...m.pts); render(); }
        break;
      case 'laser':
        if (isViewer && typeof m.id === 'string') {
          const x = Number(m.x), y = Number(m.y);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            const now = performance.now();
            let L = lasers.get(m.id);
            if (!L) { L = { id: m.id, pts: [], endedAt: null, lastAt: now }; lasers.set(m.id, L); }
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
    }
  }

  function connect() {
    if (location.protocol === 'file:') {
      $('statusText').textContent = 'Open through the server URL';
      return;
    }
    clearTimeout(reconnectTimer);
    const wsUrl = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/ws' +
      (roomId === DEFAULT_ROOM ? '' : '?room=' + encodeURIComponent(roomId));
    ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      connected = true;
      updateStatus();
      if (key) ws.send(JSON.stringify({ t: 'auth', key }));
      else if (wantTeach) setTimeout(maybeAutoTeach, 200);
    };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      receive(m);
    };
    ws.onclose = () => {
      connected = false;
      updateStatus();
      reconnectTimer = setTimeout(connect, 1000);
    };
    ws.onerror = () => { try { ws.close(); } catch (e) {} };
  }

  function stopTeaching() {
    finishText();
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'leave' }));
    else { key = ''; wasTeacher = false; setRole(false); teacherCam = rawCam(cam); following = true; updateFollowUI(); }
  }
  function startTeaching() {
    if (!isViewer) return;
    if (!ws || ws.readyState !== 1) { toast('Still connecting — try again in a moment', true); return; }
    const d = openDialog(
      '<h2 id="dlgTitle"><svg class="ic"><use href="#i-lock"/></svg>Teacher mode</h2>' +
      '<p>Enter your teacher password to draw on the board and control what students see.</p>' +
      '<label for="pw">Password</label><input id="pw" type="password" autocomplete="off" autocapitalize="off" spellcheck="false">' +
      '<div class="dlg-err" id="pwErr"></div>' +
      '<div class="dlg-actions"><button class="btn" type="button" data-close>Cancel</button>' +
      '<button class="btn primary" type="button" id="ok"><svg class="ic"><use href="#i-broadcast"/></svg>Start teaching</button></div>'
    );
    const pw = d.querySelector('#pw'), err = d.querySelector('#pwErr');
    const go = () => {
      if (!ws || ws.readyState !== 1) { err.textContent = 'Still connecting — try again in a moment.'; return; }
      if (!pw.value) { err.textContent = 'Please enter the password.'; pw.focus(); return; }
      key = pw.value;
      ws.send(JSON.stringify({ t: 'auth', key }));
      d.close();
    };
    d.querySelector('#ok').onclick = go;
    pw.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
    setTimeout(() => { try { pw.focus({ preventScroll: true }); } catch (e) {} }, 30);
  }
  $('teach').onclick = () => {
    const open = $('roomMenu').hidden;
    closePopovers();
    if (open) { $('roomMenu').hidden = false; $('teach').setAttribute('aria-expanded', 'true'); }
  };
  $('createRoom').onclick = () => openRoomDialog('create');
  $('joinRoom').onclick = () => openRoomDialog('join');
  $('teachHere').onclick = () => { closePopovers(); if (isViewer) startTeaching(); else stopTeaching(); };

  /* ---------- wake lock, resize, init ---------- */
  let wakeLock = null;
  async function keepAwake() {
    if (isViewer || !('wakeLock' in navigator)) return;
    try {
      if (wakeLock && !wakeLock.released) return;
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (e) {}
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });

  let resizeRaf = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      if (textItem) placeEditor();
      render();
    });
  }).observe(stage);

  document.body.classList.add('viewer');
  document.body.classList.remove('tool-hand');
  setTool('pen');
  setColor(color);
  $('size').value = String(strokeSize);
  updateSizeUI();
  updateHistoryButtons();
  updateTeachButton();
  updateFollowUI();
  updateSheetUI();
  updateFsUI();
  updateStatus();
  render();
  connect();
})();
