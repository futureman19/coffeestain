// GET /api/apps — every project with its computed stage and progress.
// Stages: building (the yard's build) · unlocked (votes >= threshold → can receive tokens)
//         · proposed (collecting votes) · shipped.
import { sb, json, checkRate } from '../../lib/stain.mjs';
import { summarize, appCounts, voteThreshold } from '../../lib/projects.mjs';

const ORDER = { building: 0, unlocked: 1, proposed: 2, shipped: 3 };

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: 'GET only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `apps:${ip}`, 60, 60_000)) return json({ error: 'rate limited' }, { status: 429 });
  try {
    const rows = await sb(env, 'apps?select=*&order=created_at.asc&limit=100');
    const apps = [];
    for (const app of Array.isArray(rows) ? rows : []) {
      apps.push(summarize(app, env, await appCounts(env, app.id)));
    }
    apps.sort(
      (a, b) =>
        ORDER[a.stage] - ORDER[b.stage] ||
        b.votes - a.votes ||
        String(a.created_at).localeCompare(String(b.created_at)),
    );
    return json({ threshold: voteThreshold(env), apps });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
