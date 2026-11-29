// POST /api/runner/revive — the signed-in owner re-arms a dead runner.
// Body: { runner_id } + user bearer. Ownership-gated. Resets status→alive,
// clears the revive guard, and returns the one-command re-arm hint. (The runner
// token is unchanged and still lives on the donor's machine; restarting
// `coffeestain connect` also auto-revives via heartbeat.)
import { sb, json, checkRate, bearerFrom, authUser } from '../../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `rrevive:${ip}`, 20, 60_000)) return json({ error: 'rate limited' }, { status: 429 });

  let uid;
  try { ({ id: uid } = await authUser(env, bearerFrom(request))); }
  catch (e) { return json({ error: 'auth required: ' + String(e.message || e).slice(0, 120) }, { status: 401 }); }

  let body; try { body = await request.json(); } catch { return json({ error: 'invalid JSON' }, { status: 400 }); }
  const runnerId = typeof body?.runner_id === 'string' ? body.runner_id : '';
  if (!/^[0-9a-f-]{36}$/i.test(runnerId)) return json({ error: 'bad runner_id' }, { status: 400 });

  try {
    const rows = await sb(env, `runners?id=eq.${runnerId}&select=id,profile_id,name,status`);
    const r = rows?.[0];
    if (!r) return json({ error: 'no such runner' }, { status: 404 });
    if (r.profile_id !== uid) return json({ error: 'not your runner' }, { status: 403 });

    await sb(env, `runners?id=eq.${runnerId}`, {
      method: 'PATCH',
      body: { status: 'alive', revive_sent_at: null, last_heartbeat: new Date().toISOString() },
    });
    return json({ ok: true, runner_id: runnerId, name: r.name, rearm: 'coffeestain connect' });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
