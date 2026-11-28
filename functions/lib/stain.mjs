/**
 * Shared server-side helpers for the Phase 1 API (Cloudflare Pages Functions).
 * - PostgREST client using the service_role key (bypasses RLS; ALL validation
 *   happens here, never trust the client).
 * - The batch prompt generator (Task 1.3) and the stain-envelope parser
 *   (Task 1.4) — server side is authoritative.
 */

export const MAX_ENVELOPE_BYTES = 256 * 1024; // total paste
export const MAX_STAIN_BYTES = 64 * 1024;     // one widget file
export const MAX_BATCH = 5;                   // normie loop: ≤5 tickets
export const STALE_CLAIM_HOURS = 6;

/** PostgREST call with the service key. Returns parsed JSON; throws on error. */
export async function sb(env, path, { method = 'GET', body, prefer } = {}) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: env.SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`supabase ${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  try { return text ? JSON.parse(text) : null; } catch { return text; }
}

export function json(data, init = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(init.headers || {}) },
  });
}

/* ---------------- Task 1.3 · batch prompt generator ---------------- */

export function buildBatchPrompt({ app, batchId, tickets }) {
  const sdkDoc = [
    'window.__stain API (provided by /sdk.js — your ONLY allowed import):',
    '  onTheme(cb)    // cb({theme:"light"|"dark", tokens:{...}}); also sets __stain.theme',
    '  onState(cb)    // cb(parsedState|null) — response to loadState()',
    '  requestTheme() // ask the shell for the current theme',
    '  saveState(obj) // JSON persisted by the shell (≤4000 chars serialized)',
    '  loadState()    // request persisted state (arrives via onState)',
    '  log(level, msg)// level: "info"|"warn"|"error"; msg ≤500 chars',
  ].join('\n');

  const ticketBlocks = tickets.map((t) => {
    const tokens = JSON.stringify(t.design_tokens ?? {}, null, 2);
    return [
      `════ TICKET ${t.id} · file: slots/${t.slot_path} ════`,
      t.spec_md.trim(),
      '',
      `DESIGN TOKENS / DATA for ${t.id} (available to you as a JS object; embed it verbatim in a <script type="application/json" id="tokens"> block and read it with JSON.parse):`,
      tokens,
    ].join('\n');
  }).join('\n\n');

  return `COFFEESTAIN WIDGET BATCH ${batchId}
App: ${app.name} — ${app.description}

You are a widget contributor for Coffeestain, a community shipyard. Complete the tickets below. Every widget runs in a hostile-by-design sandbox; the constraints are not negotiable — QA rejects violations automatically.

ENVIRONMENT (hard constraints):
- Each widget is ONE self-contained HTML file, rendered in <iframe sandbox="allow-scripts"> (opaque origin: no cookies, no localStorage, no parent DOM).
- CSP response headers on the widget origin: default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'.
- NO network access of any kind. No external fonts, CDNs, images, or fetch/XHR. Inline CSS, inline SVG, and data: URIs only.
- The ONLY allowed external file is the bridge SDK: <script src="/sdk.js"></script>
${sdkDoc}
- Size rules: each widget file ≤ 16 KB; batch ≤ ${MAX_BATCH} tickets.
- Honor prefers-reduced-motion: reduce.

OUTPUT CONTRACT (strict — the paste console rejects anything else):
- Reply with ONLY the widget files. Wrap each one exactly:
  <stain id="TICKET_ID">
  ...complete file contents...
  </stain>
- One block per ticket, TICKET_ID exactly as given. No prose between blocks.
- After the last block, output exactly one sentinel on its own line:
  DONE      — every ticket in this batch is complete
  CONTINUE  — you ran out of space; the next batch resumes the remainder

${ticketBlocks}

END OF BATCH ${batchId} — remember: <stain id="..."> blocks only, then DONE or CONTINUE.`;
}

/** Compact prefill for chat deep links (full prompt travels via clipboard). */
export function deepLinkPreamble(batchId) {
  return `You are contributing to Coffeestain widget batch ${batchId}. I will paste the full batch prompt next. Obey its OUTPUT CONTRACT strictly: reply with ONLY <stain id="TICKET_ID">…file contents…</stain> blocks, then a single sentinel line DONE or CONTINUE. Acknowledge with one short line and wait for the paste.`;
}

export function chatLinks(batchId) {
  const q = encodeURIComponent(deepLinkPreamble(batchId));
  return {
    chatgpt: `https://chatgpt.com/?q=${q}`,
    claude: `https://claude.ai/new?q=${q}`,
  };
}

/* ---------------- Task 1.4 · stain envelope parser ---------------- */

/**
 * Extract <stain id="X">…</stain> blocks from a pasted model reply.
 * Tolerant of surrounding prose and whitespace; IDs are case-normalized.
 */
export function parseEnvelope(text) {
  const blocks = [];
  const re = /<stain\s+id\s*=\s*"([A-Za-z0-9][A-Za-z0-9._-]*)"\s*>([\s\S]*?)<\/stain>/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    blocks.push({ id: m[1].toUpperCase(), body: m[2].replace(/^\r?\n/, '').replace(/\r?\n[ \t]*$/, '') });
  }
  const tail = text.slice(text.lastIndexOf('</stain>') + 8);
  const sentinel = /\bDONE\b/i.test(tail) ? 'DONE' : /\bCONTINUE\b/i.test(tail) ? 'CONTINUE' : null;
  return { blocks, sentinel };
}

/* ---------------- naive per-IP rate limit (best-effort, per isolate) ---------------- */

const buckets = new Map();
export function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now - b.start > windowMs) { buckets.set(key, { start: now, n: 1 }); return false; }
  b.n += 1;
  if (b.n > limit) return true;
  if (buckets.size > 10000) for (const [k, v] of buckets) if (now - v.start > windowMs) buckets.delete(k);
  return false;
}
