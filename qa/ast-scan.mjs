#!/usr/bin/env node
/**
 * Coffeestain AST scanner (Phase 2 · Task 2.1).
 *
 * IMPORTANT: this scanner is SPEED, not the security boundary. The real
 * containment is the slot sandbox (opaque origin, sandbox="allow-scripts") plus
 * CSP response headers (connect-src 'none') served from the slots origin. The
 * scanner exists to reject obviously non-conforming widgets fast, before the
 * (slower) sandbox gate, and to give reviewers a readable report. A widget that
 * passes this scanner is NOT thereby trusted — it still runs sandboxed.
 *
 * Usage: node ast-scan.mjs <file.html> [more.html ...]
 * Prints a JSON array of per-file reports; exit 1 if any file has violations.
 */
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';

const MAX_BYTES = 64 * 1024;      // hard cap (matches submit API MAX_STAIN_BYTES)
const WARN_BYTES = 16 * 1024;     // prompt contract: each widget <= 16KB

// Bare identifiers that must never appear in widget code.
const DENY_IDENT = new Set([
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker',
  'importScripts', 'eval', 'Function',
  'localStorage', 'sessionStorage', 'indexedDB', 'caches',
  'parent', 'top',
]);
// Member properties on document/window/globalThis that leak or navigate.
const DENY_MEMBER = new Set(['cookie', 'localStorage', 'sessionStorage', 'indexedDB', 'parent', 'top']);
const HOST_OBJECTS = new Set(['document', 'window', 'globalThis', 'self']);

function scanJs(code, file, violations) {
  let ast;
  try {
    ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });
  } catch (e) {
    violations.push({ rule: 'parse-error', detail: `inline JS failed to parse: ${e.message}`, line: e.loc?.line ?? null });
    return;
  }
  const line = (node) => node.loc?.start?.line ?? null;
  walk.ancestor(ast, {
    Identifier(node, ancestors) {
      const parent = ancestors[ancestors.length - 2];
      // skip non-computed member properties (obj.fetch is not the global fetch)
      if (parent && parent.type === 'MemberExpression' && parent.property === node && !parent.computed) return;
      if (DENY_IDENT.has(node.name)) {
        violations.push({ rule: 'deny-identifier', detail: node.name, line: line(node) });
      }
    },
    MemberExpression(node) {
      if (node.object.type === 'Identifier' && HOST_OBJECTS.has(node.object.name)
          && !node.computed && node.property.type === 'Identifier' && DENY_MEMBER.has(node.property.name)) {
        violations.push({ rule: 'deny-member', detail: `${node.object.name}.${node.property.name}`, line: line(node) });
      }
      // any .postMessage(...) — widgets must use __stain, never raw postMessage
      if (!node.computed && node.property.type === 'Identifier' && node.property.name === 'postMessage') {
        violations.push({ rule: 'deny-postMessage', detail: 'raw postMessage (use __stain SDK)', line: line(node) });
      }
    },
    CallExpression(node) {
      if (node.callee.type === 'Identifier' && node.callee.name === 'postMessage') {
        violations.push({ rule: 'deny-postMessage', detail: 'bare postMessage call', line: line(node) });
      }
    },
    ImportExpression(node) {
      violations.push({ rule: 'dynamic-import', detail: 'import() is not allowed', line: line(node) });
    },
    ImportDeclaration(node) {
      violations.push({ rule: 'module-import', detail: 'ES module imports are not allowed', line: line(node) });
    },
    ExportNamedDeclaration(node) {
      violations.push({ rule: 'module-export', detail: 'ES module exports are not allowed', line: line(node) });
    },
    Literal(node) {
      if (typeof node.value === 'string' && /<\s*\/?\s*script/i.test(node.value)) {
        violations.push({ rule: 'script-string', detail: 'string contains a <script> tag (dynamic script injection)', line: line(node) });
      }
    },
  });
}

function scanHtml(html, file, violations) {
  // <script> blocks: allowlist src=/sdk.js, otherwise inline JS to parse
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptRe.exec(html)) !== null) {
    const attrs = m[1] || '';
    const body = m[2] || '';
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']*)["']/i);
    const typeMatch = attrs.match(/\btype\s*=\s*["']([^"']*)["']/i);
    const type = typeMatch ? typeMatch[1].trim().toLowerCase() : '';
    const JS_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript']);
    if (srcMatch) {
      if (srcMatch[1] !== '/sdk.js') {
        violations.push({ rule: 'script-src-allowlist', detail: `external script src '${srcMatch[1]}' (only /sdk.js allowed)` });
      }
    } else if (type === 'module') {
      violations.push({ rule: 'non-classic-script', detail: 'type="module" not allowed (widgets are classic scripts)' });
    } else if (body.trim() && JS_TYPES.has(type)) {
      // type absent or a classic JS MIME → executable inline JS, parse it.
      // Other types (application/json, ld+json, text/template, …) are inert data
      // islands, not executable — skip them (a JSON config block is a clean pattern).
      scanJs(body, file, violations);
    }
  }
  // self-closing external scripts <script src=... />
  const selfClose = /<script\b([^>]*)\/>/gi;
  while ((m = selfClose.exec(html)) !== null) {
    const srcMatch = (m[1] || '').match(/\bsrc\s*=\s*["']([^"']*)["']/i);
    if (srcMatch && srcMatch[1] !== '/sdk.js') {
      violations.push({ rule: 'script-src-allowlist', detail: `external script src '${srcMatch[1]}'` });
    }
  }
  if (/<link\b/i.test(html)) violations.push({ rule: 'no-link', detail: '<link> (external stylesheet/font) not allowed' });
  if (/<(iframe|object|embed)\b/i.test(html)) violations.push({ rule: 'no-embedded-frames', detail: '<iframe>/<object>/<embed> not allowed' });
  if (/\bon[a-z]+\s*=/i.test(html)) violations.push({ rule: 'no-inline-handlers', detail: 'on* event-handler attributes not allowed (use addEventListener)' });
  if (/<meta[^>]+http-equiv\s*=\s*["']?refresh/i.test(html)) violations.push({ rule: 'no-meta-refresh', detail: 'meta refresh (navigation) not allowed' });
  // <img src> must be data: or blob: (CSP img-src)
  const imgRe = /<img\b[^>]*\bsrc\s*=\s*["']([^"']*)["']/gi;
  while ((m = imgRe.exec(html)) !== null) {
    if (!/^(data:|blob:)/i.test(m[1])) violations.push({ rule: 'img-src', detail: `img src '${m[1].slice(0, 40)}' must be data:/blob:` });
  }
}

function scanFile(file) {
  const violations = [];
  let size = 0;
  try {
    const buf = readFileSync(file);
    size = buf.length;
    if (size > MAX_BYTES) violations.push({ rule: 'size-cap', detail: `${size} bytes > ${MAX_BYTES} hard cap` });
    scanHtml(buf.toString('utf8'), file, violations);
  } catch (e) {
    violations.push({ rule: 'read-error', detail: String(e.message || e) });
  }
  return {
    file: file,
    name: basename(file),
    size_bytes: size,
    over_warn: size > WARN_BYTES,
    pass: violations.length === 0,
    violations,
  };
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error('usage: node ast-scan.mjs <file.html> [more.html ...]');
  process.exit(2);
}
const reports = files.map(scanFile);
console.log(JSON.stringify(reports, null, 2));
process.exit(reports.every((r) => r.pass) ? 0 : 1);
