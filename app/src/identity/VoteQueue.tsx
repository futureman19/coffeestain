// Task 3.5 · Vote queue: proposed apps + current build. One vote per identity;
// ghost votes weigh 0 until the ghost claims a handle (soft sybil brake).
import { useCallback, useEffect, useState } from 'react';
import { supabase, guestKey } from '../lib/supabase';
import { useAuth } from './useAuth';

interface AppRow {
  id: string;
  name: string;
  description: string;
  status: 'proposed' | 'active' | 'shipped';
  votes: number;
}

export function VoteQueue() {
  const { token, me } = useAuth();
  const [apps, setApps] = useState<AppRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voted, setVoted] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) { setError('voting unavailable (client not configured)'); return; }
    let cancelled = false;
    (async () => {
      const { data, error: e } = await supabase
        .from('apps').select('id,name,description,status,votes')
        .order('votes', { ascending: false }).order('created_at', { ascending: true });
      if (cancelled) return;
      if (e) setError(e.message);
      else setApps((data ?? []) as AppRow[]);
    })();
    return () => { cancelled = true; };
  }, []);

  const vote = useCallback(async (app: AppRow) => {
    setBusy(app.id);
    setError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = ['B', 'earer ', token].join('');
      const r = await fetch('/api/vote', {
        method: 'POST',
        headers,
        body: JSON.stringify({ app_id: app.id, guest_key: guestKey() }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setApps((prev) => prev ? prev.map((a) => a.id === app.id ? { ...a, votes: d.votes } : a) : prev);
      setVoted((v) => ({ ...v, [app.id]: true }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }, [token]);

  const signedIn = !!token && !!me?.has_handle;
  const active = (apps ?? []).filter((a) => a.status === 'active');
  const proposed = (apps ?? []).filter((a) => a.status === 'proposed');
  const shipped = (apps ?? []).filter((a) => a.status === 'shipped');

  const row = (a: AppRow, tag: string) => (
    <div key={a.id} className="card reveal flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-[var(--font-display)] text-lg font-semibold">{a.name}</h3>
        <span className="chip">{tag}</span>
      </div>
      {a.description && <p className="text-sm leading-relaxed text-[var(--text-muted)]">{a.description}</p>}
      <div className="mt-auto flex items-center justify-between gap-3">
        <span className="font-mono text-sm text-[var(--accent)]" data-testid={`votes-${a.name}`}>▲ {a.votes}</span>
        {a.status !== 'shipped' && (
          <button
            onClick={() => void vote(a)}
            disabled={busy === a.id || !!voted[a.id]}
            className="btn btn-sm"
            style={{ background: voted[a.id] ? 'var(--surface-2)' : 'var(--cta)', color: voted[a.id] ? 'var(--text-muted)' : 'var(--on-cta)', border: '1px solid var(--border)' }}
          >
            {voted[a.id] ? (signedIn ? '✓ counted' : '✓ cast (0 until claimed)') : busy === a.id ? '…' : 'Vote'}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div>
      {!signedIn && (
        <p className="mb-5 text-xs italic text-[var(--text-muted)]">
          Ghost votes are allowed but weigh 0 until you claim a handle — a soft brake on
          vote-stuffing. <button className="underline" onClick={() => window.dispatchEvent(new Event('cs-auth-open'))}>Sign in</button> to make yours count.
        </p>
      )}
      {error && <p role="alert" className="mb-4 font-mono text-xs text-[var(--red)]">{error}</p>}
      {!apps && !error && <p className="font-mono text-sm text-[var(--text-muted)]">loading the queue…</p>}

      {apps && (
        <div className="flex flex-col gap-8">
          {active.length > 0 && (
            <section aria-label="Current build">
              <span className="eyebrow">On the slipway now</span>
              <div className="mt-4 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                {active.map((a) => row(a, 'building'))}
              </div>
            </section>
          )}
          {proposed.length > 0 && (
            <section aria-label="Proposed apps">
              <span className="eyebrow">Next up for a keel</span>
              <div className="mt-4 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                {proposed.map((a) => row(a, 'proposed'))}
              </div>
            </section>
          )}
          {shipped.length > 0 && (
            <section aria-label="Shipped apps">
              <span className="eyebrow">Launched</span>
              <div className="mt-4 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                {shipped.map((a) => row(a, 'shipped'))}
              </div>
            </section>
          )}
          {proposed.length === 0 && active.length === 0 && (
            <p className="text-sm italic text-[var(--text-muted)]">
              The dock is quiet — the next hull will be proposed after the current one launches.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
