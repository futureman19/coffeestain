// POST /api/runner/heartbeat — liveness + lease renewal. Body: { lease_ids?: [] }.
// Touches runners.last_heartbeat (reviving a dead runner that phones home),
// extends the runner's active leases, and reports which lease ids are still
// held (so the runner can drop work it lost). Also reaps expired state.
import { sb, json, runnerAuth, reapRunners, LEASE_TTL_MS } from '../../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });

  let runner;
  try { runner = await runnerAuth(env, request.headers.get('X-Runner-Token')); }
  catch (e) { return json({ error: 'runner auth failed: ' + String(e.message || e).slice(0, 120) }, { status: 401 }); }

  try {
    try { await reapRunners(env); } catch { /* non-fatal */ }
    const expires = new Date(Date.now() + LEASE_TTL_MS).toISOString();
    const mine = await sb(env, `leases?runner_id=eq.${runner.id}&select=id,ticket_id,expires_at`);
    // renew all leases this runner still holds
    for (const l of mine || []) {
      await sb(env, `leases?id=eq.${l.id}`, { method: 'PATCH', body: { expires_at: expires } });
    }
    return json({
      ok: true,
      runner_id: runner.id,
      status: runner.status,
      server_time: new Date().toISOString(),
      leases: (mine || []).map((l) => ({ id: l.id, ticket_id: l.ticket_id })),
      lease_expires: expires,
    });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
