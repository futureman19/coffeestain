// POST /api/runner/enroll — start device-code enrollment for a runner.
// Returns a short code + verify URL; the human opens the URL, signs in, and
// approves (binding the runner to their handle). No auth required to start.
import { sb, json, checkRate } from '../../lib/stain.mjs';

const CODE_TTL_MS = 10 * 60_000;

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `renroll:${ip}`, 10, 60_000)) return json({ error: 'rate limited' }, { status: 429 });

  try {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    // human-typeable base32-ish code (no ambiguous chars)
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let code = '';
    for (const b of bytes) code += alphabet[b % alphabet.length];
    const expires = new Date(Date.now() + CODE_TTL_MS).toISOString();

    await sb(env, 'runner_enrollments?select=code', {
      method: 'POST',
      body: { code, status: 'pending', expires_at: expires },
      prefer: 'return=representation',
    });
    const site = (env.SITE_URL || new URL(request.url).origin).replace(/\/$/, '');
    return json({ code, verify_url: `${site}/#runner/${code}`, expires_at: expires });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, { status: 500 });
  }
}
