// Projects as first-class pages (the GoFundMe model): anyone proposes, shares
// the link, and once the proposal has enough real-handle votes it is *eligible*
// to receive tokens — computed from votes, never stored, so the threshold stays a knob.
import { sb } from './stain.mjs';

export const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{1,60}[a-z0-9])?$/;
/** Names that would collide with routes, system paths or confusing words. */
export const RESERVED_NAMES = new Set([
  'verify', 'api', 'anchors', 'assets', 'console', 'functions', 'og', 'projects', 'admin', 'www', 'mail',
  'static', 'widgets', 'demo', 'probe', 'current', 'all', 'new', 'app', 'apps', 'login', 'auth', 'settings',
]);

export function voteThreshold(env) {
  const n = Number(env.VOTE_THRESHOLD ?? 5);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 5;
}

/** A project can receive tokens when it is the yard's build or has cleared the vote threshold. */
export function isEligible(app, env) {
  if (!app) return false;
  return app.status === 'active' || (app.status === 'proposed' && (app.votes ?? 0) >= voteThreshold(env));
}

export function stageOf(app, env) {
  if (app.status === 'active') return 'building';
  if (app.status === 'shipped') return 'shipped';
  return isEligible(app, env) ? 'unlocked' : 'proposed';
}

export function slugify(s) {
  return String(s ?? '')
    .toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
}

/** Human ticket prefix from a project name: initials of its words, else the first two letters. */
export function ticketPrefix(name) {
  const words = String(name).split('-').filter(Boolean);
  let p = words.length >= 2 ? words.map((w) => w[0]).join('') : String(name).slice(0, 2);
  p = p.toUpperCase();
  return p.padEnd(2, 'X');
}

/** Next free `<PREFIX>-<NNN>` id for a project — ids are the global primary key, so they must not clash across projects. */
export async function nextTicketId(env, app, prefix) {
  const existing = await sb(env, `tickets?select=id,app_id&order=id.asc&limit=1000`);
  const rows = Array.isArray(existing) ? existing : [];
  let used = prefix;
  // another project already owns this prefix? append the smallest free digit
  if (rows.some((r) => r.app_id !== app.id && r.id.startsWith(prefix + '-'))) {
    for (let d = 2; d < 10; d++) {
      const cand = `${prefix}${d}`;
      if (!rows.some((r) => r.app_id !== app.id && r.id.startsWith(cand + '-'))) { used = cand; break; }
    }
  }
  const mine = rows.filter((r) => r.app_id === app.id && r.id.startsWith(used + '-'));
  const max = mine.reduce((m, r) => Math.max(m, parseInt(r.id.slice(used.length + 1), 10) || 0), 0);
  return `${used}-${String(max + 1).padStart(3, '0')}`;
}

export async function appCounts(env, appId) {
  const tickets = await sb(env, `tickets?app_id=eq.${appId}&select=status`);
  const stains = await sb(env, `stains?app_id=eq.${appId}&select=profile_id`);
  const c = { open: 0, claimed: 0, submitted: 0, merged: 0, rejected: 0 };
  for (const t of Array.isArray(tickets) ? tickets : []) if (t.status in c) c[t.status] += 1;
  const contributors = new Set((Array.isArray(stains) ? stains : []).map((s) => s.profile_id).filter(Boolean)).size;
  const planned = c.open + c.claimed + c.submitted + c.merged;
  return { ...c, contributors, planned };
}

export function summarize(app, env, counts, extra = {}) {
  const shipped = counts.merged;
  return {
    id: app.id,
    name: app.name,
    description: app.description ?? '',
    status: app.status,
    stage: stageOf(app, env),
    votes: app.votes ?? 0,
    threshold: voteThreshold(env),
    eligible: isEligible(app, env),
    link: app.link ?? '',
    created_at: app.created_at,
    counts: { ...counts, shipped, planned: Math.max(counts.planned, shipped) },
    ...extra,
  };
}
