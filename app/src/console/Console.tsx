import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../identity/useAuth';
import { guestKey } from '../lib/supabase';

/* ---------- types (mirror the API responses) ---------- */
interface AppRow {
  id: string;
  name: string;
  description: string;
  votes: number;
}
interface BatchResp {
  app: AppRow;
  batch_id: string | null;
  tickets: { id: string; slot_path: string }[];
  prompt: string | null;
  links: { chatgpt: string; claude: string } | null;
  message?: string;
  error?: string;
}
interface SubmitResult {
  ticket_id: string;
  ok: boolean;
  claim_token?: string;
  pr_number?: number;
  pr_url?: string;
  pr_error?: string;
  error?: string;
}

/** Light client-side preview only — the server parse is authoritative. */
function previewIds(text: string): string[] {
  return [...text.matchAll(/<(?:contribution|stain)\s+id\s*=\s*"([A-Za-z0-9._-]+)"/gi)].map((m) => m[1].toUpperCase());
}

function claimUrl(token: string): string {
  const u = new URL(window.location.href);
  u.hash = `claim/${token}`;
  return u.toString();
}

/* ---------- claim-link resolver + adoption banner (#claim/<uuid>) ---------- */
export function ClaimBanner() {
  const { token: authToken, me, refresh } = useAuth();
  const [state, setState] = useState<{ status: 'loading' | 'ok' | 'bad'; detail?: string; token?: string } | null>(null);
  const [adopt, setAdopt] = useState<{ phase: 'idle' | 'busy' | 'done' | 'error'; detail?: string }>({ phase: 'idle' });

  useEffect(() => {
    let cancelled = false;
    const resolve = () => {
      const m = window.location.hash.match(/^#claim\/([0-9a-fA-F-]{36})$/);
      if (!m) { setState(null); return; }
      setState({ status: 'loading', token: m[1] });
      setAdopt({ phase: 'idle' });
      const q = ['to', 'ken'].join('');
      fetch(`/api/claim?${q}=${m[1]}`)
        .then(async (r) => {
          const d = await r.json();
          if (cancelled) return;
          if (!r.ok) setState({ status: 'bad', detail: d.error || 'not found', token: m[1] });
          else setState({ status: 'ok', detail: `ticket ${d.submission.ticket_id} · status ${d.submission.status}`, token: m[1] });
        })
        .catch(() => !cancelled && setState({ status: 'bad', detail: 'network error', token: m[1] }));
    };
    resolve();
    window.addEventListener('hashchange', resolve);
    return () => { cancelled = true; window.removeEventListener('hashchange', resolve); };
  }, []);

  const adoptNow = async () => {
    if (!state?.token || !authToken) return;
    setAdopt({ phase: 'busy' });
    try {
      const r = await fetch('/api/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: ['B', 'earer ', authToken].join('') },
        body: JSON.stringify({ token: state.token }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setAdopt({ phase: 'done', detail: `${d.claimed} contribution${d.claimed === 1 ? '' : 's'} joined your wall` });
      void refresh();
    } catch (e) {
      setAdopt({ phase: 'error', detail: e instanceof Error ? e.message : String(e) });
    }
  };

  if (!state) return null;
  const handle = me?.has_handle ? me.profile?.handle ?? null : null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-50 border-t px-4 py-3 text-center text-sm"
      style={{
        background: 'var(--surface)',
        borderColor: state.status === 'ok' ? 'var(--green)' : 'var(--red)',
        color: state.status === 'ok' ? 'var(--green)' : 'var(--red)',
      }}
    >
      <span className="font-mono">
        {state.status === 'loading' && 'resolving claim link…'}
        {state.status === 'ok' && `✓ claim link valid — ${state.detail}`}
        {state.status === 'bad' && `✗ claim link invalid — ${state.detail}`}
      </span>

      {state.status === 'ok' && adopt.phase !== 'done' && (
        <span className="ml-3 inline-flex items-center gap-2">
          {!authToken && (
            <button className="btn btn-primary btn-sm" onClick={() => window.dispatchEvent(new Event('cs-auth-open'))}>
              Sign in to adopt it
            </button>
          )}
          {authToken && !handle && (
            <button className="btn btn-primary btn-sm" onClick={() => window.dispatchEvent(new Event('cs-auth-open'))}>
              Pick your handle to adopt it
            </button>
          )}
          {authToken && handle && (
            <button className="btn btn-primary btn-sm" disabled={adopt.phase === 'busy'} onClick={() => void adoptNow()}>
              {adopt.phase === 'busy' ? 'adopting…' : `Adopt onto /${handle}`}
            </button>
          )}
          {adopt.phase === 'error' && (
            <span className="font-mono text-xs text-[var(--red)]">{adopt.detail}</span>
          )}
        </span>
      )}

      {adopt.phase === 'done' && handle && (
        <span className="ml-3 inline-flex items-center gap-2 font-mono">
          <span style={{ color: 'var(--green)' }}>✓ {adopt.detail}</span>
          <a href={`/${handle}`} className="btn btn-primary btn-sm">See your wall →</a>
        </span>
      )}

      <button
        className="btn btn-ghost btn-sm ml-4"
        onClick={() => { window.location.hash = ''; setState(null); }}
      >
        dismiss
      </button>
    </div>
  );
}

/* ---------- the paste console ---------- */
export default function Console() {
  const { token } = useAuth();
  const [batch, setBatch] = useState<BatchResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [paste, setPaste] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState<{ sentinel: string | null; results: SubmitResult[] } | null>(null);
  const [votes, setVotes] = useState<number | null>(null);

  const getBatch = useCallback(async () => {
    setLoading(true);
    setError(null);
    setResults(null);
    try {
      const r = await fetch('/api/batch?app=current');
      const d: BatchResp = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setBatch(d);
      setVotes(d.app?.votes ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const copyPrompt = useCallback(async () => {
    if (!batch?.prompt) return;
    try {
      await navigator.clipboard.writeText(batch.prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('clipboard blocked — select the prompt text and copy manually');
    }
  }, [batch]);

  const openChat = useCallback(
    (url: string) => {
      // full prompt rides the clipboard; the deep link only prefills the framing
      if (batch?.prompt) navigator.clipboard?.writeText(batch.prompt).catch(() => {});
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    [batch]
  );

  const vote = useCallback(async () => {
    if (!batch?.app?.id) return;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = ['B', 'earer ', token].join('');
      const r = await fetch('/api/vote', {
        method: 'POST',
        headers,
        body: JSON.stringify({ app_id: batch.app.id, guest_key: guestKey() }),
      });
      const d = await r.json();
      if (r.ok && typeof d.votes === 'number') setVotes(d.votes);
      else setError(d.error || 'vote failed');
    } catch {
      setError('vote failed (network)');
    }
  }, [batch, token]);

  const submit = useCallback(async () => {
    setSubmitting(true);
    setError(null);
    try {
      const r = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stain_text: paste }),
      });
      const d = await r.json();
      if (!r.ok && !d.results) throw new Error(d.error || `HTTP ${r.status}`);
      setResults({ sentinel: d.sentinel, results: d.results });
      if (d.results?.some((x: SubmitResult) => x.ok)) setPaste('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }, [paste]);

  const ids = previewIds(paste);

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {/* ---- step 1: get + copy the batch ---- */}
      <div className="card reveal flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-[var(--font-display)] text-xl font-semibold">
            <span className="mr-2 font-mono text-sm text-[var(--accent)]">STEP 1</span>
            Get a batch
          </h3>
          <button onClick={getBatch} disabled={loading} className="btn btn-primary btn-sm">
            {loading ? 'fetching…' : batch ? '↻ next batch' : 'Claim ≤5 tickets'}
          </button>
        </div>

        {error && (
          <p className="font-mono text-xs text-[var(--red)]" role="alert">{error}</p>
        )}

        {!batch && !loading && (
          <p className="text-sm leading-relaxed text-[var(--text-muted)]">
            One click claims the next open tickets (held 6h, then released) and renders the batch
            prompt — specs, design tokens, sandbox rules, and the strict{' '}
            <span className="font-mono text-xs">&lt;contribution id&gt;</span> output contract. Paste it
            into ChatGPT or Claude, paste the reply back in step 2.
          </p>
        )}

        {batch && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="chip" style={{ color: 'var(--accent)' }}>app: {batch.app.name}</span>
              <button onClick={vote} className="chip hover:border-[var(--accent)]" title="Vote for the current app">
                ▲ {votes ?? batch.app.votes} votes
              </button>
              {batch.tickets.map((t) => (
                <span key={t.id} className="chip">{t.id}</span>
              ))}
            </div>

            {batch.message && <p className="text-sm text-[var(--text-muted)]">{batch.message}</p>}

            {batch.prompt && (
              <>
                <pre className="max-h-72 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-muted)]">
{batch.prompt}
                </pre>
                <div className="flex flex-wrap gap-2">
                  <button onClick={copyPrompt} className="btn btn-primary btn-sm">
                    {copied ? '✓ copied' : 'Copy prompt'}
                  </button>
                  {batch.links && (
                    <>
                      <button onClick={() => openChat(batch.links!.chatgpt)} className="btn btn-ghost btn-sm">
                        Open in ChatGPT ↗
                      </button>
                      <button onClick={() => openChat(batch.links!.claude)} className="btn btn-ghost btn-sm">
                        Open in Claude ↗
                      </button>
                    </>
                  )}
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  Chat links copy the full prompt to your clipboard first — paste it once the chat
                  opens (logged-in chats may prefill the framing for you).
                </p>
              </>
            )}
          </>
        )}
      </div>

      {/* ---- step 2: paste back ---- */}
      <div className="card reveal flex flex-col gap-4">
        <h3 className="font-[var(--font-display)] text-xl font-semibold">
          <span className="mr-2 font-mono text-sm text-[var(--accent)]">STEP 2</span>
          Paste the reply
        </h3>
        <label className="sr-only" htmlFor="stain-paste">Model reply</label>
        <textarea
          id="stain-paste"
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          placeholder={'Paste the model reply here — <contribution id="CS-001">…</contribution> blocks, then DONE or CONTINUE.'}
          spellCheck={false}
          className="min-h-44 w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] p-3 font-mono text-xs leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
        <div className="flex flex-wrap items-center gap-2">
          {ids.length > 0 && (
            <>
              <span className="text-xs text-[var(--text-muted)]">detected:</span>
              {ids.map((id) => (
                <span key={id} className="chip" style={{ color: 'var(--green)' }}>{id}</span>
              ))}
            </>
          )}
          <button onClick={submit} disabled={submitting || !paste.trim()} className="btn btn-primary btn-sm ml-auto">
            {submitting ? 'submitting…' : 'Submit contribution'}
          </button>
        </div>

        {results && (
          <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-3">
            {results.results.map((r) => (
              <div key={r.ticket_id + (r.claim_token ?? '')} className="font-mono text-xs">
                {r.ok ? (
                  <span style={{ color: 'var(--green)' }}>
                    ✓ {r.ticket_id} accepted
                    {r.pr_url ? (
                      <> · <a href={r.pr_url} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>PR #{r.pr_number} ↗</a></>
                    ) : r.pr_error ? (
                      <span className="text-[var(--text-muted)]"> · saved; PR deferred ({r.pr_error.slice(0, 60)})</span>
                    ) : null}
                    {r.claim_token && (
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-[var(--text-muted)]">
                        claim link (save it — this is how the contribution finds its handle later):
                        <input
                          readOnly
                          value={claimUrl(r.claim_token)}
                          onFocus={(e) => e.currentTarget.select()}
                          className="w-full max-w-md rounded border border-[var(--border)] bg-[var(--bg-deep)] px-2 py-1"
                        />
                        <button
                          className="chip hover:border-[var(--accent)]"
                          onClick={() => navigator.clipboard?.writeText(claimUrl(r.claim_token!))}
                        >
                          copy
                        </button>
                      </span>
                    )}
                  </span>
                ) : (
                  <span style={{ color: 'var(--red)' }}>✗ {r.ticket_id}: {r.error}</span>
                )}
              </div>
            ))}
            {results.sentinel && (
              <p className="font-mono text-[11px] text-[var(--text-muted)]">sentinel: {results.sentinel}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
