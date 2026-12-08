/**
 * The drop animation: the chosen file is pulled into a black hole, which gulps it, collapses and
 * flashes into the next screen. Pure presentation: the file is read in the pipeline worker at the
 * same time, and App waits for whichever finishes last. Only the file name is shown, never content.
 */
import { motion } from 'framer-motion';
import { useEffect, useMemo } from 'react';
import { seeded, spiralPath, startOffset, type Point } from './spiral';

export type { Point } from './spiral';

/** Seconds. The file reaches the singularity at GULP; the screen is covered by END. */
const FALL_START = 0.3;
const GULP = 1.8;
const END = GULP + 0.75;
export const SWALLOW_MS = END * 1000;

const HOT = 'var(--app-hot)';
const WARM = '#fff1dc';

export interface BlackHoleProps {
  name: string;
  /** Where the file came from on screen (drop point, or the drop zone's centre). */
  from: Point | null;
  /** The file has hit the singularity (sound cue). */
  onGulp?: () => void;
  /** The screen is fully covered: safe to switch screens. */
  onDone: () => void;
}

function extOf(name: string): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name);
  return m?.[1] ? m[1].toUpperCase() : 'TXT';
}

export function BlackHole({ name, from, onGulp, onDone }: BlackHoleProps) {
  useEffect(() => {
    const g = window.setTimeout(() => onGulp?.(), GULP * 1000);
    const d = window.setTimeout(onDone, SWALLOW_MS);
    return () => {
      window.clearTimeout(g);
      window.clearTimeout(d);
    };
    // runs once per drop; the parent remounts this component for a new file
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scene = useMemo(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const center = { x: vw / 2, y: vh / 2 };
    const D = Math.min(vw * 0.62, vh * 0.42, 320);
    const start = startOffset(from, center, Math.max(D * 0.85, Math.min(vw, vh) * 0.32));

    // the file: pop in where it was dropped, hover, then spiral in (tidally locked, stretching)
    const path = spiralPath(start.x, start.y, 1.35, 30);
    const f0 = FALL_START / GULP;
    const fall = path.t.slice(1);
    const card = {
      x: [start.x, start.x, start.x, ...path.x.slice(1)],
      y: [start.y, start.y - 6, start.y, ...path.y.slice(1)],
      rotate: [-8, 3, 0, ...path.angle.slice(1)],
      scaleX: [0.6, 1.06, 1, ...fall.map((t) => (1 - 0.7 * t) * Math.pow(1 - t, 0.6))],
      scaleY: [0.6, 1.06, 1, ...fall.map((t) => (1 - 0.7 * t) * (1 + 2 * t * t * t))],
      opacity: [0, 1, 1, ...fall.map((t) => (t < 0.8 ? 1 : 1 - (t - 0.8) / 0.2))],
      times: [0, f0 * 0.5, f0, ...fall.map((t) => f0 + (1 - f0) * Math.sqrt(t))],
    };

    const rand = seeded(42);
    const stars = Array.from({ length: 46 }, () => ({
      left: rand() * 100,
      top: rand() * 100,
      size: rand() < 0.15 ? 2 : 1,
      alpha: 0.35 + rand() * 0.6,
    }));

    // accretion debris and a few chat bubbles, swept in from off-screen
    const far = Math.hypot(vw, vh) / 2;
    const debris = Array.from({ length: 20 }, (_, i) => {
      const a = rand() * Math.PI * 2;
      const r = far * (0.5 + rand() * 0.55);
      const p = spiralPath(Math.cos(a) * r, Math.sin(a) * r, 0.7 + rand() * 0.7, 16);
      const delay = 0.1 + rand() * 0.75;
      const duration = Math.max(0.6, Math.min(1.35, GULP - delay));
      return {
        ...p,
        times: p.t.map((t) => Math.sqrt(t)),
        opacity: p.t.map((t) => (t === 0 ? 0 : t > 0.85 ? 0 : 1)),
        delay,
        duration,
        bubble: i % 4 === 0,
        hot: i % 3 === 0,
        size: 2 + rand() * 3,
      };
    });
    return { center, D, card, stars, debris };
  }, [from]);

  const { center, D, card } = scene;
  const ext = extOf(name);
  const label = name.replace(/\.[a-z0-9]{1,5}$/i, '') || 'chat';
  // the disk: a conic gradient (brighter on the side spinning towards us) cut to a ring
  const diskStyle = {
    background: `conic-gradient(from 200deg, ${HOT}, ${WARM} 12%, ${HOT} 26%, transparent 42%, color-mix(in srgb, ${HOT} 55%, transparent) 60%, ${WARM} 82%, ${HOT})`,
    WebkitMaskImage: 'radial-gradient(closest-side, transparent 37%, #000 41%, #000 62%, transparent 100%)',
    maskImage: 'radial-gradient(closest-side, transparent 37%, #000 41%, #000 62%, transparent 100%)',
  } as const;
  const spin = { rotate: 360 };
  const spinT = { repeat: Infinity, duration: 2.2, ease: 'linear' } as const;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden" role="status" aria-live="polite">
      <span className="sr-only">Reading your chat</span>

      {/* space opens up over the page */}
      <motion.div
        className="absolute inset-0"
        style={{ background: 'radial-gradient(circle at 50% 50%, #000 0%, #04050a 45%, #0a0c18 100%)' }}
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 1, 1] }}
        transition={{ duration: END, times: [0, 0.28, 1] }}
      />

      {/* stars, dragged round and inwards */}
      <motion.div
        className="absolute inset-0"
        style={{ transformOrigin: '50% 50%' }}
        initial={{ opacity: 0, rotate: 0, scale: 1.15 }}
        animate={{ opacity: [0, 1, 1, 0], rotate: 38, scale: 0.5 }}
        transition={{ duration: END, ease: [0.55, 0, 0.9, 0.4], opacity: { duration: END, times: [0, 0.2, 0.72, 0.85] } }}
      >
        {scene.stars.map((s, i) => (
          <span
            key={i}
            className="absolute rounded-full bg-white"
            style={{ left: `${s.left}%`, top: `${s.top}%`, width: s.size, height: s.size, opacity: s.alpha }}
          />
        ))}
      </motion.div>

      {/* debris */}
      {scene.debris.map((d, i) => (
        <motion.span
          key={i}
          className="absolute"
          style={{
            left: center.x,
            top: center.y,
            width: d.bubble ? 12 : d.size,
            height: d.bubble ? 7 : d.size,
            marginLeft: d.bubble ? -6 : -d.size / 2,
            marginTop: d.bubble ? -3.5 : -d.size / 2,
            borderRadius: d.bubble ? 4 : 999,
            background: d.hot ? HOT : WARM,
            boxShadow: d.hot ? `0 0 6px ${HOT}` : undefined,
          }}
          initial={{ x: d.x[0], y: d.y[0], opacity: 0 }}
          animate={{ x: d.x, y: d.y, rotate: d.angle, opacity: d.opacity }}
          transition={{ duration: d.duration, delay: d.delay, times: d.times, ease: 'linear' }}
        />
      ))}

      {/* the black hole */}
      <motion.div
        className="absolute"
        style={{ left: center.x - D / 2, top: center.y - D / 2, width: D, height: D }}
        initial={{ scale: 0, opacity: 0 }}
        animate={{ scale: [0, 1.08, 1, 1, 1.2, 0], opacity: [0, 1, 1, 1, 1, 0] }}
        transition={{ duration: GULP + 0.3, times: [0, 0.2, 0.28, GULP / (GULP + 0.3), (GULP + 0.12) / (GULP + 0.3), 1], ease: 'easeInOut' }}
      >
        {/* glow */}
        <div
          className="absolute rounded-full"
          style={{ inset: '-45%', background: `radial-gradient(closest-side, color-mix(in srgb, ${HOT} 45%, transparent), transparent 70%)` }}
        />
        {/* far side of the disk */}
        <div className="absolute inset-0" style={{ transform: 'scaleY(0.27)' }}>
          <motion.div className="absolute inset-0 rounded-full" style={diskStyle} animate={spin} transition={spinT} />
        </div>
        {/* light bent over and under the hole */}
        <motion.div
          className="absolute rounded-full"
          style={{
            inset: '24%',
            background: `conic-gradient(from 0deg, ${WARM}, ${HOT} 20%, color-mix(in srgb, ${HOT} 30%, transparent) 50%, ${HOT} 75%, ${WARM})`,
            WebkitMaskImage: 'radial-gradient(closest-side, transparent 70%, #000 76%, #000 86%, transparent 100%)',
            maskImage: 'radial-gradient(closest-side, transparent 70%, #000 76%, #000 86%, transparent 100%)',
          }}
          animate={{ rotate: -360 }}
          transition={{ repeat: Infinity, duration: 3.2, ease: 'linear' }}
        />
        {/* event horizon */}
        <motion.div
          className="absolute rounded-full bg-black"
          style={{ inset: '32%', boxShadow: `0 0 18px 3px color-mix(in srgb, ${HOT} 70%, transparent), inset 0 0 24px #000` }}
          animate={{ scale: [1, 1, 1.18, 1] }}
          transition={{ duration: GULP + 0.3, times: [0, GULP / (GULP + 0.3) - 0.02, GULP / (GULP + 0.3) + 0.06, 1] }}
        />
        {/* near side of the disk, in front of the hole */}
        <div className="absolute inset-0" style={{ transform: 'scaleY(0.27)', clipPath: 'inset(50% 0 0 0)' }}>
          <motion.div className="absolute inset-0 rounded-full" style={diskStyle} animate={spin} transition={spinT} />
        </div>
      </motion.div>

      {/* the file */}
      <motion.div
        className="absolute"
        style={{ left: center.x - 62, top: center.y - 78, width: 124, height: 156 }}
        initial={{ x: card.x[0], y: card.y[0], opacity: 0 }}
        animate={{ x: card.x, y: card.y, rotate: card.rotate, scaleX: card.scaleX, scaleY: card.scaleY, opacity: card.opacity }}
        transition={{ duration: GULP, times: card.times, ease: 'linear' }}
      >
        <div className="flex h-full w-full flex-col rounded-2xl bg-[#f4f6ff] p-3 text-[#101433] shadow-[0_14px_40px_rgba(0,0,0,0.45)]">
          <div className="flex items-center justify-between">
            <span className="mono rounded-full px-2 py-0.5 text-[9px] tracking-[0.14em] text-white" style={{ background: HOT }}>
              {ext}
            </span>
            <span className="mono text-[9px] text-[#101433]/40">2026</span>
          </div>
          <div className="mt-3 flex flex-1 flex-col gap-1.5">
            <span className="h-2.5 w-[70%] rounded-full bg-[#101433]/15" />
            <span className="h-2.5 w-[55%] self-end rounded-full" style={{ background: `color-mix(in srgb, ${HOT} 45%, transparent)` }} />
            <span className="h-2.5 w-[80%] rounded-full bg-[#101433]/15" />
            <span className="h-2.5 w-[40%] self-end rounded-full" style={{ background: `color-mix(in srgb, ${HOT} 45%, transparent)` }} />
            <span className="h-2.5 w-[60%] rounded-full bg-[#101433]/15" />
          </div>
          <div className="mono truncate text-[9px] tracking-[0.04em] text-[#101433]/60">{label}</div>
        </div>
      </motion.div>

      {/* caption */}
      <motion.div
        className="mono absolute inset-x-0 text-center text-[10px] tracking-[0.16em] text-white/70 uppercase"
        style={{ top: center.y + D * 0.6 }}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: [0, 1, 1, 0], y: 0 }}
        transition={{ duration: GULP, times: [0, 0.25, 0.85, 1] }}
      >
        Pulling your chat in
        <div className="mt-1.5 text-white/40">It never leaves this device</div>
      </motion.div>

      {/* collapse: a flash and a shockwave, then the next screen's background */}
      <motion.div
        className="absolute rounded-full"
        style={{ left: center.x - D / 2, top: center.y - D / 2, width: D, height: D, background: `radial-gradient(closest-side, #fff, ${HOT} 45%, transparent 100%)` }}
        initial={{ scale: 0, opacity: 0 }}
        animate={{ scale: [0, 0.8, 4], opacity: [0, 1, 0] }}
        transition={{ delay: GULP + 0.22, duration: 0.5, ease: 'easeOut' }}
      />
      <motion.div
        className="absolute rounded-full"
        style={{ left: center.x - D * 0.2, top: center.y - D * 0.2, width: D * 0.4, height: D * 0.4, border: `2px solid ${WARM}`, boxShadow: `0 0 24px ${HOT}` }}
        initial={{ scale: 0, opacity: 0 }}
        animate={{ scale: [0, 10], opacity: [1, 0] }}
        transition={{ delay: GULP + 0.26, duration: 0.6, ease: 'easeOut' }}
      />
      <motion.div
        className="absolute inset-0 bg-bg"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: GULP + 0.3, duration: 0.42, ease: 'easeIn' }}
      />
    </div>
  );
}
