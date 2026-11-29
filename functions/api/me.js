// GET /api/me — return the caller's profile (handle/avatar) for a valid session.
// Verifies the user's Supabase access token, then reads profiles_public (no email).
import { sb, json, checkRate, bearerFrom, authUser } from '../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: 'GET only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `me:${ip}`, 60, 60_000)) return json({ error: 'rate limited' }, { status: 429 });

  const token = bearerFrom(request);
  if (!token) return json({ error: 'missing bearer token' }, { status: 401 });
  let uid;
  try {
    ({ id: uid } = await authUser(env, token));
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 120) }, { status: 401 });
  }

  try {
    // profiles_public only exposes non-null handles; fall back to profiles for
    // the pre-handle state so the UI knows the profile exists but needs a handle.
    let prof = await sb(env, `profiles_public?id=eq.${uid}&select=id,handle,avatar_seed,created_at`);
    let hasHandle = !!(prof && prof[0]);
    if (!hasHandle) {
      const raw = await sb(env, `profiles?id=eq.${uid}&select=id,handle,avatar_seed,created_at`);
      prof = raw;
    }
    const row = (prof && prof[0]) || null;
    // count this identity's stains (glory) once a handle exists
    let stains = 0, apps = 0;
    if (row) {
      const s = await sb(env, `stains?profile_id=eq.${uid}&select=app_id`);
      stains = Array.isArray(s) ? s.length : 0;
      apps = Array.isArray(s) ? new Set(s.map((x) => x.app_id)).size : 0;
    }
    return json({ id: uid, profile: row, has_handle: hasHandle, stains, apps });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
