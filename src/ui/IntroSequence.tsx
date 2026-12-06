import { useEffect, useRef, useState } from 'preact/hooks';
import { LOGO_PATH, LOGO_VIEWBOX } from './logoPath';

// v1.14.19 (Gabe 21 Nov 2026 9:08 PM, item 1): "The length is about right, but it looks hectic. Simplify it to two laser
// passes: the first etches the mark, the second fills the 'MA' text inside it. When it drops into the top-left corner, it must
// land exactly on the position and size of the logo mark/lockup in the main screen header (no jump or resize at the end)."
// One laser, one SVG, one clock:
//   pass 1 (0 .. INTRO_OUTLINE_MS): the laser traces the knot's outline, line by line;
//   pass 2 (.. + INTRO_FILL_MS): the laser rasters down the mark and fills it in gold (the solid "MA" centre appears);
//   drop   (.. + INTRO_DROP_MS): the mark moves and shrinks onto the REAL header logo (measured on the page underneath, which
//          is already rendered), while the black stage fades away. The app's own logo is then under it, same place and size.
// Total INTRO_PLAY_MS (about the old length). Tap to skip. Plays in full with reduced motion too (Gabe, v1.4.7).

export const INTRO_OUTLINE_MS = 1050;
export const INTRO_FILL_MS = 800;
export const INTRO_DROP_MS = 700;
/** Full intro length: the two passes and the drop (v1.14.13: about 2.75 s). */
export const INTRO_PLAY_MS = INTRO_OUTLINE_MS + INTRO_FILL_MS + INTRO_DROP_MS + 150;
/** Raster sweeps of the fill pass (left-right-left ...). */
export const INTRO_FILL_SWEEPS = 7;

export type IntroPhase = 'idle' | 'play' | 'done';
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the drop lands: the header logo (or the passcode screen's), measured; else the old top-left corner. */
export const INTRO_TARGETS = ['.topbar .brand .logo__mark', '.brand--mima .logo__mark', '.lockscreen__logo'];
export const INTRO_FALLBACK: Box = { left: 28, top: 22, width: 64, height: 82 };
export function introTarget(doc: Pick<Document, 'querySelector'> = document): Box {
  for (const sel of INTRO_TARGETS) {
    const el = doc.querySelector(sel);
    const r = el?.getBoundingClientRect();
    if (r && r.width > 0 && r.height > 0) return { left: r.left, top: r.top, width: r.width, height: r.height };
  }
  return INTRO_FALLBACK;
}
/** The stage box at the start: the mark centred, 280 x 360 (the same viewBox as the header, so the drop only scales). */
export function introStart(w: number, h: number): Box {
  const width = Math.min(280, w * 0.6);
  const height = width * (360 / 280);
  return { left: (w - width) / 2, top: (h - height) / 2 - h * 0.03, width, height };
}
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function IntroSequence({ onDone }: { onDone: () => void }) {
  const [phase, setPhase] = useState<IntroPhase>('idle');
  const stageRef = useRef<HTMLDivElement | null>(null);
  const logoRef = useRef<HTMLDivElement | null>(null);
  const outlineRef = useRef<SVGPathElement | null>(null);
  const clipRef = useRef<SVGRectElement | null>(null);
  const laserRef = useRef<HTMLSpanElement | null>(null);
  const done = useRef(false);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    setPhase('done');
    onDone();
  };

  useEffect(() => {
    const id = requestAnimationFrame(() => setPhase('play'));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (phase !== 'play') return;
    const stop = window.setTimeout(finish, INTRO_PLAY_MS + 400); // safety net if frames stall
    const logo = logoRef.current;
    const outline = outlineRef.current;
    const clip = clipRef.current;
    const laser = laserRef.current;
    const stage = stageRef.current;
    if (!logo || !outline || !clip || !laser || !stage) return () => window.clearTimeout(stop);
    const [, , vw, vh] = LOGO_VIEWBOX.split(/\s+/).map(Number);
    const start = introStart(window.innerWidth, window.innerHeight);
    let target: Box | null = null;
    const place = (b: Box) => {
      logo.style.left = `${b.left}px`;
      logo.style.top = `${b.top}px`;
      logo.style.width = `${b.width}px`;
      logo.style.height = `${b.height}px`;
    };
    place(start);
    let total = 0;
    try {
      total = outline.getTotalLength();
    } catch {
      total = 0;
    }
    /** viewBox point -> position inside the logo box (the svg uses xMidYMid meet, like the header). */
    const toBox = (x: number, y: number) => {
      const r = logo.getBoundingClientRect();
      const s = Math.min(r.width / vw, r.height / vh);
      const ox = (r.width - vw * s) / 2;
      const oy = (r.height - vh * s) / 2;
      return { x: ox + x * s, y: oy + y * s };
    };
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = now - t0;
      if (t < INTRO_OUTLINE_MS) {
        // pass 1: the outline, drawn by one laser
        const p = t / INTRO_OUTLINE_MS;
        outline.style.strokeDashoffset = String(1 - p);
        if (total) {
          try {
            const pt = outline.getPointAtLength(p * total);
            const b = toBox(pt.x, pt.y);
            laser.style.transform = `translate(${b.x}px, ${b.y}px) translate(-50%, -50%)`;
            laser.style.opacity = '1';
          } catch {
            /* some test DOMs have no SVG geometry */
          }
        }
      } else if (t < INTRO_OUTLINE_MS + INTRO_FILL_MS) {
        // pass 2: the fill, rastered top to bottom by the same laser (left-right sweeps)
        outline.style.strokeDashoffset = '0';
        const p = (t - INTRO_OUTLINE_MS) / INTRO_FILL_MS;
        clip.setAttribute('height', String(vh * p));
        const sweep = p * INTRO_FILL_SWEEPS;
        const along = sweep % 1;
        const x = Math.floor(sweep) % 2 === 0 ? along : 1 - along;
        const b = toBox(vw * (0.08 + 0.84 * x), vh * p);
        laser.style.transform = `translate(${b.x}px, ${b.y}px) translate(-50%, -50%)`;
        laser.style.opacity = '1';
      } else {
        // the drop: onto the header logo, measured now (the page under the intro is rendered)
        clip.setAttribute('height', String(vh));
        laser.style.opacity = '0';
        if (!target) target = introTarget();
        const p = Math.min(1, (t - INTRO_OUTLINE_MS - INTRO_FILL_MS) / INTRO_DROP_MS);
        const e = ease(p);
        place({ left: lerp(start.left, target.left, e), top: lerp(start.top, target.top, e), width: lerp(start.width, target.width, e), height: lerp(start.height, target.height, e) });
        stage.style.opacity = String(1 - e); // the black stage fades; the mark itself stays solid
        outline.style.opacity = String(Math.max(0, 1 - p * 4)); // the etched line goes, so the landed mark matches the header's
        if (p >= 1) {
          place(target);
          finish();
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(stop);
    };
  }, [phase]);

  return (
    <div class={`intro intro--${phase}`} role="dialog" aria-label="Mindful Martial Arts" onClick={() => (phase === 'play' ? finish() : undefined)}>
      <div class="intro__stage" ref={stageRef} />
      <div class="intro__logo" ref={logoRef}>
        <svg viewBox={LOGO_VIEWBOX} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <defs>
            <clipPath id="intro-fill-clip">
              <rect ref={clipRef} x="0" y="0" width="100%" height="0" />
            </clipPath>
          </defs>
          <path class="intro__fill" d={LOGO_PATH} clip-path="url(#intro-fill-clip)" />
          <path class="intro__outline" ref={outlineRef} d={LOGO_PATH} pathLength={1} />
        </svg>
        <span class="intro__laser" ref={laserRef} aria-hidden="true" />
      </div>
      {phase === 'play' && <button type="button" class="intro__hint" onClick={(event) => {
        event.stopPropagation();
        finish();
      }}>Tap to skip</button>}
    </div>
  );
}
