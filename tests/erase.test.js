import test from 'node:test';
import assert from 'node:assert/strict';
import { eraseAlong } from '../src/board/erase.js';

let n = 0;
const options = { superErase: false, makeId: () => 'new' + n++, textBox: (t) => ({ x: t.x, y: t.y, w: 100, h: 20 }) };
const pen = { id: 'p', type: 'pen', width: 4, color: '#111827', pts: [0, 0, 50, 0, 100, 0] };
const at = (x, y) => ({ x, y });

test('wiping a whole stroke deletes it', () => {
  assert.deepEqual(eraseAlong([pen], at(-20, 0), at(120, 0), 20, options), []);
});

test('erasing the middle splits a stroke in two', () => {
  const out = eraseAlong([pen], at(50, -30), at(50, 30), 10, options);
  assert.equal(out.length, 2);
  for (const piece of out) for (let k = 0; k < piece.pts.length; k += 2) assert.ok(Math.abs(piece.pts[k] - 50) > 11);
  assert.notEqual(out[0].id, out[1].id);
});

test('a miss changes nothing', () => {
  assert.equal(eraseAlong([pen], at(0, 200), at(100, 200), 10, options), null);
  assert.equal(eraseAlong([], at(0, 0), at(0, 0), 10, options), null);
});

test('lines split and only the tip keeps the arrow head', () => {
  const arrow = { id: 'a', type: 'arrow', width: 4, x1: 0, y1: 0, x2: 100, y2: 0 };
  const out = eraseAlong([arrow], at(50, -30), at(50, 30), 10, options);
  assert.deepEqual(out.map((i) => i.type), ['line', 'arrow']);
});

test('an outline rectangle keeps the sides that were not touched', () => {
  const rect = { id: 'r', type: 'rect', width: 4, x1: 0, y1: 0, x2: 100, y2: 100 };
  const out = eraseAlong([rect], at(50, -10), at(50, 10), 10, options);
  assert.ok(out.length >= 1 && out.every((i) => i.type === 'pen' && i.x1 === undefined));
});

test('text goes when its middle is crossed; images only with the super eraser', () => {
  const text = { id: 't', type: 'text', x: 0, y: 0 };
  const image = { id: 'i', type: 'image', x: 0, y: 0, w: 100, h: 100 };
  assert.equal(eraseAlong([text], at(0, 0), at(0, 0), 10, options), null);
  assert.deepEqual(eraseAlong([text], at(50, 10), at(50, 10), 10, options), []);
  assert.equal(eraseAlong([image], at(50, 50), at(50, 50), 80, options), null);
  assert.deepEqual(eraseAlong([image], at(50, 50), at(50, 50), 80, { ...options, superErase: true }), []);
});
