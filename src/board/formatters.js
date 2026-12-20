import { CODE_FONT_SIZES, CODE_THEMES, CODE_PREF_KEY } from './constants.js';

export function loadCodePrefs() {
  const prefs = { fontSize: 14, theme: 'vs' };
  try {
    const raw = JSON.parse(localStorage.getItem(CODE_PREF_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      const size = Number(raw.fontSize);
      if (CODE_FONT_SIZES.includes(size)) prefs.fontSize = size;
      if (CODE_THEMES.includes(raw.theme)) prefs.theme = raw.theme;
    }
  } catch (e) {
    // Ignore corrupt or unavailable local storage.
  }
  return prefs;
}

export function saveCodePrefs(prefs) {
  try {
    localStorage.setItem(CODE_PREF_KEY, JSON.stringify(prefs));
  } catch (e) {
    // Ignore storage failures (private mode, quota, etc.).
  }
}

export function countCodeBraceDelta(line, state) {
  let delta = 0;
  let i = 0;
  let quote = '';
  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1];
    if (state.inBlock) {
      if (ch === '*' && next === '/') {
        state.inBlock = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = '';
      i++;
      continue;
    }
    if (ch === '/' && next === '/') break;
    if (ch === '/' && next === '*') {
      state.inBlock = true;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '{') delta++;
    else if (ch === '}') delta--;
    i++;
  }
  return delta;
}

export function formatBraceCode(text, lang) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const state = { inBlock: false };
  const out = [];
  let depth = 0;
  for (const raw of lines) {
    const line = raw.replace(/[ \t]+$/, '').trimStart();
    if (!line) {
      out.push('');
      continue;
    }
    let indent = Math.max(0, depth - (!state.inBlock && line[0] === '}' ? 1 : 0));
    if (lang === 'cpp' && /^(public|private|protected)\s*:/.test(line)) {
      indent = Math.max(0, depth - 1);
    }
    out.push('    '.repeat(indent) + line);
    depth = Math.max(0, depth + countCodeBraceDelta(line, state));
  }
  const body = out.join('\n').replace(/\s+$/, '');
  return body ? body + '\n' : '';
}

export function scanPythonTriple(line, open) {
  let triple = open || '';
  let quote = '';
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (triple) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (line.startsWith(triple, i)) {
        triple = '';
        i += 3;
        continue;
      }
      i++;
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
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
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    i++;
  }
  return triple;
}

export function formatPythonCode(text) {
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
    if (!line.trim()) {
      out.push('');
      continue;
    }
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

export function formatCodeText(text, lang) {
  return lang === 'python' ? formatPythonCode(text) : formatBraceCode(text, lang);
}
