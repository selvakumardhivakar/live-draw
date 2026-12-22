import http from 'node:http';
import { WebSocketServer } from 'ws';
import { roomFromRequest } from '../server/protocol.js';
import { createRoomCore } from '../server/room-core.js';

const ON_VERCEL = !!process.env.VERCEL;
const core = createRoomCore({
  teacherKey: process.env.TEACHER_KEY || (ON_VERCEL ? '' : 'teach123'),
  requireRedis: ON_VERCEL,
  redisUrl: process.env.REDIS_URL || process.env.KV_URL,
  onlineCompilerKey: process.env.ONLINECOMPILER_API_KEY || '',
});

const server = http.createServer((req, res) => {
  res.writeHead(426);
  res.end('WebSocket endpoint');
});
const wss = new WebSocketServer({ server, maxPayload: 8 * 1024 * 1024 });

wss.on('connection', (ws, req) => {
  ws.alive = true;
  const client = {
    room: roomFromRequest(req),
    teacher: null,
    board: null,
    isOpen: () => ws.readyState === 1,
    send(msg) {
      if (ws.readyState === 1) ws.send(JSON.stringify(msg));
    },
  };

  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', (data) => core.receive(client, data));
  ws.on('close', () => core.removeClient(client));

  core.addClient(client);
});

setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.alive) return ws.terminate();
    ws.alive = false;
    ws.ping();
  });
  core.refreshWatchers();
}, 10000).unref();

export default server;
