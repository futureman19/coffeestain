// POST /api/submit — paste-back endpoint (Task 1.4 server half).
// Body: { stain_text, model_name?, summary? }. Authoritative parse + validation;
// one submissions row per <stain id> block; matched tickets move to 'submitted'.
import { sb, json, parseEnvelope, rateLimited, MAX_ENVELOPE_BYTES, MAX_STAIN_BYTES } from '../lib/stain.mjs';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (rateLimited(`submit:${ip}`, 10, 60_000)) return json({ error: 'rate limited — slow down' }, { status: 429 });

  let payload;
  try { payload = await request.json(); } catch { return json({ error: 'invalid JSON body' }, { status: 400 }); }
  const stainText = typeof payload?.stain_text === 'string' ? payload.stain_text : '';
  if (!stainText) return json({ error: 'stain_text is required' }, { status: 400 });
  if (stainText.length > MAX_ENVELOPE_BYTES) return json({ error: `paste too large (>${MAX_ENVELOPE_BYTES} chars)` }, { status: 413 });

  try {
    const { blocks, sentinel } = parseEnvelope(stainText);
    if (!blocks.length) return json({ error: 'no <stain id="..."> blocks found — paste the model reply exactly as given' }, { status: 422 });

    // validate ids against live ticket state
    const ids = [...new Set(blocks.map((b) => b.id))];
    const tickets = await sb(env, `tickets?id=in.(${ids.join(',')})&select=id,status,app_id`);
    const byId = new Map((tickets || []).map((t) => [t.id, t]));

    const results = [];
    for (const block of blocks) {
      const ticket = byId.get(block.id);
      if (!ticket) { results.push({ ticket_id: block.id, ok: false, error: 'unknown ticket id' }); continue; }
      if (!['open', 'claimed'].includes(ticket.status)) {
        results.push({ ticket_id: block.id, ok: false, error: `ticket is '${ticket.status}', not accepting submissions` });
        continue;
      }
      if (block.body.length > MAX_STAIN_BYTES) { results.push({ ticket_id: block.id, ok: false, error: `widget too large (>${MAX_STAIN_BYTES} chars)` }); continue; }
      if (block.body.length < 32) { results.push({ ticket_id: block.id, ok: false, error: 'widget suspiciously small (<32 chars)' }); continue; }

      const inserted = await sb(env, 'submissions?select=id,claim_token,ticket_id', {
        method: 'POST',
        body: {
          ticket_id: block.id,
          stain_envelope: block.body,
          model_name: typeof payload.model_name === 'string' ? payload.model_name.slice(0, 100) : null,
          summary: typeof payload.summary === 'string' ? payload.summary.slice(0, 500) : null,
          status: 'validated',
        },
        prefer: 'return=representation',
      });
      const row = inserted?.[0];
      if (!row) { results.push({ ticket_id: block.id, ok: false, error: 'insert failed' }); continue; }
      await sb(env, `tickets?id=eq.${block.id}&status=in.(open,claimed)`, { method: 'PATCH', body: { status: 'submitted' } });
      results.push({ ticket_id: block.id, ok: true, submission_id: row.id, claim_token: row.claim_token });
    }

    return json({ ok: results.some((r) => r.ok), sentinel, results });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
