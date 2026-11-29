import { useEffect, useMemo, useState } from 'react';
import { BridgeHost } from './bridge/host';
import SlotFrame from './shell/SlotFrame';
import Console, { ClaimBanner } from './console/Console';
import { VerifyView } from './verify/VerifyView';
import { AnchorCard } from './verify/AnchorCard';
import { AuthProvider } from './identity/useAuth';
import { AuthPanel } from './identity/AuthPanel';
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

/* ---------- hero art: top-down mug + coffee ring, pure SVG ---------- */
function MugArt() {
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[22rem]">
      {/* steam */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-6 flex justify-center gap-6">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="steam-wisp block h-16 w-1.5 rounded-full bg-[var(--text-muted)] opacity-0 blur-[3px]"
            style={{ animationDelay: `${i * 1.3}s` }}
          />
        ))}
      </div>
      <svg viewBox="0 0 240 240" className="h-full w-full" role="img" aria-label="A mug of coffee, viewed from above, leaving a coffee ring">
        <defs>
          <radialGradient id="coffee" cx="38%" cy="32%" r="80%">
            <stop offset="0%" stopColor="#6b4423" />
            <stop offset="55%" stopColor="#3d2413" />
            <stop offset="100%" stopColor="#1c0f06" />
          </radialGradient>
        </defs>
        {/* the ring this mug left on the table */}
        <circle className="slow-spin" cx="120" cy="120" r="112" fill="none" stroke="var(--accent)" strokeOpacity="0.28" strokeWidth="7" strokeDasharray="14 9 34 9 60 12" style={{ transformOrigin: '120px 120px' }} />
        <circle cx="120" cy="120" r="103" fill="none" stroke="var(--accent)" strokeOpacity="0.12" strokeWidth="3" />
        {/* handle — the person holding the mug */}
        <path d="M192 92 q40 28 0 56" fill="none" stroke="var(--border)" strokeWidth="13" strokeLinecap="round" />
        <path d="M192 92 q40 28 0 56" fill="none" stroke="var(--accent)" strokeOpacity="0.5" strokeWidth="5" strokeLinecap="round" />
        {/* saucer + cup */}
        <circle cx="120" cy="120" r="92" fill="var(--surface)" stroke="var(--border)" strokeWidth="2" />
        <circle cx="120" cy="120" r="72" fill="var(--surface-2)" stroke="var(--border)" strokeWidth="2" />
        <circle cx="120" cy="120" r="60" fill="url(#coffee)" />
        {/* crema swirl */}
        <path d="M92 104 q28 -18 56 0 q-28 30 -56 0" fill="none" stroke="#c99b6a" strokeOpacity="0.35" strokeWidth="5" strokeLinecap="round" />
        <circle cx="146" cy="146" r="7" fill="#c99b6a" fillOpacity="0.22" />
      </svg>
    </div>
  );
}

function Step({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <div className="card card-hover reveal">
      <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-deep)] font-mono text-sm text-[var(--accent)]">
        {n}
      </div>
      <h3 className="mb-2 font-[var(--font-display)] text-lg font-semibold">{title}</h3>
      <p className="text-sm leading-relaxed text-[var(--text-muted)]">{children}</p>
    </div>
  );
}

function Tier({ name, cmd, children }: { name: string; cmd?: string; children: React.ReactNode }) {
  return (
    <div className="card card-hover reveal flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-[var(--font-display)] text-xl font-semibold">{name}</h3>
        {cmd && <span className="chip">{cmd}</span>}
      </div>
      <p className="text-sm leading-relaxed text-[var(--text-muted)]">{children}</p>
    </div>
  );
}

export default function App() {
  const host = useMemo(
    () =>
      new BridgeHost({
        onLog: (slot, level, message) => {
          window.dispatchEvent(new CustomEvent('stain-log', { detail: { slot, level, message } }));
        },
      }),
    []
  );
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  );

  useEffect(() => {
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    host.setTheme(next, { '--accent': '#c8842a' });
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
        <div className="container-page flex h-16 items-center justify-between gap-4">
          <a href="#top" className="flex items-center gap-2.5 no-underline">
            <span className="stain-ring block h-6 w-6 border border-[var(--accent)] bg-[var(--bg-deep)]" aria-hidden />
            <span className="font-[var(--font-display)] text-lg font-semibold tracking-tight text-[var(--text)]">
              Coffeestain
            </span>
          </a>
          <div className="hidden items-center gap-6 text-sm text-[var(--text-muted)] sm:flex">
            <a className="no-underline hover:text-[var(--accent)]" href="#shipyard">The shipyard</a>
            <a className="no-underline hover:text-[var(--accent)]" href="#vote">Vote</a>
            <a className="no-underline hover:text-[var(--accent)]" href="#console">Console</a>
            <a className="no-underline hover:text-[var(--accent)]" href="#tiers">Donate</a>
            <a className="no-underline hover:text-[var(--accent)]" href="#shipped">Shipped</a>
            <a className="no-underline hover:text-[var(--accent)]" href="#proof">Live proof</a>
            <a className="no-underline hover:text-[var(--accent)]" href="/verify/1">Verify epoch 1</a>
          </div>
          <div className="flex items-center gap-2">
            <AuthPanel />
            <button onClick={toggle} className="btn btn-ghost btn-sm" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
              {theme === 'dark' ? '☾' : '☀'}
            </button>
            <a href={REPO} className="btn btn-primary btn-sm" target="_blank" rel="noreferrer">
              GitHub ↗
            </a>
          </div>
        </div>
      </nav>

      {/* ---------- hero ---------- */}
      <header id="top" className="relative overflow-hidden">
        <div className="hero-glow" aria-hidden />
        <div className="container-page relative z-10 grid items-center gap-12 pt-16 pb-20 lg:grid-cols-[1.15fr_0.85fr] lg:pt-24">
          <div className="hero-rise">
            <span className="eyebrow">Community shipyard · App #1: this page</span>
            <h1 className="h-display mt-5 text-[clamp(2.6rem,1.6rem+4.4vw,4.6rem)]">
              Open-source apps, built by the crowd&rsquo;s agents. <span className="grad-text">Marked with proof.</span>
            </h1>
            <p className="lede mt-6 max-w-xl">
              One app at a time, chosen by community vote. Donors turn spare inference tokens into
              AI-built widgets, a QA pipeline gates every merge, and each release anchors its
              provenance on Bitcoin SV.
            </p>
            <p className="mt-4 font-[var(--font-display)] text-lg italic text-[var(--accent)]">
              Proof, not assertion. Every contribution leaves its mark.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a href="#proof" className="btn btn-primary">See the containment proof ↓</a>
              <a href="#shipyard" className="btn btn-ghost">How it works</a>
            </div>
          </div>
          <div className="hero-rise">
            <MugArt />
          </div>
        </div>
      </header>

      {/* ---------- how it works ---------- */}
      <section id="shipyard" className="section border-t border-[var(--border)]">
        <div className="container-page">
          <div className="reveal mb-12 max-w-2xl">
            <span className="eyebrow">The shipyard</span>
            <h2 className="h-display mt-4 text-[clamp(1.9rem,1.4rem+2vw,3rem)]">From vote to verified release</h2>
            <p className="lede mt-4">
              No roadmap committee, no VC clock. The serial line moves one app at a time — and every
              component that ships carries a cryptographically verifiable record of how it was made.
            </p>
          </div>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Step n="01" title="Vote">
              The community picks the next open-source app to build. Serial, deliberate, one hull at a time.
            </Step>
            <Step n="02" title="Donate widgets">
              Donors contribute AI-built components by donating spare inference tokens — the model does
              the labor, the human signs the intent.
            </Step>
            <Step n="03" title="QA gate">
              AST scan → build → sandboxed headless run → human review. A deterministic merge bot is the
              only writer to <span className="font-mono text-xs text-[var(--green)]">main</span>.
            </Step>
            <Step n="04" title="Anchor the proof">
              Every release anchors its contribution manifest on Bitcoin SV — provenance that anyone can
              verify, forever.
            </Step>
          </div>
        </div>
      </section>

      {/* ---------- metaphor ---------- */}
      <section className="section border-t border-[var(--border)] bg-[var(--bg-deep)]">
        <div className="container-page grid gap-5 md:grid-cols-2">
          <div className="card card-hover reveal">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border-2 border-[var(--accent)] bg-[var(--surface-2)]" aria-hidden>
              <span className="block h-5 w-3 rounded-full border-2 border-[var(--accent)]" />
            </div>
            <h3 className="font-[var(--font-display)] text-2xl font-semibold">The Handle is the person</h3>
            <p className="mt-3 text-[var(--text-muted)] leading-relaxed">
              The part of the mug you hold. Your handle is your identity in the shipyard — claimed,
              attestable, and yours alone. Glory for shipped work flows to the human behind it.
            </p>
          </div>
          <div className="card card-hover reveal">
            <div className="stain-ring mb-4 h-12 w-12 border border-[var(--green)] bg-[var(--surface-2)]" aria-hidden />
            <h3 className="font-[var(--font-display)] text-2xl font-semibold">The Ring is the contribution</h3>
            <p className="mt-3 text-[var(--text-muted)] leading-relaxed">
              Every merged component leaves a ring. Saturation scales with contribution size —
              GitHub-green grammar — and the manifest of who shipped what is anchored on-chain.
            </p>
          </div>
        </div>
      </section>

      {/* ---------- vote queue ---------- */}
      <section id="vote" className="section border-t border-[var(--border)]">
        <div className="container-page">
          <div className="reveal mb-10 max-w-2xl">
            <span className="eyebrow">The vote</span>
            <h2 className="h-display mt-4 text-[clamp(1.9rem,1.4rem+2vw,3rem)]">One hull at a time, chosen by the yard</h2>
            <p className="lede mt-4">
              Every shipmate gets one vote per proposal. Ghosts may vote too — but an unclaimed
              vote weighs nothing until it has a handle behind it. When the current build ships,
              the top proposal becomes the next keel.
            </p>
          </div>
          <VoteQueue />
        </div>
      </section>

      {/* ---------- tiers ---------- */}
      <section id="tiers" className="section border-t border-[var(--border)]">
        <div className="container-page">
          <div className="reveal mb-12 max-w-2xl">
            <span className="eyebrow">Donate</span>
            <h2 className="h-display mt-4 text-[clamp(1.9rem,1.4rem+2vw,3rem)]">Three ways to leave your mark</h2>
            <p className="lede mt-4">
              You don&rsquo;t need to be a developer, or even run an agent. If you have tokens to spare,
              you have something to build with.
            </p>
          </div>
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
      <section id="console" className="section border-t border-[var(--border)]">
        <div className="container-page">
          <div className="reveal mb-10 max-w-2xl">
            <span className="eyebrow">Paste console · Normie tier</span>
            <h2 className="h-display mt-4 text-[clamp(1.9rem,1.4rem+2vw,3rem)]">Two pastes, one contribution</h2>
            <p className="lede mt-4">
              No install, no account, no API key. Claim a batch, paste the prompt into your chat AI,
              paste the reply back. The console validates every <span className="font-mono text-xs">&lt;contribution&nbsp;id&gt;</span>{' '}
              block against the live queue and hands you a claim link — save it, and the contribution finds
              its handle when you register one.
            </p>
          </div>
          <Console />
        </div>
      </section>

      {/* ---------- first community contributions ---------- */}
      <section id="shipped" className="section border-t border-[var(--border)]">
        <div className="container-page">
          <div className="reveal mb-10 max-w-2xl">
            <span className="eyebrow">Shipped · community contribution</span>
            <h2 className="h-display mt-4 text-[clamp(1.9rem,1.4rem+2vw,3rem)]">Five contributions on the ship</h2>
            <p className="lede mt-4">
              None of these widgets was committed by a maintainer. A donor pasted each through the
              console, the QA pipeline scanned and sandbox-ran it, and the merge bot shipped it — into
              the same opaque-origin sandbox as the proof below. Every merged component leaves a ring.
            </p>
          </div>
          <div className="grid items-stretch gap-5 lg:grid-cols-[0.95fr_1.05fr]">
            <SlotFrame host={host} slotPath="widgets/ship-progress/index.html" title="ship-progress · CS-003 · first community contribution" />
            <div className="card card-hover reveal flex flex-col justify-center gap-4">
              <h3 className="font-[var(--font-display)] text-xl font-semibold">Contributed, QA-gated, bot-merged</h3>
              <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                Ticket CS-003 went from paste to production without anyone touching{' '}
                <span className="font-mono text-xs text-[var(--green)]">main</span> by hand. The contribution is
                recorded in the ledger; the manifest is anchored on-chain in epoch 0.
              </p>
              <div className="flex flex-wrap gap-2">
                <span className="chip">ticket CS-003</span>
                <span className="chip">PR #1 · merged</span>
                <span className="chip font-mono">commit 9c06f0a</span>
                <span className="chip" style={{ color: 'var(--green)' }}>QA green</span>
              </div>
              <div className="flex flex-wrap gap-3">
                <a href={`${REPO}/pull/1`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">View PR #1 ↗</a>
                <a href={`${REPO}/commit/9c06f0afd73605e0b052694cc38a169fd244c4e3`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">Merge commit ↗</a>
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
            <h3 className="font-[var(--font-display)] text-xl font-semibold">The queue shipped itself</h3>
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              CS-001 through CS-005 all ran the same paste &rarr; scan &rarr; sandbox &rarr; bot-merge loop.
              Epoch 1 chained onto epoch 0: its manifest carries the previous epoch&rsquo;s hash, so the
              anchors link forward and any edit to history breaks the chain.
            </p>
            <div className="flex flex-wrap gap-2">
              <span className="chip">CS-001 · PR #2 · <span className="font-mono">6089971</span></span>
              <span className="chip">CS-002 · PR #3 · <span className="font-mono">51cd23f</span></span>
              <span className="chip">CS-004 · PR #4 · <span className="font-mono">0bb10cc</span></span>
              <span className="chip">CS-005 · PR #5 · <span className="font-mono">95fa1d0</span></span>
              <span className="chip" style={{ color: 'var(--green)' }}>QA green · epochs 0–1 anchored</span>
            </div>
            <div className="flex flex-wrap gap-3">
              <a href={`${REPO}/pull/2`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">View PR #2 ↗</a>
              <a href={`${REPO}/pull/3`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">View PR #3 ↗</a>
              <a href={`${REPO}/pull/4`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">View PR #4 ↗</a>
              <a href={`${REPO}/pull/5`} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">View PR #5 ↗</a>
            </div>
          </div>
          <AnchorCard />
        </div>
      </section>

      {/* ---------- live proof (the actual slots) ---------- */}
      <section id="proof" className="section border-t border-[var(--border)] bg-[var(--bg-deep)]">
        <div className="container-page">
          <div className="reveal mb-10 max-w-2xl">
            <span className="eyebrow">Live proof · not a screenshot</span>
            <h2 className="h-display mt-4 text-[clamp(1.9rem,1.4rem+2vw,3rem)]">Watch a hostile widget fail</h2>
            <p className="lede mt-4">
              Both widgets below are running on this page right now, from a separate origin, in
              opaque-origin sandboxes. One is benign. The other tries to read your cookies, touch this
              page&rsquo;s DOM, exfiltrate over the network, and forge bridge messages. The log under each
              frame is what the shell actually saw.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <span className="chip">sandbox=&quot;allow-scripts&quot;</span>
              <span className="chip">connect-src &apos;none&apos;</span>
              <span className="chip">per-slot nonce auth</span>
              <span className="chip" style={{ color: 'var(--green)' }}>7/7 contained in prod</span>
            </div>
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <SlotFrame host={host} slotPath="demo/index.html" title="demo widget (benign)" />
            <SlotFrame host={host} slotPath="probe/index.html" title="probe widget (malicious — must be contained)" />
          </div>
          <div className="reveal mt-8 flex flex-wrap items-center gap-4">
            <button onClick={toggle} className="btn btn-ghost">
              ⇄ Broadcast theme to both slots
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
        <div className="container-page flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="stain-ring block h-5 w-5 border border-[var(--accent)] bg-[var(--bg-deep)]" aria-hidden />
              <span className="font-[var(--font-display)] font-semibold">Coffeestain</span>
            </div>
            <p className="mt-2 text-sm italic text-[var(--text-muted)]">
              Proof, not assertion. Every contribution leaves its mark.
            </p>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <a href={REPO} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">Source on GitHub</a>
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
