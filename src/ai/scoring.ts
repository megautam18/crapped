/**
 * Pure scoring math for the AI features. No DOM, no model: unit-tested directly.
 */
import type { StyleVector, TextTwin, VibeId, VibeMix } from '../types';
import { VIBE_IDS } from '../types';
import type { TwinWeights } from './config';

export type Vec = ArrayLike<number>;

export function clamp(x: number, lo: number, hi: number): number {
  if (!Number.isFinite(x)) return lo;
  return x < lo ? lo : x > hi ? hi : x;
}

export function clamp01(x: number): number {
  return clamp(x, 0, 1);
}

/** Linear map of x from [lo, hi] onto [0, 1], clamped. */
export function rescale(x: number, lo: number, hi: number): number {
  if (hi === lo) return x >= hi ? 1 : 0;
  return clamp01((x - lo) / (hi - lo));
}

export function dot(a: Vec, b: Vec): number {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += (a[i] as number) * (b[i] as number);
  return s;
}

export function norm(a: Vec): number {
  return Math.sqrt(dot(a, a));
}

/** Cosine similarity in [-1, 1]; 0 when either vector is all zeros. */
export function cosine(a: Vec, b: Vec): number {
  const na = norm(a);
  const nb = norm(b);
  if (na === 0 || nb === 0) return 0;
  return clamp(dot(a, b) / (na * nb), -1, 1);
}

/** L2-normalised copy (zeros stay zeros). */
export function l2normalize(a: Vec): Float32Array {
  const out = new Float32Array(a.length);
  const n = norm(a);
  if (n === 0) return out;
  for (let i = 0; i < a.length; i++) out[i] = (a[i] as number) / n;
  return out;
}

/** Element-wise mean of equally sized vectors. Empty input gives an empty vector. */
export function meanPool(vectors: readonly Vec[]): Float32Array {
  const first = vectors[0];
  if (!first) return new Float32Array(0);
  const acc = new VecAccumulator(first.length);
  for (const v of vectors) acc.add(v);
  return acc.mean();
}

/** Running (optionally weighted) mean: keeps memory flat while embedding in batches. */
export class VecAccumulator {
  private readonly sum: Float64Array;
  private weight = 0;
  count = 0;

  constructor(readonly dim: number) {
    this.sum = new Float64Array(dim);
  }

  add(v: Vec, w = 1): void {
    if (!(w > 0)) return;
    for (let i = 0; i < this.dim; i++) this.sum[i] = (this.sum[i] as number) + (v[i] as number) * w;
    this.weight += w;
    this.count++;
  }

  mean(): Float32Array {
    const out = new Float32Array(this.dim);
    if (this.weight === 0) return out;
    for (let i = 0; i < this.dim; i++) out[i] = (this.sum[i] as number) / this.weight;
    return out;
  }
}

/** Numerically stable softmax. temperature < 1 sharpens, > 1 flattens. */
export function softmax(scores: readonly number[], temperature = 1): number[] {
  if (scores.length === 0) return [];
  const t = temperature > 0 ? temperature : 1;
  let max = -Infinity;
  for (const s of scores) if (Number.isFinite(s) && s > max) max = s;
  if (max === -Infinity) return scores.map(() => 1 / scores.length);
  const exps = scores.map((s) => (Number.isFinite(s) ? Math.exp((s - max) / t) : 0));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
}

/** Scales non-negative weights to sum to 1 (negative/NaN count as 0; all-zero gives uniform). */
export function normalizeWeights(weights: readonly number[]): number[] {
  const w = weights.map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  const sum = w.reduce((a, b) => a + b, 0);
  if (sum <= 0) return w.map(() => (w.length ? 1 / w.length : 0));
  return w.map((x) => x / sum);
}

/**
 * Integer percentages summing exactly to `total` (largest remainder / Hamilton method).
 * Ties on the remainder go to the larger share, then to the earlier index (deterministic).
 * Negative/NaN weights count as 0; all-zero input is split as evenly as possible.
 */
export function toPercents(weights: readonly number[], total = 100): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const shares = normalizeWeights(weights).map((p) => p * total);
  const out = shares.map((s) => Math.floor(s + 1e-9));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = shares
    .map((s, i) => ({ i, rem: s - (out[i] as number), s }))
    .sort((x, y) => y.rem - x.rem || y.s - x.s || x.i - y.i);
  for (let k = 0; left > 0 && n > 0; k = (k + 1) % n, left--) {
    const idx = (order[k] as { i: number }).i;
    out[idx] = (out[idx] as number) + 1;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Vibe mixes                                                          */
/* ------------------------------------------------------------------ */

export type VibeWeights = Record<VibeId, number>;

export function emptyVibeWeights(fill = 0): VibeWeights {
  const w = {} as VibeWeights;
  for (const id of VIBE_IDS) w[id] = fill;
  return w;
}

/** Distribution over vibes (sums to 1). */
export function normalizeVibeWeights(w: VibeWeights): VibeWeights {
  const p = normalizeWeights(VIBE_IDS.map((id) => w[id]));
  const out = emptyVibeWeights();
  VIBE_IDS.forEach((id, i) => (out[id] = p[i] as number));
  return out;
}

/** Integer VibeMix summing to 100. */
export function toVibeMix(w: VibeWeights): VibeMix {
  const pct = toPercents(VIBE_IDS.map((id) => w[id]));
  const mix = {} as VibeMix;
  VIBE_IDS.forEach((id, i) => (mix[id] = pct[i] as number));
  return mix;
}

/** a*(1-t) + b*t, per vibe. */
export function blendVibeWeights(a: VibeWeights, b: VibeWeights, t: number): VibeWeights {
  const out = emptyVibeWeights();
  for (const id of VIBE_IDS) out[id] = a[id] * (1 - t) + b[id] * t;
  return out;
}

/** Vibe ids sorted by weight, strongest first (ties keep VIBE_IDS order). */
export function rankVibes(w: Record<VibeId, number>): VibeId[] {
  return VIBE_IDS.map((id, i) => ({ id, i, v: w[id] })).sort((x, y) => y.v - x.v || x.i - y.i).map((x) => x.id);
}

/* ------------------------------------------------------------------ */
/* Text Twin                                                           */
/* ------------------------------------------------------------------ */

/** StyleVector dimensions used for the style part of the twin score (PRD: length, emojis, caps, punctuation, laughter). */
export const STYLE_DIMS = ['avgChars', 'emojiRate', 'capsRatio', 'punctuationRate', 'laughRate'] as const;
export type StyleDim = (typeof STYLE_DIMS)[number];

/** Smallest range a dimension is normalised by, so tiny group differences are not blown up. */
export const STYLE_MIN_RANGE: Record<StyleDim, number> = {
  avgChars: 1.2, // on a log1p scale (~3.3x length difference)
  emojiRate: 0.6,
  capsRatio: 0.15,
  punctuationRate: 0.6,
  laughRate: 0.3,
};

function styleValue(s: StyleVector, d: StyleDim): number {
  const v = Number(s[d]);
  const x = Number.isFinite(v) && v > 0 ? v : 0;
  return d === 'avgChars' ? Math.log1p(x) : x;
}

export type StyleRanges = Record<StyleDim, number>;

/** Per-dimension normalisation ranges: the group's spread, floored by STYLE_MIN_RANGE. */
export function styleRanges(styles: readonly StyleVector[]): StyleRanges {
  const out = {} as StyleRanges;
  for (const d of STYLE_DIMS) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of styles) {
      const v = styleValue(s, d);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const spread = Number.isFinite(hi - lo) ? hi - lo : 0;
    out[d] = Math.max(spread, STYLE_MIN_RANGE[d]);
  }
  return out;
}

/** 1 - mean normalised absolute difference across STYLE_DIMS, in [0, 1]. */
export function styleSimilarity(a: StyleVector, b: StyleVector, ranges: StyleRanges): number {
  let sum = 0;
  for (const d of STYLE_DIMS) {
    sum += Math.min(1, Math.abs(styleValue(a, d) - styleValue(b, d)) / ranges[d]);
  }
  return clamp01(1 - sum / STYLE_DIMS.length);
}

/** Circular [0.25, 0.5, 0.25] smoothing so 23:00 and 00:00 count as neighbours. */
export function smoothHours(hours: readonly number[]): number[] {
  const n = hours.length;
  return hours.map((h, i) => {
    const prev = hours[(i - 1 + n) % n] ?? 0;
    const next = hours[(i + 1) % n] ?? 0;
    return 0.25 * Math.max(0, prev) + 0.5 * Math.max(0, h) + 0.25 * Math.max(0, next);
  });
}

/** Active-hour similarity: cosine of smoothed 24-bucket histograms, in [0, 1]. */
export function hourSimilarity(a: readonly number[], b: readonly number[]): number {
  return clamp01(cosine(smoothHours(a), smoothHours(b)));
}

export interface TwinParts {
  /** 0-1 (already rescaled). Ignored when weights.meaning is 0. */
  meaning: number;
  style: number;
  hours: number;
}

/** Weighted twin score in [0, 1]. Weights are renormalised to sum to 1. */
export function twinScore(parts: TwinParts, weights: TwinWeights): number {
  const wm = Math.max(0, weights.meaning);
  const ws = Math.max(0, weights.style);
  const wh = Math.max(0, weights.hours);
  const total = wm + ws + wh;
  if (total === 0) return 0;
  const s = (wm * clamp01(parts.meaning) + ws * clamp01(parts.style) + wh * clamp01(parts.hours)) / total;
  return clamp01(s);
}

export function toMatchPct(score: number): TextTwin['matchPct'] {
  return Math.round(clamp01(score) * 100);
}

/* ------------------------------------------------------------------ */
/* Assignment                                                          */
/* ------------------------------------------------------------------ */

/** Indices of the k best finite scores in a row, best first (ties: lower index first). */
export function topColumns(row: readonly number[], k: number): number[] {
  const best: number[] = [];
  if (k <= 0) return best;
  for (let c = 0; c < row.length; c++) {
    const s = row[c] as number;
    if (!Number.isFinite(s)) continue;
    // Full and not strictly better than the current k-th: a tie loses to its lower index.
    if (best.length === k && s <= (row[best[k - 1] as number] as number)) continue;
    let i = best.length;
    while (i > 0 && (row[best[i - 1] as number] as number) < s) i--;
    best.splice(i, 0, c);
    if (best.length > k) best.pop();
  }
  return best;
}

/**
 * Greedy unique assignment: rows (members) get columns (songs) strongest-score-first,
 * each column used at most once. Ties break by row then column index.
 * When columns run out, leftover rows get their best column again if allowReuse (default),
 * otherwise null. Non-finite scores are never picked.
 */
export function greedyUniqueAssign(
  scores: readonly (readonly number[])[],
  opts: { allowReuse?: boolean } = {},
): (number | null)[] {
  const allowReuse = opts.allowReuse ?? true;
  // A row's unique pick is always among its `rows` best columns (other rows take at most rows-1
  // columns first), so only those pairs are sorted: same result, and the cost no longer grows
  // with rows x catalogue size.
  const pairs: { r: number; c: number; s: number }[] = [];
  scores.forEach((row, r) => {
    for (const c of topColumns(row, scores.length)) pairs.push({ r, c, s: row[c] as number });
  });
  pairs.sort((x, y) => y.s - x.s || x.r - y.r || x.c - y.c);
  const out: (number | null)[] = scores.map(() => null);
  const usedCols = new Set<number>();
  let left = scores.length;
  for (const p of pairs) {
    if (left === 0) break;
    if (out[p.r] !== null || usedCols.has(p.c)) continue;
    out[p.r] = p.c;
    usedCols.add(p.c);
    left--;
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
}
