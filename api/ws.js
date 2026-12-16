import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { createClient } from 'redis';

const ON_VERCEL = !!process.env.VERCEL;
const KEY = process.env.TEACHER_KEY || (ON_VERCEL ? '' : 'teach123');
const REDIS_URL = process.env.REDIS_URL || process.env.KV_URL;
const INSTANCE = randomUUID();
const BOARD = 'notepad:board', CHANNEL = 'notepad:events', WATCHERS = 'notepad:watchers';

const server = http.createServer((req, res) => {
  res.writeHead(426);
  res.end('WebSocket endpoint');
});
const wss = new WebSocketServer({ server, maxPayload: 4 * 1024 * 1024 });

const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const logError = (e) => console.error('Redis:', e.message);

/* Vercel can run several instances. Redis holds the board and passes messages between them.
   Without REDIS_URL everything stays in memory, which is only reliable for local use. */
let memory = null, pub = null, ready = Promise.resolve();
if (REDIS_URL) {
  pub = createClient({ url: REDIS_URL });
  const sub = pub.duplicate();
  pub.on('error', logError);
  sub.on('error', logError);
  ready = Promise.all([pub.connect(), sub.connect()])
    .then(() => sub.subscribe(CHANNEL, (raw) => deliver(JSON.parse(raw))));
  ready.catch(logError);
}

const loadBoard = async () => (pub ? JSON.parse(await pub.get(BOARD)) : memory);
const saveBoard = async (board) => {
  if (!pub) { memory = board; return; }
  await pub.set(BOARD, JSON.stringify(board), { EX: 60 * 60 * 24 * 7 });
};
const publish = async (event) => (pub ? pub.publish(CHANNEL, JSON.stringify(event)) : deliver(event));

function deliver({ msg, takeover }) {
  wss.clients.forEach((ws) => {
    if (takeover) {
      if (ws.teacher && ws.teacher !== takeover) {
        ws.teacher = null;
        send(ws, { t: 'role', teacher: false, reason: 'Teaching moved to another device' });
      }
    } else if (!ws.teacher) {
      send(ws, msg);
    }
  });
}

function apply(board, m) {
  if (m.t === 'init') return { pages: m.pages, cur: m.cur, draft: m.draft };
  if (!board) return board;
  if (m.t === 'page') { board.cur = m.cur; board.draft = null; }
  if (m.t === 'add') { board.pages[m.p].items.push(m.item); board.draft = null; }
  if (m.t === 'items') { board.pages[m.p].items = m.items; board.draft = null; }
  if (m.t === 'draft') board.draft = m.item;
  if (m.t === 'pts' && board.draft && board.draft.id === m.id) board.draft.pts.push(...m.pts);
  return board;
}

async function count() {
  let n = [...wss.clients].filter((ws) => !ws.teacher).length;
  if (pub) {
    await pub.hSet(WATCHERS, INSTANCE, JSON.stringify({ n, at: Date.now() }));
    const all = Object.values(await pub.hGetAll(WATCHERS)).map((v) => JSON.parse(v));
    n = all.filter((e) => Date.now() - e.at < 30000).reduce((sum, e) => sum + e.n, 0);
    await pub.expire(WATCHERS, 60);
  }
  wss.clients.forEach((ws) => send(ws, { t: 'count', n }));
}

async function handle(ws, data) {
  await ready;
  const m = JSON.parse(data);
  if (m.t === 'auth') {
    if (!KEY) return send(ws, { t: 'error', msg: 'Set TEACHER_KEY in Vercel, then redeploy.' });
    if (ON_VERCEL && !pub) return send(ws, { t: 'error', msg: 'Connect a Redis database in Vercel, then redeploy.' });
    if (m.key !== KEY) return send(ws, { t: 'role', teacher: false, reason: 'Wrong password' });
    ws.teacher = randomUUID();
    await publish({ takeover: ws.teacher });
    ws.board = await loadBoard();
    send(ws, { t: 'role', teacher: true, empty: !ws.board });
    return count();
  }
  if (!ws.teacher) return; // students can only watch
  if (m.t === 'leave') {
    ws.teacher = null;
    send(ws, { t: 'role', teacher: false });
    return count();
  }
  ws.board = apply(ws.board, m);
  // finished changes are saved; in-progress strokes are only passed on
  if (ws.board && ['init', 'page', 'add', 'items'].includes(m.t)) await saveBoard(ws.board);
  await publish({ msg: m });
}

wss.on('connection', (ws) => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});

  // one queue per socket keeps messages in order
  let queue = ready.then(async () => {
    const board = await loadBoard();
    if (board) send(ws, { t: 'init', ...board });
    await count();
  }).catch(logError);
  ws.on('message', (data) => { queue = queue.then(() => handle(ws, data)).catch(logError); });
  ws.on('close', () => { count().catch(logError); });
});

setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.alive) return ws.terminate();
    ws.alive = false;
    ws.ping();
  });
  if (wss.clients.size) count().catch(logError);
}, 10000).unref();

export default server;
