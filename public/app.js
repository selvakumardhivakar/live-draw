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
  const SHORT_TOOL = { p: 'pen', h: 'marker', e: 'eraser', t: 'text', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', v: 'hand' };

  /* ---------- state ---------- */
  let items = [], draft = null, rev = 0, gotInit = false;
  let tool = 'pen', lastShape = 'line', color = '#111827', strokeSize = 4, mono = false;
  let cam = { x: 0, y: 0, s: 1 };
  let history = { undo: [], redo: [] };
  let isViewer = true, wasTeacher = false;
  let teacherCam = null, following = true;
  let watching = 0, connected = false;
  let key = '';
  try { key = sessionStorage.getItem('livenote-key') || ''; } catch (e) {}

  /* ---------- saved copy (used as a backup / when the server board is empty) ---------- */
  function migrateLegacy(saved) {
    if (!saved || typeof saved !== 'object') return null;
    if (Array.isArray(saved.items)) return { items: saved.items, view: validCam(saved.view), rev: Number(saved.rev) || 0 };
    if (Array.isArray(saved.pages)) {
      const out = [];
      let dx = 0;
      for (const pg of saved.pages) {
        if (!pg || !Array.isArray(pg.items)) continue;
        for (const it of pg.items) {
          if (!it || typeof it !== 'object') continue;
          const c = JSON.parse(JSON.stringify(it));
          if (Array.isArray(c.pts)) c.pts = c.pts.map((n, k) => (k % 2 === 0 ? n + dx : n));
          for (const k of ['x', 'x1', 'x2']) if (typeof c[k] === 'number') c[k] += dx;
          out.push(c);
        }
        dx += (Number(pg.w) || 1000) + 80;
      }
      return { items: out, view: null, rev: 1 };
    }
    return null;
  }
  let saved = null;
  try { saved = migrateLegacy(JSON.parse(localStorage.getItem('livenote'))); } catch (e) {}
  let saveTimer = 0;
  function persistLocal() {
    if (isViewer) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem('livenote', JSON.stringify({ items, view: cam, rev })); } catch (e) {}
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
      else { queueView(false); persistLocal(); }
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
    if (Array.isArray(i.pts) && i.pts.length >= 2) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let k = 0; k < i.pts.length; k += 2) {
        const x = i.pts[k], y = i.pts[k + 1];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      const pad = (i.width || 1) / 2 + 2;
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
      else { queueView(false); persistLocal(); if (opts.immediate) queueView(true); }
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
    if (!img) {
      img = new Image();
      img.decoding = 'async';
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
    if (i.type === 'marker') g.globalAlpha = 0.35;
    if (i.type === 'eraser') g.globalCompositeOperation = 'destination-out';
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
  function openDialog(html) {
    const d = $('dlg');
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
    if (drawing) { drawing = null; draft = null; send({ t: 'draft', item: null }); }
    if (!history[from].length) return;
    history[to].push(items.slice());
    items = history[from].pop();
    draft = null;
    bumpRev();
    send({ t: 'items', items, rev });
    persistLocal();
    render();
    updateHistoryButtons();
  }

  /* ---------- text tool ---------- */
  let textItem = null;
  function startText(x, y) {
    finishText();
    textItem = { id: uid(), type: 'text', x, y, color, size: 14 + strokeSize * 3, mono, text: '' };
    editor.value = '';
    editor.style.display = 'block';
    editor.style.color = 'transparent';
    editor.style.caretColor = color;
    placeEditor();
    setTimeout(() => { try { editor.focus({ preventScroll: true }); } catch (e) { editor.focus(); } }, 0);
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
    const i = textItem;
    textItem = null;
    editor.style.display = 'none';
    editor.blur();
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
    draft = textItem;
    placeEditor();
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

    if (isViewer || tool === 'hand' || e.button === 1) {
      pan = { x: p.x, y: p.y };
      document.body.classList.add('dragging');
      return;
    }
    if (e.button !== 0) return;
    const w = toWorld(p.x, p.y);
    if (tool === 'text') { startText(w.x, w.y); return; }
    finishText();
    const dw = drawingWidth(tool);
    drawing = { id: uid(), type: tool, color, width: dw };
    if (['pen', 'marker', 'eraser'].includes(tool)) drawing.pts = [w.x, w.y];
    else Object.assign(drawing, { x1: w.x, y1: w.y, x2: w.x, y2: w.y });
    draft = drawing;
    sent = drawing.pts ? drawing.pts.length : 0;
    lastSend = Date.now();
    send({ t: 'draft', item: drawing });
    render();
  });

  function drawingWidth(t) {
    if (t === 'eraser') return strokeSize * 5;
    if (t === 'marker') return strokeSize * 4;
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
    if (pan) {
      const dx = p.x - pan.x, dy = p.y - pan.y;
      if (dx || dy) {
        pan.x = p.x; pan.y = p.y;
        setCamera({ x: cam.x - dx / cam.s, y: cam.y - dy / cam.s, s: cam.s }, { local: true });
      }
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
    updateSizeUI();
    closePopovers();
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
    dot.style.width = dot.style.height = d + 'px';
    dot.style.background = color;
    $('sizeBtn').style.setProperty('--c', color);
    $('sizePreview').style.height = clamp(strokeSize, 2, 30) + 'px';
    $('sizePreview').style.background = color;
    $('sizePreview').style.opacity = tool === 'marker' ? (0.5 + (strokeSize - 1) / 58) : tool === 'eraser' ? ((strokeSize - 1) / 50) : '1';
    const title = $('sizePop').querySelector('.pop-title span');
    if (title) title.textContent = tool === 'text' ? 'Text size' : 'Thickness';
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
  $('clear').onclick = () => {
    closePopovers();
    finishText();
    if (!items.length) { toast('The board is already empty'); return; }
    if (confirm('Clear the whole board for everyone? You can undo this.')) {
      changeItems((a) => { a.length = 0; });
      toast('Board cleared — tap Undo to bring it back');
    }
  };
  $('save').onclick = () => { closePopovers(); exportPNG(); };
  $('helpBtn').onclick = () => { closePopovers(); showHelp(); };
  $('followBtn').onclick = followTeacher;

  /* ---------- image uploads ---------- */
  function openImagePicker() {
    closePopovers();
    if (isViewer) return;
    finishText();
    $('imageInput').value = '';
    $('imageInput').click();
  }
  $('imageBtn').onclick = openImagePicker;
  $('addImage').onclick = openImagePicker;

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
    if (added) toast(added === 1 ? 'Image added to the board' : added + ' images added to the board');
    else toast('Could not add that image', true);
  }
  $('imageInput').addEventListener('change', (e) => {
    const files = e.target.files ? [...e.target.files] : [];
    e.target.value = '';
    if (files.length) addImageFiles(files);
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
      '<div class="help-row"><span>Move with one finger</span><kbd>Move tool</kbd></div>' +
      '</div><div class="help-h">Mouse &amp; trackpad</div><div class="help-list">' +
      '<div class="help-row"><span>Pan the board</span><kbd>Scroll / wheel</kbd></div>' +
      '<div class="help-row"><span>Zoom</span><kbd>Ctrl / ⌘ + wheel</kbd></div>' +
      '<div class="help-row"><span>Fit everything on screen</span><kbd>0</kbd></div>' +
      '<div class="help-row"><span>Fullscreen</span><kbd>F</kbd></div>' +
      '</div><div class="help-h">Tools</div><div class="help-list">' +
      '<div class="help-row"><span>Pen · Marker · Eraser</span><kbd>P · H · E</kbd></div>' +
      '<div class="help-row"><span>Text note</span><kbd>T</kbd></div>' +
      '<div class="help-row"><span>Line · Arrow · Rect · Oval</span><kbd>L · A · R · O</kbd></div>' +
      '<div class="help-row"><span>Add image from device</span><kbd>I</kbd></div>' +
      '<div class="help-row"><span>Move tool</span><kbd>V</kbd></div>' +
      '<div class="help-row"><span>Undo / Redo</span><kbd>⌘/Ctrl + Z</kbd></div>' +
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
    if (e.key === 'Escape') { closePopovers(); return; }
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
    if (SHORT_TOOL[k]) { e.preventDefault(); setTool(SHORT_TOOL[k]); return; }
    if (k === 'i') { e.preventDefault(); openImagePicker(); return; }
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
    if (!isViewer) {
      st.classList.add('live');
      txt.textContent = 'Live';
      extra.textContent = '· ' + watching + ' watching';
      st.title = 'You are live · ' + watching + ' watching';
    } else {
      st.classList.add('watch');
      txt.textContent = 'Watching';
      extra.textContent = '· ' + watching + ' online';
      st.title = 'Following the live board · ' + watching + ' online';
    }
  }
  function updateTeachButton() {
    const live = !isViewer;
    $('teach').classList.toggle('live', live);
    $('teachIcon').setAttribute('href', live ? '#i-broadcast' : '#i-lock');
    $('teachLabel').textContent = live ? 'Live' : 'Teach';
    $('teach').title = live ? 'Stop teaching' : 'Enter teacher mode';
    $('teach').setAttribute('aria-label', live ? 'Stop teaching' : 'Enter teacher mode');
  }
  function setRole(teacher) {
    if (!teacher) {
      drawing = null; draft = null; pinch = null; pan = null; pointers.clear();
      if (textItem) { textItem = null; editor.style.display = 'none'; editor.blur(); }
      document.body.classList.remove('dragging');
      following = true;
      updateFollowUI();
    }
    isViewer = !teacher;
    document.body.classList.toggle('viewer', isViewer);
    updateTeachButton();
    setTool(tool);
    updateFollowUI();
    updateHistoryButtons();
    updateStatus();
  }

  function applyBoard(m) {
    items = Array.isArray(m.items) ? m.items : [];
    rev = Number.isFinite(Number(m.rev)) ? Number(m.rev) : 0;
    draft = null;
    history = { undo: [], redo: [] };
    gotInit = true;
    updateHistoryButtons();
  }

  function handleInit(m) {
    // While reconnecting as teacher we keep our local copy; role will reconcile revisions.
    if (wasTeacher && !isViewer) return;
    applyBoard(m);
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

  function receive(m) {
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'init': handleInit(m); break;
      case 'count':
        watching = Math.max(0, Number(m.n) || 0);
        updateStatus();
        break;
      case 'role': {
        if (m.teacher) {
          const resume = wasTeacher;
          wasTeacher = true;
          setRole(true);
          $('toast').classList.remove('show');
          try { sessionStorage.setItem('livenote-key', key); } catch (e) {}
          gotInit = true;
          if (!resume) {
            const serverRev = Number(m.rev) || 0;
            const useSaved = !!(m.empty && saved && Array.isArray(saved.items) && saved.items.length);
            if (useSaved) {
              items = saved.items.slice(); rev = Math.max(0, Number(saved.rev) || 0); draft = null;
              history = { undo: [], redo: [] };
              const v = validCam(saved.view);
              cam = v ? rawCam(v) : { x: 0, y: 0, s: 1 };
              if (!v) fitToContent({ local: true });
              send({ t: 'init', items, view: { ...cam }, rev });
              queueView(true);
              toast('Restored your saved board');
            } else {
              items = Array.isArray(m.items) ? m.items : [];
              rev = serverRev;
              draft = null;
              history = { undo: [], redo: [] };
              const v = validCam(m.view);
              if (v) cam = rawCam(v);
              else if (items.length) fitToContent({ local: true });
              else cam = { x: 0, y: 0, s: 1 };
              if (m.empty || !v) { send({ t: 'init', items, view: { ...cam }, rev }); queueView(true); }
            }
          } else {
            const serverRev = Number(m.rev) || 0;
            if (rev > serverRev) {
              send({ t: 'init', items, view: { ...cam }, rev });
              queueView(true);
            } else if (rev < serverRev) {
              items = Array.isArray(m.items) ? m.items : [];
              rev = serverRev;
              draft = null;
              history = { undo: [], redo: [] };
              const v = validCam(m.view);
              if (v) cam = rawCam(v);
              else if (items.length) fitToContent({ local: true });
              else cam = { x: 0, y: 0, s: 1 };
            } else {
              send({ t: 'init', items, view: { ...cam }, rev });
              queueView(true);
            }
          }
          gotInit = true;
          updateHistoryButtons();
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
        const v = validCam(m.view);
        if (!v) break;
        teacherCam = { ...v };
        if (isViewer && following) {
          cam = viewerCamFor(v);
          render();
          if (textItem) placeEditor();
        }
        updateFollowUI();
        break;
      }
      case 'add':
        if (isViewer) {
          if (m.item) items.push(m.item);
          draft = null;
          if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
          render();
        }
        break;
      case 'items':
        if (isViewer) {
          items = Array.isArray(m.items) ? m.items : [];
          draft = null;
          if (Number.isFinite(Number(m.rev))) rev = Math.max(rev, Number(m.rev));
          render();
        }
        break;
      case 'draft':
        if (isViewer) { draft = m.item || null; render(); }
        break;
      case 'pts':
        if (isViewer && draft && draft.id === m.id && Array.isArray(m.pts)) { draft.pts.push(...m.pts); render(); }
        break;
    }
  }

  function connect() {
    if (location.protocol === 'file:') {
      $('statusText').textContent = 'Open through the server URL';
      return;
    }
    clearTimeout(reconnectTimer);
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/ws');
    ws.onopen = () => {
      connected = true;
      updateStatus();
      if (key) ws.send(JSON.stringify({ t: 'auth', key }));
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

  $('teach').onclick = () => {
    if (!isViewer) {
      finishText();
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'leave' }));
      else { key = ''; wasTeacher = false; setRole(false); teacherCam = rawCam(cam); following = true; updateFollowUI(); }
      return;
    }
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
  };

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
  updateFsUI();
  updateStatus();
  render();
  connect();
})();
