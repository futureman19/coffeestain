import type { BridgeHost } from '../bridge/host';
import { Brand } from './Brand';
import { AuthPanel } from '../identity/AuthPanel';

export const NAV: [string, string][] = [
  ['#projects', 'Projects'],
  ['#tiers', 'Donate'],
  ['#console', 'Console'],
  ['/verify/latest', 'Verify'],
];

export const REPO = 'https://github.com/futureman19/coffeestain';

export type Theme = 'light' | 'dark';

export function ThemeToggle({ theme, onClick }: { theme: Theme; onClick: () => void }) {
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

/** The site nav, shared by the landing page and every project page. */
export function SiteNav({ theme, toggle }: { theme: Theme; toggle: () => void }) {
  return (
    <nav className="nav-blur sticky top-0 z-50">
      <div className="container-page grid h-14 grid-cols-[1fr_auto_1fr] items-center gap-4">
        <div className="col-start-1 min-w-0"><Brand href="/" /></div>
        {/* explicit column starts: a display:none middle (<md) would auto-place the actions
            into col 2 and strand an empty 1fr col on the right */}
        <div className="col-start-2 hidden items-center gap-6 text-sm text-[var(--text-muted)] md:flex">
          {NAV.map(([href, label]) => (
            <a key={href} className="no-underline transition-colors hover:text-[var(--text)]" href={href}>
              {label}
            </a>
          ))}
        </div>
        <div className="col-start-3 flex items-center justify-self-end gap-2">
          <AuthPanel />
          <ThemeToggle theme={theme} onClick={toggle} />
          <a href={REPO} className="hidden px-2 text-sm text-[var(--text-muted)] no-underline transition-colors hover:text-[var(--text)] sm:inline" target="_blank" rel="noreferrer">
            GitHub ↗
          </a>
        </div>
      </div>
    </nav>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-[var(--border)] py-12">
      <div className="container-page flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
        <div>
          <Brand href="/" />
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
          <a href="/privacy" className="btn btn-ghost btn-sm">Privacy</a>
          <a href="/terms" className="btn btn-ghost btn-sm">Terms</a>
        </div>
      </div>
    </footer>
  );
}

/** Widgets over the bridge need the shell's host + per-theme tokens — same as the landing page. */
export const widgetTokens = (t: Theme) =>
  t === 'dark' ? { '--accent': '#5fd48a', '--ring': '#c98a55' } : { '--accent': '#0a733b', '--ring': '#7a4a21' };
export type { BridgeHost };
