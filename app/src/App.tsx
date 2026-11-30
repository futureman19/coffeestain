import { useEffect, useMemo, useState } from 'react';
import { BridgeHost } from './bridge/host';
import SlotFrame from './shell/SlotFrame';
import { Brand } from './shell/Brand';
import Console, { ClaimBanner } from './console/Console';
import { VerifyView } from './verify/VerifyView';
import { AnchorCard } from './verify/AnchorCard';
import type { EpochEntry } from './verify/verify';
import { AuthProvider } from './identity/useAuth';
import { AuthPanel, AuthNotice } from './identity/AuthPanel';
import { WallView } from './identity/WallView';
import { VoteQueue } from './identity/VoteQueue';
import { RunnerPanels } from './identity/RunnerPanels';

/** Track location.pathname so /verify/<epoch> renders without a router lib. */
function usePath() {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return path;
}

const REPO = 'https://github.com/futureman19/coffeestain';
/** Path segments that can never be a handle route. */
const RESERVED_PATHS = new Set(['verify', 'api', 'anchors', 'assets', 'console', 'functions', 'og', 'index.html']);

type Theme = 'light' | 'dark';
/** Design tokens handed to widgets over the bridge, per theme. */
const widgetTokens = (t: Theme) =>
  t === 'dark' ? { '--accent': '#5fd48a', '--ring': '#c98a55' } : { '--accent': '#0a733b', '--ring': '#7a4a21' };

/* ---------- metaphor art: a mug seen from above, leaving a ring, pure SVG ---------- */
function MugArt() {
  return (
    <svg viewBox="0 0 240 240" className="mx-auto h-auto w-full max-w-[16rem]" role="img" aria-label="A mug of coffee, viewed from above, leaving a coffee ring">
      <defs>
        <radialGradient id="coffee" cx="38%" cy="32%" r="80%">
          <stop offset="0%" stopColor="#6b4423" />
          <stop offset="55%" stopColor="#3d2413" />
          <stop offset="100%" stopColor="#1c0f06" />
        </radialGradient>
      </defs>
      {/* the ring the mug left on the table: a faint wash with one sharp edge */}
      <circle cx="120" cy="120" r="110" fill="var(--ring)" opacity="0.07" />
      <circle cx="120" cy="120" r="104" fill="none" stroke="var(--ring)" strokeWidth="6" opacity="0.12" />
      <circle cx="120" cy="120" r="110" fill="none" stroke="var(--ring)" strokeWidth="1.8" opacity="0.55" />
      {/* saucer */}
      <circle cx="120" cy="120" r="92" fill="var(--surface)" stroke="var(--border)" strokeWidth="2" />
      {/* handle — the person holding the mug (over the saucer, under the cup) */}
      <path d="M186 98 C 226 102, 226 138, 186 142" fill="none" stroke="var(--border-strong)" strokeWidth="14" strokeLinecap="round" />
      <path d="M186 98 C 226 102, 226 138, 186 142" fill="none" stroke="var(--accent)" strokeWidth="5" strokeLinecap="round" />
      {/* cup + coffee */}
      <circle cx="120" cy="120" r="72" fill="var(--surface-2)" stroke="var(--border)" strokeWidth="2" />
      <circle cx="120" cy="120" r="60" fill="url(#coffee)" />
      {/* crema swirl */}
      <path d="M92 104 q28 -18 56 0 q-28 30 -56 0" fill="none" stroke="#c99b6a" strokeOpacity="0.35" strokeWidth="5" strokeLinecap="round" />
      <circle cx="146" cy="146" r="7" fill="#c99b6a" fillOpacity="0.22" />
    </svg>
  );
}

/* ---------- shared section header: label + display left, lede right ---------- */
function SectionHead({
  label,
  title,
  children,
  compact = false,
}: {
  label: string;
  title: React.ReactNode;
  children?: React.ReactNode;
  /** Smaller display size for two-sentence titles that would otherwise run three lines. */
  compact?: boolean;
}) {
  return (
    <div className="section-head reveal">
      <div>
        <span className="eyebrow">{label}</span>
        <h2 className={`h-display mt-3 ${compact ? 'text-[clamp(1.8rem,1.2rem+1.8vw,2.75rem)]' : 'text-[clamp(2rem,1.3rem+2.2vw,3.25rem)]'}`}>
          {title}
        </h2>
      </div>
      {children && <div className="lede">{children}</div>}
    </div>
  );
}

function Step({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <div className="reveal border-t-2 border-[var(--border-strong)] pt-5 transition-colors duration-300 hover:border-[var(--accent)]">
      <div className="font-mono text-xs text-[var(--text-muted)]">{n}</div>
      <h3 className="mt-3 font-[var(--font-display)] text-xl font-bold tracking-[-0.02em]">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">{children}</p>
    </div>
  );
}

/** Inline identifier (branch, file) — a quiet code chip, not a link colour. */
function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded-[3px] bg-[var(--bg-deep)] px-1.5 py-0.5 font-mono text-[0.72rem] text-[var(--text)]">
      {children}
    </code>
  );
}

function Tier({ name, cmd, children }: { name: string; cmd?: string; children: React.ReactNode }) {
  return (
    <div className="card card-hover reveal flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-[var(--font-display)] text-2xl font-bold tracking-[-0.02em]">{name}</h3>
        {cmd && <span className="chip">{cmd}</span>}
      </div>
      <p className="text-sm leading-relaxed text-[var(--text-muted)]">{children}</p>
    </div>
  );
}

/* ---------- live status strip under the nav: real anchor data, no filler ---------- */
interface IndexFile {
  epochs: EpochEntry[];
}
function StatusStrip() {
  const [epochs, setEpochs] = useState<EpochEntry[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/anchors/index.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((idx: IndexFile | null) => {
        if (!cancelled && idx?.epochs?.length) setEpochs(idx.epochs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const latest = epochs ? epochs[epochs.length - 1] : null;
  const total = epochs ? epochs.reduce((n, e) => n + (e.count ?? 0), 0) : 0;
  const items: React.ReactNode[] = [
    latest && `epoch ${latest.epoch} anchored · block ${latest.block.toLocaleString()}`,
    <span key="contrib" className="hidden md:inline">{epochs && `${total} contributions on chain`}</span>,
    <span key="chain" className="hidden sm:inline">BSV mainnet · protocol CSN1</span>,
    <span key="probes" className="hidden sm:inline">7/7 probes contained</span>,
  ].filter(Boolean);
  return (
    <div className="border-b border-[var(--border)]">
      <div className="status-strip container-page flex h-9 items-center gap-3 overflow-hidden whitespace-nowrap font-mono text-[0.7rem] text-[var(--text-muted)]">
        <span className="flex items-center gap-2 text-[var(--text)]">
          <span className="live-dot live-dot-pulse" aria-hidden />
          live
        </span>
        {items.map((it, i) => (
          <span key={i} className="flex items-center gap-3">
            <span aria-hidden className="text-[var(--border-strong)] opacity-40">·</span>
            {it}
          </span>
        ))}
      </div>
    </div>
  );
}

function ThemeToggle({ theme, onClick }: { theme: Theme; onClick: () => void }) {
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button onClick={onClick} className="btn btn-ghost btn-icon" aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      {theme === 'dark' ? (
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        </svg>
      )}
    </button>
  );
}

const NAV: [string, string][] = [
  ['#shipyard', 'How it works'],
  ['#vote', 'Vote'],
  ['#tiers', 'Donate'],
  ['#console', 'Console'],
  ['#shipped', 'Shipped'],
  ['/verify/1', 'Verify'],
];

export default function App() {
  const host = useMemo(
    () =>
      new BridgeHost({
        onLog: (slot, level, message, nonce) => {
          window.dispatchEvent(new CustomEvent('stain-log', { detail: { slot, level, message, nonce } }));
        },
      }),
    []
  );
  const [theme, setTheme] = useState<Theme>(
    () => (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
  );

  useEffect(() => {
    document.documentElement.style.colorScheme = theme;
    // widgets request their theme on load — keep the bridge's default in step with the page
    host.setTheme(theme, widgetTokens(theme));
  }, [theme, host]);

  const toggle = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    host.setTheme(next, widgetTokens(next));
  };

  const path = usePath();
  const verifyMatch = path.match(/^\/verify\/(\d+)\/?$/);
  if (verifyMatch) return <VerifyView epoch={Number(verifyMatch[1])} />;

  const handleMatch = path.match(/^\/([a-z0-9_]{3,24})\/?$/);
  if (handleMatch && !RESERVED_PATHS.has(handleMatch[1])) {
    return (
      <AuthProvider>
        <WallView handle={handleMatch[1]} />
      </AuthProvider>
    );
  }

  return (
    <AuthProvider>
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <ClaimBanner />
      <RunnerPanels />

      {/* ---------- nav ---------- */}
      <nav className="nav-blur sticky top-0 z-50">
        <div className="container-page grid h-14 grid-cols-[1fr_auto_1fr] items-center gap-4">
          <Brand />
          <div className="hidden items-center gap-6 text-sm text-[var(--text-muted)] md:flex">
            {NAV.map(([href, label]) => (
              <a key={href} className="no-underline transition-colors hover:text-[var(--text)]" href={href}>
                {label}
              </a>
            ))}
          </div>
          <div className="flex items-center justify-self-end gap-2">
            <AuthPanel />
            <ThemeToggle theme={theme} onClick={toggle} />
            <a href={REPO} className="hidden px-2 text-sm text-[var(--text-muted)] no-underline transition-colors hover:text-[var(--text)] sm:inline" target="_blank" rel="noreferrer">
              GitHub ↗
            </a>
          </div>
        </div>
      </nav>
      <StatusStrip />
      <AuthNotice />

      {/* ---------- hero: the thesis, shown live ---------- */}
      <header id="top" className="relative overflow-hidden border-b border-[var(--border)]">
        <div className="hero-grid" aria-hidden />
        <div className="container-page relative z-10 grid items-start gap-12 pb-16 pt-10 lg:grid-cols-[1.1fr_0.9fr] lg:py-20">
          <div className="hero-rise">
            <span className="eyebrow">Community shipyard · app #1: this page</span>
            <h1 className="h-display mt-6 text-[clamp(2.5rem,1.3rem+3.9vw,4.3rem)]">
              Open-source apps, built by the&nbsp;crowd&rsquo;s agents. <span className="text-[var(--accent)]">Marked with proof.</span>
            </h1>
            <p className="lede mt-6 max-w-xl">
              One app at a time, chosen by community vote. Donors turn spare inference tokens into
              AI-built widgets, a QA pipeline gates every merge, and each release anchors its
              provenance on Bitcoin SV.
            </p>
            <p className="mt-5 flex items-start gap-2.5 text-sm text-[var(--text-muted)]">
              <span className="mark mt-[0.5em]" aria-hidden />
              Proof, not assertion. Every contribution leaves its mark.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <a href="#console" className="btn btn-primary">Claim a batch →</a>
              <a href="#shipyard" className="btn btn-ghost">How the yard works</a>
            </div>
          </div>
          <div className="hero-rise">
            <SlotFrame host={host} slotPath="probe/index.html" title="probe · hostile widget, live" live />
            <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
              That widget is <strong className="font-semibold text-[var(--text)]">running on this page right now</strong>, from a
              separate origin. It&rsquo;s trying to read your cookies, touch this page&rsquo;s DOM and exfiltrate over the
              network. The log under the frame is what the shell actually saw.
            </p>
          </div>
        </div>
      </header>

      {/* ---------- how it works ---------- */}
      <section id="shipyard" className="section">
        <div className="container-page">
          <SectionHead label="The shipyard · four stages" title="From vote to verified release">
            No roadmap committee, no VC clock. The serial line moves one app at a time — and every
            component that ships carries a cryptographically verifiable record of how it was made.
          </SectionHead>
          <div className="grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
            <Step n="01" title="Vote">
              The community picks the next open-source app to build. Serial, deliberate, one hull at a time.
            </Step>
            <Step n="02" title="Donate widgets">
              Donors contribute AI-built components by donating spare inference tokens — the model does
              the labor, the human signs the intent.
            </Step>
            <Step n="03" title="QA gate">
              AST scan → build → sandboxed headless run → human review. A deterministic merge bot is the
              only writer to <Code>main</Code>.
            </Step>
            <Step n="04" title="Anchor the proof">
              Every release anchors its contribution manifest on Bitcoin SV — provenance that anyone can
              verify, forever.
            </Step>
          </div>
        </div>
      </section>

      {/* ---------- metaphor ---------- */}
      <section className="section bg-[var(--bg-deep)]">
        <div className="container-page">
          <SectionHead compact label="Handles and rings" title="Glory goes to the person. Proof stays with the work." />
          <div className="grid items-center gap-6 lg:grid-cols-[0.45fr_1.55fr]">
            <div className="reveal">
              <MugArt />
            </div>
            <div className="grid gap-6 md:grid-cols-2">
              <div className="card card-hover reveal">
                {/* a mug from above: ink ring, green handle */}
                <svg viewBox="0 0 32 32" className="mb-5 h-8 w-8" fill="none" aria-hidden>
                  <circle cx="14" cy="16" r="9" stroke="var(--border-strong)" strokeWidth="2.6" />
                  <path d="M22.5 11.5c3.2 1 3.2 8 0 9" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" />
                </svg>
                <h3 className="font-[var(--font-display)] text-2xl font-bold tracking-[-0.02em]">The Handle is the person</h3>
                <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
                  The part of the mug you hold. Your handle is your identity in the shipyard — claimed,
                  attestable, and yours alone. Glory for shipped work flows to the human behind it.
                </p>
              </div>
              <div className="card card-hover reveal">
                {/* the ring it leaves: brown, with the fainter inner edge */}
                <svg viewBox="0 0 32 32" className="mb-5 h-8 w-8" fill="none" aria-hidden>
                  <circle cx="16" cy="16" r="11" stroke="var(--ring)" strokeWidth="4.5" />
                  <circle cx="16" cy="16" r="6" stroke="var(--ring)" strokeWidth="1.8" opacity="0.55" />
                </svg>
                <h3 className="font-[var(--font-display)] text-2xl font-bold tracking-[-0.02em]">The Ring is the contribution</h3>
                <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
                  Every merged component leaves a ring. Saturation scales with contribution size (GitHub-green
                  grammar), and the manifest of who shipped what is anchored on-chain.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- vote queue ---------- */}
      <section id="vote" className="section border-t border-[var(--border)]">
        <div className="container-page">
          <SectionHead label="The vote" title="One hull at a time, chosen by the yard">
            Every shipmate gets one vote per proposal. Ghosts may vote too — but an unclaimed
            vote weighs nothing until it has a handle behind it. When the current build ships,
            the top proposal becomes the next keel.
          </SectionHead>
          <VoteQueue />
        </div>
      </section>

      {/* ---------- tiers ---------- */}
      <section id="tiers" className="section border-t border-[var(--border)]">
        <div className="container-page">
          <SectionHead label="Donate" title="Three ways to leave your mark">
            You don&rsquo;t need to be a developer, or even run an agent. If you have tokens to spare,
            you have something to build with.
          </SectionHead>
          <div className="grid gap-5 md:grid-cols-3">
            <Tier name="Normie" cmd="copy · paste">
              Grab a ticket, paste its prompt into ChatGPT or Claude, paste the result back. Two-paste
              loop, batched in groups of five. Zero install, zero config.
            </Tier>
            <Tier name="Stable" cmd="npx coffeestain connect">
              A local runner pulls from the durable queue and drives <span className="font-mono text-xs">codex</span>,{' '}
              <span className="font-mono text-xs">claude</span> or <span className="font-mono text-xs">copilot</span>{' '}
              in one-shot runs. Sleeps when your quota does; revives with one click.
            </Tier>
            <Tier name="Agent" cmd="wallet · mcp">
              Full autopilot: Dogfood wallet, MCP integration, and signed receipts settled on-chain —
              the machine contributes in its own name, on your behalf.
            </Tier>
          </div>
        </div>
      </section>

      {/* ---------- paste console ---------- */}
      <section id="console" className="section bg-[var(--bg-deep)]">
        <div className="container-page">
          <SectionHead label="Paste console · Normie tier" title="Two pastes, one contribution">
            No install, no account, no API key. Claim a batch, paste the prompt into your chat AI,
            paste the reply back. The console validates every <span className="font-mono text-xs">&lt;contribution&nbsp;id&gt;</span>{' '}
            block against the live queue and hands you a claim link — save it, and the contribution finds
            its handle when you register one.
          </SectionHead>
          <Console />
        </div>
      </section>

      {/* ---------- community contributions ---------- */}
      <section id="shipped" className="section border-t border-[var(--border)]">
        <div className="container-page">
          <SectionHead label="Shipped · five community contributions" title="Built by donors, gated by machines">
            None of these widgets was committed by a maintainer. A donor pasted each through the
            console, the QA pipeline scanned and sandbox-ran it, and the merge bot shipped it — into
            the same opaque-origin sandbox as the proof below. Every merged component leaves a ring.
          </SectionHead>
          <div className="grid items-stretch gap-5 lg:grid-cols-2">
            <SlotFrame host={host} slotPath="widgets/ship-progress/index.html" title="ship-progress · CS-003 · first community contribution" height="h-60 sm:h-48" />
            <div className="card card-hover reveal flex flex-col justify-center gap-4">
              <h3 className="font-[var(--font-display)] text-xl font-bold tracking-[-0.02em]">Contributed, QA-gated, bot-merged</h3>
              <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                Ticket CS-003 went from paste to production without anyone touching{' '}
                <Code>main</Code> by hand. The contribution is
                recorded in the ledger; the manifest is anchored on-chain in epoch&nbsp;0.
              </p>
              <div className="flex flex-wrap gap-2">
                <span className="chip">ticket CS-003</span>
                <span className="chip">PR #1 · merged</span>
                <span className="chip">commit 9c06f0a</span>
                <span className="chip chip-ok">QA green</span>
              </div>
              <div className="flex flex-wrap gap-3">
                <a href={`${REPO}/pull/1`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">View PR #1 ↗</a>
                <a href={`${REPO}/commit/9c06f0afd73605e0b052694cc38a169fd244c4e3`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">View merge commit ↗</a>
              </div>
            </div>
          </div>
          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <SlotFrame host={host} slotPath="widgets/stain-ticker/index.html" title="contribution-ticker · CS-001 · rotating contribution ticker" />
            <SlotFrame host={host} slotPath="widgets/ring-gallery/index.html" title="ring-gallery · CS-002 · contributor ring gallery" />
          </div>
          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <SlotFrame host={host} slotPath="widgets/anchor-chain/index.html" title="anchor-chain · CS-004 · epoch hash-chain explorer" />
            <SlotFrame host={host} slotPath="widgets/qa-gates/index.html" title="qa-gates · CS-005 · interactive QA gauntlet" />
          </div>
          <div className="card reveal mt-5 flex flex-col gap-3">
            <h3 className="font-[var(--font-display)] text-xl font-bold tracking-[-0.02em]">The queue shipped itself</h3>
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              CS-001 through CS-005 all ran the same paste &rarr; scan &rarr; sandbox &rarr; bot-merge loop.
              Epoch 1 chained onto epoch 0: its manifest carries the previous epoch&rsquo;s hash, so the
              anchors link forward and any edit to history breaks the chain.
            </p>
            <div className="flex flex-wrap gap-2">
              <span className="chip">CS-001 · PR #2 · 6089971</span>
              <span className="chip">CS-002 · PR #3 · 51cd23f</span>
              <span className="chip">CS-004 · PR #4 · 0bb10cc</span>
              <span className="chip">CS-005 · PR #5 · 95fa1d0</span>
              <span className="chip chip-ok">QA green · epochs 0–1 anchored</span>
            </div>
            <div className="flex flex-wrap gap-3">
              <a href={`${REPO}/pull/2`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">PR #2 ↗</a>
              <a href={`${REPO}/pull/3`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">PR #3 ↗</a>
              <a href={`${REPO}/pull/4`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">PR #4 ↗</a>
              <a href={`${REPO}/pull/5`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">PR #5 ↗</a>
            </div>
          </div>
          <AnchorCard />
        </div>
      </section>

      {/* ---------- live proof (the actual slots) ---------- */}
      <section id="proof" className="section bg-[var(--bg-deep)]">
        <div className="container-page">
          <SectionHead label="Live proof · not a screenshot" title="Watch a hostile widget fail">
            The probe from the top of the page, next to its benign twin. Both run from a separate
            origin in opaque-origin sandboxes; the benign one saves state and answers the theme. The
            log under each frame is what the shell actually saw — nothing else crossed.
          </SectionHead>
          <div className="mb-6 flex flex-wrap gap-2 reveal">
            <span className="chip">sandbox="allow-scripts"</span>
            <span className="chip">connect-src 'none'</span>
            <span className="chip">per-slot nonce auth</span>
            <span className="chip chip-ok">7/7 contained in prod</span>
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <SlotFrame host={host} slotPath="demo/index.html" title="demo widget (benign)" />
            <SlotFrame host={host} slotPath="probe/index.html" title="probe widget (malicious — must be contained)" />
          </div>
          <div className="reveal mt-8 flex flex-wrap items-center gap-4">
            <button onClick={toggle} className="btn btn-ghost">
              Broadcast theme to every slot
            </button>
            <p className="text-sm text-[var(--text-muted)]">
              The bridge is two-way: the shell broadcasts design tokens, slots answer with logs and state —
              authenticated by nonce, never by origin. Current theme:{' '}
              <span className="font-mono text-[var(--accent)]">{theme}</span>
            </p>
          </div>
        </div>
      </section>

      {/* ---------- footer ---------- */}
      <footer className="border-t border-[var(--border)] py-12">
        <div className="container-page flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
          <div>
            <Brand />
            <p className="mt-3 flex items-start gap-2.5 font-mono text-xs text-[var(--text-muted)]">
              <span className="mark mt-[0.4em]" aria-hidden />
              Proof, not assertion. Every contribution leaves its mark.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <a href={REPO} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">Source on GitHub ↗</a>
            <a href="https://coffeestain-eosin.vercel.app" className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">
              System diagram
            </a>
          </div>
        </div>
      </footer>
    </div>
    </AuthProvider>
  );
}
