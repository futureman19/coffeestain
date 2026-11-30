/**
 * Brand lockup: the coffee-ring mark + wordmark. Shared by the front page,
 * the wall (/handle) and the verifier (/verify/<epoch>) so all three navs match.
 */
export function BrandMark({ className = 'brand-mark' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      {/* the ring a mug leaves behind: a heavy outer edge and a fainter inner one */}
      <circle cx="12" cy="12" r="8" fill="none" stroke="var(--ring)" strokeWidth="3.6" />
      <circle cx="12" cy="12" r="4.6" fill="none" stroke="var(--ring)" strokeWidth="1.4" opacity="0.55" />
    </svg>
  );
}

export function Brand({ href = '#top' }: { href?: string }) {
  return (
    <a href={href} className="flex items-center gap-2 no-underline" aria-label="Coffeestain — home">
      <BrandMark />
      <span className="brand-word">Coffeestain</span>
    </a>
  );
}
