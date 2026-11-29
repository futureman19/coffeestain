// POST /api/runner/reap — cron-gated reaper entry point. The coffeestain-ratelimit
// Worker's scheduled() handler calls this every minute with the shared secret.
// Expires stale leases (reopening their tickets), marks silent runners dead, and
// sends one revive email per death. Idempotent.
import { json, reapRunners } from '../../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const secret = request.headers.get('x-reap-secret') || '';
  if (!env.REAP_SECRET || secret !== env.REAP_SECRET) {
    return json({ error: 'forbidden' }, { status: 403 });
  }
  try {
    const out = await reapRunners(env);
    return json({ ok: true, ...out, at: new Date().toISOString() });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
