/**
 * Shared server-side helpers for the Phase 1 API (Cloudflare Pages Functions).
 * - PostgREST client using the service_role key (bypasses RLS; ALL validation
 *   happens here, never trust the client).
 * - The batch prompt generator (Task 1.3) and the contribution-envelope parser
 *   (Task 1.4) — server side is authoritative.
 */

export const MAX_ENVELOPE_BYTES = 256 * 1024; // total paste
export const MAX_STAIN_BYTES = 64 * 1024;     // one widget file
export const MAX_BATCH = 5;                   // normie loop: ≤5 tickets
export const STALE_CLAIM_HOURS = 6;

/** PostgREST call with the service key. Returns parsed JSON; throws on error.
 *  Pass `auth` to override the Authorization header (e.g. a user JWT for
 *  security-definer RPCs that read auth.uid()). */
export async function sb(env, path, { method = 'GET', body, prefer, auth } = {}) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: env.SUPABASE_SERVICE_KEY,
      Authorization: auth ? `Bearer ${auth}` : `Bearer ${env.SUPABASE_SERVICE_KEY}`,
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
  <contribution id="TICKET_ID">
  ...complete file contents...
  </contribution>
- One block per ticket, TICKET_ID exactly as given. No prose between blocks.
- After the last block, output exactly one sentinel on its own line:
  DONE      — every ticket in this batch is complete
  CONTINUE  — you ran out of space; the next batch resumes the remainder

${ticketBlocks}

END OF BATCH ${batchId} — remember: <contribution id="..."> blocks only, then DONE or CONTINUE.`;
}

/** Compact prefill for chat deep links (full prompt travels via clipboard). */
export function deepLinkPreamble(batchId) {
  return `You are contributing to Coffeestain widget batch ${batchId}. I will paste the full batch prompt next. Obey its OUTPUT CONTRACT strictly: reply with ONLY <contribution id="TICKET_ID">…file contents…</contribution> blocks, then a single sentinel line DONE or CONTINUE. Acknowledge with one short line and wait for the paste.`;
}

export function chatLinks(batchId) {
  const q = encodeURIComponent(deepLinkPreamble(batchId));
  return {
    chatgpt: `https://chatgpt.com/?q=${q}`,
    claude: `https://claude.ai/new?q=${q}`,
  };
}

/* ---------------- Task 1.4 · contribution envelope parser ---------------- */

/**
 * Extract <contribution id="X">…</contribution> blocks from a pasted model reply.
 * Legacy <stain id="X">…</stain> blocks are still accepted (backward compatible).
 * Tolerant of surrounding prose and whitespace; IDs are case-normalized.
 */
export function parseEnvelope(text) {
  const blocks = [];
  const re = /<(contribution|stain)\s+id\s*=\s*"([A-Za-z0-9][A-Za-z0-9._-]*)"\s*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    blocks.push({ id: m[2].toUpperCase(), body: m[3].replace(/^\r?\n/, '').replace(/\r?\n[ \t]*$/, '') });
  }
  const closeRe = /<\/(contribution|stain)>/gi;
  let lastEnd = 0, cm;
  while ((cm = closeRe.exec(text)) !== null) lastEnd = closeRe.lastIndex;
  const tail = text.slice(lastEnd);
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

/* ---------------- durable rate limit (Durable Object) ---------------- */

/**
 * Durable fixed-window counter backed by the RATE_LIMITER Durable Object
 * (coffeestain-ratelimit Worker). All requests for a key route to one object
 * instance, so the count is strongly consistent across isolates and survives
 * cold starts. Falls back to the in-memory bucket if the binding is absent
 * or the object call fails.
 */
export async function checkRate(env, key, limit, windowMs) {
  const ns = env && env.RATE_LIMITER;
  if (!ns) return rateLimited(key, limit, windowMs);
  try {
    const stub = ns.get(ns.idFromName(key));
    const resp = await stub.fetch(`https://rate-limit/check?limit=${limit}&window=${windowMs}`);
    const data = await resp.json();
    return !!data.limited;
  } catch {
    return rateLimited(key, limit, windowMs);
  }
}

/* ---------------- Phase 3 · auth helpers ---------------- */

/** Pull the bearer token off a Request (case-insensitive), or null. */
export function bearerFrom(request) {
  const h = request.headers.get('Authorization') || request.headers.get('authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : null;
}

/**
 * Verify a user's Supabase access token by calling GoTrue /auth/v1/user.
 * Returns { id, email } on success; throws on invalid/expired token.
 * Uses the service key as apikey but the USER token as the bearer, so GoTrue
 * authenticates the actual end-user (not the service).
 */
export async function authUser(env, userToken) {
  if (!userToken) throw new Error('missing bearer token');
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${userToken}` },
  });
  if (!res.ok) throw new Error(`auth verify failed (${res.status})`);
  const u = await res.json();
  if (!u || !u.id) throw new Error('auth verify returned no user id');
  return { id: u.id, email: u.email || null };
}
