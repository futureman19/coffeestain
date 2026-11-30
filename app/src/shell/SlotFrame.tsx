import { useEffect, useRef, useState } from 'react';
import type { BridgeHost, SlotHandle } from '../bridge/host';

const SLOTS_ORIGIN = import.meta.env.VITE_SLOTS_ORIGIN ?? 'http://localhost:4321';

interface Props {
  slotPath: string; // e.g. "demo/index.html"
  host: BridgeHost;
  title?: string;
  /** Pulsing "live" dot in the header (hero). Default is a steady dot. */
  live?: boolean;
  /** Screen height utility. Taller on phones so widget lists don't grow scrollbars. */
  height?: string;
}

/**
 * Renders one untrusted widget in an opaque-origin sandbox, framed like an instrument:
 * paper header bar, dark screen, log strip of what the shell actually saw.
 * NEVER add allow-same-origin / allow-popups / allow-top-navigation.
 * CSP is enforced by RESPONSE HEADERS from the slots origin (server/dev-slots.mjs),
 * not the dead `csp=` attribute.
 * The bridge nonce travels in the URL fragment — fragments never reach server logs.
 * Logs are scoped to THIS frame by nonce, so the same slot can be mounted twice.
 */
export default function SlotFrame({ slotPath, host, title, live = false, height = 'h-72 sm:h-64' }: Props) {
  const ref = useRef<HTMLIFrameElement>(null);
  // Show the last few lines only — a ticker of what the shell saw, not a mirror of the widget.
  const [log, setLog] = useState<{ lines: string[]; total: number }>({ lines: [], total: 0 });

  useEffect(() => {
    const iframe = ref.current!;
    const handle: SlotHandle = host.attach(slotPath, iframe);
    iframe.src = `${SLOTS_ORIGIN}/${slotPath}#n=${handle.nonce}`;

    const onLog = (e: Event) => {
      const ce = e as CustomEvent<{ slot: string; level: string; message: string; nonce?: string }>;
      const d = ce.detail;
      if (d.slot !== slotPath) return;
      if (d.nonce && d.nonce !== handle.nonce) return;
      setLog((s) => ({ lines: [...s.lines, `[${d.level}] ${d.message}`].slice(-4), total: s.total + 1 }));
    };
    window.addEventListener('stain-log', onLog);
    return () => {
      window.removeEventListener('stain-log', onLog);
      handle.destroy();
    };
  }, [slotPath, host]);

  return (
    <div className="overflow-hidden rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)]">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-3.5 py-2">
        <span className="flex min-w-0 items-start gap-2 font-mono text-xs leading-snug text-[var(--text)]">
          <span className={`live-dot mt-[0.3rem] ${live ? 'live-dot-pulse' : ''}`} aria-hidden />
          <span className="line-clamp-2">{title ?? slotPath}</span>
        </span>
        <span className="hidden shrink-0 font-mono text-[11px] text-[var(--text-muted)] sm:inline" title='sandbox="allow-scripts" · opaque origin · connect-src &apos;none&apos;'>
          sandbox="allow-scripts"
        </span>
      </div>
      <iframe
        ref={ref}
        title={title ?? slotPath}
        sandbox="allow-scripts"
        className={`block w-full border-0 bg-[var(--screen)] ${height}`}
      />
      {log.lines.length > 0 && (
        <div className="bg-[var(--bg-deep)] px-3.5 py-2.5">
          {log.total > log.lines.length && (
            <div className="mb-0.5 font-mono text-[10px] text-[var(--text-muted)] opacity-70">
              ··· {log.total - log.lines.length} earlier
            </div>
          )}
          {log.lines.map((l, i) => (
            <div key={i} className="font-mono text-[11px] leading-relaxed text-[var(--text)] opacity-80">
              <span className="text-[var(--accent)]">▸</span> {l}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
