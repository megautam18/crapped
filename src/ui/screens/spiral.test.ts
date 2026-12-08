import { describe, expect, it } from 'vitest';
import { seeded, spiralPath, startOffset } from './spiral';

describe('spiralPath', () => {
  it('starts at the offset and ends in the centre', () => {
    const p = spiralPath(0, -200, 1.5, 20);
    expect(p.x).toHaveLength(21);
    expect(p.x[0]).toBeCloseTo(0);
    expect(p.y[0]).toBeCloseTo(-200);
    expect(p.x[20]).toBeCloseTo(0);
    expect(p.y[20]).toBeCloseTo(0);
    expect(p.angle[20]).toBeCloseTo(540);
  });

  it('only ever gets closer to the centre', () => {
    const p = spiralPath(150, 90, 2);
    const r = p.x.map((x, i) => Math.hypot(x, p.y[i] ?? 0));
    for (let i = 1; i < r.length; i++) expect(r[i]).toBeLessThanOrEqual((r[i - 1] ?? 0) + 0.2);
  });
});

describe('startOffset', () => {
  const c = { x: 200, y: 400 };
  it('keeps far drops where they are', () => {
    expect(startOffset({ x: 200, y: 100 }, c, 150)).toEqual({ x: 0, y: -300 });
  });
  it('pushes near drops out to the minimum radius', () => {
    const o = startOffset({ x: 230, y: 360 }, c, 150);
    expect(Math.hypot(o.x, o.y)).toBeCloseTo(150);
    expect(o.x).toBeGreaterThan(0);
    expect(o.y).toBeLessThan(0);
  });
  it('defaults to straight above the hole', () => {
    expect(startOffset(null, c, 150)).toEqual({ x: 0, y: -150 });
    expect(startOffset({ x: 200, y: 400 }, c, 150)).toEqual({ x: 0, y: -150 });
  });
});

describe('seeded', () => {
  it('is deterministic and in [0, 1)', () => {
    const a = seeded(7);
    const b = seeded(7);
    for (let i = 0; i < 50; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
