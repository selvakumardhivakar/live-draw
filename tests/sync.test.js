import test from 'node:test';
import assert from 'node:assert/strict';
import { frameMessage, FRAME_LIMIT } from '../src/board/wire.js';
import { createRoomCore } from '../server/room-core.js';

const src = 'data:image/png;base64,' + 'A'.repeat(1_500_000);
const images = Array.from({ length: 13 }, (_, i) => ({ id: 'img' + i, type: 'image', x: 0, y: 0, w: 1, h: 1, src }));

async function teacher() {
  const core = createRoomCore({ teacherKey: 'test-key', logger: { error() {} } });
  const got = [];
  const client = { room: '1', isOpen: () => true, send: (m) => got.push(m) };
  core.addClient(client);
  await core.receive(client, JSON.stringify({ t: 'auth', key: 'test-key' }));
  return { core, client, got };
}

test('small messages are sent unchanged', () => {
  const msg = { t: 'items', items: [{ id: 'a' }], rev: 1 };
  assert.deepEqual(frameMessage(msg), [JSON.stringify(msg)]);
});

for (const [name, msg] of [
  ['items', { t: 'items', items: images, rev: 5 }],
  ['init', { t: 'init', sheets: [{ id: 's', name: 'S', items: images }], cur: 's', rev: 5 }],
  ['sheet-new', { t: 'sheet-new', sheet: { id: 'copy', name: 'Copy', items: images }, rev: 5 }],
]) {
  test('a 19 MB ' + name + ' message is split, applied whole and acknowledged', async () => {
    const frames = frameMessage(msg);
    assert.ok(frames.length > 2);
    for (const f of frames) assert.ok(f.length < FRAME_LIMIT + 10_000);
    const { core, client, got } = await teacher();
    for (const f of frames) await core.receive(client, f);
    const active = client.board.sheets.find((s) => s.id === client.board.cur);
    assert.equal(active.items.length, images.length);
    assert.equal(active.items[12].src, src);
    assert.deepEqual(got.at(-1), { t: 'ack', rev: client.board.rev });
  });
}

test('a message with missing staged items is not applied', async () => {
  const { core, client } = await teacher();
  await core.receive(client, JSON.stringify({ t: 'items', items: [{ id: 'keep' }], rev: 1 }));
  await core.receive(client, JSON.stringify({ t: 'stage', items: [{ id: 'x' }] }));
  await core.receive(client, JSON.stringify({ t: 'items', items: [{ staged: 0 }, { staged: 9 }], rev: 2 }));
  assert.deepEqual(client.board.sheets[0].items, [{ id: 'keep' }]);
});

test('code edits advance the revision', async () => {
  const { core, client } = await teacher();
  await core.receive(client, JSON.stringify({ t: 'code', lang: 'python', text: 'print(1)', rev: 1 }));
  assert.equal(client.board.rev, 1);
});
