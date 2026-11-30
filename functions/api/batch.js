// GET /api/batch?app=current|<name>|<id> — claim the next ≤5 open tickets of a
// project and return the server-rendered batch prompt (Task 1.2/1.3).
// 'current' = the yard's build. Any other project must be eligible to receive
// tokens (the yard's build, or a proposal that cleared the vote threshold).
import { sb, json, buildBatchPrompt, chatLinks, checkRate, MAX_BATCH, STALE_CLAIM_HOURS } from '../lib/stain.mjs';
import { isEligible, voteThreshold } from '../lib/projects.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function onRequest({ request, env }) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `batch:${ip}`, 12, 60_000)) return json({ error: 'rate limited — slow down' }, { status: 429 });
  const appParam = new URL(request.url).searchParams.get('app') || 'current';

  try {
    // 1) resolve the project
    let app;
    if (appParam === 'current') {
      const apps = await sb(env, 'apps?status=eq.active&select=*&order=created_at.asc&limit=1');
      app = apps?.[0];
      if (!app) return json({ error: 'no active app' }, { status: 404 });
    } else {
      const key = encodeURIComponent(appParam.slice(0, 64));
      const filter = UUID_RE.test(appParam) ? `id=eq.${key}` : `name=eq.${key}`;
      const apps = await sb(env, `apps?${filter}&select=*&limit=1`);
      app = Array.isArray(apps) ? apps[0] : null;
      if (!app) return json({ error: 'no such project' }, { status: 404 });
      if (!isEligible(app, env)) {
        const need = Math.max(0, voteThreshold(env) - (app.votes ?? 0));
        return json({ error: `“${app.name}” hasn't unlocked yet — it needs ${need} more vote${need === 1 ? '' : 's'} before it can receive tokens`, code: 'locked' }, { status: 403 });
      }
    }

    // 2) reopen stale claims (abandoned batches)
    const staleBefore = new Date(Date.now() - STALE_CLAIM_HOURS * 3600_000).toISOString();
    await sb(env, `tickets?status=eq.claimed&claimed_at=lt.${staleBefore}`, {
      method: 'PATCH', body: { status: 'open', batch_id: null, claimed_at: null },
    });

    // 3) pick up to MAX_BATCH open tickets (stable order)
    const open = await sb(env, `tickets?app_id=eq.${app.id}&status=eq.open&select=id&order=id.asc&limit=${MAX_BATCH}`);
    if (!open?.length) {
      return json({ app, batch_id: null, tickets: [], prompt: null, links: null, message: 'no open tickets — the batch is empty or all claimed; try again after stale claims expire' });
    }

    // 4) claim them (guard status=open so concurrent batches can't double-claim)
    const batchId = crypto.randomUUID();
    const ids = open.map((t) => t.id);
    const claimed = await sb(env, `tickets?id=in.(${ids.join(',')})&status=eq.open&select=*&order=id.asc`, {
      method: 'PATCH',
      body: { status: 'claimed', batch_id: batchId, claimed_at: new Date().toISOString() },
      prefer: 'return=representation',
    });
    if (!claimed?.length) return json({ error: 'claim race — retry' }, { status: 409 });

    // 5) render the prompt server-side (Task 1.3)
    const prompt = buildBatchPrompt({ app, batchId, tickets: claimed });
    return json({ app, batch_id: batchId, tickets: claimed.map((t) => ({ id: t.id, slot_path: t.slot_path })), prompt, links: chatLinks(batchId) });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
