// POST /api/runner/claim — an authenticated runner leases open ticket(s).
// Body: { ticket_ids?: string[] (default: any open, ≤5) }. Reaps stale leases
// first, then leases the tickets to this runner and returns the batch prompt
// (same generator the Normie console uses). Sets tickets → 'claimed'.
import { sb, json, checkRate, runnerAuth, reapRunners, buildBatchPrompt, LEASE_TTL_MS } from '../../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `rclaim:${ip}`, 30, 60_000)) return json({ error: 'rate limited' }, { status: 429 });

  let runner;
  try { runner = await runnerAuth(env, request.headers.get('X-Runner-Token')); }
  catch (e) { return json({ error: 'runner auth failed: ' + String(e.message || e).slice(0, 120) }, { status: 401 }); }

  let body; try { body = await request.json(); } catch { body = {}; }
  const wantIds = Array.isArray(body?.ticket_ids) ? body.ticket_ids.filter((x) => typeof x === 'string').slice(0, 5) : [];

  try {
    // opportunistic reap so expired tickets are back in the pool
    try { await reapRunners(env); } catch { /* non-fatal */ }

    const app = (await sb(env, 'apps?status=eq.active&select=*&order=created_at.asc&limit=1'))?.[0];
    if (!app) return json({ error: 'no active app' }, { status: 404 });

    const sel = wantIds.length
      ? `tickets?id=in.(${wantIds.join(',')})&status=eq.open&select=*`
      : `tickets?status=eq.open&app_id=eq.${app.id}&select=*&order=created_at.asc&limit=5`;
    let open = await sb(env, sel);
    if (wantIds.length) open = (open || []).filter((t) => t.app_id === app.id);
    open = (open || []).slice(0, 5);
    if (!open.length) return json({ ok: true, claimed: [], batch_id: null, prompt: null, message: 'no open tickets' });

    const batchId = crypto.randomUUID();
    const expires = new Date(Date.now() + LEASE_TTL_MS).toISOString();
    const leased = [];
    for (const t of open) {
      // atomic-ish claim: only lease if still open (guards against races)
      const upd = await sb(env, `tickets?id=eq.${t.id}&status=eq.open`, {
        method: 'PATCH', body: { status: 'claimed', batch_id: batchId, claimed_at: new Date().toISOString() },
        prefer: 'return=representation',
      });
      if (!upd?.[0]) continue; // someone else got it
      await sb(env, 'leases?select=id', {
        method: 'POST',
        body: { ticket_id: t.id, runner_id: runner.id, batch_id: batchId, expires_at: expires },
      });
      leased.push(t);
    }
    if (!leased.length) return json({ ok: true, claimed: [], batch_id: null, prompt: null, message: 'tickets were claimed by another runner' });

    const prompt = buildBatchPrompt({ app, batchId, tickets: leased });
    return json({
      ok: true,
      batch_id: batchId,
      runner_id: runner.id,
      claimed: leased.map((t) => ({ id: t.id, slot_path: t.slot_path })),
      lease_expires: expires,
      prompt,
      links: null,
    });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
