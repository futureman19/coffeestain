// Task 3.1 · sign-in / handle-claim UI.
// Nav chip: signed out → "Sign in"; signed in without handle → handle picker;
// signed in with handle → ring avatar linking to the wall. A global
// 'cs-auth-open' event lets other components (claim banner) open the modal.
import { useEffect, useState } from 'react';
import { useAuth } from './useAuth';
import { Avatar } from './avatar';

const HANDLE_RE = /^[a-z0-9_]{3,24}$/;

function HandleForm({ onDone }: { onDone: () => void }) {
  const { registerHandle } = useAuth();
  const [handle, setHandle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const h = handle.trim().toLowerCase();
    if (!HANDLE_RE.test(h)) {
      setError('3–24 chars: lowercase letters, digits, underscore');
      setBusy(false);
      return;
    }
    const { error: e } = await registerHandle(h);
    setBusy(false);
    if (e) setError(e);
    else onDone();
  };

  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (!busy && handle.trim()) void submit(); }}>
      <p className="text-sm leading-relaxed text-[var(--text-muted)]">
        Choose your handle — the part of the mug you hold. It&rsquo;s yours alone:
        lookalikes of existing handles are rejected, so nobody can wear your ring.
      </p>
      <label className="sr-only" htmlFor="handle-input">Handle</label>
      <div className="flex items-center gap-2">
        <span className="font-mono text-sm text-[var(--text-muted)]">/</span>
        <input
          id="handle-input"
          value={handle}
          onChange={(e) => setHandle(e.target.value.toLowerCase())}
          placeholder="your_handle"
          maxLength={24}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] px-3 py-2 font-mono text-sm outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
        {handle && <Avatar seed={handle} size={40} className="shrink-0" />}
      </div>
      {error && <p role="alert" className="font-mono text-xs text-[var(--red)]">{error}</p>}
      <button type="submit" disabled={busy || !handle.trim()} className="btn btn-primary btn-sm self-end">
        {busy ? 'claiming…' : 'Claim this handle'}
      </button>
    </form>
  );
}

/** One-line, dismissible notice when a magic-link callback failed (expired / already used link). */
export function AuthNotice() {
  const { authError, clearAuthError } = useAuth();
  if (!authError) return null;
  return (
    <div role="alert" className="border-b border-[var(--border)] bg-[var(--bg-deep)]">
      <div className="container-page flex flex-wrap items-center gap-3 py-2.5 text-sm">
        <span className="mark" style={{ background: 'var(--red)' }} aria-hidden />
        <span className="min-w-0 flex-1 text-[var(--text)]">{authError}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => { clearAuthError(); window.dispatchEvent(new Event('cs-auth-open')); }}>
          Request a new link
        </button>
        <button className="btn btn-ghost btn-sm" onClick={clearAuthError}>Dismiss</button>
      </div>
    </div>
  );
}

export function AuthPanel() {
  const { ready, me, token, signIn, signOut, refresh } = useAuth();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const on = () => { setOpen(true); setSent(false); setError(null); };
    window.addEventListener('cs-auth-open', on);
    return () => window.removeEventListener('cs-auth-open', on);
  }, []);

  // if the modal is open and a session just landed, re-read /api/me
  useEffect(() => { if (open && token) void refresh(); }, [open, token, refresh]);

  const sendLink = async () => {
    setBusy(true);
    setError(null);
    const { error: e } = await signIn(email.trim());
    setBusy(false);
    if (e) setError(e);
    else setSent(true);
  };

  const handle = me?.has_handle ? me.profile?.handle ?? null : null;

  // ---- nav chip ----
  const chip = !ready ? null : handle ? (
    <span className="flex items-center gap-2">
      <a href={`/${handle}`} className="flex items-center gap-2 no-underline" aria-label={`Your wall: /${handle}`}>
        <Avatar seed={handle} size={28} />
        <span className="hidden font-mono text-xs text-[var(--text)] sm:inline">{handle}</span>
      </a>
      <button onClick={() => void signOut()} className="btn btn-ghost btn-sm" aria-label="Sign out">⏻</button>
    </span>
  ) : (
    <button onClick={() => { setOpen(true); setSent(false); setError(null); }} className="btn btn-ghost btn-sm">
      {token ? 'Pick your handle' : 'Sign in'}
    </button>
  );

  // ---- modal ----
  const modal = open && (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={() => setOpen(false)}>
      <div
        className="card w-full max-w-md"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Sign in to the shipyard"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h3 className="font-[var(--font-display)] text-xl font-semibold">
            {token && !me?.has_handle ? 'Claim your handle' : 'Sign in to the shipyard'}
          </h3>
          <button onClick={() => setOpen(false)} className="btn btn-ghost btn-sm" aria-label="Close">✕</button>
        </div>

        {token && !me?.has_handle ? (
          <HandleForm onDone={() => { void refresh(); setOpen(false); }} />
        ) : sent ? (
          <div className="flex flex-col gap-3 text-sm">
            <p style={{ color: 'var(--green)' }}>✓ Magic link sent to {email}</p>
            <p className="leading-relaxed text-[var(--text-muted)]">
              Click the link in that email — it opens in a new tab and signs you in there; this page
              follows automatically. No password, no account database to breach. (First email can take
              a minute; free-tier mail is rate-limited.) Links are single-use and expire after an hour.
            </p>
            <button onClick={() => setSent(false)} className="btn btn-ghost btn-sm self-start">← use a different email</button>
          </div>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (!busy && email.trim()) void sendLink(); }}>
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              No passwords. We email you a magic link; clicking it signs you in.
              An account lets you claim a handle, adopt your ghost contributions,
              and cast votes that count.
            </p>
            <label className="sr-only" htmlFor="email-input">Email</label>
            <input
              id="email-input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
              placeholder="you@example.com"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] px-3 py-2 text-sm outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
            />
            {error && <p role="alert" className="font-mono text-xs text-[var(--red)]">{error}</p>}
            <button type="submit" disabled={busy || !email.trim()} className="btn btn-primary btn-sm self-end">
              {busy ? 'sending…' : 'Send magic link'}
            </button>
          </form>
        )}
      </div>
    </div>
  );

  return <>{chip}{modal}</>;
}
