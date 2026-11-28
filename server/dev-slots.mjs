/**
 * Dev slots origin — serves slots/ on its OWN origin (default :4321) with the
 * production-equivalent CSP response headers. The CSP here is the real security
 * boundary for widget network access; the `csp=` iframe attribute is dead in
 * browsers and must never be relied on.
 *
 * Production equivalent: a separate Cloudflare Pages/Workers site (slots.<domain>)
 * with the same headers set via _headers / wrangler config.
 *
 * Run: node server/dev-slots.mjs [port]
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('..', import.meta.url)), 'slots');
const PORT = Number(process.argv[2] || process.env.PORT || 4321);
const APP_ORIGIN = process.env.APP_ORIGIN || 'http://localhost:5173';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "connect-src 'none'",
  `frame-ancestors ${APP_ORIGIN}`,
].join('; ');

const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^([\\/]*\.\.)+/, '');
    if (p.endsWith('/')) p += 'index.html';
    const file = join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }
});

server.listen(PORT, () => {
  console.log(`[slots] origin http://localhost:${PORT}  CSP: ${CSP}`);
});
