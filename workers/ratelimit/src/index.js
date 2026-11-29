// Coffeestain durable rate limiter — a Durable Object counter.
// All requests for a given key route to ONE object instance (idFromName),
// so the increment is strongly consistent and survives cold starts. This is
// the security-relevant abuse boundary for the Phase 1 API; KV was rejected
// because its eventual consistency lets distributed bursts evade the limit.

export class RateLimiter {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const limit = Math.max(1, parseInt(url.searchParams.get('limit') || '10', 10) || 10);
    const windowMs = Math.max(1000, parseInt(url.searchParams.get('window') || '60000', 10) || 60000);
    const now = Date.now();
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const key = `c:${windowStart}`;

    const cur = (await this.state.storage.get(key)) || 0;
    if (cur >= limit) {
      return Response.json({ limited: true, count: cur });
    }
    const next = cur + 1;
    await this.state.storage.put(key, next);

    // Opportunistically drop expired windows so storage doesn't grow forever.
    if (next === 1) {
      const all = await this.state.storage.list();
      for (const k of all.keys()) {
        const ws = parseInt(k.slice(2), 10);
        if (Number.isFinite(ws) && ws < windowStart) await this.state.storage.delete(k);
      }
    }
    return Response.json({ limited: false, count: next });
  }
}

export default {
  fetch() {
    return new Response('coffeestain rate limiter (Durable Object)\n', {
      headers: { 'content-type': 'text/plain' },
    });
  },

  // Phase 5 · cron reaper. Pages Functions can't run on a schedule, so this
  // Worker's cron trigger (every minute) pings the app's reap endpoint, which
  // expires stale leases, marks silent runners dead, and sends revive emails.
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const base = (env.APP_URL || 'https://www.coffeestain.app').replace(/\/$/, '');
        await fetch(`${base}/api/runner/reap`, {
          method: 'POST',
          headers: { 'x-reap-secret': env.REAP_SECRET || '', 'content-type': 'application/json' },
        });
      } catch { /* best-effort; next tick retries */ }
    })());
  },
};
