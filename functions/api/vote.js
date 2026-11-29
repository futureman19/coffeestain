// POST /api/vote — cast a vote via the cast_vote RPC (one per identity).
// Body: { app_id?, guest_key? }. app_id defaults to the single active app.
// A valid user bearer → weight-1 vote bound to auth.uid(); otherwise the
// guest_key records a weight-0 ghost vote (upgraded when the ghost signs up
// and votes again). The RPC is idempotent per identity, so repeat votes are
// safe and apps.votes is always recomputed from the votes table.
import { sb, json, checkRate, bearerFrom } from '../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `vote:${ip}`, 20, 60_000)) return json({ error: 'rate limited — one vote at a time' }, { status: 429 });

  try {
    let body = {};
    try { body = (await request.json()) || {}; } catch { /* body optional */ }
    let appId = body.app_id;
    if (!appId) {
      const apps = await sb(env, 'apps?status=eq.active&select=id&order=created_at.asc&limit=1');
      appId = apps?.[0]?.id;
    }
    if (!appId) return json({ error: 'no active app' }, { status: 404 });

    const userToken = bearerFrom(request);
    const guestKey = typeof body.guest_key === 'string' ? body.guest_key.slice(0, 64) : null;
    if (!userToken && !guestKey) return json({ error: 'signed-out votes need a guest_key' }, { status: 400 });

    // Forward the user JWT when present so cast_vote sees auth.uid();
    // otherwise the service key runs it as a guest vote.
    const res = await sb(env, 'rpc/cast_vote', {
      method: 'POST',
      body: { p_app: appId, p_guest_key: guestKey },
      ...(userToken ? { auth: userToken } : {}),
    });
    return json({ ok: true, app_id: appId, votes: res, counted: !!userToken });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
