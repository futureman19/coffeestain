// POST /api/propose — a member proposes a project (the GoFundMe model).
// Body: { name, tagline, pitch, link?, first_component: { title, spec } }
// Creates the app (status proposed), its FIRST component ticket — so the project
// is buildable the moment it unlocks, with nothing required from the yard — and
// casts the proposer's own vote. Anyone may then rally votes; at the threshold
// the project opens for tokens on its own.
import { sb, json, checkRate, bearerFrom, authUser } from '../lib/stain.mjs';
import { NAME_RE, RESERVED_NAMES, slugify, ticketPrefix, nextTicketId } from '../lib/projects.mjs';

const MAX = { tagline: 140, pitch: 6000, link: 300, title: 80, spec: 4000 };
const MAX_OPEN_PROPOSALS_PER_MEMBER = 3;
const clip = (s, n) => String(s ?? '').trim().slice(0, n);

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, { status: 405 });
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (await checkRate(env, `propose:${ip}`, 5, 3600_000)) return json({ error: 'rate limited — a few proposals per hour' }, { status: 429 });

  try {
    const body = (await request.json().catch(() => ({}))) || {};

    // members only: signed in + handle claimed
    const userToken = bearerFrom(request);
    if (!userToken) return json({ error: 'sign in to propose a project', code: 'signin' }, { status: 401 });
    const user = await authUser(env, userToken);
    const prof = await sb(env, `profiles?id=eq.${user.id}&select=handle&limit=1`);
    const handle = Array.isArray(prof) && prof[0] ? prof[0].handle : null;
    if (!handle) return json({ error: 'pick a handle first — proposals carry a name', code: 'handle' }, { status: 403 });

    const name = slugify(body.name);
    if (!NAME_RE.test(name) || RESERVED_NAMES.has(name)) {
      return json({ error: 'name: 3–60 characters, lowercase letters, digits and dashes', field: 'name' }, { status: 400 });
    }
    const tagline = clip(body.tagline, MAX.tagline);
    if (tagline.length < 8) return json({ error: 'one-liner: at least 8 characters', field: 'tagline' }, { status: 400 });
    const pitch = clip(body.pitch, MAX.pitch);
    if (pitch.length < 30) return json({ error: 'pitch: say what it is and why it matters (30+ characters)', field: 'pitch' }, { status: 400 });
    const link = clip(body.link, MAX.link);
    if (link && !/^https?:\/\/[^\s]{3,}$/.test(link)) return json({ error: 'link must be an http(s) URL', field: 'link' }, { status: 400 });
    const fc = body.first_component || {};
    const title = clip(fc.title, MAX.title);
    const spec = clip(fc.spec, MAX.spec);
    if (title.length < 3 || spec.length < 20) {
      return json({ error: 'first component: give it a title and say what it should do (20+ characters)', field: 'spec' }, { status: 400 });
    }

    // membership brake: a member keeps at most N proposals collecting votes at once
    // plus a 24h per-handle cooldown to prevent proposal spam
    if (await checkRate(env, `propose:handle:${handle}`, 1, 86400_000)) {
      return json({ error: 'one proposal per handle every 24 hours — rally votes for your current one first' }, { status: 429 });
    }
    const mine = await sb(env, `apps?proposed_by=eq.${user.id}&status=eq.proposed&select=id`);
    if (Array.isArray(mine) && mine.length >= MAX_OPEN_PROPOSALS_PER_MEMBER) {
      return json({ error: `you already have ${MAX_OPEN_PROPOSALS_PER_MEMBER} proposals collecting votes — rally votes for those first` }, { status: 429 });
    }
    const dupe = await sb(env, `apps?name=eq.${encodeURIComponent(name)}&select=id&limit=1`);
    if (Array.isArray(dupe) && dupe[0]) return json({ error: 'a project with that name already exists', field: 'name' }, { status: 409 });

    const inserted = await sb(env, 'apps', {
      method: 'POST',
      body: { name, description: tagline, pitch, link, status: 'proposed', proposed_by: user.id },
      prefer: 'return=representation',
    });
    const app = Array.isArray(inserted) ? inserted[0] : inserted;
    if (!app?.id) throw new Error('project insert returned no row');

    const id = await nextTicketId(env, app, ticketPrefix(name));
    const slotPath = `widgets/${name}/${slugify(title) || 'component-1'}/index.html`;
    await sb(env, 'tickets', {
      method: 'POST',
      body: { id, app_id: app.id, slot_path: slotPath, spec_md: spec, status: 'open' },
    });

    // the proposer's own vote (weight 1 — they are a member)
    const votes = await sb(env, 'rpc/cast_vote', { method: 'POST', body: { p_app: app.id, p_guest_key: null }, auth: userToken });

    return json({ ok: true, app: { id: app.id, name: app.name, votes }, url: `/projects/${app.name}` });
  } catch (e) {
    const msg = String(e.message || e);
    if (/auth verify failed/.test(msg)) return json({ error: 'sign in to propose a project', code: 'signin' }, { status: 401 });
    return json({ error: msg.slice(0, 300) }, { status: 500 });
  }
}
