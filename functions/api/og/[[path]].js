// Task 3.6 · GET /api/og/<handle>.png — per-handle dynamic OG share card.
// Renders the same deterministic ring as the site avatar (functions/lib/avatar.mjs)
// plus the shipmate's stats and latest anchor txid, rasterized with resvg-wasm.
// Font + wasm bytes are served as static assets under /og/ and fetched via the
// ASSETS binding (never bundled — keeps the function well under size limits).
import { sb, json, checkRate } from '../../lib/stain.mjs';
import { ringSvgGroup } from '../../lib/avatar.mjs';
import { Resvg, initWasm } from '@resvg/resvg-wasm';
// Static wasm module import — workerd FORBIDS runtime WebAssembly.compile
// ("Wasm code generation disallowed by embedder"), in dev AND production.
// Bundlers emit this as a separate compiled module on the worker.
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm';

const W = 1200, H = 630;
const HANDLE_RE = /^([a-z0-9_]{3,24})\.png$/;
const PROJECT_RE = /^project-([a-z0-9](?:[a-z0-9-]{1,60}[a-z0-9])?)\.png$/;

let wasmReady = null;   // module-level: one init per isolate
let fontCache = null;

async function ensureRuntime(env, origin) {
  const asset = async (path) => {
    if (env.ASSETS?.fetch) {
      const r = await env.ASSETS.fetch(new Request(origin + path));
      if (r.ok) return await r.arrayBuffer();
    }
    const r = await fetch(origin + path);
    if (!r.ok) throw new Error(`asset ${path} -> ${r.status}`);
    return await r.arrayBuffer();
  };
  if (!fontCache) {
    // resvg-wasm 2.x wants CUSTOM fonts as raw Uint8Array buffers under
    // `fontBuffers` — NOT `fontFiles` (that key is for local paths / system
    // fonts, a no-op in the WASM sandbox → renders blank text).
    fontCache = [
      new Uint8Array(await asset('/og/Fraunces-600.ttf')),
      new Uint8Array(await asset('/og/Inter-400.ttf')),
    ];
  }
  if (!wasmReady) wasmReady = initWasm(resvgWasm);
  await wasmReady;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

function buildSvg({ handle, count, ships, epochs, txid }) {
  const stats = `${count} contribution${count === 1 ? '' : 's'} · ${ships} ship${ships === 1 ? '' : 's'} · ${epochs} anchored epoch${epochs === 1 ? '' : 's'}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
  <radialGradient id="glow" cx="30%" cy="35%" r="75%">
    <stop offset="0%" stop-color="#2e2115"/>
    <stop offset="100%" stop-color="#120c07"/>
  </radialGradient>
</defs>
<rect width="${W}" height="${H}" fill="url(#glow)"/>
<g opacity="0.06" transform="translate(860, 330) scale(5.4) translate(-50, -50)">${ringSvgGroup(handle)}</g>
<rect x="0" y="0" width="${W}" height="6" fill="#d08c34"/>

<!-- avatar -->
<g transform="translate(96, 196) scale(2.4)">${ringSvgGroup(handle)}</g>

<!-- wordmark -->
<g transform="translate(856, 66) scale(0.52) translate(-50,-50)">${ringSvgGroup('coffeestain')}</g>
<text x="1104" y="76" font-family="Fraunces" font-size="30" font-weight="600" fill="#f4ece1" text-anchor="end" letter-spacing="1">COFFEESTAIN</text>

<!-- handle + stats -->
<text x="380" y="272" font-family="Fraunces" font-size="82" font-weight="600" fill="#f4ece1">/${esc(handle)}</text>
<text x="384" y="340" font-family="Inter" font-size="36" fill="#e0a54f">${esc(stats)}</text>
<text x="384" y="396" font-family="Inter" font-size="24" fill="#bda88d">every ring QA-gated, bot-merged, and notarized on Bitcoin SV</text>

<!-- anchor footer -->
<line x1="96" y1="492" x2="1104" y2="492" stroke="#3d2c1a" stroke-width="2"/>
<text x="96" y="546" font-family="Inter" font-size="24" fill="#bda88d">latest anchor</text>
<text x="290" y="546" font-family="Inter" font-size="24" fill="#7fb069">${txid ? esc(txid.slice(0, 32)) + '…' : 'pending — next epoch'}</text>
<text x="1104" y="546" font-family="Inter" font-size="24" fill="#bda88d" text-anchor="end">proof, not assertion</text>
</svg>`;
}

// ---- project share card (the GoFundMe page) ----
function wrap(text, maxChars, maxLines = 2) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) { lines.push(cur); cur = w; if (lines.length === maxLines) break; }
    else cur = (cur + ' ' + w).trim();
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines) {
    // mark truncation
    const joined = lines.join(' ');
    if (joined.length < String(text).trim().length - 2) lines[maxLines - 1] = lines[maxLines - 1].replace(/[.,;:!?]?$/, '') + '…';
  }
  return lines;
}

export function stageLine(app) {
  const votes = app.votes ?? 0;
  const c = app.counts || {};
  if (app.stage === 'building') return `Building now · ${c.shipped ?? 0} of ${c.planned ?? 0} components shipped · ${votes} vote${votes === 1 ? '' : 's'}`;
  if (app.stage === 'unlocked') return `Unlocked · open for tokens · ${votes} vote${votes === 1 ? '' : 's'} · ${c.planned ?? 0} component${(c.planned ?? 0) === 1 ? '' : 's'} to build`;
  if (app.stage === 'shipped') return `Launched · ${c.shipped ?? 0} components · anchored on Bitcoin SV`;
  return `Proposed · ${votes} of ${app.threshold ?? 5} votes to unlock`;
}

function buildProjectSvg({ app, line }) {
  const name = app.name.length > 30 ? app.name.slice(0, 29) + '…' : app.name;
  const [l1, l2] = wrap(app.description || '', 62, 2);
  const stageColor = { building: '#e0a54f', unlocked: '#7fb069', proposed: '#e0a54f', shipped: '#7fb069' }[app.stage] || '#e0a54f';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
  <radialGradient id="glow" cx="30%" cy="35%" r="75%">
    <stop offset="0%" stop-color="#2e2115"/>
    <stop offset="100%" stop-color="#120c07"/>
  </radialGradient>
</defs>
<rect width="${W}" height="${H}" fill="url(#glow)"/>
<rect x="0" y="0" width="${W}" height="${H}" fill="none"/>
<rect x="0" y="0" width="${W}" height="6" fill="#d08c34"/>

<!-- wordmark -->
<g transform="translate(856, 66) scale(0.52) translate(-50,-50)">${ringSvgGroup('coffeestain')}</g>
<text x="1104" y="76" font-family="Fraunces" font-size="30" font-weight="600" fill="#f4ece1" text-anchor="end" letter-spacing="1">COFFEESTAIN</text>
<text x="96" y="76" font-family="Inter" font-size="22" fill="#bda88d" letter-spacing="3">PROJECT</text>

<!-- name + pitch -->
<text x="96" y="232" font-family="Fraunces" font-size="${name.length > 22 ? 60 : 76}" font-weight="600" fill="#f4ece1">${esc(name)}</text>
<text x="96" y="300" font-family="Inter" font-size="30" fill="#e0a54f">${esc(l1 || '')}</text>
${l2 ? `<text x="96" y="340" font-family="Inter" font-size="30" fill="#e0a54f">${esc(l2)}</text>` : ''}

<!-- stage line -->
<line x1="96" y1="404" x2="1104" y2="404" stroke="#3d2c1a" stroke-width="2"/>
<text x="96" y="462" font-family="Inter" font-size="30" font-weight="600" fill="${stageColor}">${esc(line)}</text>

<!-- footer -->
<line x1="96" y1="516" x2="1104" y2="516" stroke="#3d2c1a" stroke-width="2"/>
<text x="96" y="566" font-family="Inter" font-size="22" fill="#d8c7a8">coffeestain.app/projects/${esc(app.name.length > 34 ? app.name.slice(0, 33) + '…' : app.name)}</text>
<text x="1104" y="566" font-family="Inter" font-size="22" fill="#bda88d" text-anchor="end">propose · vote · back with tokens</text>
</svg>`;
}

export async function onRequest({ request, env, params }) {
  if (request.method !== 'GET') return json({ error: 'GET only' }, { status: 405 });
  const seg = Array.isArray(params?.path) ? params.path.join('/') : String(params?.path ?? '');
  const pm = PROJECT_RE.exec(seg);
  if (pm) return await projectCard(request, env, pm[1]);
  const m = HANDLE_RE.exec(seg);
  if (!m) return json({ error: 'expected /api/og/<handle>.png' }, { status: 400 });
  const handle = m[1];

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `og:${ip}`, 60, 60_000)) return json({ error: 'rate limited' }, { status: 429 });

  try {
    // Fast path: static pre-rendered card (app/public/og/cards/<handle>.png).
    // Crawlers get an instant asset with no wasm cold-start — X's image
    // pipeline gives up on slow first fetches and does NOT retry cached cards.
    // Regenerate + redeploy when wall stats change; absent files fall through
    // to the live render. NOTE: the SPA _redirects catch-all makes missing
    // assets return index.html, so the content-type check is mandatory.
    if (env.ASSETS?.fetch) {
      const cached = await env.ASSETS.fetch(new Request(`${new URL(request.url).origin}/og/cards/${handle}.png`));
      const ctype = cached.headers.get('content-type') || '';
      if (cached.ok && ctype.includes('image/png')) {
        return new Response(cached.body, {
          headers: {
            'Content-Type': 'image/png',
            'Cache-Control': 'public, max-age=300, s-maxage=3600',
            'X-Handle': handle,
          },
        });
      }
    }

    const prof = await sb(env, `profiles_public?handle=eq.${handle}&select=handle`);
    if (!prof?.[0]) return json({ error: 'no shipmate sails under that handle' }, { status: 404 });
    const wall = await sb(env, `wall_entries?handle=eq.${handle}&select=app_name,epoch,anchor_txid&order=epoch.desc`);
    const entries = Array.isArray(wall) ? wall : [];
    const count = entries.length;
    const ships = new Set(entries.map((e) => e.app_name)).size;
    const epochs = new Set(entries.map((e) => e.epoch)).size;
    const txid = entries.map((e) => e.anchor_txid).find(Boolean) ?? null;

    const origin = new URL(request.url).origin;
    await ensureRuntime(env, origin);
    const svg = buildSvg({ handle, count, ships, epochs, txid });
    const resvg = new Resvg(svg, {
      background: '#120c07',
      fitTo: { mode: 'width', value: W },
      font: { fontBuffers: fontCache, defaultFontFamily: 'Inter', defaultFontSize: 24 },
    });
    const png = resvg.render().asPng();
    return new Response(png, {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=300, s-maxage=3600',
        'X-Handle': handle,
      },
    });
  } catch (e) {
    return json({ error: String(e?.message || e).slice(0, 300) }, { status: 500 });
  }
}

// GET /api/og/project-<name>.png — share card for a project page.
async function projectCard(request, env, name) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `og:${ip}`, 60, 60_000)) return json({ error: 'rate limited' }, { status: 429 });
  try {
    const rows = await sb(env, `apps?name=eq.${encodeURIComponent(name)}&select=*&limit=1`);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return json({ error: 'no such project' }, { status: 404 });
    const tickets = await sb(env, `tickets?app_id=eq.${row.id}&select=status`);
    const t = Array.isArray(tickets) ? tickets : [];
    const merged = t.filter((x) => x.status === 'merged').length;
    const planned = t.filter((x) => x.status !== 'rejected').length;
    const threshold = Number(env.VOTE_THRESHOLD ?? 5) || 5;
    const eligible = row.status === 'active' || (row.status === 'proposed' && (row.votes ?? 0) >= threshold);
    const stage = row.status === 'active' ? 'building' : row.status === 'shipped' ? 'shipped' : eligible ? 'unlocked' : 'proposed';
    const app = { name: row.name, description: row.description || '', votes: row.votes ?? 0, threshold, stage, counts: { shipped: merged, planned } };
    const origin = new URL(request.url).origin;
    await ensureRuntime(env, origin);
    const svg = buildProjectSvg({ app, line: stageLine(app) });
    const resvg = new Resvg(svg, {
      background: '#120c07',
      fitTo: { mode: 'width', value: W },
      font: { fontBuffers: fontCache, defaultFontFamily: 'Inter', defaultFontSize: 24 },
    });
    return new Response(resvg.render().asPng(), {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300, s-maxage=3600', 'X-Project': row.name },
    });
  } catch (e) {
    return json({ error: String(e?.message || e).slice(0, 300) }, { status: 500 });
  }
}
