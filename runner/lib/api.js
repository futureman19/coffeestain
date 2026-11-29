// Thin HTTP client for the runner API. All authed calls send X-Runner-Token.
// Network errors are thrown as NetworkError so the main loop can back off.
export class NetworkError extends Error {
  constructor(msg, cause) { super(msg); this.name = 'NetworkError'; this.cause = cause; }
}
export class ApiError extends Error {
  constructor(status, body) { super(`HTTP ${status}: ${JSON.stringify(body).slice(0, 200)}`); this.status = status; this.body = body; }
}

async function req(server, path, { method = 'GET', body, token, headers = {}, timeoutMs = 30_000, signal } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  if (signal) signal.addEventListener('abort', () => ctrl.abort(), { once: true });
  const h = { 'User-Agent': 'coffeestain-runner/0.1', ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (token) h['X-Runner-Token'] = token;
  try {
    const res = await fetch(server.replace(/\/$/, '') + path, {
      method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal,
    });
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    if (!res.ok) throw new ApiError(res.status, data);
    return data;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new NetworkError(`request to ${path} failed: ${e.message}`, e);
  } finally {
    clearTimeout(t);
  }
}

export const api = {
  enroll: (server, opts) => req(server, '/api/runner/enroll', { method: 'POST', body: {}, ...opts }),
  poll: (server, code, opts) => req(server, '/api/runner/poll', { method: 'POST', body: { code }, ...opts }),
  claim: (server, token, ticketIds, opts) => req(server, '/api/runner/claim', { method: 'POST', body: { ticket_ids: ticketIds }, token, ...opts }),
  heartbeat: (server, token, opts) => req(server, '/api/runner/heartbeat', { method: 'POST', body: {}, token, ...opts }),
  submit: (server, token, payload, opts) => req(server, '/api/submit', { method: 'POST', body: payload, token, timeoutMs: 120_000, ...opts }),
  release: (server, token, ticketIds, note, opts) => req(server, '/api/runner/release', { method: 'POST', body: { ticket_ids: ticketIds, note }, token, ...opts }),
  // feed returns the raw Response so the caller can stream SSE
  feedRaw: (server, token, signal) => fetch(server.replace(/\/$/, '') + '/api/runner/feed', {
    headers: { 'X-Runner-Token': token, Accept: 'text/event-stream', 'User-Agent': 'coffeestain-runner/0.1' },
    signal,
  }),
  raw: req,
};
