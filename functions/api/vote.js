// POST /api/vote — bump the active app's vote counter via the increment_votes RPC.
// Body: { app_id } optional (defaults to the single active app).
import { sb, json, checkRate } from '../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `vote:${ip}`, 20, 60_000)) return json({ error: 'rate limited — one vote at a time' }, { status: 429 });

  try {
    let appId;
    try { appId = (await request.json())?.app_id; } catch { /* body optional */ }
    if (!appId) {
      const apps = await sb(env, 'apps?status=eq.active&select=id&order=created_at.asc&limit=1');
      appId = apps?.[0]?.id;
    }
    if (!appId) return json({ error: 'no active app' }, { status: 404 });

    const res = await sb(env, 'rpc/increment_votes', { method: 'POST', body: { p_app: appId } });
    return json({ ok: true, app_id: appId, votes: res });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
