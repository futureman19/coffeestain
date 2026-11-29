// Task 3.3 · Stain wall: /<handle> — grid of contribution rings, saturation =
// size_score bucket (GitHub-green grammar), hover/tap card with full
// provenance, "poured by hand" mark for paste-console contributions.
import { useEffect, useState } from 'react';
import { Avatar } from './avatar';
import { supabase } from '../lib/supabase';

interface WallEntry {
  stain_id: string;
  handle: string;
  slot_path: string;
  model_name: string | null;
  epoch: number;
  commit_hash: string | null;
  anchor_txid: string | null;
  size_score: number;
  source: string;
  app_name: string;
  created_at: string;
}

function bucket(score: number): number {
  if (score < 2000) return 1;
  if (score < 4000) return 2;
  if (score < 6000) return 3;
  if (score < 8000) return 4;
  return 5;
}
const LEVEL_OPACITY = [0, 0.28, 0.46, 0.64, 0.82, 1];

/** One contribution ring: green grammar, deterministic wobble from the commit. */
function StainRing({ entry }: { entry: WallEntry }) {
  const b = bucket(entry.size_score);
  let h = 0x811c9dc5;
  const s = entry.commit_hash || entry.stain_id;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  const ry = 30 - (h % 40) / 10;               // 26–30 squish
  const rot = h % 360;
  const sw = 4 + ((h >>> 8) % 30) / 10;        // 4–7
  return (
    <svg viewBox="0 0 100 100" className="h-20 w-20" role="img"
      aria-label={`${entry.slot_path} · level ${b} of 5`}>
      <g transform={`rotate(${rot} 50 50)`}>
        <ellipse cx="50" cy="50" rx="30" ry={ry} fill="none"
          stroke="var(--green)" strokeOpacity={LEVEL_OPACITY[b] * 0.3} strokeWidth={sw + 2.5} />
        <ellipse cx="50" cy="50" rx="30" ry={ry} fill="none"
          stroke="var(--green)" strokeOpacity={LEVEL_OPACITY[b]} strokeWidth={sw}
          strokeDasharray={`${2 * Math.PI * 30 * (0.72 + ((h >>> 16) % 20) / 100)} 400`}
          strokeLinecap="round" />
      </g>
      <circle cx={50 + Math.cos(rot) * 34} cy={50 + Math.sin(rot) * ry} r="1.8"
        fill="var(--green)" fillOpacity={LEVEL_OPACITY[b]} />
    </svg>
  );
}

function WallCard({ entry, open, onToggle }: { entry: WallEntry; open: boolean; onToggle: () => void }) {
  return (
    <div className="relative flex flex-col items-center gap-2">
      <button
        onClick={onToggle}
        aria-expanded={open}
        className="flex flex-col items-center gap-2 rounded-2xl border border-transparent p-3 transition-colors hover:border-[var(--border)] focus:border-[var(--border)]"
        aria-label={`Provenance for ${entry.slot_path}`}
      >
        <StainRing entry={entry} />
        <span className="max-w-[9rem] truncate font-mono text-[11px] text-[var(--text-muted)]">
          {entry.slot_path.replace('widgets/', '').replace('/index.html', '')}
        </span>
      </button>
      {open && (
        <div
          className="card absolute left-1/2 top-full z-30 mt-1 w-72 -translate-x-1/2 p-3 text-left"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <p className="font-mono text-xs text-[var(--accent)]">{entry.slot_path}</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[11px]">
            <dt className="text-[var(--text-muted)]">app</dt><dd>{entry.app_name}</dd>
            <dt className="text-[var(--text-muted)]">model</dt><dd>{entry.model_name ?? '—'}</dd>
            <dt className="text-[var(--text-muted)]">epoch</dt><dd>{entry.epoch}</dd>
            <dt className="text-[var(--text-muted)]">commit</dt>
            <dd>{entry.commit_hash ? (
              <a className="text-[var(--accent)]" target="_blank" rel="noreferrer"
                href={`https://github.com/futureman19/coffeestain/commit/${entry.commit_hash}`}>
                {entry.commit_hash.slice(0, 12)}
              </a>) : '—'}</dd>
            <dt className="text-[var(--text-muted)]">size</dt><dd>{entry.size_score.toLocaleString()} · level {bucket(entry.size_score)}/5</dd>
            <dt className="text-[var(--text-muted)]">anchor</dt>
            <dd>{entry.anchor_txid ? (
              <a className="text-[var(--accent)]" target="_blank" rel="noreferrer"
                href={`https://whatsonchain.com/tx/${entry.anchor_txid}`}>
                {entry.anchor_txid.slice(0, 12)}…
              </a>) : 'pending'}</dd>
          </dl>
          {entry.source === 'console' && (
            <p className="mt-2 border-t border-[var(--border)] pt-2 text-[11px] italic text-[var(--text-muted)]">
              ☕ poured by hand — pasted through the console by a human
            </p>
          )}
          {entry.source === 'runner' && (
            <p className="mt-2 border-t border-[var(--border)] pt-2 text-[11px] italic text-[var(--text-muted)]">
              ⚙ poured by runner — a stable-tier donor node
            </p>
          )}
        </div>
      )}
    </div>
  );
}

type State =
  | { phase: 'loading' }
  | { phase: 'missing' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; entries: WallEntry[]; created_at: string };

export function WallView({ handle }: { handle: string }) {
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [openCard, setOpenCard] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!supabase) throw new Error('client not configured');
        const { data: prof, error: e1 } = await supabase
          .from('profiles_public').select('created_at').eq('handle', handle).maybeSingle();
        if (e1) throw new Error(e1.message);
        if (!prof) { if (!cancelled) setState({ phase: 'missing' }); return; }
        const { data: entries, error: e2 } = await supabase
          .from('wall_entries').select('*').eq('handle', handle).order('created_at', { ascending: false });
        if (e2) throw new Error(e2.message);
        if (!cancelled) setState({ phase: 'ready', entries: (entries ?? []) as WallEntry[], created_at: prof.created_at });
      } catch (e) {
        if (!cancelled) setState({ phase: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => { cancelled = true; };
  }, [handle]);

  // close the open card on outside click
  useEffect(() => {
    if (!openCard) return;
    const close = () => setOpenCard(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [openCard]);

  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked */ }
  };

  const apps = state.phase === 'ready' ? new Set(state.entries.map((e) => e.app_name)).size : 0;
  const epochs = state.phase === 'ready' ? new Set(state.entries.map((e) => e.epoch)).size : 0;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <nav className="nav-blur sticky top-0 z-50">
        <div className="container-page flex h-16 items-center justify-between gap-4">
          <a href="/" className="flex items-center gap-2.5 no-underline">
            <span className="stain-ring block h-6 w-6 border border-[var(--accent)] bg-[var(--bg-deep)]" aria-hidden />
            <span className="font-[var(--font-display)] text-lg font-semibold tracking-tight text-[var(--text)]">Coffeestain</span>
          </a>
          <a href="/#console" className="btn btn-ghost btn-sm">Contribute</a>
        </div>
      </nav>

      <main className="container-page py-12">
        {state.phase === 'loading' && <p className="font-mono text-sm text-[var(--text-muted)]">loading the wall…</p>}

        {state.phase === 'missing' && (
          <div className="mx-auto max-w-md text-center">
            <h1 className="h-display text-3xl">No shipmate sails under /{handle}</h1>
            <p className="mt-3 text-sm text-[var(--text-muted)]">
              Handles are claimed, not squatted. If this was yours, sign in and re-claim it.
            </p>
            <a href="/" className="btn btn-primary btn-sm mt-6 inline-block">Back to the shipyard</a>
          </div>
        )}

        {state.phase === 'error' && (
          <div className="mx-auto max-w-md text-center">
            <h1 className="h-display text-3xl">Could not load this wall</h1>
            <p className="mt-3 font-mono text-xs text-[var(--red)]">{state.message}</p>
          </div>
        )}

        {state.phase === 'ready' && (
          <>
            <header className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
              <Avatar seed={handle} size={112} className="shrink-0" title={`ring avatar for ${handle}`} />
              <div>
                <h1 className="h-display text-[clamp(2rem,1.5rem+2vw,3.2rem)]">/{handle}</h1>
                <p className="mt-2 text-sm text-[var(--text-muted)]">
                  <strong className="text-[var(--text)]">{state.entries.length}</strong> contribution{state.entries.length === 1 ? '' : 's'}{' '}
                  across <strong className="text-[var(--text)]">{apps}</strong> ship{apps === 1 ? '' : 's'} · {epochs} anchored epoch{epochs === 1 ? '' : 's'}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button onClick={share} className="btn btn-ghost btn-sm">{copied ? '✓ copied' : 'Share this wall'}</button>
                  <span className="chip">every ring verifiable on-chain</span>
                </div>
              </div>
            </header>

            <section className="mt-10" aria-label="Contribution wall">
              {state.entries.length === 0 ? (
                <p className="text-sm italic text-[var(--text-muted)]">
                  The mug is clean — no contributions claimed yet. Save a claim link from the console
                  and adopt your work here.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" onClick={(e) => e.stopPropagation()}>
                  {state.entries.map((e) => (
                    <WallCard key={e.stain_id} entry={e} open={openCard === e.stain_id}
                      onToggle={() => setOpenCard(openCard === e.stain_id ? null : e.stain_id)} />
                  ))}
                </div>
              )}
            </section>

            <footer className="mt-14 border-t border-[var(--border)] pt-6 text-xs text-[var(--text-muted)]">
              Ring saturation follows contribution size — GitHub-green grammar. Tap a ring for its
              full provenance: app, model, epoch, merge commit, and the BSV anchor that notarizes it.
            </footer>
          </>
        )}
      </main>
    </div>
  );
}
