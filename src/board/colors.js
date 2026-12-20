import { BOARD_BACKGROUNDS, DEFAULT_BACKGROUND } from './constants.js';

// The four preset inks keep their meaning across themes. On a dark board they
// render as bright equivalents so black ink never disappears into the board.
const DARK_PRESET_INK = {
  '#111827': '#f8fafc',
  '#dc2626': '#f87171',
  '#2563eb': '#60a5fa',
  '#059669': '#34d399',
};

const WEIGHTS = [0.2126, 0.7152, 0.0722];

export function normalizeBackground(value) {
  return Object.prototype.hasOwnProperty.call(BOARD_BACKGROUNDS, value) ? value : DEFAULT_BACKGROUND;
}

export function backgroundSpec(value) {
  return BOARD_BACKGROUNDS[normalizeBackground(value)];
}

function parseHex(raw) {
  let h = String(raw || '').trim().toLowerCase().replace(/^#/, '');
  if (![3, 4, 6, 8].includes(h.length) || !/^[0-9a-f]+$/.test(h)) return null;
  if (h.length <= 4) h = h.split('').map((ch) => ch + ch).join('');
  return {
    rgb: [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)],
    alpha: h.length === 8 && h.slice(6, 8) !== 'ff' ? h.slice(6, 8) : '',
  };
}

function toHex(rgb, alpha = '') {
  const body = rgb
    .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
    .join('');
  return '#' + body + alpha;
}

function luminance(rgb) {
  const channels = rgb.map((v) => {
    const n = v / 255;
    return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return channels.reduce((sum, v, i) => sum + v * WEIGHTS[i], 0);
}

function contrast(a, b) {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}

function mix(a, b, t) {
  return a.map((v, i) => v + (b[i] - v) * t);
}

function ensureContrast(rgb, bgRgb, dark, alpha) {
  const bgLum = luminance(bgRgb);
  const ownLum = luminance(rgb);
  const target = dark ? 5.5 : 3;
  if (contrast(bgLum, ownLum) >= target) return toHex(rgb, alpha);

  const anchor = dark ? [255, 255, 255] : [0, 0, 0];
  // Very dark custom inks (for example a custom navy) should turn into clearly
  // light ink on a dark board rather than a mid gray that barely passes.
  const minMix = dark && ownLum < 0.08 ? 0.86 : 0;
  if (minMix && contrast(bgLum, luminance(mix(rgb, anchor, minMix))) >= target) {
    return toHex(mix(rgb, anchor, minMix), alpha);
  }

  let lo = minMix;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (contrast(bgLum, luminance(mix(rgb, anchor, mid))) >= target) hi = mid;
    else lo = mid;
  }
  return toHex(mix(rgb, anchor, hi), alpha);
}

// Returns the colour that should actually be painted for an item's stored ink
// colour on the active board background. Stored colours stay unchanged, so
// switching themes back and forth is lossless for every sheet.
export function inkColorFor(color, background) {
  const spec = backgroundSpec(background);
  const raw = String(color || '').trim().toLowerCase();
  const parsed = parseHex(raw);
  if (!parsed) return spec.dark ? '#f8fafc' : '#111827';
  if (spec.dark) {
    const preset = DARK_PRESET_INK[raw];
    if (preset) return preset;
  }
  const bg = parseHex(spec.fill);
  return ensureContrast(parsed.rgb, bg.rgb, spec.dark, parsed.alpha);
}
