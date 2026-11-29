// /api/claim — resolve a saved claim URL (GET) or adopt a contribution (POST).
//
// GET  ?token=<uuid>          → public, read-only metadata (never other tokens).
// POST {token}  + user session → authenticated: backfill stains.profile_id for the
//                               submission behind the token, so the contributor's
//                               ghost work flies onto their /<handle> wall.
import { sb, json, checkRate, bearerFrom, authUser } from '../lib/stain.mjs';

export async function onRequest({ request, env }) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

  if (request.method === 'GET') {
    if (await checkRate(env, `claim:${ip}`, 60, 60_000)) return json({ error: 'rate limited' }, { status: 429 });
    const token = new URL(request.url).searchParams.get('token') || '';
    if (!token) return json({ error: 'missing token parameter' }, { status: 400 });
    if (!/^[0-9a-fA-F-]{36}$/.test(token)) return json({ error: `token must be a uuid (got ${token.length} chars)` }, { status: 400 });
    try {
      const rows = await sb(env, `submissions?claim_token=eq.${token}&select=id,ticket_id,status,created_at,pr_number`);
      const row = rows?.[0];
      if (!row) return json({ error: 'no submission for that claim token' }, { status: 404 });
      return json({ claim_token: token, submission: row });
    } catch (e) {
      return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
    }
  }

  if (request.method === 'POST') {
    if (await checkRate(env, `claimw:${ip}`, 20, 60_000)) return json({ error: 'rate limited' }, { status: 429 });
    const tok = bearerFrom(request);
    let uid;
    try {
      ({ id: uid } = await authUser(env, tok));
    } catch (e) {
      return json({ error: 'auth required: ' + String(e.message || e).slice(0, 120) }, { status: 401 });
    }
    let body;
    try { body = await request.json(); } catch { body = {}; }
    const claimToken = (body && body.token) || '';
    if (!/^[0-9a-fA-F-]{36}$/.test(claimToken)) return json({ error: 'token must be a uuid' }, { status: 400 });
    try {
      const subs = await sb(env, `submissions?claim_token=eq.${claimToken}&select=id,status`);
      const sub = subs?.[0];
      if (!sub) return json({ error: 'no submission for that claim token' }, { status: 404 });
      const updated = await sb(env,
        `stains?submission_id=eq.${sub.id}&profile_id=is.null&select=id`,
        { method: 'PATCH', body: { profile_id: uid }, prefer: 'return=representation' });
      const claimed = Array.isArray(updated) ? updated.length : 0;
      const prof = await sb(env, `profiles_public?id=eq.${uid}&select=handle,avatar_seed`);
      return json({ ok: true, claimed, handle: prof?.[0]?.handle ?? null, submission_status: sub.status });
    } catch (e) {
      return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
    }
  }

  return json({ error: 'GET or POST only' }, { status: 405 });
}
