// Task 3.2 · Procedural avatar: a coffee ring generated deterministically from
// a seed string (the handle). No uploads anywhere — same handle, same ring,
// forever, on any client. Geometry lives in plain numbers so the OG-image
// function (server side) can reuse the exact same shape via avatarSvgString().

/** FNV-1a 32-bit — tiny, stable, dependency-free. */
function fnv1a(str: string, salt = 0): number {
  let h = (0x811c9dc5 ^ salt) >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export interface RingGeometry {
  hue: number;            // 18–46: coffee browns → caramel
  thickness: number;      // ring stroke width
  gap: number;            // the break in the ring (lift mark)
  rotation: number;       // where the gap + handle sit, deg
  splats: { x: number; y: number; r: number; o: number }[];
  handleAngle: number;    // mug-handle orientation, deg
  wobble: number;         // elliptical squish, 0–1
}

export function ringGeometry(seed: string): RingGeometry {
  const h1 = fnv1a(seed, 1), h2 = fnv1a(seed, 2), h3 = fnv1a(seed, 3), h4 = fnv1a(seed, 4);
  const hue = 18 + (h1 % 29);
  const thickness = 3.5 + ((h2 >>> 3) % 5) * 0.9;          // 3.5 – 7.1
  const gap = 14 + ((h2 >>> 9) % 40);                       // 14 – 53 deg
  const rotation = h3 % 360;
  const handleAngle = (rotation + 90 + ((h4 >>> 5) % 180)) % 360;
  const wobble = ((h4 >>> 13) % 100) / 100;                 // 0 – 0.99
  const nSplats = 2 + (h1 % 4);                             // 2 – 5
  const splats: RingGeometry['splats'] = [];
  for (let i = 0; i < nSplats; i++) {
    const a = (fnv1a(seed, 100 + i) % 3600) / 10;           // 0 – 360 deg
    const rad = 34 + ((fnv1a(seed, 200 + i) % 130) / 100);  // 34 – 35.3 (just outside ring)
    const t = (a * Math.PI) / 180;
    splats.push({
      x: 50 + Math.cos(t) * rad,
      y: 50 + Math.sin(t) * rad,
      r: 0.9 + (fnv1a(seed, 300 + i) % 130) / 100,          // 0.9 – 2.2
      o: 0.35 + (fnv1a(seed, 400 + i) % 45) / 100,          // 0.35 – 0.79
    });
  }
  return { hue, thickness, gap, rotation, splats, handleAngle, wobble };
}

function color(g: RingGeometry, lightness: number, alpha: number): string {
  return `hsla(${g.hue}, 62%, ${lightness}%, ${alpha})`;
}

/**
 * Standalone SVG markup (viewBox 100×100). Used by the wall, the nav chip and
 * the server-side OG card so every surface renders the identical ring.
 */
export function avatarSvgString(seed: string, opts: { bg?: string; size?: number } = {}): string {
  const g = ringGeometry(seed);
  const ry = 30 - g.wobble * 4; // elliptical squish: 26 – 30
  const dash = 2 * Math.PI * 30; // approximate circumference for the gap
  const gapFrac = g.gap / 360;
  const ha = (g.handleAngle * Math.PI) / 180;
  const hx = 50 + Math.cos(ha) * 30;
  const hy = 50 + Math.sin(ha) * ry;
  const splats = g.splats
    .map((s) => `<circle cx="${s.x.toFixed(2)}" cy="${s.y.toFixed(2)}" r="${s.r.toFixed(2)}" fill="${color(g, 32, s.o)}"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${opts.size ?? 100}" height="${opts.size ?? 100}" role="img" aria-label="ring avatar for ${seed}">
${opts.bg ? `<rect width="100" height="100" fill="${opts.bg}"/>` : ''}
<g transform="rotate(${g.rotation} 50 50)">
  <ellipse cx="50" cy="50" rx="30" ry="${ry.toFixed(2)}" fill="none" stroke="${color(g, 30, 0.22)}" stroke-width="${(g.thickness + 2.4).toFixed(2)}"/>
  <ellipse cx="50" cy="50" rx="30" ry="${ry.toFixed(2)}" fill="none" stroke="${color(g, 26, 0.9)}" stroke-width="${g.thickness.toFixed(2)}" stroke-dasharray="${(dash * (1 - gapFrac)).toFixed(2)} ${(dash * gapFrac).toFixed(2)}" stroke-linecap="round"/>
</g>
${splats}
<g transform="rotate(${g.handleAngle} 50 50)">
  <path d="M ${hx.toFixed(2)} ${(hy - 5).toFixed(2)} q 11 5 0 10" fill="none" stroke="${color(g, 24, 0.85)}" stroke-width="3.4" stroke-linecap="round" transform="rotate(${(-g.handleAngle).toFixed(2)} ${hx.toFixed(2)} ${hy.toFixed(2)})"/>
</g>
</svg>`;
}

/** React wrapper — inline SVG component for the SPA. */
export function Avatar({ seed, size = 96, className = '', title }: { seed: string; size?: number; className?: string; title?: string }) {
  const g = ringGeometry(seed);
  const ry = 30 - g.wobble * 4;
  const dash = 2 * Math.PI * 30;
  const gapFrac = g.gap / 360;
  const ha = (g.handleAngle * Math.PI) / 180;
  const hx = 50 + Math.cos(ha) * 30;
  const hy = 50 + Math.sin(ha) * ry;
  const stroke = `hsla(${g.hue}, 62%, 26%, 0.9)`;
  const halo = `hsla(${g.hue}, 62%, 30%, 0.22)`;
  return (
    <svg
      viewBox="0 0 100 100" width={size} height={size} className={className}
      role="img" aria-label={title ?? `procedural ring avatar for ${seed}`}
    >
      <g transform={`rotate(${g.rotation} 50 50)`}>
        <ellipse cx="50" cy="50" rx="30" ry={ry} fill="none" stroke={halo} strokeWidth={g.thickness + 2.4} />
        <ellipse
          cx="50" cy="50" rx="30" ry={ry} fill="none" stroke={stroke} strokeWidth={g.thickness}
          strokeDasharray={`${dash * (1 - gapFrac)} ${dash * gapFrac}`} strokeLinecap="round"
        />
      </g>
      {g.splats.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={`hsla(${g.hue}, 62%, 32%, ${s.o})`} />
      ))}
      <path
        d={`M ${hx} ${hy - 5} q 11 5 0 10`}
        fill="none" stroke={`hsla(${g.hue}, 62%, 24%, 0.85)`} strokeWidth="3.4" strokeLinecap="round"
        transform={`rotate(${-g.handleAngle} ${hx} ${hy})`}
      />
    </svg>
  );
}
