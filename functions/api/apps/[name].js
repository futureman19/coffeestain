// GET /api/apps/<name> — one project's page data: pitch, progress, the work
// (tickets by status), the ship's log (contributions with handles) and — when
// the caller is signed in — whether they already voted.
import { sb, json, checkRate, bearerFrom, authUser } from '../../lib/stain.mjs';
import { summarize, appCounts, voteThreshold } from '../../lib/projects.mjs';

export async function onRequest({ request, env, params }) {
  if (request.method !== 'GET') return json({ error: 'GET only' }, { status: 405 });
  const name = String(Array.isArray(params?.name) ? params.name[0] : params?.name ?? '');
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `app:${ip}`, 120, 60_000)) return json({ error: 'rate limited' }, { status: 429 });
  try {
    const rows = await sb(env, `apps?name=eq.${encodeURIComponent(name)}&select=*&limit=1`);
    const app = Array.isArray(rows) ? rows[0] : null;
    if (!app) return json({ error: 'no such project' }, { status: 404 });

    const counts = await appCounts(env, app.id);
    const tickets = await sb(
      env,
      `tickets?app_id=eq.${app.id}&select=id,slot_path,spec_md,status,created_at&order=id.asc`,
    );
    const log = await sb(
      env,
      `wall_entries?app_name=eq.${encodeURIComponent(app.name)}&select=stain_id,handle,avatar_seed,slot_path,source,epoch,commit_hash,anchor_txid,created_at&order=created_at.desc&limit=60`,
    );

    let proposed_by = null;
    if (app.proposed_by) {
      const p = await sb(env, `profiles_public?id=eq.${app.proposed_by}&select=handle`);
      proposed_by = Array.isArray(p) && p[0] ? p[0].handle : null;
    }

    let my_vote = null;
    const token = bearerFrom(request);
    if (token) {
      try {
        const u = await authUser(env, token);
        const v = await sb(env, `votes?app_id=eq.${app.id}&profile_id=eq.${u.id}&select=weight&limit=1`);
        my_vote = Array.isArray(v) && v.length > 0;
      } catch {
        my_vote = null;
      }
    }

    return json({
      threshold: voteThreshold(env),
      app: summarize(app, env, counts, { pitch: app.pitch ?? '', proposed_by }),
      tickets: Array.isArray(tickets) ? tickets : [],
      log: Array.isArray(log) ? log : [],
      my_vote,
    });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
