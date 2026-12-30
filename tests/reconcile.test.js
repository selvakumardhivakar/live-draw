import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcile } from '../src/board/reconcile.js';
import { blankCode } from '../server/protocol.js';

let n = 0;
const id = () => 'id' + n++;
const sheet = (...ids) => ({ id: 's1', name: 'Sheet 1', view: null, items: ids.map((i) => ({ id: i })) });
const code = (python = '') => {
  const c = blankCode();
  c.docs.python = python;
  return c;
};
const board = (rev, extra = {}) => ({ sheets: [sheet('a')], cur: 's1', bg: 'gray', code: code(), rev, ...extra });

test('unsent changes win when the server has not moved', () => {
  const out = reconcile(board(2, { ackRev: 1, sheets: [sheet('a', 'b')] }), board(1), id);
  assert.equal(out.action, 'local');
  assert.equal(out.state.sheets[0].items.length, 2);
});

test('a synced backup never overrides the server', () => {
  assert.equal(reconcile(board(2, { ackRev: 2 }), board(7), id).action, 'server');
});

test('when both moved on, nothing is lost', () => {
  const out = reconcile(board(3, { ackRev: 1, sheets: [sheet('a', 'mine')], code: code('print(1)') }), board(5, { sheets: [sheet('a', 'theirs')] }), id);
  assert.equal(out.action, 'merge');
  assert.deepEqual(out.state.sheets.map((s) => s.name), ['Sheet 1', 'Sheet 1 (recovered)', 'Recovered code']);
  assert.ok(out.state.rev > 5);
});

test('offline code is restored and server run results are kept', () => {
  const server = board(1);
  server.code.io.python.result = { verdict: 'ok' };
  const out = reconcile(board(2, { ackRev: 1, code: code('print(2)') }), server, id);
  assert.equal(out.state.code.docs.python, 'print(2)');
  assert.deepEqual(out.state.code.io.python.result, { verdict: 'ok' });
});

test('an empty server is restored from the backup', () => {
  assert.equal(reconcile(board(4, { ackRev: 4 }), board(0, { empty: true, sheets: [] }), id).action, 'local');
  assert.equal(reconcile(null, board(0, { empty: true }), id).action, 'server');
});
