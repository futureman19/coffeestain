import { useMemo, useState } from 'react';
import { BridgeHost } from './bridge/host';
import SlotFrame from './shell/SlotFrame';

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
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');

  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    host.setTheme(next, { '--accent': '#c8842a' });
  };

  return (
    <div className="min-h-screen bg-[#171009] p-6 text-[#f3e9dc]">
      <header className="mx-auto mb-8 max-w-3xl">
        <h1 className="font-serif text-3xl">
          Coffeestain <span className="text-[#c8842a]">·</span> shell
        </h1>
        <p className="mt-1 text-sm italic text-[#b8a68e]">
          Proof, not assertion. Every component wears its stain.
        </p>
        <button
          onClick={toggle}
          className="mt-4 rounded-lg border border-[#4a3520] bg-[#221810] px-4 py-2 text-sm hover:border-[#c8842a]"
        >
          theme: {theme} (click to broadcast to slots)
        </button>
      </header>

      <main className="mx-auto grid max-w-3xl gap-4">
        <SlotFrame host={host} slotPath="demo/index.html" title="demo widget (benign)" />
        <SlotFrame host={host} slotPath="probe/index.html" title="probe widget (malicious — must be contained)" />
      </main>
    </div>
  );
}
