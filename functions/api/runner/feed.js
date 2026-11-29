// GET /api/runner/feed — Server-Sent Events stream of ticket offers (Task 5.1).
// The runner consumes this with a fetch-based client (so it can send the
// X-Runner-Token header). Emits an initial `offers` event, a `ping` keep-alive
// every ~20s, and closes after a bounded window so the runner reconnects —
// keeps each Function invocation short while still being a real SSE feed.
import { sb, runnerAuth, reapRunners } from '../../lib/stain.mjs';

const WINDOW_MS = 55_000;   // close the stream after this; client reconnects
const TICK_MS = 20_000;

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') {
    return new Response('GET only', { status: 405 });
  }
  let runner;
  try { runner = await runnerAuth(env, request.headers.get('X-Runner-Token')); }
  catch (e) { return new Response('runner auth failed', { status: 401 }); }

  const encoder = new TextEncoder();
  let closed = false;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event, data) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); }
        catch { closed = true; }
      };
      const offers = async () => {
        try {
          const open = await sb(env, `tickets?status=eq.open&select=id,slot_path&order=created_at.asc&limit=5`);
          send('offers', { count: open?.length || 0, tickets: (open || []).map((t) => t.id) });
        } catch { /* transient */ }
      };

      send('hello', { runner_id: runner.id, name: runner.name, reconnect_ms: WINDOW_MS });
      await offers();

      const started = Date.now();
      const timer = setInterval(async () => {
        if (closed) { clearInterval(timer); return; }
        try { await reapRunners(env); } catch { /* non-fatal */ }
        // touch our own heartbeat so a long-lived feed keeps us alive
        try {
          await sb(env, `runners?id=eq.${runner.id}`, { method: 'PATCH', body: { last_heartbeat: new Date().toISOString(), status: 'alive' } });
        } catch { /* ignore */ }
        await offers();
        if (Date.now() - started >= WINDOW_MS) {
          send('reconnect', { reason: 'window' });
          clearInterval(timer);
          closed = true;
          try { controller.close(); } catch { /* already closed */ }
        }
      }, TICK_MS);

      request.signal.addEventListener('abort', () => {
        clearInterval(timer);
        closed = true;
        try { controller.close(); } catch { /* already closed */ }
      });
    },
    cancel() { closed = true; },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'Connection': 'keep-alive',
    },
  });
}
