// Phase 3 · per-handle Open Graph injection.
// Crawlers (Telegram, X, Slack…) don't execute JS, so the static index.html
// tags would show the generic card on /<handle> walls. For single-segment
// handle paths requested as HTML with a KNOWN handle, we fetch index.html
// from the asset pipeline and rewrite the share tags. Everything else falls
// through untouched (env.next()) — the SPA handles unknown handles client-side.
import { sb } from './lib/stain.mjs';

const RESERVED = new Set(['verify', 'api', 'anchors', 'assets', 'console', 'functions', 'og', 'index.html']);
const HANDLE_PATH = /^\/([a-z0-9_]{3,24})\/?$/;
const PROJECT_PATH = /^\/projects\/([a-z0-9](?:[a-z0-9-]{1,60}[a-z0-9])?)\/?$/;
const VOTE_THRESHOLD_DEFAULT = 5;

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function swap(html, pattern, replacement) {
  return html.replace(pattern, replacement);
}

/** One-line stage summary for a project — mirrors the catalog's wording. */
export function projectStageLine(row, tickets, threshold) {
  const merged = tickets.filter((t) => t === 'merged').length;
  const planned = tickets.filter((t) => t !== 'rejected').length;
  const votes = row.votes ?? 0;
  if (row.status === 'active') return `Building now · ${merged} of ${planned} components shipped · ${votes} vote${votes === 1 ? '' : 's'}`;
  if (row.status === 'shipped') return `Launched · ${merged} components · anchored on Bitcoin SV`;
  if (votes >= threshold) return `Unlocked · open for tokens · ${votes} vote${votes === 1 ? '' : 's'}`;
  return `Proposed · ${votes} of ${threshold} votes to unlock`;
}

export function injectProjectTags(html, { origin, name, tagline, line }) {
  const url = `${origin}/projects/${name}`;
  const image = `${origin}/api/og/project-${name}.png`;
  const title = `${name} · Coffeestain project`;
  const desc = `${tagline}${tagline ? ' — ' : ''}${line}. Back it with a vote or donated tokens at coffeestain.app.`;
  let out = html;
  out = swap(out, /<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  out = swap(out, /(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${esc(desc)}$2`);
  out = swap(out, /(<link\s+rel="canonical"\s+href=")[^"]*(")/, `$1${esc(url)}$2`);
  out = swap(out, /(<meta\s+property="og:title"\s+content=")[^"]*(")/, `$1${esc(title)}$2`);
  out = swap(out, /(<meta\s+property="og:description"\s+content=")[^"]*(")/s, `$1${esc(desc)}$2`);
  out = swap(out, /(<meta\s+property="og:url"\s+content=")[^"]*(")/, `$1${esc(url)}$2`);
  out = swap(out, /(<meta\s+property="og:image"\s+content=")[^"]*(")/, `$1${esc(image)}$2`);
  out = swap(out, /(<meta\s+property="og:type"\s+content=")[^"]*(")/, `$1website$2`);
  out = swap(out, /(<meta\s+name="twitter:card"\s+content=")[^"]*(")/, `$1summary_large_image$2`);
  out = swap(out, /(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, `$1${esc(title)}$2`);
  out = swap(out, /(<meta\s+name="twitter:description"\s+content=")[^"]*(")/s, `$1${esc(desc)}$2`);
  out = swap(out, /(<meta\s+name="twitter:image"\s+content=")[^"]*(")/, `$1${esc(image)}$2`);
  return out;
}

export function injectWallTags(html, { origin, handle, count, ships }) {
  const url = `${origin}/${handle}`;
  const image = `${origin}/api/og/${handle}.png`;
  const title = `/${handle} · Coffeestain`;
  const desc = `${count} contribution${count === 1 ? '' : 's'} across ${ships} ship${ships === 1 ? '' : 's'} — every ring QA-gated, bot-merged, and notarized on Bitcoin SV.`;
  let out = html;
  out = swap(out, /<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  out = swap(out, /(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${esc(desc)}$2`);
  out = swap(out, /(<link\s+rel="canonical"\s+href=")[^"]*(")/, `$1${esc(url)}$2`);
  out = swap(out, /(<meta\s+property="og:title"\s+content=")[^"]*(")/, `$1${esc(title)}$2`);
  out = swap(out, /(<meta\s+property="og:description"\s+content=")[^"]*(")/s, `$1${esc(desc)}$2`);
  out = swap(out, /(<meta\s+property="og:url"\s+content=")[^"]*(")/, `$1${esc(url)}$2`);
  out = swap(out, /(<meta\s+property="og:image"\s+content=")[^"]*(")/, `$1${esc(image)}$2`);
  out = swap(out, /(<meta\s+name="twitter:card"\s+content=")[^"]*(")/, `$1summary_large_image$2`);
  out = swap(out, /(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, `$1${esc(title)}$2`);
  out = swap(out, /(<meta\s+name="twitter:description"\s+content=")[^"]*(")/s, `$1${esc(desc)}$2`);
  out = swap(out, /(<meta\s+name="twitter:image"\s+content=")[^"]*(")/, `$1${esc(image)}$2`);
  return out;
}

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const accept = request.headers.get('accept') || '';
    const ua = request.headers.get('user-agent') || '';
    // Link-preview crawlers (Twitterbot, TelegramBot, Slackbot…) often send NO
    // Accept header or */* — gate on the path + known row instead, treating
    // any of these as a document request. Humans get the identical SPA body.
    const CRAWLER = /(Twitterbot|TelegramBot|Slackbot|Slack-ImgProxy|Discordbot|facebookexternalhit|WhatsApp|LinkedInBot|Embedly|iframely|Showyoubot|outbrain|Pinterestbot|redditbot|Googlebot|bingbot|Applebot|mattermost|vkShare|bitlybot|tumblr)/i;
    const wantsDoc = accept.includes('text/html') || accept.includes('*/*') || accept === '' || CRAWLER.test(ua);
    if (wantsDoc) {
      const pm = PROJECT_PATH.exec(url.pathname);
      if (pm) {
        const name = pm[1];
        try {
          const rows = await sb(env, `apps?name=eq.${encodeURIComponent(name)}&select=id,name,description,votes,status&limit=1`);
          const row = Array.isArray(rows) ? rows[0] : null;
          if (row) {
            const tickets = await sb(env, `tickets?app_id=eq.${row.id}&select=status`);
            const statuses = (Array.isArray(tickets) ? tickets : []).map((t) => t.status);
            const threshold = Number(env.VOTE_THRESHOLD ?? VOTE_THRESHOLD_DEFAULT) || VOTE_THRESHOLD_DEFAULT;
            const line = projectStageLine(row, statuses, threshold);
            const asset = await env.ASSETS.fetch(new Request(`${url.origin}/index.html`));
            const html = injectProjectTags(await asset.text(), { origin: url.origin, name, tagline: row.description || '', line });
            return new Response(html, {
              status: 200,
              headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60' },
            });
          }
        } catch {
          // fall through to the SPA — it renders its own honest "no such project" page
        }
      }
    }
    const m = HANDLE_PATH.exec(url.pathname);
    if (m && !RESERVED.has(m[1]) && wantsDoc) {
      const handle = m[1];
      try {
        const prof = await sb(env, `profiles_public?handle=eq.${handle}&select=handle`);
        if (prof?.[0]) {
          const wall = await sb(env, `wall_entries?handle=eq.${handle}&select=app_name`);
          const entries = Array.isArray(wall) ? wall : [];
          const count = entries.length;
          const ships = new Set(entries.map((e) => e.app_name)).size;
          const asset = await env.ASSETS.fetch(new Request(`${url.origin}/index.html`));
          const html = injectWallTags(await asset.text(), { origin: url.origin, handle, count, ships });
          return new Response(html, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60' },
          });
        }
      } catch {
        // fall through to the SPA — it renders its own honest "no shipmate" page
      }
    }
  }
  return next();
}
