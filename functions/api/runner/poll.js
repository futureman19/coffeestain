// POST /api/runner/poll — CLI long-polls this after /enroll.
// Body: { code }. Returns { status } where status is pending | approved | expired.
// On approved, the one-time runner_token is returned and then nulled so it can
// only be fetched once (by the CLI that started the enrollment).
import { sb, json, checkRate } from '../../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `rpoll:${ip}`, 120, 60_000)) return json({ error: 'rate limited' }, { status: 429 });

  let body; try { body = await request.json(); } catch { return json({ error: 'invalid JSON' }, { status: 400 }); }
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
  if (!/^[A-Z0-9]{6,12}$/.test(code)) return json({ error: 'bad code' }, { status: 400 });

  try {
    const rows = await sb(env, `runner_enrollments?code=eq.${code}&select=*`);
    const e = rows?.[0];
    if (!e) return json({ status: 'expired', error: 'no such code' });
    if (new Date(e.expires_at).getTime() < Date.now() && e.status === 'pending') {
      await sb(env, `runner_enrollments?code=eq.${code}`, { method: 'PATCH', body: { status: 'expired' } });
      return json({ status: 'expired' });
    }
    if (e.status !== 'approved') return json({ status: e.status });

    // approved — hand over the token once, then null it
    const token = e.runner_token;
    await sb(env, `runner_enrollments?code=eq.${code}`, { method: 'PATCH', body: { runner_token: null } });
    const runner = e.runner_id ? (await sb(env, `runners?id=eq.${e.runner_id}&select=id,name`))?.[0] : null;
    return json({ status: 'approved', runner_token: token, runner_id: e.runner_id, name: runner?.name ?? 'brewer' });
  } catch (err) {
    return json({ error: String(err.message || err).slice(0, 300) }, { status: 500 });
  }
}
