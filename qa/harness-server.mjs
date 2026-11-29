/**
 * QA harness — TWO origins, mirroring production (shell origin != slots origin):
 *   harness host : http://localhost:PORT      (serves /harness.html)
 *   widget origin: http://127.0.0.1:PORT+1     (serves /candidate/index.html + /sdk.js)
 * localhost vs 127.0.0.1 are different sites, so the sandboxed widget iframe forms
 * a real out-of-process iframe (OOPIF) under --site-per-process, exactly like the
 * production slots origin. The widget gets the production-equivalent CSP response
 * headers (same as server/dev-slots.mjs and slots/_headers); frame-ancestors allows
 * only the harness origin.
 *
 * Run: node harness-server.mjs <widget.html> [port]
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const WIDGET = process.argv[2];
const PORT = Number(process.argv[3] || process.env.PORT || 4399);
const WPORT = PORT + 1;
if (!WIDGET) { console.error('usage: node harness-server.mjs <widget.html> [port]'); process.exit(2); }
const HARNESS_ORIGIN = `http://localhost:${PORT}`;
const WIDGET_ORIGIN = `http://127.0.0.1:${WPORT}`;

const CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "connect-src 'none'",
  `frame-ancestors ${HARNESS_ORIGIN}`,
].join('; ');

// Widget origin: candidate document + SDK, both under the restrictive CSP.
const widgetServer = createServer(async (req, res) => {
  const url = new URL(req.url, WIDGET_ORIGIN);
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (url.pathname === '/candidate/index.html') {
      const body = await readFile(WIDGET);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(body);
    } else if (url.pathname === '/sdk.js') {
      const body = await readFile(join(ROOT, 'slots', 'sdk.js'));
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(body);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
    }
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end(String(e.message || e));
  }
});

// Harness host: the host page, with the widget origin injected. No restrictive CSP
// here (it is the trusted shell, like the real app origin).
const harnessServer = createServer(async (req, res) => {
  const url = new URL(req.url, HARNESS_ORIGIN);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (url.pathname === '/harness.html') {
      const tpl = await readFile(join(HERE, 'harness.html'), 'utf8');
      const body = tpl.replaceAll('__WIDGET_ORIGIN__', WIDGET_ORIGIN);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(body);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
    }
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end(String(e.message || e));
  }
});

widgetServer.listen(WPORT, '127.0.0.1', () => {
  harnessServer.listen(PORT, 'localhost', () => {
    console.log(`[qa-harness] host=${HARNESS_ORIGIN} widget=${WIDGET_ORIGIN} file=${WIDGET}`);
  });
});
