import { useEffect, useRef, useState } from 'react';
import type { MugScene, MugTheme } from './mugScene';
import { MugArt } from './MugArt';

/**
 * The floating mug. Three.js is imported only when the section approaches the viewport, so the
 * landing bundle never pays for it. Falls back to the SVG mug when WebGL is missing or the
 * chunk fails to load.
 */
export function FloatingMug({ theme }: { theme: MugTheme }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<MugScene | null>(null);
  const themeRef = useRef<MugTheme>(theme);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');

  useEffect(() => {
    themeRef.current = theme;
    sceneRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let cancelled = false;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        io.disconnect();
        setStatus('loading');
        import('./mugScene')
          .then(({ createMugScene }) => {
            if (cancelled || !canvasRef.current) return;
            try {
              sceneRef.current = createMugScene(canvasRef.current, {
                theme: themeRef.current,
                reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
              });
              (window as unknown as { __MUG?: MugScene }).__MUG = sceneRef.current;
              setStatus('ready');
            } catch (e) {
              console.warn('mug scene failed', e);
              setStatus('failed');
            }
          })
          .catch((e) => {
            console.warn('mug chunk failed', e);
            if (!cancelled) setStatus('failed');
          });
      },
      { rootMargin: '600px' },
    );
    io.observe(stage);
    return () => {
      cancelled = true;
      io.disconnect();
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  return (
    <div className="mug-stage-wrap">
      <div ref={stageRef} className="mug-stage" data-status={status}>
        <canvas ref={canvasRef} className="mug-canvas" aria-label="A floating coffee mug. Drag to tilt it; tip it too far and it spills." role="img" />
        {status !== 'ready' && (
          <div className="mug-fallback" aria-hidden>
            <MugArt />
          </div>
        )}
      </div>
      <p className="mug-hint">
        <span className="live-dot" aria-hidden />
        {status === 'ready' ? (
          <span className="block"><span className="block">Drag the mug to tilt it.</span><span className="block">Tip it too far and it spills — every spill leaves its ring on the paper.</span></span>
        ) : status === 'failed' ? (
          <>The Handle is the person. The ring is the contribution.</>
        ) : (
          <>Pouring the coffee…</>
        )}
      </p>
    </div>
  );
}
