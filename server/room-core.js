import { randomUUID } from 'node:crypto';
import {
  ALLOWED,
  CODE_LANGS,
  CODE_RUN_MAX,
  CODE_RUN_TIMEOUT_SEC,
  CODE_STDIN_MAX,
  SAVE_TYPES,
  STAGE_MAX,
  activeSheet,
  apply,
  cleanBackground,
  cleanCode,
  codeHash,
  outgoing,
  publicSheets,
  recordRunResult,
  resolveStaged,
} from './protocol.js';
import { runOnlineCompiler } from './runner/onlinecompiler.js';
import { createStore } from './store.js';

const RATE_WINDOW_MS = 60000;

export function createRoomCore({
  teacherKey = '',
  requireRedis = false,
  redisUrl = '',
  logger = console,
  onlineCompilerKey = process.env.ONLINECOMPILER_API_KEY || '',
  runCode = runOnlineCompiler,
  maxRunsPerMinute = 20,
  runTimeoutSec = CODE_RUN_TIMEOUT_SEC,
} = {}) {
  const logError = (e) => {
    if (logger && typeof logger.error === 'function') logger.error('Server error:', e?.message || e);
    else console.error('Server error:', e?.message || e);
  };
  const store = createStore({ redisUrl, logger });
  const clients = new Set();
  const queues = new WeakMap();
  const activeRuns = new Map();
  const rateBuckets = new Map();

  function publicRun(room) {
    const run = activeRuns.get(room);
    return run ? { runId: run.runId, lang: run.lang, startedAt: run.startedAt } : null;
  }

  function cancelActiveRun(room, onlyTeacher) {
    const run = activeRuns.get(room);
    if (!run || (onlyTeacher !== undefined && run.teacher !== onlyTeacher)) return null;
    activeRuns.delete(room);
    return { t: 'code-run-cancel', runId: run.runId, lang: run.lang };
  }

  function allowRun(room) {
    const now = Date.now();
    const hits = (rateBuckets.get(room) || []).filter((t) => now - t < RATE_WINDOW_MS);
    if (hits.length >= maxRunsPerMinute) {
      rateBuckets.set(room, hits);
      return false;
    }
    hits.push(now);
    rateBuckets.set(room, hits);
    return true;
  }

  function ensureBoard(client) {
    if (!client.board) {
      client.board = apply(null, {
        t: 'init',
        sheets: [],
        cur: null,
        view: null,
        rev: 0,
        code: cleanCode(null),
        bg: null,
      });
    }
    return client.board;
  }

  async function settleRunResult(client, lang, raw, expectedTeacher) {
    if (!client.teacher || (expectedTeacher && client.teacher !== expectedTeacher)) return null;
    const board = ensureBoard(client);
    const out = recordRunResult(board, lang, raw);
    if (!out) return null;
    await store.saveBoard(client.room, board);
    if (expectedTeacher && client.teacher !== expectedTeacher) return null;
    client.send(out);
    await store.publish(client.room, { msg: out });
    return out;
  }

  function enqueue(client, task) {
    const previous = queues.get(client) || Promise.resolve();
    const next = previous.then(task).catch(logError);
    queues.set(client, next);
    return next;
  }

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

  async function startCodeRun(client, m) {
    const lang = CODE_LANGS.includes(m.lang) ? m.lang : 'cpp';
    const reject = (message) => client.send({ t: 'code-run-reject', lang, message });
    const room = client.room;
    const existing = activeRuns.get(room);
    if (existing && existing.teacher === client.teacher) {
      reject('A run is already in progress — wait for it to finish.');
      return;
    }
    if (!allowRun(room)) {
      reject('Too many runs — wait a minute and try again.');
      return;
    }
    if (existing) {
      const cancelled = cancelActiveRun(room);
      if (cancelled) await store.publish(room, { msg: cancelled });
    }
    const board = ensureBoard(client);
    board.code = cleanCode(board.code);
    const code = typeof board.code.docs[lang] === 'string' ? board.code.docs[lang] : '';
    const stdin = typeof board.code.io[lang].stdin === 'string' ? board.code.io[lang].stdin : '';
    const hash = codeHash(code);
    const token = client.teacher;
    const now = Date.now();
    const immediateError = (message) => settleRunResult(client, lang, {
      runId: randomUUID(),
      verdict: 'error',
      stdout: '',
      stderr: '',
      exitCode: null,
      timeMs: null,
      memoryKb: null,
      truncated: false,
      message,
      codeHash: hash,
      ranAt: now,
    }, token);
    if (code.includes('\u0000') || stdin.includes('\u0000')) {
      await immediateError('Code and input cannot contain NUL characters.');
      return;
    }
    if (!code.trim()) {
      await immediateError('Write some code before running.');
      return;
    }
    if (Buffer.byteLength(code, 'utf8') > CODE_RUN_MAX) {
      await immediateError('Code is too large to run (100,000 byte limit).');
      return;
    }
    if (Buffer.byteLength(stdin, 'utf8') > CODE_STDIN_MAX) {
      await immediateError('Input is too large to run (16,384 byte limit).');
      return;
    }

    const runId = randomUUID();
    const startedAt = Date.now();
    activeRuns.set(room, { runId, teacher: token, lang, startedAt });
    const startMsg = { t: 'code-run-start', runId, lang, startedAt };
    client.send(startMsg);
    await store.publish(room, { msg: startMsg });

    const execute = async () => {
      let raw;
      try {
        raw = await runCode({
          apiKey: onlineCompilerKey,
          lang,
          code,
          stdin,
          timeoutSec: runTimeoutSec,
          logger,
        });
      } catch (e) {
        logError(e);
        raw = { verdict: 'error', stdout: '', stderr: '', exitCode: null, timeMs: null, memoryKb: null, truncated: false, message: 'Could not run the code.' };
      }
      await enqueue(client, async () => {
        const current = activeRuns.get(room);
        const active = !!current && current.runId === runId;
        const valid = active && client.teacher === token && client.isOpen() && !!client.board;
        if (!valid) {
          if (active) {
            activeRuns.delete(room);
            const cancel = { t: 'code-run-cancel', runId, lang };
            client.send(cancel);
            await store.publish(room, { msg: cancel });
          }
          return;
        }
        activeRuns.delete(room);
        await settleRunResult(client, lang, {
          ...(raw && typeof raw === 'object' ? raw : {}),
          runId,
          codeHash: hash,
          ranAt: Date.now(),
        }, token);
      });
    };
    execute().catch(logError);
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
      client.stage = null;
      await store.publish(client.room, { takeover: client.teacher });
      const cancelled = cancelActiveRun(client.room);
      if (cancelled) await store.publish(client.room, { msg: cancelled });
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
        running: publicRun(client.room),
      });
      return count(client.room);
    }

    if (!client.teacher) return; // students can only watch
    if (m.t === 'stage') {
      if (!Array.isArray(m.items)) return;
      client.stage = client.stage || { items: [], size: 0 };
      client.stage.size += data.length;
      if (client.stage.size <= STAGE_MAX + 1_000_000) client.stage.items.push(...m.items);
      return;
    }
    const stage = client.stage;
    client.stage = null;
    if (stage) {
      m = resolveStaged(m, stage.items);
      if (!m) return;
    }
    if (m.t === 'leave') {
      const cancelled = cancelActiveRun(client.room, client.teacher);
      client.teacher = null;
      client.board = null;
      if (cancelled) await store.publish(client.room, { msg: cancelled });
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
    if (m.t === 'code-run') {
      await startCodeRun(client, m);
      return;
    }

    client.board = apply(client.board, m);
    const out = outgoing(client.board, m);
    if (client.board && SAVE_TYPES.has(m.t)) await store.saveBoard(client.room, client.board);
    if (out) await store.publish(client.room, { msg: out });
    if (SAVE_TYPES.has(m.t) && m.t !== 'view') client.send({ t: 'ack', rev: client.board.rev });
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
        running: publicRun(client.room),
      });
      await count(client.room);
    }).catch(logError);
    queues.set(client, queue);
  }

  function receive(client, data) {
    return enqueue(client, () => handle(client, data));
  }

  function removeClient(client) {
    const cancelled = client.teacher ? cancelActiveRun(client.room, client.teacher) : null;
    client.teacher = null;
    client.board = null;
    clients.delete(client);
    queues.delete(client);
    if (cancelled) store.publish(client.room, { msg: cancelled }).catch(logError);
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
