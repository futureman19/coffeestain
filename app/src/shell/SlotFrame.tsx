import { useEffect, useRef, useState } from 'react';
import type { BridgeHost, SlotHandle } from '../bridge/host';

const SLOTS_ORIGIN = import.meta.env.VITE_SLOTS_ORIGIN ?? 'http://localhost:4321';

interface Props {
  slotPath: string; // e.g. "demo/index.html"
  host: BridgeHost;
  title?: string;
}

/**
 * Renders one untrusted widget in an opaque-origin sandbox.
 * NEVER add allow-same-origin / allow-popups / allow-top-navigation.
 * CSP is enforced by RESPONSE HEADERS from the slots origin (server/dev-slots.mjs),
 * not the dead `csp=` attribute.
 * The bridge nonce travels in the URL fragment — fragments never reach server logs.
 */
export default function SlotFrame({ slotPath, host, title }: Props) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [log, setLog] = useState<string[]>([]);

  useEffect(() => {
    const iframe = ref.current!;
    const handle: SlotHandle = host.attach(slotPath, iframe);
    iframe.src = `${SLOTS_ORIGIN}/${slotPath}#n=${handle.nonce}`;

    const onLog = (e: Event) => {
      const ce = e as CustomEvent<{ slot: string; level: string; message: string }>;
      if (ce.detail.slot === slotPath) {
        setLog((l) => [...l.slice(-7), `[${ce.detail.level}] ${ce.detail.message}`]);
      }
    };
    window.addEventListener('stain-log', onLog);
    return () => {
      window.removeEventListener('stain-log', onLog);
      handle.destroy();
    };
  }, [slotPath, host]);

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-[0_10px_40px_-24px_var(--glow)]">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5">
        <span className="flex items-center gap-2 font-mono text-xs text-[var(--text)]">
          <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--green)]" aria-hidden />
          {title ?? slotPath}
        </span>
        <span className="hidden font-mono text-[10px] whitespace-nowrap text-[var(--green)] sm:inline">
          sandbox: allow-scripts · opaque origin
        </span>
      </div>
      <iframe
        ref={ref}
        title={title ?? slotPath}
        sandbox="allow-scripts"
        className="block h-64 w-full border-0 bg-[var(--coffee-900)]"
      />
      {log.length > 0 && (
        <div className="space-y-0.5 border-t border-[var(--border)] bg-[var(--bg-deep)] px-4 py-3">
          {log.map((l, i) => (
            <div key={i} className="font-mono text-[11px] leading-relaxed text-[var(--text-muted)]">{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}
