'use strict';
// Tiny dependency-free static server for Tideglass (http, fs, path only).
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = parseInt(process.env.PORT, 10) || 3000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};
// Only these directories/files at the repo root are ever served from disk.
const ALLOWED_TOP = new Set(['index.html', 'style.css', 'game.css', 'js', 'assets']);

// Decode png/*.png.b64 into memory, served as /png/<name>.png
const memory = new Map();
try {
  const dir = path.join(ROOT, 'png');
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.png.b64')) continue;
    const buf = Buffer.from(fs.readFileSync(path.join(dir, f), 'utf8').replace(/\s+/g, ''), 'base64');
    memory.set('/png/' + f.slice(0, -4), buf);
  }
} catch (e) {
  console.error('png decode failed:', e.message);
}
console.log('decoded PNGs:', Array.from(memory.keys()).join(', '));

function send(res, status, type, body, extra, head) {
  const headers = Object.assign({
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff'
  }, extra || {});
  res.writeHead(status, headers);
  res.end(head ? undefined : body);
}

const server = http.createServer((req, res) => {
  const head = req.method === 'HEAD';
  if (req.method !== 'GET' && !head) {
    return send(res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed', { Allow: 'GET, HEAD' }, head);
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch (e) {
    return send(res, 400, 'text/plain; charset=utf-8', 'Bad Request', null, head);
  }
  if (pathname.includes('\0') || pathname.includes('\\')) {
    return send(res, 400, 'text/plain; charset=utf-8', 'Bad Request', null, head);
  }
  if (pathname === '/healthz') {
    return send(res, 200, 'text/plain; charset=utf-8', 'ok', { 'Cache-Control': 'no-store' }, head);
  }
  if (pathname === '/') pathname = '/index.html';

  // In-memory decoded PNGs
  if (memory.has(pathname)) {
    return send(res, 200, 'image/png', memory.get(pathname),
      { 'Cache-Control': 'public, max-age=86400' }, head);
  }

  const segs = pathname.split('/').filter(Boolean);
  const bad = segs.some(s => s.startsWith('.') || s === '..');
  if (bad || segs.length === 0 || !ALLOWED_TOP.has(segs[0])) {
    return send(res, 404, 'text/plain; charset=utf-8', 'Not Found', null, head);
  }
  const file = path.join(ROOT, ...segs);
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
    return send(res, 404, 'text/plain; charset=utf-8', 'Not Found', null, head);
  }
  const type = TYPES[path.extname(file).toLowerCase()];
  fs.stat(file, (err, st) => {
    if (err || !st.isFile() || !type) {
      return send(res, 404, 'text/plain; charset=utf-8', 'Not Found', null, head);
    }
    const isHtml = type.startsWith('text/html');
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=3600'
    });
    if (head) return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
});

server.listen(PORT, '0.0.0.0', () => console.log('Tideglass listening on ' + PORT));
