import { useEffect, useState } from 'react';
import type { EpochEntry } from './verify';

interface IndexFile {
  explorer: string;
  epochs: EpochEntry[];
}

/**
 * On-chain provenance card for the shipped section. Shows the latest anchor
 * with a txid hover-card (full txid + manifest hash + verify link). Works on
 * touch too: tapping the txid chip toggles the same detail open.
 */
export function AnchorCard() {
  const [entry, setEntry] = useState<EpochEntry | null>(null);
  const [explorer, setExplorer] = useState('https://whatsonchain.com/tx/');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/anchors/index.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((idx: IndexFile | null) => {
        if (cancelled || !idx?.epochs?.length) return;
        setEntry(idx.epochs[idx.epochs.length - 1]);
        if (idx.explorer) setExplorer(idx.explorer);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (!entry) return null;

  return (
    <div
      className="card reveal mt-5"
      style={{ borderColor: 'var(--green)', background: 'color-mix(in oklab, var(--green) 7%, var(--surface))' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full" style={{ background: 'var(--green)', color: 'var(--on-accent)' }}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" aria-hidden>
              <path d="M12 3l7 4v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V7z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
              <path d="M9 12l2 2 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <div>
            <div className="font-[var(--font-display)] text-lg font-semibold text-[var(--text)]">
              Anchored on Bitcoin SV · epoch {entry.epoch}
            </div>
            <div className="text-sm text-[var(--text-muted)]">
              {entry.count} contribution{entry.count === 1 ? '' : 's'} · block {entry.block} · {entry.anchoredAt}
            </div>
          </div>
        </div>
        <a href={`/verify/${entry.epoch}`} className="btn btn-primary btn-sm">Verify this proof →</a>
      </div>

      {/* txid chip with hover-card / tap-to-expand */}
      <div className="relative mt-4 inline-block">
        <button
          type="button"
          onMouseEnter={() => setOpen(true)}
          onMouseLeave={() => setOpen(false)}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="chip cursor-pointer transition-colors hover:border-[var(--green)]"
        >
          <span className="text-[0.6rem] uppercase tracking-[0.14em]">txid</span>
          {entry.txid.slice(0, 12)}…{entry.txid.slice(-8)}
          <svg viewBox="0 0 16 16" className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" aria-hidden>
            <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {open && (
          <div className="card absolute left-0 top-full z-30 mt-2 w-[min(20rem,80vw)] shadow-xl">
            <div className="font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[var(--text-muted)]">Full anchor txid</div>
            <div className="mt-1 break-all font-mono text-[11px] leading-relaxed text-[var(--text-muted)]">{entry.txid}</div>
            <div className="mt-3 font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[var(--text-muted)]">Manifest SHA-256</div>
            <div className="mt-1 break-all font-mono text-[11px] leading-relaxed" style={{ color: 'var(--green)' }}>{entry.manifestHash}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={`/verify/${entry.epoch}`} className="btn btn-primary btn-sm">Verify in browser</a>
              <a href={`${explorer}${entry.txid}`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">Explorer ↗</a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
