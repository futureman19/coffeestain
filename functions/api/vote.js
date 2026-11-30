// POST /api/vote — cast a vote via the cast_vote RPC (one per member).
// Body: { app_id }. Voting is MEMBERS-ONLY (owner rule, 2026-11-30): the caller
// must be signed in with a claimed handle, so the threshold can only ever be
// reached by real members — no guest / 0-weight votes are accepted any more.
// The RPC is idempotent per identity; apps.votes is recomputed from the votes table.
import { sb, json, checkRate, bearerFrom, authUser } from '../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `vote:${ip}`, 20, 60_000)) return json({ error: 'rate limited — one vote at a time' }, { status: 429 });

  try {
    let body = {};
    try { body = (await request.json()) || {}; } catch { /* body optional */ }
    const appId = typeof body.app_id === 'string' ? body.app_id : '';
    if (!appId) return json({ error: 'app_id required' }, { status: 400 });

    const userToken = bearerFrom(request);
    if (!userToken) return json({ error: 'sign in to vote — votes are members-only', code: 'signin' }, { status: 401 });
    const user = await authUser(env, userToken);
    const prof = await sb(env, `profiles?id=eq.${user.id}&select=handle&limit=1`);
    const handle = Array.isArray(prof) && prof[0] ? prof[0].handle : null;
    if (!handle) return json({ error: 'pick a handle first — votes are members-only', code: 'handle' }, { status: 403 });

    // Forward the user JWT so cast_vote sees auth.uid() and counts weight 1.
    const res = await sb(env, 'rpc/cast_vote', { method: 'POST', body: { p_app: appId, p_guest_key: null }, auth: userToken });
    return json({ ok: true, app_id: appId, votes: res, counted: true, handle });
  } catch (e) {
    const msg = String(e.message || e);
    if (/auth verify failed/.test(msg)) return json({ error: 'sign in to vote — votes are members-only', code: 'signin' }, { status: 401 });
    return json({ error: msg.slice(0, 300) }, { status: 500 });
  }
}
