import { randomUUID } from 'node:crypto';
import {
  ALLOWED,
  CODE_LANGS,
  SAVE_TYPES,
  activeSheet,
  apply,
  cleanBackground,
  cleanCode,
  outgoing,
  publicSheets,
} from './protocol.js';
import { createStore } from './store.js';

export function createRoomCore({
  teacherKey = '',
  requireRedis = false,
  redisUrl = '',
  logger = console,
} = {}) {
  const logError = (e) => {
    if (logger && typeof logger.error === 'function') logger.error('Server error:', e?.message || e);
    else console.error('Server error:', e?.message || e);
  };
  const store = createStore({ redisUrl, logger });
  const clients = new Set();
  const queues = new WeakMap();

  function deliver({ room, msg, takeover }) {
    if (!room) return;
    for (const client of clients) {
      if (client.room !== room) continue;
      if (takeover) {
        if (client.teacher && client.teacher !== takeover) {
          client.teacher = null;
          client.board = null;
          client.send({ t: 'role', teacher: false, reason: 'Teaching moved to another device in this room' });
        }
      } else if (!client.teacher) {
        client.send(msg);
      }
    }
  }

  store.subscribe((event) => deliver(event));

  async function count(room) {
    if (!room) return;
    const local = [...clients].filter((client) => client.isOpen() && !client.teacher && client.room === room).length;
    const n = await store.updateWatchers(room, local);
    for (const client of clients) {
      if (client.room === room) client.send({ t: 'count', n });
    }
  }

  async function handle(client, data) {
    await store.ready.catch(() => {});
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;

    if (m.t === 'auth') {
      if (!teacherKey) return client.send({ t: 'error', msg: 'Set TEACHER_KEY in Vercel, then redeploy.' });
      if (requireRedis && !store.hasRedisClient()) {
        return client.send({ t: 'error', msg: 'Connect a Redis database in Vercel, then redeploy.' });
      }
      if (m.key !== teacherKey) {
        client.teacher = null;
        client.board = null;
        return client.send({ t: 'role', teacher: false, reason: 'Wrong password' });
      }
      client.teacher = randomUUID();
      await store.publish(client.room, { takeover: client.teacher });
      client.board = await store.loadBoard(client.room);
      const b = client.board;
      const active = activeSheet(b);
      client.send({
        t: 'role',
        teacher: true,
        room: client.room,
        rev: b?.rev || 0,
        sheets: b ? publicSheets(b) : [],
        cur: b?.cur || null,
        view: active?.view || null,
        code: cleanCode(b?.code),
        bg: cleanBackground(b?.bg),
        empty: !b || b.rev === 0,
      });
      return count(client.room);
    }

    if (!client.teacher) return; // students can only watch
    if (m.t === 'leave') {
      client.teacher = null;
      client.board = null;
      client.send({ t: 'role', teacher: false });
      return count(client.room);
    }
    if (!ALLOWED.has(m.t)) return;
    if (m.t === 'code-cursor') {
      const lang = CODE_LANGS.includes(m.lang) ? m.lang : 'cpp';
      const line = Math.max(1, Math.min(100000, Math.floor(Number(m.line)) || 1));
      const col = Math.max(1, Math.min(1000, Math.floor(Number(m.col)) || 1));
      await store.publish(client.room, { msg: { t: 'code-cursor', lang, line, col } });
      return;
    }

    client.board = apply(client.board, m);
    const out = outgoing(client.board, m);
    if (client.board && SAVE_TYPES.has(m.t)) await store.saveBoard(client.room, client.board);
    if (out) await store.publish(client.room, { msg: out });
  }

  function addClient(client) {
    if (!('teacher' in client)) client.teacher = null;
    if (!('board' in client)) client.board = null;
    clients.add(client);
    // One queue per socket keeps messages in order.
    const queue = store.ready.then(async () => {
      const board = await store.loadBoard(client.room);
      const active = activeSheet(board);
      client.send({
        t: 'init',
        room: client.room,
        sheets: board ? publicSheets(board) : [],
        cur: board?.cur || null,
        view: active?.view || null,
        rev: board?.rev || 0,
        code: cleanCode(board?.code),
        bg: cleanBackground(board?.bg),
      });
      await count(client.room);
    }).catch(logError);
    queues.set(client, queue);
  }

  function receive(client, data) {
    const previous = queues.get(client) || Promise.resolve();
    const next = previous.then(() => handle(client, data)).catch(logError);
    queues.set(client, next);
  }

  function removeClient(client) {
    clients.delete(client);
    queues.delete(client);
    count(client.room).catch(logError);
  }

  function refreshWatchers() {
    const rooms = new Set([...clients].map((client) => client.room).filter(Boolean));
    rooms.forEach((room) => { count(room).catch(logError); });
  }

  return {
    ready: store.ready,
    addClient,
    removeClient,
    receive,
    refreshWatchers,
  };
}
