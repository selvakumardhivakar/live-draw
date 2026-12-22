/* Static code analysis -> whiteboard diagram spec.
   Pure JS (no DOM) so it can run in the browser and in unit tests.

   The analyzer intentionally does not execute code. It reads common data-structure
   patterns and literal sample values from C++, Java, and Python source and builds
   native whiteboard items (rect / ellipse / line / arrow / text) that can be moved,
   erased, undone, synced, and saved like any other drawing. */

const COLORS = {
  ink: '#1b2430',
  blue: '#6b8fb3',
  green: '#6f9c84',
  red: '#b37f88',
  muted: '#7b8794',
};

// Dusty, desaturated palette: soft blue/green washes with muted accents.
const THEMES = {
  array: { label: 'ARRAY', main: '#6b8fb3', strong: '#456685', tint: '#eef3f8', tint2: '#e1eaf3', border: '#c6d6e5' },
  string: { label: 'STRING', main: '#7f8fb0', strong: '#566685', tint: '#f1f4f9', tint2: '#e5ebf4', border: '#ccd7e6' },
  linked: { label: 'LINKED LIST', main: '#6f86a6', strong: '#4c6381', tint: '#eff3f8', tint2: '#e3eaf3', border: '#c8d5e4' },
  stack: { label: 'STACK', main: '#b2966b', strong: '#876b45', tint: '#f9f5ee', tint2: '#f1e9db', border: '#e1d2ba' },
  queue: { label: 'QUEUE', main: '#6f9a98', strong: '#4a7170', tint: '#eef6f5', tint2: '#e0eeed', border: '#c2dbda' },
  hash: { label: 'HASH MAP', main: '#b37f88', strong: '#875862', tint: '#f9f1f2', tint2: '#f2e4e6', border: '#e3cbd0' },
  tree: { label: 'TREE', main: '#6f9c84', strong: '#476d5b', tint: '#eef5f1', tint2: '#e0eee7', border: '#c2dbce' },
  graph: { label: 'GRAPH', main: '#877fb0', strong: '#5b538a', tint: '#f2f1f9', tint2: '#e7e4f3', border: '#d1cae5' },
  trie: { label: 'TRIE', main: '#6f999e', strong: '#4a7075', tint: '#eef5f6', tint2: '#e0edef', border: '#c1d8db' },
  heap: { label: 'HEAP', main: '#b98b6e', strong: '#885e45', tint: '#f9f3ee', tint2: '#f2e7de', border: '#e2cbbc' },
  dp: { label: 'DP', main: '#6b91b7', strong: '#45698c', tint: '#eef4f9', tint2: '#e1ecf5', border: '#c5d8e8' },
  neutral: { label: 'DIAGRAM', main: '#7c8a99', strong: '#54606e', tint: '#f4f6f8', tint2: '#e8edf1', border: '#d4dce3' },
};

const wash = (theme) => [theme.tint, theme.tint2];
const softWhite = (theme) => ['#ffffff', theme.tint];

function themeForTitle(title) {
  const t = String(title || '');
  if (/^DP\s+Table/i.test(t)) return { ...THEMES.dp, label: 'DP TABLE' };
  if (/^DP\s+Array/i.test(t)) return { ...THEMES.dp, label: 'DP ARRAY' };
  if (/^String/i.test(t)) return THEMES.string;
  if (/^Array/i.test(t)) return THEMES.array;
  if (/^Linked\s+List/i.test(t)) return THEMES.linked;
  if (/^Stack/i.test(t)) return THEMES.stack;
  if (/^Queue/i.test(t)) return THEMES.queue;
  if (/^HashSet/i.test(t)) return { ...THEMES.hash, label: 'HASH SET' };
  if (/^HashMap/i.test(t)) return THEMES.hash;
  if (/Tree/i.test(t)) return THEMES.tree;
  if (/^Graph/i.test(t)) return THEMES.graph;
  if (/^Trie/i.test(t)) return THEMES.trie;
  if (/Heap/i.test(t)) return THEMES.heap;
  return THEMES.neutral;
}

const GAP = 52;
const PAD = 32;

const clip = (s, n = 16) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  return t.slice(0, Math.max(1, n - 1)) + '…';
};

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isQuoted = (s) => s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"));

function parseScalar(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (isQuoted(s)) {
    let inner = s.slice(1, -1);
    inner = inner.replace(/\\n/g, ' ').replace(/\\t/g, ' ').replace(/\\(["'\\])/g, '$1');
    if (!inner) return null;
    return { value: inner, display: inner, quoted: true };
  }
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return { value: s, display: s, number: true };
  if (/^(?:true|false|null|none|nil)$/i.test(s)) return { value: s, display: s, literal: true };
  return null;
}

/* Remove comments while preserving strings and newlines. */
function stripComments(code, lang) {
  let out = '';
  let mode = 'normal';
  let q = '';
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];
    if (mode === 'line') {
      if (ch === '\n') {
        mode = 'normal';
        out += '\n';
      } else out += ' ';
      continue;
    }
    if (mode === 'block') {
      if (ch === '*' && next === '/') {
        out += '  ';
        i++;
        mode = 'normal';
      } else out += ch === '\n' ? '\n' : ' ';
      continue;
    }
    if (mode === 'quote') {
      out += ch;
      if (ch === '\\' && i + 1 < code.length) {
        out += code[i + 1];
        i++;
        continue;
      }
      if (ch === q) mode = 'normal';
      continue;
    }
    if (mode === 'triple') {
      out += ch;
      if (ch === q && code.startsWith(q + q + q, i)) {
        out += q + q;
        i += 2;
        mode = 'normal';
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      out += '  ';
      i++;
      mode = 'line';
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i++;
      mode = 'block';
      continue;
    }
    if (lang === 'python' && ch === '#') {
      out += ' ';
      mode = 'line';
      continue;
    }
    if ((ch === '"' || ch === "'") && code.startsWith(ch + ch + ch, i)) {
      out += ch + ch + ch;
      i += 2;
      mode = 'triple';
      q = ch;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      out += ch;
      q = ch;
      mode = 'quote';
      continue;
    }
    out += ch;
  }
  return out;
}

function splitTop(s, sep = ',') {
  const parts = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (quote.length === 3) {
        if (s.startsWith(quote, i)) {
          i += 2;
          quote = '';
        }
      } else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      if ((ch === '"' || ch === "'") && s.startsWith(ch + ch + ch, i)) {
        quote = ch + ch + ch;
        i += 2;
      } else quote = ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === sep && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

function findTopColon(s) {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (quote.length === 3) {
        if (s.startsWith(quote, i)) {
          i += 2;
          quote = '';
        }
      } else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      if ((ch === '"' || ch === "'") && s.startsWith(ch + ch + ch, i)) {
        quote = ch + ch + ch;
        i += 2;
      } else quote = ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ':' && depth === 0) {
      // Ignore C++ scope resolution `::`.
      if (s[i - 1] === ':' || s[i + 1] === ':') continue;
      return i;
    }
  }
  return -1;
}

function findLastAssign(s) {
  for (let i = s.length - 1; i >= 0; i--) {
    if (s[i] !== '=') continue;
    const prev = s[i - 1];
    const next = s[i + 1];
    if (next === '=' || next === '>' || prev === '=' || prev === '!' || prev === '<' || prev === '>') continue;
    if ('+-*/%&|^'.includes(prev || '')) continue;
    return i;
  }
  return -1;
}

function assignmentNameBefore(code, pos) {
  const prefix = code.slice(Math.max(0, pos - 240), pos);
  const eq = findLastAssign(prefix);
  if (eq < 0) return null;
  const afterEq = prefix.slice(eq + 1).trim();
  const allowedWrapper =
    !afterEq ||
    /^(?:new\s+[A-Za-z_][\w.<>\[\],\s]*\[\s*\]|sorted\s*\(|list\s*\(|tuple\s*\(|set\s*\(|Arrays\.asList\s*\(|List\.of\s*\(|Stream\.of\s*\(|\()$/.test(afterEq);
  if (!allowedWrapper) return null;
  const before = prefix.slice(0, eq);
  const m = before.match(/([A-Za-z_]\w*)\s*(?::[^=;]*)?$/);
  return m ? m[1] : null;
}

/* Balanced bracket blocks outside strings. */
function scanBlocks(code) {
  const blocks = [];
  const stack = [];
  let quote = '';
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (quote.length === 3) {
        if (code.startsWith(quote, i)) {
          i += 2;
          quote = '';
        }
      } else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      if ((ch === '"' || ch === "'") && code.startsWith(ch + ch + ch, i)) {
        quote = ch + ch + ch;
        i += 2;
      } else quote = ch;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push({ open: ch, start: i });
      continue;
    }
    if (ch === '}' || ch === ']') {
      for (let k = stack.length - 1; k >= 0; k--) {
        const top = stack[k];
        if ((top.open === '{' && ch === '}') || (top.open === '[' && ch === ']')) {
          stack.length = k;
          blocks.push({ open: top.open, start: top.start, innerStart: top.start + 1, innerEnd: i, end: i + 1 });
          break;
        }
      }
    }
  }
  blocks.sort((a, b) => a.start - b.start || b.end - a.end);
  return blocks;
}

function findFlatLists(code, blocks = scanBlocks(code)) {
  const lists = [];
  for (const b of blocks) {
    const inner = code.slice(b.innerStart, b.innerEnd);
    if (!inner.trim()) continue;
    const parts = splitTop(inner);
    if (!parts.length) continue;
    const parsed = parts.map(parseScalar);
    if (parsed.some((p) => !p)) continue;
    lists.push({
      start: b.start,
      end: b.end,
      open: b.open,
      values: parsed.map((p) => p.display),
      tokens: parsed,
    });
  }
  lists.sort((a, b) => a.start - b.start);
  return lists;
}

function findBlockAt(blocks, start) {
  return blocks.find((b) => b.start === start) || null;
}

function parsePairToken(token) {
  const t = String(token || '').trim();
  if (t.length < 4) return null;
  const pairs = [
    ['{', '}'],
    ['(', ')'],
    ['[', ']'],
  ];
  let inner = null;
  for (const [a, b] of pairs) {
    if (t.startsWith(a) && t.endsWith(b)) {
      inner = t.slice(1, -1);
      break;
    }
  }
  if (inner === null) return null;
  const parts = splitTop(inner);
  if (parts.length !== 2) return null;
  const a = parseScalar(parts[0]);
  const b = parseScalar(parts[1]);
  return a && b ? [a.display, b.display] : null;
}

function extractFlatValues(token) {
  const t = String(token || '').trim();
  if (!t) return null;
  const open = t[0];
  const close = t[t.length - 1];
  if (!((open === '[' && close === ']') || (open === '{' && close === '}'))) return null;
  const parts = splitTop(t.slice(1, -1));
  if (!parts.length) return null;
  const parsed = parts.map(parseScalar);
  if (parsed.some((p) => !p)) return null;
  return parsed.map((p) => p.display);
}

function firstSampleArray(code, blocks) {
  const lists = findFlatLists(code, blocks);
  for (const l of lists) {
    if (!l.values.length) continue;
    const name = assignmentNameBefore(code, l.start);
    if (name) return { name, values: l.values, list: l };
  }
  const unassigned = lists.find((l) => l.values.length >= 2);
  return unassigned ? { name: 'values', values: unassigned.values, list: unassigned } : null;
}

function firstStringAssignment(code) {
  const re = /\b([A-Za-z_]\w*)\s*=\s*(?:"([^"\n]{1,60})"|'([^'\n]{1,60})')/g;
  let m;
  while ((m = re.exec(code))) {
    const val = m[2] ?? m[3];
    if (!val) continue;
    if (/^(?:\\n|\\t|\s|[{}();,])$/.test(val)) continue;
    return { name: m[1], value: val };
  }
  return null;
}

/* ---------- block builders ---------- */

function createPainter() {
  const lines = [];
  const shapes = [];
  const texts = [];
  return {
    lines,
    shapes,
    texts,
    line(x1, y1, x2, y2, { color = COLORS.green, width = 2, arrow = false, dash = null, head = '', headSize = 0, opacity = 1 } = {}) {
      lines.push({ type: arrow ? 'arrow' : 'line', x1, y1, x2, y2, color, width, ...(dash ? { dash } : null), ...(head ? { head } : null), ...(headSize ? { headSize } : null), ...(opacity !== 1 ? { opacity } : null) });
    },
    rect(x, y, w, h, { color = COLORS.blue, width = 2, fill = '', radius = 0, dash = null, shadow = false, shadowBlur = 0, shadowOffsetY = 0, opacity = 1 } = {}) {
      shapes.push({
        type: 'rect',
        x1: x,
        y1: y,
        x2: x + w,
        y2: y + h,
        color,
        width,
        ...(fill ? { fill } : null),
        ...(radius ? { radius } : null),
        ...(dash ? { dash } : null),
        ...(shadow ? { shadow: true, shadowBlur, shadowOffsetY } : null),
        ...(opacity !== 1 ? { opacity } : null),
      });
    },
    ellipse(cx, cy, rx, ry, { color = COLORS.blue, width = 2, fill = '', shadow = false, shadowBlur = 0, shadowOffsetY = 0, opacity = 1 } = {}) {
      shapes.push({
        type: 'ellipse',
        x1: cx - rx,
        y1: cy - ry,
        x2: cx + rx,
        y2: cy + ry,
        color,
        width,
        ...(fill ? { fill } : null),
        ...(shadow ? { shadow: true, shadowBlur, shadowOffsetY } : null),
        ...(opacity !== 1 ? { opacity } : null),
      });
    },
    text(text, x, y, { size = 14, color = COLORS.ink, mono = false, weight = 400, family = '', opacity = 1 } = {}) {
      texts.push({ type: 'text', x, y, color, size, mono, weight, ...(family ? { family } : null), ...(opacity !== 1 ? { opacity } : null), text: String(text) });
    },
    items() {
      return [...lines, ...shapes, ...texts];
    },
  };
}

function textWidth(text, size, mono = true, weight = 400) {
  const lines = String(text ?? '').split('\n');
  const factor = mono ? 0.61 : weight >= 650 ? 0.57 : weight >= 550 ? 0.555 : 0.54;
  let max = 0;
  for (const line of lines) max = Math.max(max, line.length * size * factor);
  return max;
}

function centerText(p, text, x, y, w, h, { size = 14, color = COLORS.ink, mono = true, weight = 650 } = {}) {
  const lines = String(text ?? '').split('\n');
  const lineH = size * 1.3;
  const tx = x + Math.max(0, (w - textWidth(text, size, mono, weight)) / 2);
  const ty = y + (h - lines.length * lineH) / 2 - size * 0.05;
  p.text(text, tx, ty, { size, color, mono, weight });
}

function drawHeader(p, title, subtitle) {
  p.text(title, 0, 0, { size: 20, mono: false, weight: 700, family: 'display', color: '#0f172a' });
  if (subtitle) p.text(subtitle, 0, 31, { size: 11.5, mono: false, weight: 500, color: '#64748b' });
  return 66;
}

function finishBlock(p, width, height, title = '', subtitle = '') {
  const theme = themeForTitle(title);
  const headerW = Math.max(textWidth(title, 20, false, 700), textWidth(subtitle, 11.5, false, 500));
  const badgeW = Math.ceil(textWidth(theme.label, 9.5, false, 700)) + 24;
  const contentW = Math.max(Math.ceil(width), Math.ceil(headerW + badgeW + 46));
  const left = 38;
  const right = 28;
  const top = 28;
  const bottom = 24;
  const cardW = Math.ceil(left + contentW + right);
  const cardH = Math.ceil(top + height + bottom);
  const items = [
    {
      type: 'rect',
      x1: 0,
      y1: 0,
      x2: cardW,
      y2: cardH,
      color: '#d7dfe7',
      width: 1,
      fill: ['#ffffff', theme.tint],
      radius: 20,
      shadow: true,
      shadowColor: 'rgba(36,48,66,.12)',
      shadowBlur: 24,
      shadowOffsetY: 10,
      fixed: true,
      card: true,
    },
    {
      type: 'rect',
      x1: 14,
      y1: 18,
      x2: 18,
      y2: cardH - 18,
      color: theme.main,
      width: 1,
      fill: [theme.main, theme.strong],
      radius: 2,
      opacity: 0.9,
      fixed: true,
    },
  ];
  const badgeX = cardW - right - badgeW;
  items.push({
    type: 'rect',
    x1: badgeX,
    y1: 15,
    x2: badgeX + badgeW,
    y2: 39,
    color: theme.border,
    width: 1,
    fill: wash(theme),
    radius: 12,
    fixed: true,
  });
  items.push({
    type: 'text',
    x: badgeX + (badgeW - textWidth(theme.label, 9.5, false, 700)) / 2,
    y: 21.5,
    color: theme.strong,
    size: 9.5,
    weight: 700,
    mono: false,
    fixed: true,
    text: theme.label,
  });
  for (const it of p.items()) {
    const copy = { ...it, fixed: true };
    if (typeof copy.x1 === 'number') {
      copy.x1 = Math.round((copy.x1 + left) * 10) / 10;
      copy.y1 = Math.round((copy.y1 + top) * 10) / 10;
      copy.x2 = Math.round((copy.x2 + left) * 10) / 10;
      copy.y2 = Math.round((copy.y2 + top) * 10) / 10;
    } else {
      copy.x = Math.round((copy.x + left) * 10) / 10;
      copy.y = Math.round((copy.y + top) * 10) / 10;
    }
    items.push(copy);
  }
  return { items, width: cardW, height: cardH };
}

function arrayBlock(title, values, { subtitle = '', stringMode = false } = {}) {
  const p = createPainter();
  const theme = themeForTitle(title);
  const top = drawHeader(p, title, subtitle);
  const shown = values.slice(0, 12);
  const cellW = stringMode ? 40 : 56;
  const cellH = 46;
  const gap = stringMode ? 7 : 9;
  const n = Math.max(1, shown.length);
  const contentW = Math.max(220, n * cellW + (n - 1) * gap);
  if (!shown.length) {
    p.rect(0, top, 150, cellH, { color: theme.border, width: 1.2, fill: wash(theme), radius: 14 });
    p.rect(8, top + 8, 134, cellH - 16, { color: theme.border, width: 1, dash: [5, 4], fill: softWhite(theme), radius: 9 });
    centerText(p, '(empty)', 8, top + 8, 134, cellH - 16, { size: 13, color: COLORS.muted, mono: false, weight: 550 });
  } else {
    p.rect(-10, top - 8, contentW + 20, cellH + 32, { color: theme.border, width: 1, fill: wash(theme), radius: 16 });
    shown.forEach((v, i) => {
      const x = i * (cellW + gap);
      p.rect(x, top, cellW, cellH, { color: theme.border, width: 1.2, fill: softWhite(theme), radius: 11 });
      centerText(p, clip(v, stringMode ? 1 : 7), x, top, cellW, cellH, { size: stringMode ? 14 : 15, color: COLORS.ink, mono: true, weight: 650 });
      centerText(p, String(i), x, top + cellH + 4, cellW, 16, { size: 10.5, color: COLORS.muted, mono: false, weight: 500 });
    });
  }
  let height = top + cellH + (shown.length ? 38 : 26);
  if (values.length > shown.length) {
    p.text(`+${values.length - shown.length} more`, 0, top + cellH + 30, { size: 10.5, color: COLORS.muted, mono: false, weight: 550 });
    height += 18;
  }
  return finishBlock(p, contentW, height, title, subtitle);
}

function tableBlock(title, subtitle, kind, entries, columns) {
  const p = createPainter();
  const theme = themeForTitle(title);
  const top = drawHeader(p, title, subtitle);
  const width = 364;
  const headerH = 36;
  const rowH = 38;
  const shown = entries.slice(0, 8);
  const rows = Math.max(1, shown.length);
  const tableH = headerH + rows * rowH;
  p.rect(0, top, width, tableH, { color: theme.border, width: 1.2, fill: ['#ffffff', '#fbfcfd'], radius: 16 });
  p.rect(1, top + 1, width - 2, headerH - 2, { color: theme.border, width: 1, fill: wash(theme), radius: 14 });
  const split = kind === 'map' ? Math.round(width * 0.44) : width;
  if (kind === 'map') {
    p.line(split, top + headerH, split, top + tableH - 8, { color: '#e2e8f0', width: 1 });
    centerText(p, columns[0], 0, top, split, headerH, { size: 10.5, color: theme.strong, mono: false, weight: 700 });
    centerText(p, columns[1], split, top, width - split, headerH, { size: 10.5, color: theme.strong, mono: false, weight: 700 });
  } else {
    centerText(p, columns[0], 0, top, width, headerH, { size: 10.5, color: theme.strong, mono: false, weight: 700 });
  }
  if (!shown.length) {
    p.rect(12, top + headerH + 7, width - 24, rowH - 14, { color: theme.border, width: 1, dash: [5, 4], fill: softWhite(theme), radius: 9 });
    centerText(p, '(empty)', 12, top + headerH + 7, width - 24, rowH - 14, { size: 13, color: COLORS.muted, mono: false, weight: 550 });
  } else {
    shown.forEach((row, i) => {
      const ry = top + headerH + i * rowH;
      if (i % 2 === 1) p.rect(8, ry + 3, width - 16, rowH - 6, { color: theme.tint, width: 1, fill: wash(theme), radius: 8 });
      if (kind === 'map') {
        centerText(p, clip(row[0], 15), 0, ry, split, rowH, { size: 13, color: COLORS.ink, mono: true, weight: 600 });
        centerText(p, clip(row[1], 15), split, ry, width - split, rowH, { size: 13, color: COLORS.ink, mono: true, weight: 600 });
      } else {
        centerText(p, clip(Array.isArray(row) ? row[0] : row, 24), 0, ry, width, rowH, { size: 13, color: COLORS.ink, mono: true, weight: 600 });
      }
    });
  }
  let height = top + tableH + 8;
  if (entries.length > shown.length) {
    p.text(`+${entries.length - shown.length} more`, 0, top + tableH + 10, { size: 10.5, color: COLORS.muted, mono: false, weight: 550 });
    height += 20;
  }
  return finishBlock(p, width, height, title, subtitle);
}

function linkedListBlock(values, subtitle) {
  const p = createPainter();
  const theme = themeForTitle('Linked List');
  const title = 'Linked List · head';
  const top = drawHeader(p, title, subtitle);
  const shown = values.slice(0, 8);
  const nodeW = 70;
  const nodeH = 48;
  const gap = 48;
  if (!shown.length) {
    p.rect(0, top, 168, nodeH, { color: theme.border, width: 1.2, fill: wash(theme), radius: 14 });
    p.rect(8, top + 8, 152, nodeH - 16, { color: theme.border, width: 1, dash: [5, 4], fill: softWhite(theme), radius: 9 });
    centerText(p, '(empty list)', 8, top + 8, 152, nodeH - 16, { size: 13, color: COLORS.muted, mono: false, weight: 550 });
    return finishBlock(p, 260, top + nodeH + 20, title, subtitle);
  }
  shown.forEach((v, i) => {
    const x = i * (nodeW + gap);
    p.rect(x, top, nodeW, nodeH, { color: theme.border, width: 1.3, fill: softWhite(theme), radius: 13, shadow: true, shadowBlur: 8, shadowOffsetY: 3 });
    p.ellipse(x + nodeW - 13, top + nodeH / 2, 3.5, 3.5, { color: theme.main, width: 1, fill: theme.main });
    centerText(p, clip(v, 7), x, top, nodeW - 18, nodeH, { size: 15, color: COLORS.ink, mono: true, weight: 650 });
    if (i < shown.length - 1) {
      p.line(x + nodeW + 4, top + nodeH / 2, x + nodeW + gap - 5, top + nodeH / 2, { color: theme.main, width: 1.8, arrow: true, head: 'triangle', headSize: 8 });
    } else {
      const nullX = x + nodeW + gap;
      p.line(x + nodeW + 4, top + nodeH / 2, nullX - 4, top + nodeH / 2, { color: theme.main, width: 1.8, arrow: true, head: 'triangle', headSize: 8 });
      p.rect(nullX, top + (nodeH - 24) / 2, 54, 24, { color: theme.border, width: 1, dash: [5, 4], fill: wash(theme), radius: 12 });
      centerText(p, 'NULL', nullX, top + (nodeH - 24) / 2, 54, 24, { size: 10.5, color: COLORS.muted, mono: false, weight: 700 });
    }
  });
  const contentW = shown.length * (nodeW + gap) + 54;
  return finishBlock(p, Math.max(320, contentW), top + nodeH + 24, title, subtitle);
}

function stackBlock(name, values) {
  const p = createPainter();
  const theme = themeForTitle('Stack');
  const title = `Stack · ${name}`;
  const sample = values.slice(0, 10);
  const subtitle = sample.length ? 'LIFO · top at the top · sample input' : 'LIFO · empty';
  const top = drawHeader(p, title, subtitle);
  const cellW = 84;
  const cellH = 42;
  const gap = 6;
  const left = 82;
  const drawTop = (y) => {
    p.rect(0, y, 52, 22, { color: theme.border, width: 1, fill: softWhite(theme), radius: 11 });
    centerText(p, 'TOP', 0, y, 52, 22, { size: 9.5, color: theme.strong, mono: false, weight: 700 });
    p.line(54, y + 11, left + 4, y + 11, { color: theme.main, width: 1.5, arrow: true, head: 'triangle', headSize: 6 });
  };
  if (!sample.length) {
    p.rect(left, top, cellW + 16, cellH + 16, { color: theme.border, width: 1.2, fill: wash(theme), radius: 16 });
    p.rect(left + 8, top + 8, cellW, cellH, { color: theme.border, width: 1, dash: [5, 4], fill: softWhite(theme), radius: 10 });
    centerText(p, '(empty)', left + 8, top + 8, cellW, cellH, { size: 13, color: COLORS.muted, mono: false, weight: 550 });
    drawTop(top + 8);
    return finishBlock(p, 260, top + cellH + 24, title, subtitle);
  }
  const ordered = sample.slice().reverse();
  const trackH = 16 + ordered.length * cellH + (ordered.length - 1) * gap;
  p.rect(left, top, cellW + 16, trackH, { color: theme.border, width: 1.2, fill: wash(theme), radius: 16 });
  ordered.forEach((v, i) => {
    const y = top + 8 + i * (cellH + gap);
    const isTop = i === 0;
    p.rect(left + 8, y, cellW, cellH, { color: isTop ? theme.main : theme.border, width: 1.2, fill: isTop ? [theme.main, theme.strong] : softWhite(theme), radius: 10 });
    centerText(p, clip(v, 7), left + 8, y, cellW, cellH, { size: 14, color: isTop ? '#ffffff' : COLORS.ink, mono: true, weight: 650 });
  });
  drawTop(top + 8);
  const width = Math.max(260, left + cellW + 32);
  return finishBlock(p, width, top + trackH + 22, title, subtitle);
}

function queueBlock(name, values) {
  const p = createPainter();
  const theme = themeForTitle('Queue');
  const title = `Queue · ${name}`;
  const sample = values.slice(0, 10);
  const subtitle = sample.length ? 'FIFO · front on the left · sample input' : 'FIFO · empty';
  const top = drawHeader(p, title, subtitle);
  const cellW = 62;
  const cellH = 46;
  const gap = 8;
  if (!sample.length) {
    p.rect(0, top, 150, cellH + 16, { color: theme.border, width: 1.2, fill: wash(theme), radius: 16 });
    p.rect(8, top + 8, 134, cellH, { color: theme.border, width: 1, dash: [5, 4], fill: softWhite(theme), radius: 10 });
    centerText(p, '(empty)', 8, top + 8, 134, cellH, { size: 13, color: COLORS.muted, mono: false, weight: 550 });
    return finishBlock(p, 280, top + cellH + 32, title, subtitle);
  }
  const trackW = 16 + sample.length * cellW + (sample.length - 1) * gap;
  p.rect(0, top, trackW, cellH + 16, { color: theme.border, width: 1.2, fill: wash(theme), radius: 16 });
  sample.forEach((v, i) => {
    const x = 8 + i * (cellW + gap);
    const isFront = i === 0;
    p.rect(x, top + 8, cellW, cellH, { color: isFront ? theme.main : theme.border, width: 1.2, fill: isFront ? [theme.main, theme.strong] : softWhite(theme), radius: 10 });
    centerText(p, clip(v, 7), x, top + 8, cellW, cellH, { size: 14, color: isFront ? '#ffffff' : COLORS.ink, mono: true, weight: 650 });
  });
  centerText(p, 'FRONT', 8, top + cellH + 20, cellW, 16, { size: 9.5, color: theme.strong, mono: false, weight: 700 });
  const lastX = 8 + (sample.length - 1) * (cellW + gap);
  centerText(p, 'BACK', lastX, top + cellH + 20, cellW, 16, { size: 9.5, color: theme.strong, mono: false, weight: 700 });
  return finishBlock(p, Math.max(280, trackW), top + cellH + 34, title, subtitle);
}

function trimLine(x1, y1, x2, y2, r1, r2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  return { x1: x1 + ux * r1, y1: y1 + uy * r1, x2: x2 - ux * r2, y2: y2 - uy * r2 };
}

function treeBlock(title, subtitle, nodes, { radius = 25, xGap = 78, yGap = 82 } = {}) {
  const p = createPainter();
  const theme = themeForTitle(title);
  const top = drawHeader(p, title, subtitle);
  if (!nodes.length) {
    p.rect(0, top, 190, 54, { color: theme.border, width: 1.2, fill: wash(theme), radius: 14 });
    p.rect(8, top + 8, 174, 38, { color: theme.border, width: 1, dash: [5, 4], fill: softWhite(theme), radius: 9 });
    centerText(p, '(empty tree)', 8, top + 8, 174, 38, { size: 13, color: COLORS.muted, mono: false, weight: 550 });
    return finishBlock(p, 300, top + 66, title, subtitle);
  }
  let slot = 0;
  let maxDepth = 0;
  const walk = (n, depth) => {
    if (!n) return;
    walk(n.left, depth + 1);
    n._x = slot * xGap;
    n._y = depth * yGap;
    if (depth > maxDepth) maxDepth = depth;
    slot++;
    walk(n.right, depth + 1);
  };
  walk(nodes[0], 0);
  let minX = Infinity;
  let maxX = -Infinity;
  const visit = (n) => {
    if (!n) return;
    if (n._x < minX) minX = n._x;
    if (n._x > maxX) maxX = n._x;
    visit(n.left);
    visit(n.right);
  };
  visit(nodes[0]);
  const shiftX = radius + 8 - minX;
  const baseY = top + radius + 4;
  const place = (n) => {
    if (!n) return;
    n._px = n._x + shiftX;
    n._py = baseY + n._y;
    place(n.left);
    place(n.right);
  };
  place(nodes[0]);
  // Edges first so circles cover their ends.
  const drawEdges = (n) => {
    if (!n) return;
    for (const c of [n.left, n.right]) {
      if (!c) continue;
      const seg = trimLine(n._px, n._py, c._px, c._py, radius + 2, radius + 2);
      p.line(seg.x1, seg.y1, seg.x2, seg.y2, { color: theme.main, width: 1.8, opacity: 0.48 });
    }
    drawEdges(n.left);
    drawEdges(n.right);
  };
  drawEdges(nodes[0]);
  const drawNodes = (n) => {
    if (!n) return;
    p.ellipse(n._px, n._py, radius, radius, { color: theme.main, width: 1.6, fill: softWhite(theme), shadow: true, shadowBlur: 9, shadowOffsetY: 3 });
    centerText(p, clip(n.label, radius >= 28 ? 5 : 4), n._px - radius, n._py - radius, radius * 2, radius * 2, { size: 13, color: COLORS.ink, mono: true, weight: 700 });
    drawNodes(n.left);
    drawNodes(n.right);
  };
  drawNodes(nodes[0]);
  const width = Math.max(280, maxX - minX + radius * 2 + 32);
  const height = baseY + maxDepth * yGap + radius + 26;
  return finishBlock(p, width, height, title, subtitle);
}

function buildLevelTree(values, nullTokens = ['-1', 'null', 'None', '#']) {
  const isNull = (v) => v === null || v === undefined || nullTokens.includes(String(v).trim());
  const list = values.slice(0, 31);
  if (!list.length || isNull(list[0])) return [];
  const mk = (v) => ({ label: String(v), value: String(v), left: null, right: null });
  const root = mk(list[0]);
  const nodes = [root];
  const queue = [root];
  let i = 1;
  while (queue.length && i < list.length) {
    const parent = queue.shift();
    if (i < list.length) {
      if (!isNull(list[i])) {
        parent.left = mk(list[i]);
        nodes.push(parent.left);
        queue.push(parent.left);
      }
      i++;
    }
    if (i < list.length) {
      if (!isNull(list[i])) {
        parent.right = mk(list[i]);
        nodes.push(parent.right);
        queue.push(parent.right);
      }
      i++;
    }
  }
  return nodes;
}

function buildCompleteTree(array) {
  const nodes = array.map((v) => ({ label: String(v), value: String(v), left: null, right: null }));
  for (let i = 0; i < nodes.length; i++) {
    const l = i * 2 + 1;
    const r = i * 2 + 2;
    if (l < nodes.length) nodes[i].left = nodes[l];
    if (r < nodes.length) nodes[i].right = nodes[r];
  }
  return nodes;
}

function extractTreeValues(code, blocks) {
  const lists = findFlatLists(code, blocks);
  const callMatch = /\b(?:build_?tree|buildTree|constructTree|makeTree|createTree|insertLevelOrder)\s*\(/.exec(code);
  if (callMatch) {
    const l = lists.find((x) => x.start > callMatch.index && x.start - callMatch.index < 280);
    if (l && l.values.length) return { values: l.values, note: '' };
  }
  const rootAssign = /\b(?:root|tree|levelOrder|level_order|values|nodes)\s*=\s*[^;\n]*/.exec(code);
  if (rootAssign) {
    const l = lists.find((x) => x.start > rootAssign.index && x.start - rootAssign.index < 220);
    if (l && l.values.length) return { values: l.values, note: '' };
  }
  const ctor = /\bnew\s+(?:TreeNode|Node)\s*\(\s*([^)\n]+?)\s*\)/g;
  const vals = [];
  let m;
  while ((m = ctor.exec(code))) {
    const s = parseScalar(m[1]);
    if (s) vals.push(s.display);
    if (vals.length >= 31) break;
  }
  if (vals.length) return { values: vals, note: 'nodes from constructor literals' };
  return { values: ['1', '2', '3', '4', '5', '-1', '6'], note: 'example shape · no literal sample found' };
}

function extractGraphPairs(code, blocks) {
  const pairs = [];
  const seen = new Set();
  const pushPair = (a, b) => {
    if (a === undefined || b === undefined) return;
    const key = a + '\u0000' + b;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push([a, b]);
  };

  // 1) Pair-list initializer: edges = {{0,1},{0,2}} / [(0,1), ...] / new int[][] {{...}}
  let pairList = null;
  for (const blk of blocks) {
    if (blk.open !== '{' && blk.open !== '[') continue;
    const inner = code.slice(blk.innerStart, blk.innerEnd);
    const parts = splitTop(inner);
    if (!parts.length) continue;
    const parsed = parts.map(parsePairToken);
    if (parsed.every(Boolean)) {
      if (!pairList || parsed.length > pairList.length || (parsed.length === pairList.length && blk.start < pairList.start)) {
        pairList = { start: blk.start, pairs: parsed };
      }
    }
  }
  if (pairList) for (const [a, b] of pairList.pairs) pushPair(a, b);

  // 2) Adjacency dict/list literal: graph = {0: [1,2]} or adj = [[1,2],[0,3]]
  const adjAssign = /\b(adj|adjacency|graph|g)\s*=\s*(?:\{|\[)/i.exec(code);
  if (adjAssign) {
    const openIdx = code.indexOf(adjAssign[2], adjAssign.index);
    const blk = findBlockAt(blocks, openIdx);
    if (blk) {
      const parts = splitTop(code.slice(blk.innerStart, blk.innerEnd));
      if (parts.length && parts.every((p) => findTopColon(p) >= 0)) {
        for (const part of parts) {
          const colon = findTopColon(part);
          const k = parseScalar(part.slice(0, colon));
          if (!k) continue;
          const values = extractFlatValues(part.slice(colon + 1));
          if (values) for (const v of values) pushPair(k.display, v);
        }
      } else if (parts.length && parts.every((p) => extractFlatValues(p))) {
        parts.forEach((p, i) => {
          for (const v of extractFlatValues(p) || []) pushPair(String(i), v);
        });
      }
    }
  }

  // 3) Explicit add-edge / adjacency operations with literals.
  const opRes = [
    /\b(?:adj|adjacency|graph|g)\s*\[\s*([^\]\n]+?)\s*\]\s*\.\s*(?:push_back|append|add|insert|offer)\s*\(\s*([^)\n]+?)\s*\)/g,
    /\b(?:adj|adjacency|graph|g)\s*\.\s*(?:get)\s*\(\s*([^)\n]+?)\s*\)\s*\.\s*(?:add|offer)\s*\(\s*([^)\n]+?)\s*\)/g,
    /\badd_?Edge\s*\(\s*(?:[^,()\n]+?,\s*)?([^,\n)]+?)\s*,\s*([^)\n]+?)\s*\)/g,
  ];
  for (const re of opRes) {
    let m;
    while ((m = re.exec(code))) {
      const a = parseScalar(m[1]);
      const b = parseScalar(m[2]);
      if (a && b) pushPair(a.display, b.display);
    }
  }
  return { pairs, pairList, adjAssign };
}

function extractGraphN(code) {
  const m = /\b(?:int|long|const\s+int)?\s*(?:n|N|V|vertices)\s*=\s*(\d+)/.exec(code);
  if (m) return Number(m[1]);
  const m2 = /\.\s*size\s*\(\s*\)/.exec(code);
  return m2 ? 0 : 0;
}

function buildGraphData(code, blocks) {
  const { pairs, pairList, adjAssign } = extractGraphPairs(code, blocks);
  const opPushes = [];
  const directedKeyword = /\bdirected\b/i.test(code) && !/\bundirected\b|\bbidirectional\b/i.test(code);
  const undirectedHint =
    /\bundirected\b|\bbidirectional\b/i.test(code) ||
    (/(?:push_back|append|add|offer)\s*\(\s*v\s*\)/.test(code) && /(?:push_back|append|add|offer)\s*\(\s*u\s*\)/.test(code)) ||
    (/(?:push_back|append|add|offer)\s*\(\s*e\s*\[\s*1\s*\]\s*\)/.test(code) &&
      /(?:push_back|append|add|offer)\s*\(\s*e\s*\[\s*0\s*\]\s*\)/.test(code));
  // If the literal edge list already contains both directions, treat it as undirected.
  let undirected = undirectedHint;
  if (!undirected && pairs.length >= 2 && !directedKeyword) {
    const keys = new Set(pairs.map(([a, b]) => a + '\u0000' + b));
    const allBack = pairs.every(([a, b]) => keys.has(b + '\u0000' + a));
    if (allBack) undirected = true;
  }
  const edgeSeen = new Set();
  const edges = [];
  const nodeSet = new Set();
  for (const [a, b] of pairs) {
    nodeSet.add(a);
    nodeSet.add(b);
    let key;
    if (undirected) {
      const lo = String(a) <= String(b) ? a : b;
      const hi = String(a) <= String(b) ? b : a;
      key = lo + '\u0000' + hi;
    } else key = a + '\u0000' + b;
    if (edgeSeen.has(key)) continue;
    edgeSeen.add(key);
    edges.push([a, b]);
  }
  // Keep adjacency keys with no neighbors only when graph is represented as a dict.
  if (adjAssign) {
    const openIdx = code.indexOf(adjAssign[2], adjAssign.index);
    const blk = findBlockAt(blocks, openIdx);
    if (blk) {
      const parts = splitTop(code.slice(blk.innerStart, blk.innerEnd));
      if (parts.length && parts.every((p) => findTopColon(p) >= 0)) {
        for (const part of parts) {
          const colon = findTopColon(part);
          const k = parseScalar(part.slice(0, colon));
          if (k) nodeSet.add(k.display);
        }
      } else if (!pairs.length && parts.length && parts.every((p) => extractFlatValues(p))) {
        parts.forEach((_, i) => nodeSet.add(String(i)));
      }
    }
  }
  let nodes = [...nodeSet];
  if (!nodes.length) {
    const n = extractGraphN(code);
    if (n > 0) {
      nodes = Array.from({ length: Math.min(24, n) }, (_, i) => String(i));
    }
  }
  if (!nodes.length && !edges.length && code.trim()) {
    // still allow an empty graph panel
    nodes = [];
  }
  let name = adjAssign ? adjAssign[1] : '';
  if (!name) {
    const decl =
      /(?:vector\s*<\s*vector\s*<[^>]+>\s*>|List\s*<\s*List\s*<[^>]+>\s*>|ArrayList\s*<\s*ArrayList\s*<[^>]+>\s*>)\s+([A-Za-z_]\w*)/.exec(code) ||
      /\b([A-Za-z_]\w*)\s*=\s*\{\s*\}\s*(?:;|\n)/.exec(code);
    if (decl && /^(?:adj|adjacency|graph|g|nodes|edges)$/i.test(decl[1])) name = decl[1];
  }
  if (!name) name = /\badj\b/i.test(code) ? 'adj' : 'graph';
  return {
    nodes,
    edges,
    undirected,
    name,
    pairList,
  };
}

function graphBlock(nodes, edges, undirected, name, note = '') {
  const p = createPainter();
  const theme = themeForTitle('Graph');
  const title = `Graph · ${name}`;
  const dirLabel = undirected ? 'undirected' : 'directed';
  const subtitle = `${nodes.length} vertices · ${edges.length} edges · ${dirLabel}${note ? ' · ' + note : ''}`;
  const top = drawHeader(p, title, subtitle);
  if (!nodes.length) {
    p.rect(0, top, 230, 54, { color: theme.border, width: 1.2, fill: wash(theme), radius: 14 });
    p.rect(8, top + 8, 214, 38, { color: theme.border, width: 1, dash: [5, 4], fill: softWhite(theme), radius: 9 });
    centerText(p, '(no vertices or edges found)', 8, top + 8, 214, 38, { size: 13, color: COLORS.muted, mono: false, weight: 550 });
    return finishBlock(p, 340, top + 66, title, subtitle);
  }
  const R = 27;
  const n = nodes.length;
  const radius = n <= 1 ? 0 : n === 2 ? 90 : Math.max(128, n * 32);
  const cx = radius + 54;
  const cy = top + radius + 42;
  let pos;
  if (n === 1) pos = [{ x: 180, y: top + 78 }];
  else if (n === 2) pos = [{ x: cx - radius, y: cy }, { x: cx + radius, y: cy }];
  else {
    pos = nodes.map((_, i) => {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / n;
      return { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) };
    });
  }
  const index = new Map(nodes.map((v, i) => [v, i]));
  for (const [a, b] of edges) {
    const ia = index.get(a);
    const ib = index.get(b);
    if (ia === undefined || ib === undefined || ia === ib) continue;
    const A = pos[ia];
    const B = pos[ib];
    const seg = trimLine(A.x, A.y, B.x, B.y, R + 3, R + (undirected ? 3 : 2));
    p.line(seg.x1, seg.y1, seg.x2, seg.y2, { color: theme.main, width: 1.8, arrow: !undirected, head: 'triangle', headSize: 8, opacity: 0.55 });
  }
  nodes.forEach((v, i) => {
    const pt = pos[i];
    p.ellipse(pt.x, pt.y, R, R, { color: theme.main, width: 1.6, fill: softWhite(theme), shadow: true, shadowBlur: 9, shadowOffsetY: 3 });
    centerText(p, clip(v, 5), pt.x - R, pt.y - R, R * 2, R * 2, { size: 13, color: COLORS.ink, mono: true, weight: 700 });
  });
  const width = Math.max(320, cx * 2 - 18);
  const height = top + radius * 2 + 104;
  return finishBlock(p, width, height, title, subtitle);
}

/* ---------- trie ---------- */

function extractTrieWords(code, blocks) {
  const words = [];
  const seen = new Set();
  const add = (w) => {
    const t = String(w || '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    words.push(t);
  };
  const callRe = /\.?insert\s*\(\s*(?:"([^"\n]+)"|'([^'\n]+)')\s*\)/g;
  let m;
  while ((m = callRe.exec(code))) add(m[1] ?? m[2]);
  if (!words.length) {
    for (const l of findFlatLists(code, blocks)) {
      const name = assignmentNameBefore(code, l.start);
      if (name && /word|dict/i.test(name) && l.tokens.every((t) => t.quoted)) {
        for (const v of l.values) add(v);
      }
    }
  }
  return words.slice(0, 4);
}

function buildTrie(words) {
  const root = { ch: '•', children: new Map(), end: false };
  const all = [];
  const addNode = (ch) => {
    const n = { ch, children: new Map(), end: false };
    all.push(n);
    return n;
  };
  all.push(root);
  let capped = false;
  for (const word of words) {
    let cur = root;
    for (const rawCh of word) {
      if (all.length >= 31) {
        capped = true;
        break;
      }
      const ch = rawCh;
      let next = cur.children.get(ch);
      if (!next) {
        next = addNode(ch);
        cur.children.set(ch, next);
      }
      cur = next;
    }
    cur.end = true;
    if (capped) break;
  }
  return { root, nodes: all, capped };
}

function trieBlock(words) {
  const p = createPainter();
  const theme = themeForTitle('Trie');
  const title = 'Trie · root';
  const subtitle = words.length
    ? `${words.length} inserted word${words.length === 1 ? '' : 's'} · * marks end of word`
    : 'no literal insert("word") calls found';
  const top = drawHeader(p, title, subtitle);
  const { root, nodes, capped } = buildTrie(words);
  const R = 21;
  let slot = 0;
  let maxDepth = 0;
  const layout = (n, depth) => {
    if (depth > maxDepth) maxDepth = depth;
    if (!n.children.size) {
      n._x = slot * 62;
      slot++;
    } else {
      const kids = [...n.children.values()];
      kids.forEach((c) => layout(c, depth + 1));
      n._x = (kids[0]._x + kids[kids.length - 1]._x) / 2;
    }
    n._y = depth * 74;
    n._depth = depth;
  };
  layout(root, 0);
  const baseY = top + R + 4;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const n of nodes) {
    if (n._x < minX) minX = n._x;
    if (n._x > maxX) maxX = n._x;
    n._px = n._x + R + 8;
    n._py = baseY + n._y;
  }
  const shift = R + 8 - minX;
  for (const n of nodes) n._px = n._x + shift;
  // edges
  for (const n of nodes) {
    for (const c of n.children.values()) {
      const seg = trimLine(n._px, n._py, c._px, c._py, R + 2, R + 2);
      p.line(seg.x1, seg.y1, seg.x2, seg.y2, { color: theme.main, width: 1.7, opacity: 0.42 });
    }
  }
  // nodes
  for (const n of nodes) {
    p.ellipse(n._px, n._py, R, R, {
      color: n.end ? theme.main : theme.border,
      width: 1.5,
      fill: n.end ? [theme.main, theme.strong] : softWhite(theme),
      shadow: true,
      shadowBlur: 7,
      shadowOffsetY: 2,
    });
    centerText(p, n.ch + (n.end ? '*' : ''), n._px - R, n._py - R, R * 2, R * 2, {
      size: 12.5,
      color: n.end ? '#ffffff' : COLORS.ink,
      mono: true,
      weight: 700,
    });
  }
  let height = baseY + maxDepth * 74 + R + 26;
  if (capped) {
    p.text('more nodes omitted', 0, height - 8, { size: 11, color: COLORS.muted, mono: false });
    height += 18;
  }
  const width = Math.max(280, maxX - minX + R * 2 + 32);
  return finishBlock(p, width, height, title, subtitle);
}

/* ---------- hashing ---------- */

function hashingTargets(code, lang, blocks) {
  const out = [];
  const add = (name, kind, keyword, type) => {
    if (!name) return;
    const existing = out.find((x) => x.name === name);
    if (existing) {
      if (!existing.type && type) existing.type = type;
      return;
    }
    if (/^(?:adj|adjacency|graph|g|dp|nums|arr|values|words|result|answer|order|out|stack|queue|q)$/.test(name)) return;
    out.push({ name, kind, keyword: keyword || '', type: type || '' });
  };
  // C++ declarations (unordered_map<int, int> seen)
  let m;
  const cppRe = /\b(unordered_map|unordered_set|map|multimap|set|multiset)\s*<\s*([^;>{}]+?)\s*>\s+([A-Za-z_]\w*)/g;
  while ((m = cppRe.exec(code))) add(m[3], /set/.test(m[1]) ? 'set' : 'map', m[1], m[2].trim());
  // Java declarations
  const javaRe = /\b(HashMap|LinkedHashMap|TreeMap|Map|HashSet|LinkedHashSet|TreeSet|Set)\s*(?:<\s*([^;>{}]+?)\s*>)?\s+([A-Za-z_]\w*)\s*=/g;
  while ((m = javaRe.exec(code))) add(m[3], /Set/.test(m[1]) ? 'set' : 'map', m[1], (m[2] || '').trim());
  // Python assignments: set(), dict(), defaultdict(), {}, {k: v}
  const pyRe = /(?:^|[\n;])\s*([A-Za-z_]\w*)\s*=\s*(set\s*\(|dict\s*\(|defaultdict\s*\([^)\n]*\)|\{\s*\}|\[\s*\])/g;
  while ((m = pyRe.exec(code))) {
    const name = m[1];
    const init = m[2];
    if (out.some((x) => x.name === name)) continue;
    if (init.startsWith('[')) continue;
    let kind = 'map';
    if (init.startsWith('set')) kind = 'set';
    else if (init.startsWith('dict') || init.startsWith('defaultdict')) kind = 'map';
    else {
      const addRe = new RegExp('\\b' + escapeRe(name) + '\\s*\\.(?:add|discard|remove)\\s*\\(');
      const mapRe = new RegExp('\\b' + escapeRe(name) + '\\s*(?:\\[|\\s*\\.(?:put|get|containsKey|items|keys|values)\\b)');
      if (addRe.test(code) && !mapRe.test(code)) kind = 'set';
      else kind = 'map';
    }
    add(name, kind, init.startsWith('set') ? 'set()' : 'dict', '');
  }
  // Python/C++/Java literal assignments: seen = {'a': 1}, seen = {1, 2}, etc.
  for (const b of blocks) {
    if (b.open !== '{') continue;
    const name = assignmentNameBefore(code, b.start);
    if (!name || out.some((x) => x.name === name)) continue;
    const parts = splitTop(code.slice(b.innerStart, b.innerEnd));
    if (!parts.length) continue;
    if (parts.every((part) => findTopColon(part) >= 0)) {
      add(name, 'map', 'dict', '');
    } else if (lang === 'python' && parts.every((part) => parseScalar(part))) {
      const usesAdd = new RegExp('\\b' + escapeRe(name) + '\\s*\\.add\\s*\\(').test(code);
      if (usesAdd || /^(?:set|seen|visited|used|uniq|unique|found|present|letters|chars|digits|s)$/i.test(name)) {
        add(name, 'set', 'set', '');
      }
    } else if (lang !== 'python' && parts.every((part) => parsePairToken(part))) {
      add(name, 'map', 'map', '');
    }
  }
  return out.slice(0, 3);
}

function mapEntries(code, name, blocks) {
  const entries = new Map();
  const setEntry = (k, v) => {
    if (k === null || v === null) return;
    entries.set(k, v);
  };
  const assignRe = new RegExp('\\b' + escapeRe(name) + '\\s*=\\s*');
  const m = assignRe.exec(code);
  if (m) {
    const start = m.index + m[0].length;
    const rest = code.slice(start);
    const braceRel = rest.indexOf('{');
    if (braceRel >= 0 && braceRel < 120) {
      const blk = findBlockAt(blocks, start + braceRel);
      if (blk) {
        for (const part of splitTop(code.slice(blk.innerStart, blk.innerEnd))) {
          const colon = findTopColon(part);
          if (colon >= 0) {
            const k = parseScalar(part.slice(0, colon));
            const v = parseScalar(part.slice(colon + 1));
            if (k && v) setEntry(k.display, v.display);
          } else {
            const pair = parsePairToken(part);
            if (pair) setEntry(pair[0], pair[1]);
          }
        }
      }
    }
    // Java Map.of(k, v, ...)
    const ofIdx = rest.indexOf('Map.of');
    if (ofIdx >= 0 && ofIdx < 160) {
      const open = rest.indexOf('(', ofIdx);
      if (open >= 0) {
        let depth = 0;
        let close = -1;
        for (let i = open; i < rest.length; i++) {
          if (rest[i] === '(') depth++;
          else if (rest[i] === ')') {
            depth--;
            if (depth === 0) {
              close = i;
              break;
            }
          }
        }
        if (close > open) {
          const args = splitTop(rest.slice(open + 1, close));
          if (args.length >= 2 && args.length % 2 === 0) {
            for (let i = 0; i < args.length; i += 2) {
              const k = parseScalar(args[i]);
              const v = parseScalar(args[i + 1]);
              if (k && v) setEntry(k.display, v.display);
            }
          }
        }
      }
    }
  }
  // .put(k, v) / [k] = v
  const putRe = new RegExp('\\b' + escapeRe(name) + '\\s*\\.put\\s*\\(\\s*([^,\\n]+?)\\s*,\\s*([^)\\n]+?)\\s*\\)', 'g');
  let pm;
  while ((pm = putRe.exec(code))) {
    const k = parseScalar(pm[1]);
    const v = parseScalar(pm[2]);
    if (k && v) setEntry(k.display, v.display);
  }
  const bracketRe = new RegExp('\\b' + escapeRe(name) + '\\s*\\[\\s*([^\\]\\n]+?)\\s*\\]\\s*=\\s*([^;\\n]+)', 'g');
  let bm;
  while ((bm = bracketRe.exec(code))) {
    const k = parseScalar(bm[1]);
    const v = parseScalar(bm[2]);
    if (k && v) setEntry(k.display, v.display);
  }
  return [...entries.entries()];
}

function unwrapCollectionExpr(expr) {
  let t = String(expr || '').trim();
  for (let n = 0; n < 5; n++) {
    const m = /^(?:new\s+[\w.]+(?:\s*<[^>]*>)?\s*\(([\s\S]*)\)|(?:Arrays\.asList|List\.of|Set\.of|Set\.copyOf|HashSet|TreeSet|LinkedHashSet)\s*\(([\s\S]*)\))$/.exec(t);
    if (!m) break;
    t = String(m[1] ?? m[2] ?? '').trim();
  }
  return t;
}

function setValues(code, name, blocks) {
  const out = [];
  const seen = new Set();
  const add = (v) => {
    if (v === null || v === undefined) return;
    const t = String(v);
    if (seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  const assignRe = new RegExp('\\b' + escapeRe(name) + '\\s*=\\s*');
  const m = assignRe.exec(code);
  if (m) {
    const start = m.index + m[0].length;
    const rest = code.slice(start);
    const setCall = /^set\s*\(/.exec(rest);
    const braceRel = rest.search(/[\[{]/);
    if (braceRel >= 0 && braceRel < 140) {
      const blk = findBlockAt(blocks, start + braceRel);
      if (blk) {
        const rel = splitTop(code.slice(blk.innerStart, blk.innerEnd));
        const vals = rel.map(parseScalar);
        if (!vals.some((v) => !v)) {
          for (const v of vals) add(v.display);
        }
      }
    }
    if (!out.length && setCall) {
      const arrRel = rest.indexOf('[');
      if (arrRel >= 0 && arrRel < 120) {
        const blk = findBlockAt(blocks, start + arrRel);
        if (blk) {
          const vals = splitTop(code.slice(blk.innerStart, blk.innerEnd)).map(parseScalar);
          if (!vals.some((v) => !v)) for (const v of vals) add(v.display);
        }
      }
    }
    if (!out.length) {
      const wrapped = unwrapCollectionExpr(rest);
      if (wrapped !== rest.trim()) {
        const vals = splitTop(wrapped).map(parseScalar);
        if (vals.length && !vals.some((v) => !v)) for (const v of vals) add(v.display);
      }
    }
  }
  const addRe = new RegExp('\\b' + escapeRe(name) + '\\s*\\.(?:add|insert)\\s*\\(\\s*([^)\\n]+?)\\s*\\)', 'g');
  let am;
  while ((am = addRe.exec(code))) {
    const v = parseScalar(am[1]);
    if (v) add(v.display);
  }
  return out;
}

/* ---------- stacks / queues / heaps / linked list / dp ---------- */

function detectStackQueue(code, blocks) {
  const stacks = [];
  const queues = [];
  const add = (list, name) => {
    if (name && !list.includes(name)) list.push(name);
  };
  let m;
  // C++
  const cppStack = /\bstack\s*<\s*[^;>]+\s*>\s+([A-Za-z_]\w*)/g;
  while ((m = cppStack.exec(code))) add(stacks, m[1]);
  const cppQueue = /\bqueue\s*<\s*[^;>]+\s*>\s+([A-Za-z_]\w*)/g;
  while ((m = cppQueue.exec(code))) add(queues, m[1]);
  // Java
  const javaStack = /\b(?:Deque|Stack)\s*<\s*[^;>]+\s*>\s+([A-Za-z_]\w*)\s*=/g;
  while ((m = javaStack.exec(code))) {
    const name = m[1];
    if (/stack|st|dq|deque/i.test(name) || new RegExp('\\b' + escapeRe(name) + '\\s*\\.(?:push|pop|peek)\\s*\\(').test(code)) add(stacks, name);
    else add(queues, name);
  }
  const javaQueue = /\bQueue\s*<\s*[^;>]+\s*>\s+([A-Za-z_]\w*)\s*=/g;
  while ((m = javaQueue.exec(code))) add(queues, m[1]);
  // Python
  const pyStack = /\b([A-Za-z_]\w*)\s*=\s*\[\s*\]/g;
  while ((m = pyStack.exec(code))) {
    const name = m[1];
    if (/stack|st/i.test(name) && new RegExp('\\b' + escapeRe(name) + '\\s*\\.(?:append|pop)\\s*\\(').test(code)) add(stacks, name);
  }
  const pyQueue = /\b([A-Za-z_]\w*)\s*=\s*deque\s*\(/g;
  while ((m = pyQueue.exec(code))) add(queues, m[1]);
  // Generic variable-name hints for explicitly-used stacks.
  const hintStack = /\b([A-Za-z_]\w*)\s*\.\s*(?:push|append)\s*\(/g;
  while ((m = hintStack.exec(code))) {
    const name = m[1];
    if (/^(?:stack|st)$/i.test(name) && !stacks.includes(name) && !queues.includes(name)) {
      add(stacks, name);
    }
  }
  if (!stacks.length && !queues.length) return null;
  const sample = firstSampleArray(code, blocks);
  return {
    stacks,
    queues,
    values: sample ? sample.values : [],
    sampleName: sample ? sample.name : '',
  };
}

function buildDpBlocks(code, blocks) {
  if (!/\bdp\b/.test(code)) return null;
  const is2D =
    /\bdp\s*\[[^\]]+\]\s*\[[^\]]+\]/.test(code) ||
    /\b(?:vector\s*<\s*vector\s*<[^>]+>\s*>|int\s*\[\s*\]\s*\[\s*\])\s+dp\b/.test(code) ||
    /\bdp\s*=\s*\[\s*\[/.test(code);
  const consts = new Map();
  const cre = /\b(?:int|long|size_t|const\s+int)?\s*([A-Za-z_]\w*)\s*=\s*(\d+)\s*[;,\n]/g;
  let cm;
  while ((cm = cre.exec(code))) if (!consts.has(cm[1])) consts.set(cm[1], Number(cm[2]));
  const goal = /\bsolve\s*\(\s*(\d+)\s*\)/.exec(code);
  const fallbackN = goal ? Number(goal[1]) : 10;

  if (is2D) {
    const rowsName = /\b(\w+)\s*\+\s*1/.exec(code);
    let rows = 5;
    let cols = 4;
    if (rowsName) rows = Math.min(8, (consts.get(rowsName[1]) || fallbackN) + 1);
    const two = /\b(\w+)\s*\+\s*1[\s\S]{0,120}\b(\w+)\s*\+\s*1/.exec(code);
    if (two) cols = Math.min(8, (consts.get(two[2]) || consts.get(two[1]) || 5) + 1);
    return [dpTableBlock(rows, cols)];
  }

  // Determine 1-D length. Avoid treating base assignments like dp[1] = 1 as a size.
  let size = 0;
  const lit = /new\s+\w+\s*\[\s*(\d+)\s*\]/.exec(code);
  if (lit) size = Number(lit[1]);
  if (!size) {
    const expr = /(?:new\s+\w+\s*\[\s*([^\]]+?)\s*\]|\[\s*0\s*\]\s*\*\s*\(?([^)\n]+)\)?|dp\s*\(\s*([^,\n)]+))/.exec(code);
    if (expr) {
      const e = expr[1] || expr[2] || expr[3] || '';
      const pm = /([A-Za-z_]\w*)\s*\+\s*1/.exec(e);
      if (pm) size = (consts.get(pm[1]) ?? fallbackN) + 1;
      else if (/^\d+$/.test(e.trim())) size = Number(e.trim());
    }
  }
  if (!size || !Number.isFinite(size)) size = Math.min(16, fallbackN + 1);
  size = Math.max(2, Math.min(16, Math.floor(size)));

  const zeroInit =
    /dp\s*\(\s*[^,\n)]+\s*,\s*0\s*\)/.test(code) ||
    /new\s+\w+\s*\[[^\]\n]+\]\s*;/.test(code) ||
    /dp\s*=\s*\[\s*0\s*\]\s*\*/.test(code);
  const base = new Map();
  if (zeroInit) for (let i = 0; i < size; i++) base.set(i, '0');
  const basRe = /\bdp\s*\[\s*(\d+)\s*\]\s*=\s*(-?\d+(?:\.\d+)?)\s*[;,]?/g;
  let bm;
  while ((bm = basRe.exec(code))) base.set(Number(bm[1]), bm[2]);
  const fib =
    /dp\s*\[\s*i\s*\]\s*=\s*dp\s*\[\s*i\s*-\s*1\s*\]\s*\+\s*dp\s*\[\s*i\s*-\s*2\s*\]/.test(code) ||
    /dp\s*\[\s*i\s*\]\s*=\s*dp\s*\[\s*i\s*-\s*2\s*\]\s*\+\s*dp\s*\[\s*i\s*-\s*1\s*\]/.test(code);
  const values = [];
  let computed = false;
  if (fib && base.has(0) && base.has(1)) {
    computed = true;
    values[0] = Number(base.get(0));
    values[1] = Number(base.get(1));
    for (let i = 2; i < size; i++) values[i] = values[i - 1] + values[i - 2];
  }
  const display = [];
  for (let i = 0; i < size; i++) {
    if (computed) display.push(String(Number.isFinite(values[i]) ? values[i] : '?'));
    else display.push(base.has(i) ? String(base.get(i)) : '?');
  }
  return [dpArrayBlock(display, computed)];
}

function dpTableBlock(rows, cols) {
  const p = createPainter();
  const theme = themeForTitle('DP Table');
  const title = 'DP Table · dp';
  const subtitle = `${rows} × ${cols} cells · static grid`;
  const top = drawHeader(p, title, subtitle);
  const cw = 42;
  const ch = 34;
  const gridX = 30;
  const gridY = top + 18;
  p.rect(gridX - 8, gridY - 8, cols * (cw + 6) + 10, rows * ch + 16, { color: theme.border, width: 1, fill: wash(theme), radius: 14 });
  for (let r = 0; r < rows; r++) {
    centerText(p, String(r), 0, gridY + r * ch, 24, ch, { size: 10.5, color: COLORS.muted, mono: false, weight: 500 });
    for (let c = 0; c < cols; c++) {
      p.rect(gridX + c * (cw + 6), gridY + r * ch, cw, ch, { color: theme.border, width: 1, fill: (r + c) % 2 ? '#ffffff' : softWhite(theme), radius: 8 });
      centerText(p, '?', gridX + c * (cw + 6), gridY + r * ch, cw, ch, { size: 13, color: COLORS.muted, mono: true, weight: 550 });
    }
  }
  for (let c = 0; c < cols; c++) {
    centerText(p, String(c), gridX + c * (cw + 6), top, cw, 16, { size: 10.5, color: COLORS.muted, mono: false, weight: 500 });
  }
  const block = finishBlock(p, gridX + cols * (cw + 6) + 12, gridY + rows * ch + 16, title, subtitle);
  block.spec = { kind: 'dp-table', rows, cols };
  return block;
}

function dpArrayBlock(display, computed = false) {
  const size = Math.max(1, display.length);
  const p = createPainter();
  const theme = themeForTitle('DP Array');
  const title = 'DP Array · dp';
  const subtitle = computed ? `0..${size - 1} · filled by the visible recurrence` : `0..${size - 1} · base values, ? filled at runtime`;
  const top = drawHeader(p, title, subtitle);
  const cw = 46;
  const ch = 42;
  p.rect(-8, top - 8, size * (cw + 6) + 10, ch + 32, { color: theme.border, width: 1, fill: wash(theme), radius: 14 });
  for (let i = 0; i < size; i++) {
    const x = i * (cw + 6);
    p.rect(x, top, cw, ch, { color: theme.border, width: 1.1, fill: i % 2 ? '#ffffff' : softWhite(theme), radius: 9 });
    centerText(p, clip(display[i], 5), x, top, cw, ch, { size: 13, color: COLORS.ink, mono: true, weight: 650 });
    centerText(p, String(i), x, top + ch + 4, cw, 16, { size: 10.5, color: COLORS.muted, mono: false, weight: 500 });
  }
  const width = Math.max(300, size * (cw + 6) + 10);
  const block = finishBlock(p, width, top + ch + 38, title, subtitle);
  block.spec = { kind: 'dp-array', display: display.slice(), computed };
  return block;
}

function detectHeap(code, blocks) {
  const heaps = [];
  const add = (name, mode, note = '') => {
    if (name && !heaps.some((h) => h.name === name)) heaps.push({ name, mode, note });
  };
  let m;
  const cppRe = /\bpriority_queue\s*<(.+?)>\s+([A-Za-z_]\w*)/g;
  while ((m = cppRe.exec(code))) {
    const tpl = m[1];
    const mode = /greater\s*</.test(tpl) ? 'min' : 'max';
    add(m[2], mode, /\bgreater\s*</.test(tpl) ? 'min-heap' : 'max-heap');
  }
  const javaRe = /\bPriorityQueue\s*<[^;>]+>\s+([A-Za-z_]\w*)\s*=\s*new\s+PriorityQueue\s*(?:<[^;>]*>)?\s*\(([^)\n]*)\)/g;
  while ((m = javaRe.exec(code))) {
    const mode = /reverseOrder/i.test(m[2]) ? 'max' : 'min';
    add(m[1], mode, /reverseOrder/i.test(m[2]) ? 'max-heap' : 'min-heap');
  }
  const pyRe = /\b(?:heapq\.)?heappush\s*\(\s*([A-Za-z_]\w*)\s*,\s*([^)\n]+?)\s*\)/g;
  while ((m = pyRe.exec(code))) {
    const name = m[1];
    const expr = m[2].trim();
    const mode = /^-\s*[A-Za-z_(]/.test(expr) || /max/i.test(name) ? 'max' : 'min';
    add(name, mode, mode === 'max' ? 'heapq · values negated' : 'heapq · min-heap');
  }
  return heaps;
}

function extractHeapValues(code, blocks) {
  const sample = firstSampleArray(code, blocks);
  if (sample && sample.values.length) return sample.values;
  const pushVals = [];
  const re = /(?:\.(?:push|offer)|heappush\s*\([^,]+)\s*\(\s*([^)\n]+?)\s*\)/g;
  let m;
  while ((m = re.exec(code))) {
    const s = parseScalar(m[1]);
    if (s) pushVals.push(s.display);
  }
  return pushVals;
}

function heapify(values, mode) {
  const arr = [];
  const compare = (a, b) => {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return mode === 'max' ? na > nb : na < nb;
    return mode === 'max' ? String(a) > String(b) : String(a) < String(b);
  };
  for (const v of values) {
    arr.push(v);
    let i = arr.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (compare(arr[i], arr[p])) {
        [arr[i], arr[p]] = [arr[p], arr[i]];
        i = p;
      } else break;
    }
  }
  return arr;
}

function extractLinkedListValues(code, blocks) {
  const lists = findFlatLists(code, blocks);
  const callRe = /\b(?:build_?list|buildList|makeList|createList|fromArray)\s*\(/g;
  let call;
  while ((call = callRe.exec(code))) {
    const l = lists.find((x) => x.start > call.index && x.start - call.index < 260);
    if (l && l.values.length) return l.values.slice(0, 8);
  }
  const vals = [];
  const re = /\b(?:new\s+)?(?:ListNode|Node)\s*\(\s*([^)\n]+?)\s*\)/g;
  let m;
  while ((m = re.exec(code))) {
    const s = parseScalar(m[1]);
    // Skip placeholder constructors such as new ListNode() or new ListNode(0) in a dummy head.
    if (s && !vals.includes(s.display)) vals.push(s.display);
    if (vals.length >= 8) break;
  }
  // A dummy head (`new ListNode(0)`) is not part of buildList's literal payload
  // once no call/array sample was found; show only real constructor values.
  return vals;
}

/* ---------- orchestrator ---------- */

function recalcSubtitle(spec, count) {
  const s = String(spec.subtitle || '');
  if (spec.kind === 'array') {
    return s.replace(/\b\d+ elements\b/, `${count} elements`).replace(/\blength \d+\b/, `length ${count}`);
  }
  if (spec.kind === 'table') {
    if (spec.tableKind === 'set') return s.replace(/\b\d+ values?\b/, `${count} value${count === 1 ? '' : 's'}`);
    return s.replace(/\b\d+ entr(?:y|ies)\b/, `${count} entr${count === 1 ? 'y' : 'ies'}`);
  }
  return s;
}

// Given a panel spec, return the next spec after appending one row/element.
export function nextPanelSpec(spec) {
  if (!spec || typeof spec !== 'object') return null;
  if (spec.kind === 'array') {
    return { ...spec, values: [...(spec.values || []), spec.stringMode ? '_' : '?'] };
  }
  if (spec.kind === 'table') {
    const n = (spec.entries || []).length + 1;
    const row = spec.tableKind === 'map' ? ['key' + n, '?'] : ['?'];
    return { ...spec, entries: [...(spec.entries || []), row] };
  }
  if (spec.kind === 'linked' || spec.kind === 'stack' || spec.kind === 'queue') {
    return { ...spec, values: [...(spec.values || []), '?'] };
  }
  if (spec.kind === 'dp-array') {
    return { ...spec, display: [...(spec.display || []), '?'], computed: false };
  }
  if (spec.kind === 'dp-table') {
    return { ...spec, rows: Math.min(20, (Number(spec.rows) || 1) + 1) };
  }
  return null;
}

// Rebuild a diagram panel from its stored spec (used by the "+" add-row action).
export function buildPanel(spec) {
  if (!spec || typeof spec !== 'object') return null;
  let block = null;
  if (spec.kind === 'array') {
    const values = Array.isArray(spec.values) ? spec.values : [];
    block = arrayBlock(spec.title || 'Array', values, {
      subtitle: recalcSubtitle(spec, values.length),
      stringMode: !!spec.stringMode,
    });
  } else if (spec.kind === 'table') {
    const entries = Array.isArray(spec.entries) ? spec.entries : [];
    const columns = Array.isArray(spec.columns) ? spec.columns : ['KEY', 'VALUE'];
    block = tableBlock(spec.title || 'Table', recalcSubtitle(spec, entries.length), spec.tableKind || 'map', entries, columns);
  } else if (spec.kind === 'linked') {
    block = linkedListBlock(Array.isArray(spec.values) ? spec.values : [], spec.subtitle || '');
  } else if (spec.kind === 'stack') {
    block = stackBlock(spec.name || 'stack', Array.isArray(spec.values) ? spec.values : []);
  } else if (spec.kind === 'queue') {
    block = queueBlock(spec.name || 'queue', Array.isArray(spec.values) ? spec.values : []);
  } else if (spec.kind === 'dp-table') {
    block = dpTableBlock(Math.max(1, Math.min(20, Number(spec.rows) || 1)), Math.max(1, Math.min(12, Number(spec.cols) || 1)));
  } else if (spec.kind === 'dp-array') {
    block = dpArrayBlock(Array.isArray(spec.display) ? spec.display : ['?'], !!spec.computed);
  }
  if (!block) return null;
  block.spec = spec;
  return block;
}

function newGroupId() {
  return 'dg-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e8).toString(36);
}

export function analyzeCodeDiagram({ code, lang = 'python' } = {}) {
  const raw = typeof code === 'string' ? code : '';
  if (!raw.trim()) return null;
  if (raw.length > 200000) return null;
  const src = stripComments(raw, lang);
  const blocks = scanBlocks(src);
  const blockList = [];
  const summaryParts = [];

  const pushBlock = (b, name, spec) => {
    if (spec) b.spec = spec;
    blockList.push(b);
    if (name) summaryParts.push(name);
  };

  // 1) Trie
  if (/\b(?:TrieNode|Trie)\b/.test(src) || (/\binsert\s*\(/.test(src) && /\b(?:children|next)\b/.test(src) && /\bend\b/.test(src))) {
    const words = extractTrieWords(src, blocks);
    const b = trieBlock(words);
    pushBlock(b, words.length ? `Trie (${words.length} word${words.length === 1 ? '' : 's'})` : 'Trie', { kind: 'static' });
  } else if (/\b(?:priority_queue|PriorityQueue|heapq|heappush)\b/.test(src)) {
    // 2) Heaps
    const heaps = detectHeap(src, blocks);
    const vals = extractHeapValues(src, blocks);
    if (heaps.length) {
      for (const h of heaps.slice(0, 2)) {
        let input = vals.slice(0, 15);
        if (h.mode === 'max' && lang === 'python' && /negat/i.test(h.note)) {
          input = input.map((v) => (Number.isFinite(Number(v)) ? String(-Number(v)) : '-' + v));
        }
        const arr = heapify(input, h.mode);
        const nodes = buildCompleteTree(arr);
        const title = `${h.mode === 'max' ? 'Max' : 'Min'} Heap · ${h.name}`;
        const subtitle = `${h.note || (h.mode === 'max' ? 'max-heap' : 'min-heap')} · after sample inserts`;
        const b = treeBlock(title, subtitle, nodes, { radius: 24, xGap: 72, yGap: 76, color: COLORS.green, edgeColor: COLORS.blue });
        pushBlock(b, title, { kind: 'static' });
      }
    } else {
      const b = treeBlock('Heap', 'heap structure · sample shape', buildCompleteTree(vals), { color: COLORS.green });
      pushBlock(b, 'Heap', { kind: 'static' });
    }
  } else if (/\b(?:adj|adjacency|graph|addEdge)\b/i.test(src) && (/\b(?:vector\s*<\s*vector|List\s*<\s*List|edges|graph|adj|addEdge)\b/.test(src) || /\b(?:push_back|addEdge)\b/.test(src))) {
    // 3) Graph
    const g = buildGraphData(src, blocks);
    const titleName = g.name || 'graph';
    const stripped = assignEdgesTitle(g);
    const b = graphBlock(g.nodes, g.edges, g.undirected, titleName, g.edges.length ? '' : 'no edges found');
    pushBlock(b, stripped, { kind: 'static' });
  } else if (/\bListNode\b/.test(src) || (/\b(?:head|node)\b/i.test(src) && /\bnext\b/.test(src) && /\b(?:Node|node)\b/.test(src) && !/\.next\s*=.*left|\.left\s*=/.test(src))) {
    // 4) Linked list
    const values = extractLinkedListValues(src, blocks);
    const subtitle = values.length ? `${values.length} nodes · next pointers · static preview` : 'empty list · next pointers';
    const b = linkedListBlock(values, subtitle);
    pushBlock(b, 'Linked List', { kind: 'linked', values: values.slice(), subtitle });
  } else if (/\b(?:TreeNode|BinarySearchTree|BST|build_?tree|buildTree)\b/.test(src) || (/\bleft\b/.test(src) && /\bright\b/.test(src) && /\b(?:root|node|TreeNode)\b/i.test(src))) {
    // 5) Tree
    const extracted = extractTreeValues(src, blocks);
    const nodes = buildLevelTree(extracted.values);
    const subtitle = `${nodes.length} node${nodes.length === 1 ? '' : 's'} · level-order${extracted.note ? ' · ' + extracted.note : ' · static preview'}`;
    const b = treeBlock('Binary Tree · root', subtitle, nodes);
    pushBlock(b, 'Binary Tree', { kind: 'static' });
  } else if (detectStackQueue(src, blocks) && !/\b(?:vector\s*<\s*vector|List\s*<\s*List)\b/.test(src)) {
    // 6) Stack & Queue
    const sq = detectStackQueue(src, blocks);
    for (const name of sq.stacks.slice(0, 2)) {
      pushBlock(stackBlock(name, sq.values), `Stack ${name}`, { kind: 'stack', name, values: sq.values.slice() });
    }
    for (const name of sq.queues.slice(0, 2)) {
      pushBlock(queueBlock(name, sq.values), `Queue ${name}`, { kind: 'queue', name, values: sq.values.slice() });
    }
    if (!blockList.length) {
      pushBlock(queueBlock('q', sq.values), 'Queue q', { kind: 'queue', name: 'q', values: sq.values.slice() });
    }
  } else if (hashingTargets(src, lang, blocks).length) {
    // 7) Hash map / set
    const targets = hashingTargets(src, lang, blocks);
    let anyEmpty = false;
    for (const t of targets.slice(0, 3)) {
      const titleBase = t.kind === 'set' ? 'HashSet' : 'HashMap';
      const title = `${titleBase} · ${t.name}`;
      let entries;
      if (t.kind === 'set') {
        entries = setValues(src, t.name, blocks).map((v) => [v]);
        if (!entries.length) anyEmpty = true;
        const sub = `${t.keyword || 'set'}${t.type ? ' · ' + t.type : ''} · ${entries.length} value${entries.length === 1 ? '' : 's'} · static preview`;
        pushBlock(tableBlock(title, sub, 'set', entries, ['VALUE']), title, { kind: 'table', title, subtitle: sub, tableKind: 'set', entries: entries.slice(), columns: ['VALUE'] });
      } else {
        entries = mapEntries(src, t.name, blocks);
        if (!entries.length) anyEmpty = true;
        const sub = `${t.keyword || 'map'}${t.type ? ' · ' + t.type : ''} · ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} · static preview`;
        pushBlock(tableBlock(title, sub, 'map', entries, ['KEY', 'VALUE']), title, { kind: 'table', title, subtitle: sub, tableKind: 'map', entries: entries.slice(), columns: ['KEY', 'VALUE'] });
      }
    }
    // Show the sample input array alongside an empty map/set (e.g. the Hashing boilerplate).
    if (anyEmpty && blockList.length === targets.length) {
      const arr = firstSampleArray(src, blocks);
      if (arr && arr.values.length) {
        const subtitle = `${arr.values.length} elements · sample input · static preview`;
        const b = arrayBlock(`Array · ${arr.name}`, arr.values, { subtitle });
        pushBlock(b, `Array ${arr.name}`, { kind: 'array', title: `Array · ${arr.name}`, values: arr.values.slice(), subtitle, stringMode: false });
      }
    }
  } else {
    const dpBlocks = buildDpBlocks(src, blocks);
    if (dpBlocks && dpBlocks.length) {
      // 8) DP table
      for (const b of dpBlocks) {
        pushBlock(b, b.items.some((it) => it.type === 'text' && /DP Table/.test(it.text)) ? 'DP Table dp' : 'DP Array dp');
      }
    } else {
      // 9) Arrays / strings fallback
      const arr = firstSampleArray(src, blocks);
      const str = firstStringAssignment(src);
      if (arr && arr.values.length) {
        const subtitle = `${arr.values.length} elements · static preview`;
        const b = arrayBlock(`Array · ${arr.name}`, arr.values, { subtitle });
        pushBlock(b, `Array ${arr.name}`, { kind: 'array', title: `Array · ${arr.name}`, values: arr.values.slice(), subtitle, stringMode: false });
      }
      if (str && blockList.length < 3) {
        const chars = [...str.value].slice(0, 12);
        const subtitle = `"${clip(str.value, 28)}" · length ${[...str.value].length}`;
        const b = arrayBlock(`String · ${str.name}`, chars, { subtitle, stringMode: true });
        pushBlock(b, `String ${str.name}`, { kind: 'array', title: `String · ${str.name}`, values: chars.slice(), subtitle, stringMode: true });
      }
    }
  }

  if (!blockList.length) return null;

  // Stack blocks vertically in one clean board section.
  const maxWidth = Math.max(...blockList.map((b) => b.width));
  const items = [];
  let y = PAD;
  let maxX = 0;
  let maxY = 0;
  for (const blk of blockList) {
    const dx = PAD;
    const dy = y;
    const gid = newGroupId();
    for (const it of blk.items) {
      const copy = { ...it, gid };
      if (it.card) copy.panelSpec = blk.spec || null;
      if (typeof copy.x1 === 'number') {
        copy.x1 = Math.round((copy.x1 + dx) * 10) / 10;
        copy.y1 = Math.round((copy.y1 + dy) * 10) / 10;
        copy.x2 = Math.round((copy.x2 + dx) * 10) / 10;
        copy.y2 = Math.round((copy.y2 + dy) * 10) / 10;
      } else {
        copy.x = Math.round((copy.x + dx) * 10) / 10;
        copy.y = Math.round((copy.y + dy) * 10) / 10;
      }
      items.push(copy);
      const right = (copy.x2 ?? copy.x + textWidth(copy.text || '', copy.size || 14, copy.mono !== false)) + 0;
      if (right > maxX) maxX = right;
      const bottom = (copy.y2 ?? copy.y + (copy.size || 14) * 1.4) + 0;
      if (bottom > maxY) maxY = bottom;
    }
    y += blk.height + GAP;
  }
  // Footer makes the static nature explicit on the board itself.
  const footer = 'Static preview from code — not a live runtime trace';
  const footerY = y - GAP + 18;
  items.push({
    type: 'line',
    x1: PAD,
    y1: Math.round((footerY - 12) * 10) / 10,
    x2: PAD + Math.max(maxWidth - PAD * 2, 240),
    y2: Math.round((footerY - 12) * 10) / 10,
    color: '#cbd5e1',
    width: 1,
    dash: [4, 4],
    fixed: true,
  });
  items.push({
    type: 'text',
    x: PAD,
    y: Math.round(footerY * 10) / 10,
    color: '#94a3b8',
    size: 10.5,
    weight: 600,
    mono: false,
    fixed: true,
    text: footer,
  });
  maxX = Math.max(maxX, PAD + textWidth(footer, 10.5, false, 600));
  maxY = Math.max(maxY, footerY + 22);
  const width = Math.ceil(Math.max(maxWidth, maxX - PAD) + PAD);
  const height = Math.ceil(maxY + PAD * 0.45);

  return {
    summary: summaryParts.join(' · ') || 'Diagram',
    panels: blockList.length,
    width,
    height,
    bounds: { minX: 0, minY: 0, maxX: width, maxY: height },
    items,
  };
}

function assignEdgesTitle(g) {
  const m = /Graph\s*·\s*([A-Za-z_]\w*)/.exec(`Graph · ${g.name}`);
  return m ? `Graph ${m[1]}` : 'Graph';
}

export default analyzeCodeDiagram;
