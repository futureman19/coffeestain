// Task 5.1/5.5 · hash-route panels:
//   #runner/<CODE>      — approve a runner enrollment (device-code pairing)
//   #revive/<runnerId>  — re-arm a dead brewer (target of the revive email)
// Both require a session; sign-in is one click away via the cs-auth-open event.
import { useEffect, useState } from 'react';
import { useAuth } from './useAuth';

function useHashRoute() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

function Shell({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="card w-full max-w-md"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        onClick={(e) => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-label={title}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h3 className="font-[var(--font-display)] text-xl font-semibold">{title}</h3>
          <button onClick={onClose} className="btn btn-ghost btn-sm" aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function SignInPrompt({ why }: { why: string }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="leading-relaxed text-[var(--text-muted)]">{why}</p>
      <button className="btn btn-primary btn-sm self-end" onClick={() => window.dispatchEvent(new Event('cs-auth-open'))}>
        Sign in
      </button>
    </div>
  );
}

function ArmRunner({ code, onClose }: { code: string; onClose: () => void }) {
  const { token } = useAuth();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const approve = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await fetch('/api/runner/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: ['B', 'earer ', token].join('') },
        body: JSON.stringify({ code, name: name.trim() || undefined }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setDone(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  return (
    <Shell title="Pair your brewer" onClose={onClose}>
      {done ? (
        <div className="flex flex-col gap-3 text-sm">
          <p style={{ color: 'var(--green)' }}>✓ Runner approved — head back to your terminal.</p>
          <p className="text-[var(--text-muted)]">
            The CLI is now polling for this pairing and will start brewing automatically.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm leading-relaxed text-[var(--text-muted)]">
            A runner on your machine asked to join the shipyard as{' '}
            <strong className="font-mono text-[var(--text)]">{code}</strong>. Approving binds it to
            your handle: everything it ships will wear your ring.
          </p>
          <label className="sr-only" htmlFor="runner-name">Runner name</label>
          <input
            id="runner-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40}
            placeholder="name this brewer (optional)"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] px-3 py-2 text-sm outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
          />
          {err && <p role="alert" className="font-mono text-xs text-[var(--red)]">{err}</p>}
          <button onClick={approve} disabled={busy} className="btn btn-primary btn-sm self-end">
            {busy ? 'approving…' : 'Approve runner'}
          </button>
        </div>
      )}
    </Shell>
  );
}

function ReviveRunner({ runnerId, onClose }: { runnerId: string; onClose: () => void }) {
  const { token } = useAuth();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const revive = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await fetch('/api/runner/revive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: ['B', 'earer ', token].join('') },
        body: JSON.stringify({ runner_id: runnerId }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setDone(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  return (
    <Shell title="Revive your brewer" onClose={onClose}>
      {done ? (
        <div className="flex flex-col gap-3 text-sm">
          <p style={{ color: 'var(--green)' }}>✓ Runner re-armed.</p>
          <p className="text-[var(--text-muted)]">One command brings it back on the machine that ran it:</p>
          <pre className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] p-3 font-mono text-xs">coffeestain connect</pre>
          <p className="text-xs text-[var(--text-muted)]">
            Its token never changed — restarting the runner also re-arms it automatically on the first heartbeat.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <p className="leading-relaxed text-[var(--text-muted)]">
            Your runner stopped heartbeating, so the shipyard marked it dead and released its tickets.
            Re-arm it here, then restart it on your machine.
          </p>
          {err && <p role="alert" className="font-mono text-xs text-[var(--red)]">{err}</p>}
          <button onClick={revive} disabled={busy} className="btn btn-primary btn-sm self-end">
            {busy ? 'reviving…' : 'Revive runner'}
          </button>
        </div>
      )}
    </Shell>
  );
}

export function RunnerPanels() {
  const hash = useHashRoute();
  const { token, ready } = useAuth();

  const arm = hash.match(/^#runner\/([A-Z0-9]{6,12})$/i);
  const revive = hash.match(/^#revive\/([0-9a-f-]{36})$/i);
  if (!arm && !revive) return null;

  const close = () => { window.location.hash = ''; };

  if (!ready) return null;
  if (!token) {
    return (
      <Shell title={arm ? 'Pair your brewer' : 'Revive your brewer'} onClose={close}>
        <SignInPrompt why="This runner belongs to a shipmate. Sign in (magic link, no password) to approve or revive it." />
      </Shell>
    );
  }
  if (arm) return <ArmRunner code={arm[1].toUpperCase()} onClose={close} />;
  return <ReviveRunner runnerId={revive![1]} onClose={close} />;
}
