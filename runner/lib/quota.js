// Task 5.3 · failure taxonomy. Classify an engine/network failure so the loop
// can react: quota → sleep until reset; network → exponential backoff;
// crash/unknown → let the supervisor restart. Also parse a reset window from
// common CLI/rate-limit messages, defaulting to 6h per the plan.
export const DEFAULT_QUOTA_RESET_MS = 6 * 60 * 60 * 1000; // 6h

export const KIND = { QUOTA: 'quota', NETWORK: 'network', CRASH: 'crash', AUTH: 'auth', OK: 'ok' };

const QUOTA_RE = /(rate.?limit|quota|too many requests|429|usage limit|exceeded your current|insufficient_quota|billing|retry.?after|reset(?:s|in|ting)? (?:in|at)|try again (?:in|later))/i;
const NETWORK_RE = /(network|econnreset|econnrefused|etimedout|getaddrinfo|socket hang up|fetch failed|temporary failure|tls|timeout)/i;
// Auth failures must HALT the runner (retrying just churns claims forever).
const AUTH_RE = /(not logged in|please (?:log ?in|run \/login|log out and sign in)|sign in again|unauthorized|401|invalid api key|authentication failed|access token could not be refreshed)/i;

/** Parse "resets in 3h", "retry after 300 seconds", "try again in 45m" → ms. */
export function parseResetMs(text) {
  const t = String(text || '');
  // retry-after style: seconds
  let m = /retry.?after[:\s]+(\d+)\s*(s|sec|seconds)?/i.exec(t);
  if (m) return Math.max(1000, parseInt(m[1], 10) * 1000);
  // "in 3h30m", "in 45m", "in 90s", "in 2 hours"
  m = /(?:resets?|retry|try again|available)\s*(?:in|at)?\s*([0-9]+)\s*(h|hr|hour|hours|m|min|minute|minutes|s|sec|second|seconds)/i.exec(t);
  if (m) {
    const n = parseInt(m[1], 10);
    const unit = m[2].toLowerCase();
    if (unit.startsWith('h')) return n * 3600_000;
    if (unit.startsWith('m')) return n * 60_000;
    return n * 1000;
  }
  // bare "3h30m"
  const hh = /(\d+)\s*h/i.exec(t), mm = /(\d+)\s*m(?!s)/i.exec(t);
  if (hh || mm) return (hh ? parseInt(hh[1], 10) * 3600_000 : 0) + (mm ? parseInt(mm[1], 10) * 60_000 : 0);
  return null;
}

/** Classify a thrown error and/or engine output into a KIND + reset hint. */
export function classify({ err, stdout = '', stderr = '', exitCode = 0 } = {}) {
  const hay = [err?.message, err?.name, stdout, stderr].filter(Boolean).join(' \n ');
  const isNetErr = err && (err.name === 'NetworkError' || NETWORK_RE.test(err.message || ''));
  if (isNetErr && !QUOTA_RE.test(hay)) return { kind: KIND.NETWORK, resetMs: null, detail: err.message };
  if (AUTH_RE.test(hay)) return { kind: KIND.AUTH, resetMs: null, detail: (hay.match(AUTH_RE) || [])[0] };
  if (QUOTA_RE.test(hay)) {
    const resetMs = parseResetMs(hay) ?? DEFAULT_QUOTA_RESET_MS;
    return { kind: KIND.QUOTA, resetMs, detail: (hay.match(QUOTA_RE) || [])[0] };
  }
  if (err) return { kind: err.name === 'ApiError' && err.status >= 500 ? KIND.NETWORK : KIND.CRASH, resetMs: null, detail: err.message };
  if (exitCode !== 0) return { kind: KIND.CRASH, resetMs: null, detail: `engine exit ${exitCode}` };
  return { kind: KIND.OK, resetMs: null, detail: '' };
}

/** Exponential backoff with jitter, capped. attempt is 0-based. */
export function backoffMs(attempt, { base = 1000, cap = 60_000 } = {}) {
  const exp = Math.min(cap, base * 2 ** Math.max(0, attempt));
  return Math.round(exp / 2 + Math.random() * (exp / 2));
}
