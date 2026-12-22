export const PRESET_COLORS = ['#111827', '#dc2626', '#2563eb', '#059669'];
export const SHAPES = ['line', 'arrow', 'rect', 'ellipse'];
export const SHAPE_LABELS = { line: 'Line', arrow: 'Arrow', rect: 'Rect', ellipse: 'Oval' };
export const SHORT_TOOL = {
  p: 'pen',
  h: 'marker',
  e: 'eraser',
  x: 'supereraser',
  t: 'text',
  l: 'line',
  a: 'arrow',
  r: 'rect',
  o: 'ellipse',
  v: 'hand',
  c: 'select',
  s: 'laser',
  g: 'redlaser',
};
export const RED_LASER = '#ef4444';
export const BOARD_BACKGROUNDS = {
  white: { label: 'White', shortLabel: 'White', fill: '#ffffff', dot: '#d2d9e5', dark: false },
  gray: { label: 'Light gray', shortLabel: 'Gray', fill: '#eef1f5', dot: '#c8d0dc', dark: false },
  dustyblue: { label: 'Dusty blue', shortLabel: 'Dusty blue', fill: '#e4edf5', dot: '#b9cbdc', dark: false },
  dustygreen: { label: 'Dusty green', shortLabel: 'Dusty green', fill: '#e5f0e9', dot: '#bad5c5', dark: false },
  black: { label: 'Black', shortLabel: 'Black', fill: '#0b0f17', dot: '#334155', dark: true },
};
export const BACKGROUND_KEYS = ['white', 'gray', 'dustyblue', 'dustygreen', 'black'];
export const DEFAULT_BACKGROUND = 'gray';
export const DEFAULT_ROOM = 'main';
export const ROOM_RE = /^\d{1,12}$/;
export const CODE_LANGS = ['cpp', 'java', 'python'];
export const CODE_LABELS = { cpp: 'C++', java: 'Java', python: 'Python' };
export const CODE_MONACO = { cpp: 'cpp', java: 'java', python: 'python' };
export const CODE_MAX = 200000;
export const CODE_RUN_MAX = 100000;
export const CODE_STDIN_MAX = 16384;
export const CODE_FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20, 22, 24];
export const CODE_THEMES = ['vs', 'vs-dark', 'hc-black'];
export const CODE_THEME_ATTR = { vs: 'light', 'vs-dark': 'dark', 'hc-black': 'hc' };
export const CODE_PREF_KEY = 'livedraw:codePrefs';
export const MONACO_VERSION = '0.52.2';
export const MONACO_BASE = 'https://cdn.jsdelivr.net/npm/monaco-editor@' + MONACO_VERSION + '/min/vs';
export const TOOL_ORDER = [
  'pen',
  'marker',
  'eraser',
  'supereraser',
  'select',
  'text',
  'shapes',
  'laser',
  'redlaser',
  'image',
  'hand',
];
