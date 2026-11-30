/* ---------- metaphor art: a mug seen from above, leaving a ring, pure SVG (fallback) ---------- */
export function MugArt() {
  return (
    <svg viewBox="0 0 240 240" className="mx-auto h-auto w-full max-w-[16rem]" role="img" aria-label="A mug of coffee, viewed from above, leaving a coffee ring">
      <defs>
        <radialGradient id="coffee" cx="38%" cy="32%" r="80%">
          <stop offset="0%" stopColor="#6b4423" />
          <stop offset="55%" stopColor="#3d2413" />
          <stop offset="100%" stopColor="#1c0f06" />
        </radialGradient>
      </defs>
      <circle cx="120" cy="120" r="110" fill="var(--ring)" opacity="0.07" />
      <circle cx="120" cy="120" r="104" fill="none" stroke="var(--ring)" strokeWidth="6" opacity="0.12" />
      <circle cx="120" cy="120" r="110" fill="none" stroke="var(--ring)" strokeWidth="1.8" opacity="0.55" />
      <circle cx="120" cy="120" r="92" fill="var(--surface)" stroke="var(--border)" strokeWidth="2" />
      <path d="M186 98 C 226 102, 226 138, 186 142" fill="none" stroke="var(--border-strong)" strokeWidth="14" strokeLinecap="round" />
      <path d="M186 98 C 226 102, 226 138, 186 142" fill="none" stroke="var(--accent)" strokeWidth="5" strokeLinecap="round" />
      <circle cx="120" cy="120" r="72" fill="var(--surface-2)" stroke="var(--border)" strokeWidth="2" />
      <circle cx="120" cy="120" r="60" fill="url(#coffee)" />
      <path d="M92 104 q28 -18 56 0 q-28 30 -56 0" fill="none" stroke="#c99b6a" strokeOpacity="0.35" strokeWidth="5" strokeLinecap="round" />
      <circle cx="146" cy="146" r="7" fill="#c99b6a" fillOpacity="0.22" />
    </svg>
  );
}
