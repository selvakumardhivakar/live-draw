import { randomUUID } from 'node:crypto';
import { createClient } from 'redis';
import { DEFAULT_ROOM, normalize, storedBoard } from './protocol.js';

const BOARD = 'notepad:board';
const CHANNEL = 'notepad:events';
const WATCHERS = 'notepad:watchers';
const REDIS_TIMEOUT = 4000;

const boardKey = (room) => (room === DEFAULT_ROOM ? BOARD : BOARD + ':' + room);
const watchersKey = (room) => (room === DEFAULT_ROOM ? WATCHERS : WATCHERS + ':' + room);

export function createStore({ redisUrl, logger = console } = {}) {
  const logError = (e) => {
    if (logger && typeof logger.error === 'function') logger.error('Server error:', e?.message || e);
    else console.error('Server error:', e?.message || e);
  };
  const memory = new Map();
  const instanceId = randomUUID();
  let pub = null, sub = null;
  let subscriber = null;
  let ready = Promise.resolve();
  const redisUsable = () => !!(pub && pub.isReady);

  if (redisUrl) {
    pub = createClient({ url: redisUrl });
    sub = pub.duplicate();
    pub.on('error', logError);
    sub.on('error', logError);
    const connected = Promise.allSettled([pub.connect(), sub.connect()]).then(async () => {
      if (sub.isReady) {
        try {
          await sub.subscribe(CHANNEL, (raw) => {
            try {
              const event = JSON.parse(raw);
              if (subscriber) subscriber(event);
            } catch (e) { logError(e); }
          });
        } catch (e) { logError(e); }
      }
    });
    const timeout = new Promise((resolve) => {
      const t = setTimeout(() => {
        logError(new Error('Redis did not connect in time; continuing without live storage'));
        resolve();
      }, REDIS_TIMEOUT);
      t.unref?.();
    });
    ready = Promise.race([connected, timeout]).catch(logError);
  }

  async function loadBoard(room) {
    let raw = memory.get(room);
    if (redisUsable()) {
      try { raw = await pub.get(boardKey(room)); }
      catch (e) { logError(e); raw = memory.get(room); }
    }
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch { return null; }
    }
    return normalize(raw);
  }

  async function saveBoard(room, board) {
    const data = storedBoard(board);
    if (!redisUsable()) { memory.set(room, data); return; }
    try { await pub.set(boardKey(room), JSON.stringify(data), { EX: 60 * 60 * 24 * 7 }); }
    catch (e) { logError(e); memory.set(room, data); }
  }

  async function publish(room, event) {
    const payload = { room, ...event };
    if (!redisUsable()) {
      if (subscriber) subscriber(payload);
      return;
    }
    try { return await pub.publish(CHANNEL, JSON.stringify(payload)); }
    catch (e) {
      logError(e);
      if (subscriber) subscriber(payload);
    }
  }

  async function updateWatchers(room, localCount) {
    let n = localCount;
    if (!redisUsable()) return n;
    try {
      const key = watchersKey(room);
      await pub.hSet(key, instanceId, JSON.stringify({ n, at: Date.now() }));
      const all = Object.values(await pub.hGetAll(key)).map((v) => JSON.parse(v));
      n = all.filter((e) => Date.now() - e.at < 30000).reduce((sum, e) => sum + e.n, 0);
      await pub.expire(key, 60);
    } catch (e) { logError(e); }
    return n;
  }

  return {
    ready,
    loadBoard,
    saveBoard,
    publish,
    updateWatchers,
    subscribe(handler) { subscriber = handler; },
    hasRedisClient: () => !!pub,
  };
}
