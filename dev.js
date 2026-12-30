// Serves dist/ and the WebSocket endpoint, locally and in Docker. Vercel does not use this file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

function loadLocalEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  let text = '';
  try { text = fs.readFileSync(envPath, 'utf8'); } catch { return; }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || process.env[m[1]] !== undefined) continue;
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[m[1]] = value;
  }
}

loadLocalEnv();
const { default: server } = await import('./api/ws.js');

const PORT = process.env.PORT || 3000;
const DIST = path.join(ROOT, 'dist');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
};

const INDEX = path.join(DIST, 'index.html');

function sendIndex(res) {
  if (!fs.existsSync(INDEX)) {
    res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Build output not found. Run "bun run build" first.');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES['.html'] });
  fs.createReadStream(INDEX).pipe(res);
}

server.removeAllListeners('request');
server.on('request', (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    pathname = '/';
  }
  if (pathname === '/') pathname = '/index.html';
  const file = path.join(DIST, pathname);
  if (file.startsWith(DIST + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
    return;
  }
  if (!path.extname(pathname)) {
    sendIndex(res);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Not found');
});
server.listen(PORT, () => console.log(`http://localhost:${PORT}`));
