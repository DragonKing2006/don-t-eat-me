// Dev helper: receives frames from GB.snap(name) and writes them to docs/graphics. Run: node tests/snap-server.mjs
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
http.createServer((q, s) => {
  s.setHeader('Access-Control-Allow-Origin', 'http://localhost:5199'); s.setHeader('Access-Control-Allow-Headers', '*');
  if (q.method !== 'POST') return s.end();
  const name = path.basename(q.url).replace(/[^\w.-]/g, ''), b = [];
  q.on('data', (c) => b.push(c)); q.on('end', () => { fs.writeFileSync(path.join('docs/graphics', name), Buffer.concat(b)); s.end('ok'); });
}).listen(5198, '127.0.0.1');
