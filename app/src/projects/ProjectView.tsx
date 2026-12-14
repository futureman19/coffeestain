import { useCallback, useEffect, useState } from 'react';
import type { BridgeHost } from '../bridge/host';
import SlotFrame from '../shell/SlotFrame';
import { SiteNav, SiteFooter, type Theme } from '../shell/SiteNav';
import { useAuth } from '../identity/useAuth';
import { AuthNotice } from '../identity/AuthPanel';
import { Avatar } from '../identity/avatar';
import { fetchProject, progressOf, paragraphs, fmtDate, REPO, ApiError, getJSON, type ProjectDetail, type Ticket, type LogEntry } from './api';
import { useVote } from './useVote';
import { Badge, Progress } from './Catalog';

interface Props {
  host: BridgeHost;
  name: string;
  theme: Theme;
  toggle: () => void;
}

const STATUS_LABEL: Record<Ticket['status'], string> = {
  open: 'open',
  claimed: 'claimed',
  submitted: 'in review',
  merged: 'shipped',
  rejected: 'rejected',
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const shortSlot = (p: string) => p.replace(/^widgets\//, '').replace(/\/index\.html$/, '') || p;

function TicketRows({ tickets, expandable, empty }: { tickets: Ticket[]; expandable: boolean; empty: string }) {
  if (tickets.length === 0) return <p className="text-sm text-[var(--text-muted)]">{empty}</p>;
  return (
    <div className="flex flex-col">
      {tickets.map((t) => (
        <div key={t.id} className="ticket-row">
          <span className="font-mono text-xs text-[var(--text-muted)]">{t.id}</span>
          <div className="min-w-0">
            <div className="truncate font-medium">{shortSlot(t.slot_path)}</div>
            {expandable && (
              <details className="mt-1 text-xs text-[var(--text-muted)]">
                <summary className="cursor-pointer select-none hover:text-[var(--text)]">spec · what the agent builds</summary>
                <pre className="mt-2 whitespace-pre-wrap rounded-md border border-[var(--border)] bg-[var(--bg-deep)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text)]">
                  {t.spec_md}
                </pre>
              </details>
            )}
          </div>
          <span className={`chip ${t.status === 'merged' ? 'chip-ok' : ''}`}>{STATUS_LABEL[t.status]}</span>
        </div>
      ))}
    </div>
  );
}

function LogRows({ log }: { log: LogEntry[] }) {
  if (log.length === 0) {
    return <p className="text-sm text-[var(--text-muted)]">No entries yet — each shipped component lands here with its ring, commit and anchor.</p>;
  }
  return (
    <div className="flex flex-col">
      {log.map((e) => (
        <div key={e.stain_id} className="log-row">
          <Avatar seed={e.avatar_seed ?? e.handle} size={28} title={`/@${e.handle}`} />
          <div className="min-w-0 flex-1">
            <div className="truncate">
              <a href={`/${e.handle}`} className="font-medium text-[var(--text)] no-underline hover:underline">
                @{e.handle}
              </a>
              <span className="text-[var(--text-muted)]"> · {shortSlot(e.slot_path)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 font-mono text-[11px] text-[var(--text-muted)]">
              <span>{e.source === 'runner' ? 'via runner' : e.source === 'agent' ? 'via agent' : 'poured by hand'}</span>
              {e.epoch != null && <span>epoch {e.epoch}</span>}
              {e.commit_hash && (
                <a href={`${REPO}/commit/${e.commit_hash}`} target="_blank" rel="noreferrer" className="text-[var(--text-muted)] no-underline hover:text-[var(--text)]">
                  {e.commit_hash.slice(0, 7)} ↗
                </a>
              )}
              <span>{fmtDate(e.created_at)}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ProjectView({ host, name, theme, toggle }: Props) {
  const [d, setD] = useState<ProjectDetail | null>(null);
  const [err, setErr] = useState<{ status: number; msg: string } | null>(null);
  const [voteBusy, setVoteBusy] = useState(false);
  const [voteErr, setVoteErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [adding, setAdding] = useState(false);
  const [ntitle, setNtitle] = useState('');
  const [nspec, setNspec] = useState('');
  const [nerr, setNerr] = useState<string | null>(null);
  const [nbusy, setNbusy] = useState(false);
  const { vote, canVote } = useVote();
  const { token, me } = useAuth();

  const load = useCallback(() => {
    fetchProject(name, token)
      .then(setD)
      .catch((e) => setErr({ status: e instanceof ApiError ? e.status : 0, msg: e instanceof Error ? e.message : String(e) }));
  }, [name, token]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    document.title = d ? `${d.app.name} · Coffeestain project` : 'Project · Coffeestain';
    if (d) {
      host.setContext({
        project: d.app.name,
        stage: d.app.stage,
        votes: d.app.votes,
        threshold: d.app.threshold,
        counts: d.app.counts,
      });
    }
  }, [d, host]);

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SiteNav theme={theme} toggle={toggle} />
      <AuthNotice />
      {children}
      <SiteFooter />
    </div>
  );

  if (err) {
    return shell(
      <div className="container-page flex flex-col items-start gap-4 py-24">
        <h1 className="h-display text-3xl sm:text-4xl">No project named “{name}”</h1>
        <p className="lede">{err.status === 404 ? 'It may have been renamed, or the link is off by a character.' : err.msg}</p>
        <a href="/#projects" className="btn btn-primary">Browse projects</a>
      </div>,
    );
  }
  if (!d) {
    return shell(<div className="container-page py-24 font-mono text-sm text-[var(--text-muted)]">loading project…</div>);
  }

  const app = d.app;
  const prog = progressOf(app);
  const pageUrl = `${window.location.origin}/projects/${app.name}`;
  const shareText = `${app.name} — ${app.description}`;
  const xUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(`${shareText} — back it with a vote or tokens`)}&url=${encodeURIComponent(pageUrl)}`;
  const tgUrl = `https://t.me/share/url?url=${encodeURIComponent(pageUrl)}&text=${encodeURIComponent(shareText)}`;
  const groups = {
    open: d.tickets.filter((t) => t.status === 'open'),
    inflight: d.tickets.filter((t) => t.status === 'claimed' || t.status === 'submitted'),
    merged: d.tickets.filter((t) => t.status === 'merged'),
  };
  const mergedPaths = groups.merged.map((t) => t.slot_path);
  const contributors = new Map<string, { seed: string | null; count: number }>();
  for (const e of d.log) {
    const c = contributors.get(e.handle) ?? { seed: e.avatar_seed, count: 0 };
    c.count += 1;
    contributors.set(e.handle, c);
  }
  const contributorsList = [...contributors.entries()].sort((a, b) => b[1].count - a[1].count);
  const epochs = [...new Set(d.log.map((e) => e.epoch).filter((e): e is number => typeof e === 'number'))].sort((a, b) => b - a);
  const latestTx = d.log.map((e) => e.anchor_txid).find(Boolean) ?? null;
  const member = !!token && !!me?.has_handle;

  const onVote = async () => {
    setVoteBusy(true);
    setVoteErr(null);
    try {
      const v = await vote(app.id);
      if (typeof v === 'number') {
        setD((prev) => (prev ? { ...prev, app: { ...prev.app, votes: v }, my_vote: true } : prev));
        void load(); // the stage may have flipped to "unlocked"
      }
    } catch (e) {
      setVoteErr(e instanceof Error ? e.message : String(e));
    } finally {
      setVoteBusy(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(pageUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setVoteErr('clipboard blocked — copy the address bar instead');
    }
  };

  const addTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setNbusy(true);
    setNerr(null);
    try {
      await getJSON('/api/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ app_id: app.id, title: ntitle, spec: nspec }),
      });
      setNtitle('');
      setNspec('');
      setAdding(false);
      void load();
    } catch (err2) {
      setNerr(err2 instanceof Error ? err2.message : String(err2));
    } finally {
      setNbusy(false);
    }
  };

  return shell(
    <article className="container-page py-10 lg:py-14">
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_340px]">
      {/* On phones the main column dissolves (contents) so the action card can sit right under the header */}
      <div className="min-w-0 contents lg:block">
      <a href="/#projects" className="order-0 text-sm text-[var(--text-muted)] no-underline hover:text-[var(--text)] lg:order-none">← All projects</a>

      <header className="order-1 mt-6 lg:order-none">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Badge stage={app.stage} />
            {app.proposed_by && (
              <span className="text-sm text-[var(--text-muted)]">
                proposed by{' '}
                <a href={`/${app.proposed_by}`} className="text-[var(--text)] no-underline hover:underline">
                  @{app.proposed_by}
                </a>
              </span>
            )}
            <span className="text-sm text-[var(--text-muted)]">· {fmtDate(app.created_at)}</span>
          </div>
          <h1 className="h-display mt-5 break-words text-[clamp(2rem,1.2rem+2.4vw,3.4rem)]">{app.name}</h1>
          <p className="lede mt-4">{app.description}</p>
          {app.link && (
            <a href={app.link} target="_blank" rel="noreferrer" className="chip mt-4 no-underline">
              {(() => { try { return new URL(app.link).hostname; } catch { return app.link; } })()} ↗
            </a>
          )}
          <div className="mt-8 flex flex-col gap-2">
            <Progress p={prog} big />
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-[var(--text-muted)]">
              <span>{prog.label}</span>
              <span>{app.stage === 'proposed' ? `threshold ${app.threshold}` : plural(app.counts.contributors, 'contributor')}</span>
            </div>
          </div>
      </header>

      {/* ---- body ---- */}
      <div className="order-3 mt-12 flex flex-col gap-14 lg:order-none lg:mt-14">
        {app.pitch && (
          <section>
            <h2 className="section-title">The pitch</h2>
            <div className="prose-cs text-[var(--text)]">
              {paragraphs(app.pitch).map((para, i) => (
                <p key={i}>
                  {para.map((line, j) => (
                    <span key={j}>
                      {j > 0 && <br />}
                      {line}
                    </span>
                  ))}
                </p>
              ))}
            </div>
          </section>
        )}

        <section id="work">
          <h2 className="section-title">The work</h2>
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div className="flex flex-col gap-3">
              <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--text-muted)]">
                Open · ready for tokens <span className="text-[var(--text)]">{groups.open.length}</span>
              </h3>
              <TicketRows tickets={groups.open} expandable empty="No open work right now — every component is claimed or shipped. Add one below, or check back when a stale claim releases." />
              <h3 className="mt-4 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--text-muted)]">
                In flight <span className="text-[var(--text)]">{groups.inflight.length}</span>
              </h3>
              <TicketRows tickets={groups.inflight} expandable={false} empty="Nothing in flight — claims held by donors show up here." />
              <h3 className="mt-4 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--text-muted)]">
                Shipped <span className="text-[var(--text)]">{groups.merged.length}</span>
              </h3>
              <TicketRows tickets={groups.merged} expandable={false} empty="Nothing shipped yet — the first merge lands here with its ring." />
            </div>
            <aside className="text-sm leading-relaxed text-[var(--text-muted)]">
              <p>
                Every component goes the same way: a donor’s agent writes it, the AST scan and a sandboxed headless run
                gate it, and only the deterministic merge bot can ship it to <span className="font-mono text-xs">main</span>.
              </p>
              <p className="mt-3">
                Claims are held for six hours and released automatically if the batch is abandoned, so work never gets stuck.
              </p>
            </aside>
          </div>
        </section>

        {mergedPaths.length > 0 && (
          <section>
            <h2 className="section-title">Shipped components · running live</h2>
            <p className="mb-5 max-w-2xl text-sm leading-relaxed text-[var(--text-muted)]">
              Not screenshots. Each frame loads from the separate slots origin in an opaque-origin sandbox — the same
              containment the front page proves live.
            </p>
            <div className="grid gap-5 md:grid-cols-2">
              {mergedPaths.slice(0, 4).map((p) => (
                <SlotFrame key={p} host={host} slotPath={p} title={`${shortSlot(p)} · shipped`} height="h-56 sm:h-48" />
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="section-title">Ship’s log</h2>
          <div className="max-w-3xl">
            <LogRows log={d.log} />
          </div>
        </section>
      </div>
      </div>

        {/* ---- back this project ---- */}
        <aside className="order-2 card flex flex-col gap-4 self-start lg:order-none lg:sticky lg:top-20">
          <h2 className="font-[var(--font-display)] text-lg font-bold tracking-[-0.02em]">Back this project</h2>

          {app.stage === 'proposed' && (
            <>
              <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                Needs <strong className="text-[var(--text)]">{app.threshold} member votes</strong> to unlock for tokens. Votes are
                members-only — one per handle — so the count can’t be gamed by bots.
              </p>
              {d.my_vote ? (
                <p className="font-mono text-xs" style={{ color: 'var(--accent)' }}>✓ Your vote counts. Share the page to rally the rest.</p>
              ) : (
                <button className="btn btn-primary w-full" onClick={() => void onVote()} disabled={voteBusy}>
                  {voteBusy ? '…' : canVote ? '▲ Vote to unlock' : '▲ Vote (sign in)'}
                </button>
              )}
            </>
          )}

          {app.stage !== 'proposed' && (
            <>
              <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                {app.stage === 'unlocked' && 'Cleared the threshold. Donors can spend tokens on it now — claim a batch and your agent builds the next component.'}
                {app.stage === 'building' && 'The yard’s own build. Every component came through the paste console or a runner, QA-gated and bot-merged.'}
                {app.stage === 'shipped' && 'Complete, anchored and verifiable forever.'}
              </p>
              {app.eligible && (
                <a href={`/?app=${app.id}#console`} className="btn btn-primary w-full">
                  Claim a batch →
                </a>
              )}
              {app.stage !== 'shipped' &&
                (d.my_vote ? (
                  <p className="font-mono text-xs" style={{ color: 'var(--accent)' }}>✓ Your vote counts</p>
                ) : (
                  <button className="btn btn-ghost w-full" onClick={() => void onVote()} disabled={voteBusy}>
                    {voteBusy ? '…' : `▲ Vote · ${app.votes}`}
                  </button>
                ))}
              {app.stage === 'shipped' && epochs.length > 0 && (
                <a href={`/verify/${epochs[0]}`} className="btn btn-primary w-full">
                  Verify the on-chain proof →
                </a>
              )}
            </>
          )}

          {voteErr && (
            <p className="font-mono text-xs text-[var(--red)]" role="alert">{voteErr}</p>
          )}
          {!canVote && app.stage !== 'shipped' && (
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Voting is for members:{' '}
              <button className="underline" onClick={() => window.dispatchEvent(new Event('cs-auth-open'))}>
                {token ? 'pick a handle' : 'sign in with a magic link'}
              </button>{' '}
              — no password.
            </p>
          )}

          {app.eligible && (
            <div className="border-t border-[var(--border)] pt-4">
              {!adding ? (
                member ? (
                  <button className="btn btn-ghost btn-sm w-full" onClick={() => setAdding(true)}>+ Add a component</button>
                ) : (
                  <button className="btn btn-ghost btn-sm w-full" onClick={() => window.dispatchEvent(new Event('cs-auth-open'))}>+ Add a component (members)</button>
                )
              ) : (
                <form className="flex flex-col gap-2" onSubmit={(e) => void addTicket(e)}>
                  <h3 className="text-sm font-semibold">Add a component</h3>
                  <p className="text-xs leading-relaxed text-[var(--text-muted)]">Plain English is fine — the batch prompt adds the rest.</p>
                  <input
                    aria-label="Component title"
                    value={ntitle}
                    onChange={(e) => setNtitle(e.target.value)}
                    placeholder="Title"
                    maxLength={80}
                    className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                  <textarea
                    aria-label="What it should do"
                    value={nspec}
                    onChange={(e) => setNspec(e.target.value)}
                    placeholder="What it should do…"
                    rows={3}
                    maxLength={4000}
                    className="resize-y rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                  {nerr && <p className="font-mono text-xs text-[var(--red)]" role="alert">{nerr}</p>}
                  <div className="flex justify-end gap-2">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>Cancel</button>
                    <button className="btn btn-primary btn-sm" disabled={nbusy || ntitle.trim().length < 3 || nspec.trim().length < 20}>
                      {nbusy ? 'Adding…' : 'Add component'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          <div className="border-t border-[var(--border)] pt-4">
            <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--text-muted)]">Share</h3>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <button className="btn btn-ghost btn-sm whitespace-nowrap px-2" onClick={() => void copyLink()}>{copied ? '✓ copied' : 'Copy link'}</button>
              <a className="btn btn-ghost btn-sm whitespace-nowrap px-2" href={xUrl} target="_blank" rel="noreferrer">X ↗</a>
              <a className="btn btn-ghost btn-sm whitespace-nowrap px-2" href={tgUrl} target="_blank" rel="noreferrer">Telegram ↗</a>
            </div>
          </div>

          <div className="border-t border-[var(--border)] pt-4">
            <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Contributors <span className="normal-case tracking-normal">· {contributorsList.length}</span>
            </h3>
            {contributorsList.length === 0 ? (
              <p className="mt-2 text-xs text-[var(--text-muted)]">No rings yet. The first shipped component puts one here.</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-2">
                {contributorsList.slice(0, 8).map(([handle, c]) => (
                  <li key={handle} className="flex items-center gap-2 text-sm">
                    <Avatar seed={c.seed ?? handle} size={24} title={`/@${handle}`} />
                    <a href={`/${handle}`} className="truncate text-[var(--text)] no-underline hover:underline">@{handle}</a>
                    <span className="ml-auto font-mono text-[11px] text-[var(--text-muted)]">{c.count} ring{c.count === 1 ? '' : 's'}</span>
                  </li>
                ))}
              </ul>
            )}
            {epochs.length > 0 && (
              <p className="mt-3 font-mono text-[11px] leading-relaxed text-[var(--text-muted)]">
                anchored in epoch{epochs.length === 1 ? '' : 's'} {epochs.join(', ')}
                {latestTx && (
                  <>
                    {' '}·{' '}
                    <a href={`/verify/${epochs[0]}`} className="text-[var(--accent)] no-underline hover:underline">
                      {latestTx.slice(0, 12)}…
                    </a>
                  </>
                )}
              </p>
            )}
          </div>
        </aside>

      </div>
    </article>,
  );
}
