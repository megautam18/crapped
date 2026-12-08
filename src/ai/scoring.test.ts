import { describe, expect, it } from 'vitest';
import type { StyleVector } from '../types';
import { VIBE_IDS } from '../types';
import { TWIN_WEIGHTS_MODEL, TWIN_WEIGHTS_RULES } from './config';
import {
  cosine,
  emptyVibeWeights,
  greedyUniqueAssign,
  topColumns,
  hourSimilarity,
  l2normalize,
  meanPool,
  rescale,
  softmax,
  styleRanges,
  styleSimilarity,
  toMatchPct,
  toPercents,
  toVibeMix,
  twinScore,
  VecAccumulator,
} from './scoring';

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('cosine', () => {
  it('is 1 for parallel, 0 for orthogonal, -1 for opposite vectors', () => {
    expect(cosine([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 10);
    expect(cosine([1, 0], [0, 5])).toBeCloseTo(0, 10);
    expect(cosine([1, -1], [-1, 1])).toBeCloseTo(-1, 10);
  });

  it('is 0 (not NaN) when a vector is all zeros', () => {
    expect(cosine([0, 0, 0], [1, 2, 3])).toBe(0);
  });

  it('is scale invariant and works on Float32Array', () => {
    const a = new Float32Array([0.3, -0.2, 0.9]);
    const b = new Float32Array([3, -2, 9]);
    expect(cosine(a, b)).toBeCloseTo(1, 5);
    expect(cosine(l2normalize([3, 4]), [3, 4])).toBeCloseTo(1, 6);
  });
});

describe('mean pooling', () => {
  it('averages element-wise', () => {
    expect(Array.from(meanPool([[1, 2], [3, 4], [5, 6]]))).toEqual([3, 4]);
    expect(meanPool([]).length).toBe(0);
  });

  it('accumulator matches meanPool and supports weights', () => {
    const acc = new VecAccumulator(2);
    acc.add([1, 1]);
    acc.add([3, 5], 3);
    expect(Array.from(acc.mean())).toEqual([2.5, 4]);
    expect(acc.count).toBe(2);
    expect(Array.from(new VecAccumulator(3).mean())).toEqual([0, 0, 0]);
  });
});

describe('softmax', () => {
  it('sums to 1 and preserves order', () => {
    const p = softmax([1, 2, 3]);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(p[2]).toBeGreaterThan(p[1]!);
    expect(p[1]).toBeGreaterThan(p[0]!);
  });

  it('lower temperature is sharper', () => {
    expect(softmax([0.5, 0.4], 0.01)[0]).toBeGreaterThan(softmax([0.5, 0.4], 1)[0]!);
  });

  it('is stable for large values', () => {
    const p = softmax([1000, 1001]);
    expect(p.every(Number.isFinite)).toBe(true);
  });
});

describe('toPercents (largest remainder)', () => {
  it('always sums to exactly 100 with integer parts', () => {
    const rnd = lcg(42);
    for (let t = 0; t < 500; t++) {
      const n = 1 + Math.floor(rnd() * 10);
      const w = Array.from({ length: n }, () => (rnd() < 0.2 ? 0 : rnd() * 10));
      const p = toPercents(w);
      expect(p.reduce((a, b) => a + b, 0)).toBe(100);
      expect(p.every((x) => Number.isInteger(x) && x >= 0)).toBe(true);
    }
  });

  it('gives remainders to the largest fractional parts', () => {
    expect(toPercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(toPercents([0.333, 0.333, 0.334])).toEqual([33, 33, 34]);
    expect(toPercents([2, 1, 1])).toEqual([50, 25, 25]);
    expect(toPercents([0.125, 0.125, 0.125, 0.125, 0.125, 0.125, 0.125, 0.125])).toEqual([13, 13, 13, 13, 12, 12, 12, 12]);
  });

  it('handles zeros, negatives and NaN', () => {
    expect(toPercents([0, 0])).toEqual([50, 50]);
    expect(toPercents([-5, NaN, 3])).toEqual([0, 0, 100]);
    expect(toPercents([])).toEqual([]);
  });

  it('builds a VibeMix with every vibe, summing to 100', () => {
    const w = emptyVibeWeights(0.01);
    w.chaotic = 0.7;
    const mix = toVibeMix(w);
    expect(Object.keys(mix).sort()).toEqual([...VIBE_IDS].sort());
    expect(Object.values(mix).reduce((a, b) => a + b, 0)).toBe(100);
    expect(mix.chaotic).toBeGreaterThan(80);
  });
});

describe('twin score', () => {
  it('uses 0.5 meaning + 0.3 style + 0.2 hours with the model', () => {
    expect(twinScore({ meaning: 1, style: 0, hours: 0 }, TWIN_WEIGHTS_MODEL)).toBeCloseTo(0.5, 12);
    expect(twinScore({ meaning: 0, style: 1, hours: 0 }, TWIN_WEIGHTS_MODEL)).toBeCloseTo(0.3, 12);
    expect(twinScore({ meaning: 0, style: 0, hours: 1 }, TWIN_WEIGHTS_MODEL)).toBeCloseTo(0.2, 12);
    expect(twinScore({ meaning: 0.8, style: 0.6, hours: 0.5 }, TWIN_WEIGHTS_MODEL)).toBeCloseTo(0.4 + 0.18 + 0.1, 12);
  });

  it('rules fallback ignores meaning and reweights style/hours to 0.6/0.4', () => {
    expect(twinScore({ meaning: 1, style: 1, hours: 0 }, TWIN_WEIGHTS_RULES)).toBeCloseTo(0.6, 12);
    expect(twinScore({ meaning: 1, style: 0, hours: 1 }, TWIN_WEIGHTS_RULES)).toBeCloseTo(0.4, 12);
  });

  it('clamps parts and converts to an integer percentage', () => {
    expect(twinScore({ meaning: 2, style: -1, hours: 1 }, TWIN_WEIGHTS_MODEL)).toBeCloseTo(0.7, 12);
    expect(toMatchPct(0.876)).toBe(88);
    expect(toMatchPct(1.5)).toBe(100);
  });

  it('rescale maps a cosine window onto 0-1', () => {
    expect(rescale(0.6, 0.6, 0.95)).toBe(0);
    expect(rescale(0.95, 0.6, 0.95)).toBe(1);
    expect(rescale(0.775, 0.6, 0.95)).toBeCloseTo(0.5, 10);
    expect(rescale(0.2, 0.6, 0.95)).toBe(0);
  });
});

describe('style and hour similarity', () => {
  const base: StyleVector = {
    avgChars: 30,
    avgWords: 6,
    emojiRate: 0.5,
    capsRatio: 0.05,
    punctuationRate: 0.3,
    questionRate: 0.1,
    laughRate: 0.2,
  };

  it('identical styles are fully similar; very different ones are not', () => {
    const other: StyleVector = { ...base, avgChars: 200, emojiRate: 3, capsRatio: 0.6, punctuationRate: 3, laughRate: 2 };
    const ranges = styleRanges([base, other]);
    expect(styleSimilarity(base, base, ranges)).toBe(1);
    expect(styleSimilarity(base, other, ranges)).toBe(0);
  });

  it('floors the range so tiny group differences are not exaggerated', () => {
    const near: StyleVector = { ...base, emojiRate: 0.55 };
    const ranges = styleRanges([base, near]);
    expect(styleSimilarity(base, near, ranges)).toBeGreaterThan(0.95);
  });

  it('hour histograms: same shape = 1, far apart = 0, 23:00 vs midnight are neighbours', () => {
    const at = (h: number) => Array.from({ length: 24 }, (_, i) => (i === h ? 10 : 0));
    expect(hourSimilarity(at(9), at(9))).toBeCloseTo(1, 10);
    expect(hourSimilarity(at(9), at(21))).toBe(0);
    expect(hourSimilarity(at(23), at(0))).toBeGreaterThan(0.5);
  });
});

describe('greedyUniqueAssign', () => {
  it('assigns strongest pairs first and never repeats a column', () => {
    // Row 0 and row 1 both like column 0 best; row 1 likes it more, so row 0 gets column 1.
    const picks = greedyUniqueAssign([
      [0.8, 0.7, 0.1],
      [0.9, 0.2, 0.3],
      [0.85, 0.6, 0.5],
    ]);
    expect(picks).toEqual([1, 0, 2]);
    expect(new Set(picks).size).toBe(3);
  });

  it('breaks ties deterministically by row then column', () => {
    expect(greedyUniqueAssign([[1, 1], [1, 1]])).toEqual([0, 1]);
  });

  it('reuses the best column only when columns run out (or returns null)', () => {
    const scores = [[0.9, 0.1], [0.8, 0.2], [0.7, 0.6]];
    // Row 2 takes column 1 (0.6) before row 1 would (0.2); row 1 then reuses its best column.
    expect(greedyUniqueAssign(scores)).toEqual([0, 0, 1]);
    expect(greedyUniqueAssign(scores, { allowReuse: false })).toEqual([0, null, 1]);
  });

  it('ignores non-finite scores', () => {
    expect(greedyUniqueAssign([[NaN, 0.5]])).toEqual([1]);
    expect(greedyUniqueAssign([[NaN]])).toEqual([null]);
  });

  it('topColumns returns the k best finite columns, best first, ties by lower index', () => {
    expect(topColumns([0.2, 0.9, NaN, 0.9, 0.5], 3)).toEqual([1, 3, 4]);
    expect(topColumns([0.2, 0.9], 5)).toEqual([1, 0]);
    expect(topColumns([0.2, 0.9], 0)).toEqual([]);
  });

  it('matches the all-pairs greedy exactly (only each row’s top columns can win)', () => {
    /** The original algorithm: sort every finite (row, column) pair. */
    const naive = (scores: number[][], allowReuse = true) => {
      const pairs: { r: number; c: number; s: number }[] = [];
      scores.forEach((row, r) => row.forEach((s, c) => Number.isFinite(s) && pairs.push({ r, c, s })));
      pairs.sort((x, y) => y.s - x.s || x.r - y.r || x.c - y.c);
      const out: (number | null)[] = scores.map(() => null);
      const used = new Set<number>();
      for (const p of pairs) {
        if (out[p.r] !== null || used.has(p.c)) continue;
        out[p.r] = p.c;
        used.add(p.c);
      }
      if (allowReuse) {
        scores.forEach((row, r) => {
          if (out[r] !== null) return;
          let best: number | null = null;
          let bestS = -Infinity;
          row.forEach((s, c) => {
            if (Number.isFinite(s) && s > bestS) {
              bestS = s;
              best = c;
            }
          });
          out[r] = best;
        });
      }
      return out;
    };
    let seed = 42;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let trial = 0; trial < 300; trial++) {
      const rows = 1 + Math.floor(rnd() * 12);
      const cols = 1 + Math.floor(rnd() * 15);
      // one decimal -> plenty of ties; a few NaNs
      const scores = Array.from({ length: rows }, () =>
        Array.from({ length: cols }, () => (rnd() < 0.05 ? NaN : Math.round(rnd() * 10) / 10)),
      );
      expect(greedyUniqueAssign(scores)).toEqual(naive(scores));
      expect(greedyUniqueAssign(scores, { allowReuse: false })).toEqual(naive(scores, false));
    }
  });
});
