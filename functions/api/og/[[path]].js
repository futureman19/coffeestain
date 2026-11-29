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
<g transform="translate(1004, 66) scale(0.52) translate(-50,-50)">${ringSvgGroup('coffeestain')}</g>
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

export async function onRequest({ request, env, params }) {
  if (request.method !== 'GET') return json({ error: 'GET only' }, { status: 405 });
  const seg = Array.isArray(params?.path) ? params.path.join('/') : String(params?.path ?? '');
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
