import { useEffect, useState } from 'react';
import { useAuth } from '../identity/useAuth';
import { ApiError, getJSON } from './api';

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (url: string) => void;
}

const slugOf = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

/** The proposal form: pitch in plain English + the first component, so an unlocked project is buildable at once. */
export function ProposeDialog({ open, onClose, onCreated }: Props) {
  const { token, me } = useAuth();
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [pitch, setPitch] = useState('');
  const [link, setLink] = useState('');
  const [ctitle, setCtitle] = useState('');
  const [cspec, setCspec] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ msg: string; field?: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const member = !!token && !!me?.has_handle;
  const slug = slugOf(name);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const d = await getJSON<{ url: string }>('/api/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: slug,
          tagline,
          pitch,
          link,
          first_component: { title: ctitle, spec: cspec },
        }),
      });
      onCreated(d.url);
    } catch (err) {
      const a = err as ApiError;
      setError({ msg: a.message, field: a.field });
      if (a.field) {
        const el = document.getElementById(`propose-${a.field}`) as HTMLInputElement | null;
        el?.focus();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="card max-h-[92vh] w-full max-w-xl overflow-y-auto"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Propose a project"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="font-[var(--font-display)] text-xl font-semibold">Propose a project</h3>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              Plain English is fine. Share the page, rally the votes, and it unlocks for tokens on its own.
            </p>
          </div>
          <button onClick={onClose} className="btn btn-ghost btn-sm" aria-label="Close">✕</button>
        </div>

        {!member ? (
          <div className="flex flex-col gap-3 text-sm">
            <p className="leading-relaxed text-[var(--text-muted)]">
              Proposals carry a name, so you need to be a member: sign in with a magic link (no password) and pick a
              handle. That same membership is what makes votes count.
            </p>
            <button
              className="btn btn-primary self-start"
              onClick={() => {
                onClose();
                window.dispatchEvent(new Event('cs-auth-open'));
              }}
            >
              {token ? 'Pick your handle' : 'Sign in to propose'}
            </button>
          </div>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Project name</span>
              <input
                id="propose-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="frog-watcher"
                autoComplete="off"
                spellCheck={false}
                maxLength={60}
                className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {slug ? `coffeestain.app/projects/${slug}` : 'lowercase letters, digits and dashes'}
              </span>
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">One-liner</span>
              <input
                id="propose-tagline"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                placeholder="What it is, in one sentence"
                maxLength={140}
                className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">The pitch</span>
              <textarea
                id="propose-pitch"
                value={pitch}
                onChange={(e) => setPitch(e.target.value)}
                placeholder="What should it do, who is it for, why does it matter? Paragraphs are fine."
                rows={5}
                maxLength={6000}
                className="resize-y rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Link <span className="font-normal text-[var(--text-muted)]">(optional — repo, demo, thread)</span></span>
              <input
                id="propose-link"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://"
                autoComplete="off"
                spellCheck={false}
                maxLength={300}
                className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
            </label>

            <fieldset className="flex flex-col gap-3 border-t border-[var(--border)] pt-4">
              <legend className="px-0 font-medium text-sm">First component</legend>
              <p className="-mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
                The first thing a donor’s agent will build once the project unlocks. Describe what it should do;
                the batch prompt adds the design tokens, sandbox rules and output contract.
              </p>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">Component title</span>
                <input
                  id="propose-title"
                  value={ctitle}
                  onChange={(e) => setCtitle(e.target.value)}
                  placeholder="Sighting map"
                  maxLength={80}
                  className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">What it should do</span>
                <textarea
                  id="propose-spec"
                  value={cspec}
                  onChange={(e) => setCspec(e.target.value)}
                  placeholder="A small map widget that shows the ten most recent sightings with a ring for each contributor…"
                  rows={3}
                  maxLength={4000}
                  className="resize-y rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              </label>
            </fieldset>

            {error && (
              <p className="font-mono text-xs text-[var(--red)]" role="alert">
                {error.msg}
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy || !slug || tagline.length < 8 || pitch.length < 30 || ctitle.length < 3 || cspec.length < 20}>
                {busy ? 'Publishing…' : 'Publish proposal'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
