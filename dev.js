// Local testing only. Vercel does not use this file.
import fs from 'node:fs';
import server from './api/ws.js';

const PORT = process.env.PORT || 3000;
server.removeAllListeners('request');
server.on('request', (req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  fs.createReadStream(new URL('./public/index.html', import.meta.url)).pipe(res);
});
server.listen(PORT, () => console.log(`http://localhost:${PORT}`));
