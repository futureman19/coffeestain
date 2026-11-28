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
    <div className="rounded-xl border border-[#4a3520] bg-[#221810] p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-mono text-xs text-[#b8a68e]">{title ?? slotPath}</span>
        <span className="font-mono text-[10px] text-[#7fb069]">sandbox: allow-scripts · opaque origin</span>
      </div>
      <iframe
        ref={ref}
        title={title ?? slotPath}
        sandbox="allow-scripts"
        className="h-56 w-full rounded-lg border-0 bg-[#171009]"
      />
      {log.length > 0 && (
        <div className="mt-2 space-y-0.5">
          {log.map((l, i) => (
            <div key={i} className="font-mono text-[11px] text-[#b8a68e]">{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}
