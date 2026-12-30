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

/* Format only ever changes leading and trailing whitespace of code. Lines that are part of a
   multi-line string are copied exactly, because their spaces change what the program does. */

const isStringOpen = (state) => !!(state.quote || state.textBlock || state.rawEnd);

/* Scans one C++/Java line, returns the change in brace depth and updates `state`. */
export function countCodeBraceDelta(line, state, lang) {
  let delta = 0;
  let i = 0;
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
    if (state.rawEnd) {
      if (line.startsWith(state.rawEnd, i)) {
        i += state.rawEnd.length;
        state.rawEnd = '';
      } else {
        i++;
      }
      continue;
    }
    if (state.textBlock) {
      if (ch === '\\') {
        i += 2;
      } else if (line.startsWith('"' + '""', i)) {
        state.textBlock = false;
        i += 3;
      } else {
        i++;
      }
      continue;
    }
    if (state.quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === state.quote) state.quote = '';
      i++;
      continue;
    }
    if (ch === '/' && next === '/') break;
    if (ch === '/' && next === '*') {
      state.inBlock = true;
      i += 2;
      continue;
    }
    if (lang === 'java' && line.startsWith('"' + '""', i)) {
      state.textBlock = true;
      i += 3;
      continue;
    }
    if (lang === 'cpp' && ch === '"') {
      const raw = /(?:^|[^A-Za-z0-9_])(?:u8|[uUL])?R$/.test(line.slice(0, i)) && /^"([^\s()\\]{0,16})\(/.exec(line.slice(i));
      if (raw) {
        state.rawEnd = ')' + raw[1] + '"';
        i += raw[0].length;
        continue;
      }
    }
    // 1'000'000 is a C++ digit separator, not the start of a character.
    if (lang === 'cpp' && ch === "'" && /(?:^|[^A-Za-z0-9_])\d[A-Za-z0-9_']*$/.test(line.slice(0, i))) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      state.quote = ch;
      i++;
      continue;
    }
    if (ch === '{') delta++;
    else if (ch === '}') delta--;
    i++;
  }
  // An ordinary string only reaches the next line through a trailing backslash.
  if (state.quote && !line.endsWith('\\')) state.quote = '';
  return delta;
}

export function formatBraceCode(text, lang) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const state = { inBlock: false, quote: '', textBlock: false, rawEnd: '' };
  const out = [];
  let depth = 0;
  for (const raw of lines) {
    if (isStringOpen(state)) {
      out.push(raw);
      depth = Math.max(0, depth + countCodeBraceDelta(raw, state, lang));
      continue;
    }
    const line = raw.trim();
    if (!line) {
      out.push('');
      continue;
    }
    let indent = Math.max(0, depth - (!state.inBlock && line[0] === '}' ? 1 : 0));
    if (lang === 'cpp' && /^(public|private|protected)\s*:/.test(line)) {
      indent = Math.max(0, depth - 1);
    }
    const code = raw.trimStart();
    depth = Math.max(0, depth + countCodeBraceDelta(code, state, lang));
    out.push('    '.repeat(indent) + (isStringOpen(state) ? code : line));
  }
  const body = out.join('\n').replace(/\s+$/, '');
  return body ? body + '\n' : '';
}

/* Scans one Python line, updating the open string and bracket depth. */
export function scanPythonLine(line, state) {
  let i = 0;
  let last = '';
  while (i < line.length) {
    const ch = line[i];
    if (state.triple) {
      if (ch === '\\') {
        i += 2;
      } else if (line.startsWith(state.triple, i)) {
        state.triple = '';
        i += 3;
        last = '"';
      } else {
        i++;
      }
      continue;
    }
    if (state.quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === state.quote) state.quote = '';
      i++;
      continue;
    }
    if (ch === '#') break;
    if (ch === '"' || ch === "'") {
      if (line.startsWith(ch + ch + ch, i)) {
        state.triple = ch + ch + ch;
        i += 3;
      } else {
        state.quote = ch;
        i++;
      }
      last = ch;
      continue;
    }
    if ('([{'.includes(ch)) state.depth++;
    else if (')]}'.includes(ch)) state.depth = Math.max(0, state.depth - 1);
    if (ch !== ' ' && ch !== '\t') last = ch;
    i++;
  }
  if (state.quote && !line.endsWith('\\')) state.quote = '';
  state.joined = !state.triple && !state.quote && last === '\\';
  state.opensBlock = last === ':';
}

/* Python counts a tab as advancing to the next multiple of 8. */
const pythonWidth = (lead) => {
  let width = 0;
  for (const ch of lead) width = ch === '\t' ? width - (width % 8) + 8 : width + 1;
  return width;
};

export function formatPythonCode(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const levels = [0];
  const state = { triple: '', quote: '', depth: 0, joined: false, opensBlock: false };
  let shift = 0;
  let blockNext = false;
  for (const raw of lines) {
    if (state.triple || state.quote) {
      out.push(raw);
      scanPythonLine(raw, state);
      if (!state.depth && !state.joined && !state.triple) blockNext = state.opensBlock;
      continue;
    }
    const body = raw.trimStart();
    const width = pythonWidth(raw.slice(0, raw.length - body.length));
    const continuation = state.depth > 0 || state.joined;
    let indent;
    if (!body) {
      out.push('');
      state.joined = false;
      continue;
    }
    if (continuation) {
      // Indentation means nothing here: move the line along with the statement it belongs to.
      indent = Math.max(0, width + shift);
    } else if (body[0] === '#') {
      // Comments never open or close a block.
      let level = levels.length - 1;
      while (level > 0 && levels[level] > width) level--;
      if (blockNext && width > levels[levels.length - 1]) level = levels.length;
      out.push('    '.repeat(level) + body.trimEnd());
      continue;
    } else {
      while (levels.length > 1 && width < levels[levels.length - 1]) levels.pop();
      if (width > levels[levels.length - 1]) levels.push(width);
      indent = 4 * (levels.length - 1);
      shift = indent - width;
    }
    scanPythonLine(body, state);
    out.push(' '.repeat(indent) + (state.triple || state.quote ? body : body.trimEnd()));
    if (!state.depth && !state.joined && !state.triple) blockNext = state.opensBlock;
  }
  const body = out.join('\n').replace(/\s+$/, '');
  return body ? body + '\n' : '';
}

export function formatCodeText(text, lang) {
  return lang === 'python' ? formatPythonCode(text) : formatBraceCode(text, lang);
}
