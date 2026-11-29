// POST /api/runner/approve — the signed-in human approves a pending enrollment.
// Body: { code, name? } + user bearer. Creates the runners row bound to their
// profile, generates the runner token (stores only its hash), and stashes the
// plaintext token on the enrollment for the CLI's one-time poll.
import { sb, json, checkRate, bearerFrom, authUser, sha256hex, newRunnerToken } from '../../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `rapprove:${ip}`, 20, 60_000)) return json({ error: 'rate limited' }, { status: 429 });

  let uid;
  try { ({ id: uid } = await authUser(env, bearerFrom(request))); }
  catch (e) { return json({ error: 'auth required: ' + String(e.message || e).slice(0, 120) }, { status: 401 }); }

  let body; try { body = await request.json(); } catch { return json({ error: 'invalid JSON' }, { status: 400 }); }
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
  const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 40) : 'brewer';
  if (!/^[A-Z0-9]{6,12}$/.test(code)) return json({ error: 'bad code' }, { status: 400 });

  try {
    const rows = await sb(env, `runner_enrollments?code=eq.${code}&select=*`);
    const e = rows?.[0];
    if (!e) return json({ error: 'no such code' }, { status: 404 });
    if (e.status !== 'pending') return json({ error: `enrollment is '${e.status}'` }, { status: 409 });
    if (new Date(e.expires_at).getTime() < Date.now()) {
      await sb(env, `runner_enrollments?code=eq.${code}`, { method: 'PATCH', body: { status: 'expired' } });
      return json({ error: 'enrollment expired — run connect again' }, { status: 410 });
    }

    const token = newRunnerToken();
    const token_hash = await sha256hex(token);
    const created = await sb(env, 'runners?select=id,name', {
      method: 'POST',
      body: { profile_id: uid, name, token_hash, status: 'alive', last_heartbeat: new Date().toISOString() },
      prefer: 'return=representation',
    });
    const runner = created?.[0];
    if (!runner) return json({ error: 'runner insert failed' }, { status: 500 });

    await sb(env, `runner_enrollments?code=eq.${code}`, {
      method: 'PATCH',
      body: { status: 'approved', runner_id: runner.id, runner_token: token },
    });
    return json({ ok: true, runner_id: runner.id, name: runner.name });
  } catch (err) {
    return json({ error: String(err.message || err).slice(0, 300) }, { status: 500 });
  }
}
