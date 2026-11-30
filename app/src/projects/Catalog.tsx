import { useCallback, useEffect, useState } from 'react';
import { fetchProjects, progressOf, STAGE_LABEL, type Project } from './api';
import { useVote } from './useVote';
import { ProposeDialog } from './ProposeDialog';

export function Badge({ stage }: { stage: Project['stage'] }) {
  return <span className={`badge badge-${stage}`}>{STAGE_LABEL[stage]}</span>;
}

export function Progress({ p, big }: { p: ReturnType<typeof progressOf>; big?: boolean }) {
  return (
    <div
      className={`progress ${p.kind === 'votes' ? 'is-votes' : 'is-build'}${big ? ' progress-big' : ''}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={p.total}
      aria-valuenow={p.done}
      aria-label={p.label}
    >
      <i style={{ width: `${Math.max(0, Math.min(100, p.pct))}%` }} />
    </div>
  );
}

function ProjectCard({ p, onVote, busy }: { p: Project; onVote: (p: Project) => void; busy: boolean }) {
  const prog = progressOf(p);
  return (
    <div className="card card-hover reveal flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge stage={p.stage} />
        <span className="font-mono text-[11px] text-[var(--text-muted)]">
          {p.counts.contributors} contributor{p.counts.contributors === 1 ? '' : 's'}
        </span>
      </div>
      <h3 className="font-[var(--font-display)] text-xl font-bold tracking-[-0.02em]">
        <a href={`/projects/${p.name}`} className="text-[var(--text)] no-underline hover:underline">
          {p.name}
        </a>
      </h3>
      <p className="line-clamp-3 text-sm leading-relaxed text-[var(--text-muted)]">{p.description}</p>
      <div className="mt-auto flex flex-col gap-2">
        <Progress p={prog} />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <span>{prog.label}</span>
          <span className="font-mono">▲ {p.votes}</span>
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <a href={`/projects/${p.name}`} className="btn btn-ghost btn-sm">
            Open project →
          </a>
          {p.stage !== 'shipped' && (
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => onVote(p)} title="Members only — one vote per handle">
              {busy ? '…' : '▲ Vote'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Featured({ p, onVote, busy }: { p: Project; onVote: (p: Project) => void; busy: boolean }) {
  const prog = progressOf(p);
  return (
    <div className="featured reveal mb-6 grid gap-8 lg:grid-cols-[1.4fr_1fr] lg:items-center">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <Badge stage={p.stage} />
          <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--text-muted)]">featured</span>
        </div>
        <h3 className="h-display text-[clamp(1.9rem,1.2rem+2.2vw,3.1rem)]">
          <a href={`/projects/${p.name}`} className="text-[var(--text)] no-underline hover:underline">
            {p.name}
          </a>
        </h3>
        <p className="lede">{p.description}</p>
        <div className="flex flex-wrap gap-2">
          <span className="chip">▲ {p.votes} votes</span>
          <span className="chip">{p.counts.contributors} contributor{p.counts.contributors === 1 ? '' : 's'}</span>
          <span className="chip">{p.counts.shipped} shipped</span>
          {p.counts.open > 0 && <span className="chip chip-ok">{p.counts.open} open for tokens</span>}
        </div>
      </div>
      <div className="card flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Progress p={prog} big />
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>{prog.label}</span>
            <span className="font-mono">{Math.round(prog.pct)}%</span>
          </div>
        </div>
        <p className="text-sm leading-relaxed text-[var(--text-muted)]">
          {p.stage === 'proposed' && `Needs ${p.threshold} member votes to unlock for tokens. Votes are members-only — one per handle.`}
          {p.stage === 'unlocked' && 'Cleared the threshold. Donors can now spend tokens on it — claim a batch and your agent builds the next component.'}
          {p.stage === 'building' && 'The yard’s own build. Every component came through the paste console or a runner, was QA-gated and bot-merged.'}
          {p.stage === 'shipped' && 'Complete, anchored and verifiable forever.'}
        </p>
        <div className="flex flex-wrap gap-2">
          {p.eligible && (
            <a href={`/?app=${p.id}#console`} className="btn btn-primary btn-sm">Claim a batch</a>
          )}
          <a href={`/projects/${p.name}`} className="btn btn-ghost btn-sm">Open project →</a>
          {p.stage !== 'shipped' && (
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onVote(p)}>▲ Vote</button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Catalog() {
  const [data, setData] = useState<{ threshold: number; apps: Project[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [proposeOpen, setProposeOpen] = useState(false);
  // the landing page's closing call opens the same dialog
  useEffect(() => {
    const open = () => setProposeOpen(true);
    window.addEventListener('cs-propose-open', open);
    return () => window.removeEventListener('cs-propose-open', open);
  }, []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { vote } = useVote();

  const load = useCallback(() => {
    fetchProjects()
      .then(setData)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const onVote = async (p: Project) => {
    setBusyId(p.id);
    try {
      const v = await vote(p.id);
      if (typeof v === 'number') {
        setData((d) => (d ? { ...d, apps: d.apps.map((a) => (a.id === p.id ? { ...a, votes: v } : a)) } : d));
        void load(); // stage may have flipped (unlocked)
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const apps = data?.apps ?? [];
  const featured = apps.find((a) => a.stage === 'building') ?? apps.find((a) => a.stage === 'unlocked') ?? null;
  const rest = apps.filter((a) => a !== featured);
  const proposed = rest.filter((a) => a.stage === 'proposed');
  const others = rest.filter((a) => a.stage !== 'proposed');

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <p className="max-w-xl text-sm leading-relaxed text-[var(--text-muted)]">
          {data
            ? `${apps.length} project${apps.length === 1 ? '' : 's'} on the books · ${data.threshold} member votes unlock a proposal for tokens · bronze bars count votes, green counts shipped components`
            : err
              ? err
              : 'Loading projects…'}
        </p>
        <button className="btn btn-primary" onClick={() => setProposeOpen(true)}>
          + Propose a project
        </button>
      </div>

      {err && (
        <p className="mb-4 font-mono text-xs text-[var(--red)]" role="alert">
          {err}
        </p>
      )}

      {featured && <Featured p={featured} onVote={onVote} busy={busyId === featured.id} />}

      {others.length > 0 && (
        <div className={`grid gap-5 ${others.length >= 3 ? 'md:grid-cols-2 lg:grid-cols-3' : 'md:grid-cols-2'}`}>
          {others.map((p) => (
            <ProjectCard key={p.id} p={p} onVote={onVote} busy={busyId === p.id} />
          ))}
        </div>
      )}

      {proposed.length > 0 && (
        <>
          <h3 className="section-title mt-12">
            Collecting votes <span className="ml-2 font-mono text-xs font-normal uppercase tracking-[0.12em] text-[var(--text-muted)]">{proposed.length}</span>
          </h3>
          <div className={`grid gap-5 ${proposed.length >= 3 ? 'md:grid-cols-2 lg:grid-cols-3' : 'md:grid-cols-2'}`}>
            {proposed.map((p) => (
              <ProjectCard key={p.id} p={p} onVote={onVote} busy={busyId === p.id} />
            ))}
          </div>
        </>
      )}

      {data && apps.length === 0 && (
        <div className="card flex flex-col items-start gap-3">
          <h3 className="font-[var(--font-display)] text-xl font-bold tracking-[-0.02em]">No projects yet — yours could be the first.</h3>
          <p className="text-sm leading-relaxed text-[var(--text-muted)]">
            Propose an app in plain English, share the link, and when it has enough member votes it opens for donated tokens.
          </p>
          <button className="btn btn-primary" onClick={() => setProposeOpen(true)}>+ Propose a project</button>
        </div>
      )}

      <ProposeDialog
        open={proposeOpen}
        onClose={() => setProposeOpen(false)}
        onCreated={(url) => {
          window.location.href = url;
        }}
      />
    </div>
  );
}
