// GET /api/claim?token=<uuid> — resolve a saved claim URL to its submission.
// Read-only; returns minimal, non-sensitive metadata (never the claim tokens of
// other submissions). Used by the "save this link" glory-adoption flow (Phase 2+).
import { sb, json, checkRate } from '../lib/stain.mjs';

export async function onRequest({ request, env }) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `claim:${ip}`, 60, 60_000)) return json({ error: 'rate limited' }, { status: 429 });

  const token = new URL(request.url).searchParams.get('token') || '';
  if (!token) return json({ error: 'missing token parameter' }, { status: 400 });
  if (!/^[0-9a-fA-F-]{36}$/.test(token)) return json({ error: `token must be a uuid (got ${token.length} chars)` }, { status: 400 });

  try {
    const rows = await sb(env, `submissions?claim_token=eq.${token}&select=id,ticket_id,status,created_at,pr_number`);
    const row = rows?.[0];
    if (!row) return json({ error: 'no submission for that claim token' }, { status: 404 });
    return json({ claim_token: token, submission: row });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
