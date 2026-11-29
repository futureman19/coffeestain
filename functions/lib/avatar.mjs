// Server-side port of app/src/identity/avatar.tsx geometry — keep in sync.
// Deterministic coffee-ring SVG from a seed string (the handle). Used by the
// /api/og/<handle>.png card so the share image matches the on-site avatar.

function fnv1a(str, salt = 0) {
  let h = (0x811c9dc5 ^ salt) >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function ringGeometry(seed) {
  const h1 = fnv1a(seed, 1), h2 = fnv1a(seed, 2), h3 = fnv1a(seed, 3), h4 = fnv1a(seed, 4);
  const hue = 18 + (h1 % 29);
  const thickness = 3.5 + ((h2 >>> 3) % 5) * 0.9;
  const gap = 14 + ((h2 >>> 9) % 40);
  const rotation = h3 % 360;
  const handleAngle = (rotation + 90 + ((h4 >>> 5) % 180)) % 360;
  const wobble = ((h4 >>> 13) % 100) / 100;
  const nSplats = 2 + (h1 % 4);
  const splats = [];
  for (let i = 0; i < nSplats; i++) {
    const a = (fnv1a(seed, 100 + i) % 3600) / 10;
    const rad = 34 + ((fnv1a(seed, 200 + i) % 130) / 100);
    const t = (a * Math.PI) / 180;
    splats.push({
      x: 50 + Math.cos(t) * rad,
      y: 50 + Math.sin(t) * rad,
      r: 0.9 + (fnv1a(seed, 300 + i) % 130) / 100,
      o: 0.35 + (fnv1a(seed, 400 + i) % 45) / 100,
    });
  }
  return { hue, thickness, gap, rotation, splats, handleAngle, wobble };
}

/** SVG group (viewBox 100×100 coordinates) for the ring — no <svg> wrapper,
 *  so the OG card can place it inside a larger canvas via <g transform>. */
export function ringSvgGroup(seed) {
  const g = ringGeometry(seed);
  const ry = 30 - g.wobble * 4;
  const dash = 2 * Math.PI * 30;
  const gapFrac = g.gap / 360;
  const ha = (g.handleAngle * Math.PI) / 180;
  const hx = 50 + Math.cos(ha) * 30;
  const hy = 50 + Math.sin(ha) * ry;
  const c = (l, a) => `hsla(${g.hue}, 62%, ${l}%, ${a})`;
  const splats = g.splats
    .map((s) => `<circle cx="${s.x.toFixed(2)}" cy="${s.y.toFixed(2)}" r="${s.r.toFixed(2)}" fill="${c(32, s.o)}"/>`)
    .join('');
  return `<g transform="rotate(${g.rotation} 50 50)">
<ellipse cx="50" cy="50" rx="30" ry="${ry.toFixed(2)}" fill="none" stroke="${c(30, 0.22)}" stroke-width="${(g.thickness + 2.4).toFixed(2)}"/>
<ellipse cx="50" cy="50" rx="30" ry="${ry.toFixed(2)}" fill="none" stroke="${c(26, 0.9)}" stroke-width="${g.thickness.toFixed(2)}" stroke-dasharray="${(dash * (1 - gapFrac)).toFixed(2)} ${(dash * gapFrac).toFixed(2)}" stroke-linecap="round"/>
</g>
${splats}
<path d="M ${hx.toFixed(2)} ${(hy - 5).toFixed(2)} q 11 5 0 10" fill="none" stroke="${c(24, 0.85)}" stroke-width="3.4" stroke-linecap="round" transform="rotate(${(-g.handleAngle).toFixed(2)} ${hx.toFixed(2)} ${hy.toFixed(2)})"/>`;
}
