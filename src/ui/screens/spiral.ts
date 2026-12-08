/** Geometry for the black-hole drop animation (BlackHole.tsx). Pure, so it is unit-tested. */

export interface Point {
  x: number;
  y: number;
}

export interface SpiralPath {
  x: number[];
  y: number[];
  /** Degrees turned since the start, so a body can stay "tidally locked" facing the centre. */
  angle: number[];
  /** 0..1 progress along the fall for each keyframe (for scale / stretch / fade curves). */
  t: number[];
}

const round = (v: number) => Math.round(v * 10) / 10;

/**
 * Keyframes for a fall from offset (dx, dy) into the origin. The radius shrinks steadily while the
 * winding grows with t squared, so the body drifts at first and whips round the hole at the end.
 * `turns` > 0 winds clockwise on screen (y points down).
 */
export function spiralPath(dx: number, dy: number, turns: number, steps = 28): SpiralPath {
  const r0 = Math.hypot(dx, dy);
  const th0 = Math.atan2(dy, dx);
  const out: SpiralPath = { x: [], y: [], angle: [], t: [] };
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = r0 * Math.pow(1 - t, 1.25);
    const turn = turns * 2 * Math.PI * t * t;
    out.x.push(round(r * Math.cos(th0 + turn)));
    out.y.push(round(r * Math.sin(th0 + turn)));
    out.angle.push(round((turn * 180) / Math.PI));
    out.t.push(t);
  }
  return out;
}

/**
 * Where the dropped file starts, relative to the hole's centre. Keeps it at least `minR` away so it
 * never starts on top of the hole (on phones the drop zone sits near the middle of the screen).
 */
export function startOffset(from: Point | null, center: Point, minR: number): Point {
  if (!from) return { x: 0, y: -minR };
  const dx = from.x - center.x;
  const dy = from.y - center.y;
  const r = Math.hypot(dx, dy);
  if (r >= minR) return { x: dx, y: dy };
  if (r < 1) return { x: 0, y: -minR };
  return { x: (dx / r) * minR, y: (dy / r) * minR };
}

/** Small deterministic PRNG so the star field and debris look the same on every drop. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
