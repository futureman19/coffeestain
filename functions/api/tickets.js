// POST /api/tickets — a member adds a component to a project that can receive
// tokens (the yard's build, or a proposal that has unlocked). Body:
// { app_id, title, spec }. The spec may be plain English: the batch prompt wraps
// it with design tokens, sandbox rules and the output contract; the donor's model
// does the rest. This is what lets a community proposal grow without the yard.
import { sb, json, checkRate, bearerFrom, authUser } from '../lib/stain.mjs';
import { isEligible, voteThreshold, slugify, ticketPrefix, nextTicketId } from '../lib/projects.mjs';

const MAX = { title: 80, spec: 4000 };
const MAX_OPEN_PER_PROJECT = 12;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clip = (s, n) => String(s ?? '').trim().slice(0, n);

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `ticket:${ip}`, 10, 3600_000)) return json({ error: 'rate limited — a few components per hour' }, { status: 429 });

  try {
    const body = (await request.json().catch(() => ({}))) || {};

    const userToken = bearerFrom(request);
    if (!userToken) return json({ error: 'sign in to add a component', code: 'signin' }, { status: 401 });
    const user = await authUser(env, userToken);
    const prof = await sb(env, `profiles?id=eq.${user.id}&select=handle&limit=1`);
    const handle = Array.isArray(prof) && prof[0] ? prof[0].handle : null;
    if (!handle) return json({ error: 'pick a handle first', code: 'handle' }, { status: 403 });

    const appId = String(body.app_id ?? '');
    if (!UUID_RE.test(appId)) return json({ error: 'app_id must be a project id' }, { status: 400 });
    const rows = await sb(env, `apps?id=eq.${appId}&select=*&limit=1`);
    const app = Array.isArray(rows) ? rows[0] : null;
    if (!app) return json({ error: 'no such project' }, { status: 404 });
    if (!isEligible(app, env)) {
      const need = Math.max(0, voteThreshold(env) - (app.votes ?? 0));
      return json({ error: `“${app.name}” hasn't unlocked yet — it needs ${need} more vote${need === 1 ? '' : 's'}`, code: 'locked' }, { status: 403 });
    }

    const title = clip(body.title, MAX.title);
    const spec = clip(body.spec, MAX.spec);
    if (title.length < 3 || spec.length < 20) return json({ error: 'give the component a title and say what it should do (20+ characters)', field: 'spec' }, { status: 400 });

    const open = await sb(env, `tickets?app_id=eq.${app.id}&status=eq.open&select=id`);
    if (Array.isArray(open) && open.length >= MAX_OPEN_PER_PROJECT) {
      return json({ error: 'enough open work for now — let the donors catch up first' }, { status: 429 });
    }

    const id = await nextTicketId(env, app, ticketPrefix(app.name));
    let slotPath = `widgets/${app.name}/${slugify(title) || id.toLowerCase()}/index.html`;
    const taken = await sb(env, `tickets?app_id=eq.${app.id}&slot_path=eq.${encodeURIComponent(slotPath)}&select=id&limit=1`);
    if (Array.isArray(taken) && taken[0]) slotPath = `widgets/${app.name}/${slugify(title)}-${id.toLowerCase()}/index.html`;

    const inserted = await sb(env, 'tickets', {
      method: 'POST',
      body: { id, app_id: app.id, slot_path: slotPath, spec_md: spec, status: 'open' },
      prefer: 'return=representation',
    });
    const ticket = Array.isArray(inserted) ? inserted[0] : inserted;
    return json({ ok: true, ticket: { id: ticket.id, slot_path: ticket.slot_path, status: 'open' } });
  } catch (e) {
    const msg = String(e.message || e);
    if (/auth verify failed/.test(msg)) return json({ error: 'sign in to add a component', code: 'signin' }, { status: 401 });
    return json({ error: msg.slice(0, 300) }, { status: 500 });
  }
}
