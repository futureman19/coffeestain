// POST /api/runner/release — give back leased tickets the runner couldn't finish
// (continue-nudges exhausted). Body: { ticket_ids: string[], note?: string }.
// Deletes this runner's leases on those tickets and reopens them (status→open)
// with the partial note attached so the next donor sees where it stalled.
import { sb, json, runnerAuth } from '../../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  let runner;
  try { runner = await runnerAuth(env, request.headers.get('X-Runner-Token')); }
  catch (e) { return json({ error: 'runner auth failed: ' + String(e.message || e).slice(0, 120) }, { status: 401 }); }

  let body; try { body = await request.json(); } catch { return json({ error: 'invalid JSON' }, { status: 400 }); }
  const ids = Array.isArray(body?.ticket_ids) ? body.ticket_ids.filter((x) => typeof x === 'string').slice(0, 10) : [];
  const note = typeof body?.note === 'string' ? body.note.slice(0, 500) : null;
  if (!ids.length) return json({ error: 'ticket_ids required' }, { status: 400 });

  try {
    let released = 0;
    for (const id of ids) {
      // only release leases THIS runner holds
      const lease = await sb(env, `leases?ticket_id=eq.${encodeURIComponent(id)}&runner_id=eq.${runner.id}&select=id`);
      if (lease?.[0]) {
        await sb(env, `leases?id=eq.${lease[0].id}`, { method: 'DELETE' });
        const t = await sb(env, `tickets?id=eq.${encodeURIComponent(id)}&select=status`);
        if (t?.[0]?.status === 'claimed') {
          await sb(env, `tickets?id=eq.${encodeURIComponent(id)}`,
            { method: 'PATCH', body: { status: 'open', batch_id: null, claimed_at: null, runner_note: note } });
        }
        released++;
      }
    }
    return json({ ok: true, released });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
