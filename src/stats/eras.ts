import { VIBE_IDS } from '../types';
import type { Era, EraTrait } from '../types';
import { NIGHT_END_HOUR } from './constants';
import { KIND_MEDIA, KIND_TEXT, OCC_UNIT, type MessageLog } from './log';
import { compareNames, dayKey, safeDiv } from './util';

/* ------------------------------------------------------------------ */
/* Tunables (documented in the report)                                 */
/* ------------------------------------------------------------------ */

/** Minimum era length in weeks. */
export const ERA_MIN_WEEKS = 4;
/** Ranges shorter than this many whole weeks get no eras. */
export const ERA_MIN_RANGE_WEEKS = 8;
export const MAX_ERAS = 4;
/** Member eras need this many messages and active weeks; others get []. */
export const MEMBER_ERA_MIN_MESSAGES = 300;
export const MEMBER_ERA_MIN_ACTIVE_WEEKS = 8;
/** Era topWord qualification (plus: no stopwords/swears/laughter/names, >= 3 chars). */
export const ERA_WORD_MIN_USES = 5;
export const ERA_WORD_MIN_DAYS = 3;
export const ERA_WORD_MIN_SENDERS_GROUP = 2;
/** The era's (smoothed) rate of the word must be at least this multiple of the rest of the year. */
export const ERA_WORD_MIN_RATIO = 2;

/** Pseudo-messages used to shrink weekly rates toward the year rate (quiet weeks are noisy). */
const RATE_PRIOR = 20;
/** The 8 vibe features together weigh as much as 2 activity features in the segmentation cost. */
const VIBE_WEIGHT = 0.5;
/** Segmentation noise unit is at least this share of a feature's spread across weeks. */
const MIN_UNIT_OF_SPREAD = 0.5;
/** Breaks exact cost ties toward balanced eras (sum of squared lengths); far below real costs. */
const BALANCE_EPS = 1e-9;
const BUSY_RATIO = 1.5;
const QUIET_RATIO = 0.5;
/** Minimum era mean z (vs the entity's weeks) for a trait to count as a real deviation. */
const MIN_TRAIT_SCORE = 0.25;
/** Minimum raw counts in the era for rate traits / vibe traits. */
const TRAIT_MIN_COUNT = 5;
const VIBE_TRAIT_MIN_HITS = 3;
/** When an era's dominant trait equals the previous era's, switch to the runner-up if it scores >= this share. */
const CLOSE_RATIO = 0.5;

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

// weekly aggregates
const A_MSG = 0;
const A_NIGHT = 1;
const A_MEDIA = 2;
const A_TEXT = 3;
const A_SWEAR = 4;
const A_LAUGH = 5;
const A_WORDS = 6;
const A_VIBE = 7;
const NA = A_VIBE + 8;

// standardised features
const F_VOL = 0;
const F_NIGHT = 1;
const F_MEDIA = 2;
const F_SWEAR = 3;
const F_LAUGH = 4;
const F_WORDS = 5;
const F_VIBE = 6;
const NF = F_VIBE + 8;
const WEIGHTS = Float64Array.from({ length: NF }, (_, f) => (f >= F_VIBE ? VIBE_WEIGHT : 1));
/**
 * Smallest standard deviation each feature is divided by when standardising, i.e. the size of
 * a change that is worth noticing. Without it a near-constant feature (avg words wobbling by
 * 0.01) is blown up to unit variance and its noise starts creating eras.
 */
const STD_FLOOR = Float64Array.from({ length: NF }, (_, f) =>
  f === F_VOL ? 0.15 : f === F_WORDS ? 0.5 : f === F_SWEAR ? 0.02 : f >= F_VIBE ? 0.02 : 0.03,
);

const TRAIT_ORDER: readonly EraTrait[] = ['busy', 'quiet', 'night', 'memes', 'gaali', 'laughs', ...VIBE_IDS];
const STRIDE = MAX_ERAS; // per-token scratch stride

export interface EraContext {
  log: MessageLog;
  /** By member index (engine order). */
  memberIds: readonly string[];
  memberNames: readonly string[];
  /** 1 = token id can never be an era word (member names). */
  excludedTokens: Uint8Array;
  /** Reused per-token / per-emoji scratch, sized to the log (see createEraContext). */
  scratch: EraScratch;
}

export interface EraEntity {
  /** Global message indices of this entity (chronological). */
  indices: Int32Array;
  /** Inclusive day numbers (floor(ts / DAY_MS)) bounding the entity's range. */
  startDay: number;
  endDay: number;
  group: boolean;
  minMessages?: number;
  minActiveWeeks?: number;
}

/**
 * Per (token, era) record of 4 ints, interleaved for cache locality:
 *   [count, distinct days, last day seen + 1, first sender + 1 (or -1 once a 2nd sender appears)]
 */
const REC = 4;
const R_CNT = 0;
const R_DAYS = 1;
const R_LAST = 2;
const R_SENDER = 3;

interface EraScratch {
  rec: Int32Array;
  tokYear: Int32Array;
  emo: Int32Array;
  emoSeen: Uint8Array;
}

/** Context shared by every computeEras call of one computeStats run (scratch is reused and reset). */
export function createEraContext(
  log: MessageLog,
  memberIds: readonly string[],
  memberNames: readonly string[],
  excludedTokens: Uint8Array,
): EraContext {
  const T = log.tokens.length;
  const E = log.emojis.length;
  return {
    log,
    memberIds,
    memberNames,
    excludedTokens,
    scratch: {
      rec: new Int32Array(T * STRIDE * REC),
      tokYear: new Int32Array(T),
      emo: new Int32Array(E * STRIDE),
      emoSeen: new Uint8Array(E),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Segmentation (exported for tests)                                   */
/* ------------------------------------------------------------------ */

/**
 * Optimal contiguous segmentation of W rows (weeks) x nf columns into k = 2..kMax segments of
 * >= ERA_MIN_WEEKS rows, minimising within-segment squared error by dynamic programming
 * (O(kMax * W^2 * nf)). Columns must already be in noise units (unit variance for pure noise),
 * scaled by their weight. k is chosen BIC-style:
 *   SSE_k + k * (D + 1) * ln(W)      (D = sum of squared weights of non-constant columns)
 * so a further era only appears when it explains clearly more than noise would.
 * Returns segment start rows (first is always 0).
 */
export function segmentWeeks(Z: Float64Array, W: number, nf: number, weights: ArrayLike<number>): number[] {
  const kMax = Math.min(MAX_ERAS, Math.floor(W / ERA_MIN_WEEKS));
  if (kMax < 2) return [0];

  const P1 = new Float64Array((W + 1) * nf);
  const P2 = new Float64Array(W + 1);
  for (let w = 0; w < W; w++) {
    let sq = 0;
    for (let f = 0; f < nf; f++) {
      const v = Z[w * nf + f]!;
      P1[(w + 1) * nf + f] = P1[w * nf + f]! + v;
      sq += v * v;
    }
    P2[w + 1] = P2[w]! + sq;
  }
  const cost = (i: number, j: number) => {
    const len = j - i;
    let c = P2[j]! - P2[i]!;
    for (let f = 0; f < nf; f++) {
      const s = P1[j * nf + f]! - P1[i * nf + f]!;
      c -= (s * s) / len;
    }
    return Math.max(0, c) + BALANCE_EPS * len * len;
  };

  const stride = W + 1;
  const dp = new Float64Array((kMax + 1) * stride).fill(Number.POSITIVE_INFINITY);
  const back = new Int32Array((kMax + 1) * stride).fill(-1);
  dp[0] = 0;
  for (let k = 1; k <= kMax; k++) {
    for (let j = k * ERA_MIN_WEEKS; j <= W; j++) {
      let best = Number.POSITIVE_INFINITY;
      let arg = -1;
      for (let i = (k - 1) * ERA_MIN_WEEKS; i <= j - ERA_MIN_WEEKS; i++) {
        const prev = dp[(k - 1) * stride + i]!;
        if (prev === Number.POSITIVE_INFINITY) continue;
        const v = prev + cost(i, j);
        if (v < best) {
          best = v;
          arg = i;
        }
      }
      dp[k * stride + j] = best;
      back[k * stride + j] = arg;
    }
  }

  let dEff = 0;
  for (let f = 0; f < nf; f++) {
    for (let w = 1; w < W; w++) {
      if (Z[w * nf + f] !== Z[f]) {
        dEff += (weights[f] ?? 1) ** 2;
        break;
      }
    }
  }

  let bestK = 2;
  let bestBic = Number.POSITIVE_INFINITY;
  for (let k = 2; k <= kMax; k++) {
    const sse = dp[k * stride + W]!;
    if (sse === Number.POSITIVE_INFINITY) continue;
    const bic = sse + k * (dEff + 1) * Math.log(W);
    if (bic < bestBic - 1e-9) {
      bestBic = bic;
      bestK = k;
    }
  }

  const starts: number[] = [];
  let j = W;
  for (let k = bestK; k >= 1; k--) {
    const i = back[k * stride + j]!;
    starts.push(i);
    j = i;
  }
  return starts.reverse();
}

/* ------------------------------------------------------------------ */
/* Eras                                                                */
/* ------------------------------------------------------------------ */

interface Cand {
  trait: EraTrait;
  score: number;
}

function byScore(a: Cand, b: Cand): number {
  return b.score - a.score || TRAIT_ORDER.indexOf(a.trait) - TRAIT_ORDER.indexOf(b.trait);
}

/** Vibes ranked by hit rate (desc), ties in VIBE_IDS order; only vibes with hits when `hitsOnly`. */
function rankVibes(hits: ArrayLike<number>, text: number, hitsOnly: boolean): EraTrait[] {
  const order = VIBE_IDS.map((v, b) => ({ v, b, r: safeDiv(hits[b] ?? 0, text) }))
    .filter((x) => !hitsOnly || (hits[x.b] ?? 0) > 0)
    .sort((x, y) => y.r - x.r || x.b - y.b);
  return order.map((x) => x.v);
}

/**
 * The entity's year in 2-4 eras (see src/types.ts Era). Returns [] when the range is under
 * ERA_MIN_RANGE_WEEKS whole weeks or the entity misses minMessages / minActiveWeeks.
 * Weeks are 7-day buckets from startDay; the last week absorbs the 0-6 leftover days.
 */
export function computeEras(ctx: EraContext, entity: EraEntity): Era[] {
  const { log } = ctx;
  const indices = entity.indices;
  const count = indices.length;
  if (count === 0 || count < (entity.minMessages ?? 1)) return [];
  const { startDay, endDay } = entity;
  const totalDays = endDay - startDay + 1;
  const W = Math.floor(totalDays / 7);
  if (W < ERA_MIN_RANGE_WEEKS) return [];
  const weekOf = (day: number) => {
    const w = Math.floor((day - startDay) / 7);
    return w < 0 ? 0 : w >= W ? W - 1 : w;
  };
  const weekDays = (w: number) => (w < W - 1 ? 7 : totalDays - 7 * (W - 1));

  /* ---- weekly aggregates (pass 1 over the entity's messages) ---- */
  const agg = new Float64Array(W * NA);
  const weekOfMsg = new Int32Array(count).fill(-1); // -1 = outside the range
  let inRange = 0;
  for (let k = 0; k < count; k++) {
    const i = indices[k]!;
    const d = log.day[i]!;
    if (d < startDay || d > endDay) continue;
    inRange++;
    const week = weekOf(d);
    weekOfMsg[k] = week;
    const base = week * NA;
    agg[base + A_MSG]!++;
    if (log.hour[i]! < NIGHT_END_HOUR) agg[base + A_NIGHT]!++;
    const kind = log.kind[i]!;
    if (kind === KIND_MEDIA) agg[base + A_MEDIA]!++;
    else if (kind === KIND_TEXT) {
      agg[base + A_TEXT]!++;
      agg[base + A_SWEAR]! += log.swears[i]!;
      agg[base + A_LAUGH]! += log.laughs[i]!;
      agg[base + A_WORDS]! += log.words[i]!;
      const v = log.vibes[i]!;
      if (v) for (let b = 0; b < 8; b++) if (v & (1 << b)) agg[base + A_VIBE + b]!++;
    }
  }
  if (inRange === 0) return [];
  let active = 0;
  for (let w = 0; w < W; w++) if (agg[w * NA + A_MSG]! > 0) active++;
  if (active < (entity.minActiveWeeks ?? 0)) return [];

  const Y = new Float64Array(NA);
  for (let w = 0; w < W; w++) for (let a = 0; a < NA; a++) Y[a]! += agg[w * NA + a]!;
  const yMsg = Y[A_MSG]!;
  const yText = Y[A_TEXT]!;
  const yearPerDay = yMsg / totalDays;
  const prior = new Float64Array(NF);
  prior[F_NIGHT] = safeDiv(Y[A_NIGHT]!, yMsg);
  prior[F_MEDIA] = safeDiv(Y[A_MEDIA]!, yMsg);
  prior[F_SWEAR] = safeDiv(Y[A_SWEAR]!, yText);
  prior[F_LAUGH] = safeDiv(Y[A_LAUGH]!, yText);
  prior[F_WORDS] = safeDiv(Y[A_WORDS]!, yText);
  for (let b = 0; b < 8; b++) prior[F_VIBE + b] = safeDiv(Y[A_VIBE + b]!, yText);
  const shrink = (x: number, n: number, p: number) => (x + RATE_PRIOR * p) / (n + RATE_PRIOR);

  /* ---- features, standardised ---- */
  const X = new Float64Array(W * NF);
  for (let w = 0; w < W; w++) {
    const a = w * NA;
    const x = w * NF;
    const msgs = agg[a + A_MSG]!;
    const text = agg[a + A_TEXT]!;
    X[x + F_VOL] = Math.log1p(msgs / weekDays(w));
    X[x + F_NIGHT] = shrink(agg[a + A_NIGHT]!, msgs, prior[F_NIGHT]!);
    X[x + F_MEDIA] = shrink(agg[a + A_MEDIA]!, msgs, prior[F_MEDIA]!);
    X[x + F_SWEAR] = shrink(agg[a + A_SWEAR]!, text, prior[F_SWEAR]!);
    X[x + F_LAUGH] = shrink(agg[a + A_LAUGH]!, text, prior[F_LAUGH]!);
    X[x + F_WORDS] = shrink(agg[a + A_WORDS]!, text, prior[F_WORDS]!);
    for (let b = 0; b < 8; b++) X[x + F_VIBE + b] = shrink(agg[a + A_VIBE + b]!, text, prior[F_VIBE + b]!);
  }
  // Zu: deviation in units of the feature's spread across weeks (traits compare these).
  // Zs: deviation in units of the feature's own week-to-week noise, weighted (segmentation).
  // Both divisors are floored at STD_FLOOR, the smallest change worth noticing; the noise unit
  // is also never finer than MIN_UNIT_OF_SPREAD x the spread, so one blended boundary week in
  // otherwise clean data cannot justify an era of its own.
  const Zu = new Float64Array(W * NF);
  const Zs = new Float64Array(W * NF);
  const diffs = new Float64Array(W - 1);
  for (let f = 0; f < NF; f++) {
    let mean = 0;
    for (let w = 0; w < W; w++) mean += X[w * NF + f]!;
    mean /= W;
    let v = 0;
    for (let w = 0; w < W; w++) v += (X[w * NF + f]! - mean) ** 2;
    const rawStd = Math.sqrt(v / W);
    if (!(rawStd > 1e-9 * Math.max(1, Math.abs(mean)))) continue; // constant feature -> zeros
    for (let w = 1; w < W; w++) diffs[w - 1] = Math.abs(X[w * NF + f]! - X[(w - 1) * NF + f]!);
    diffs.sort();
    // robust noise sd from first differences (level shifts barely move the median)
    const noise = diffs[(W - 1) >> 1]! / (0.6745 * Math.SQRT2);
    const std = Math.max(rawStd, STD_FLOOR[f]!);
    const unit = Math.max(noise, STD_FLOOR[f]!, MIN_UNIT_OF_SPREAD * rawStd);
    for (let w = 0; w < W; w++) {
      const dev = X[w * NF + f]! - mean;
      Zu[w * NF + f] = dev / std;
      Zs[w * NF + f] = (dev / unit) * WEIGHTS[f]!;
    }
  }

  const starts = segmentWeeks(Zs, W, NF, WEIGHTS);
  const K = starts.length;
  const eraOfWeek = new Int32Array(W);
  for (let e = 0; e < K; e++) {
    const end = e + 1 < K ? starts[e + 1]! : W;
    for (let w = starts[e]!; w < end; w++) eraOfWeek[w] = e;
  }

  /* ---- era-level counts (pass 2): hours, senders, words, emojis ---- */
  const hours = new Int32Array(K * 24);
  const M = ctx.memberIds.length;
  const senders = entity.group ? new Int32Array(K * M) : null;
  const sc = ctx.scratch;
  const touchedTok: number[] = [];
  const touchedEmo: number[] = [];
  const eraTok = new Float64Array(K);
  let allTok = 0;
  const rec = sc.rec;
  const tokYear = sc.tokYear;
  const occ = log.occ;
  for (let k = 0; k < count; k++) {
    const week = weekOfMsg[k]!;
    if (week < 0) continue;
    const i = indices[k]!;
    const e = eraOfWeek[week]!;
    const d1 = log.day[i]! + 1;
    hours[e * 24 + log.hour[i]!]!++;
    const s1 = log.sender[i]! + 1;
    if (senders) senders[e * M + s1 - 1]!++;
    let msgTok = 0;
    for (let o = log.occStart[i]!, end = log.occStart[i + 1]!; o < end; o++) {
      const packed = occ[o]!;
      const c = packed % OCC_UNIT;
      const tok = (packed - c) / OCC_UNIT;
      const r = (tok * STRIDE + e) * REC;
      if (tokYear[tok] === 0) touchedTok.push(tok);
      tokYear[tok]! += c;
      rec[r + R_CNT]! += c;
      if (rec[r + R_LAST] !== d1) {
        rec[r + R_LAST] = d1;
        rec[r + R_DAYS]!++;
      }
      const fs = rec[r + R_SENDER]!;
      if (fs === 0) rec[r + R_SENDER] = s1;
      else if (fs !== s1) rec[r + R_SENDER] = -1;
      msgTok += c;
    }
    eraTok[e]! += msgTok;
    allTok += msgTok;
    for (let o = log.emoStart[i]!, end = log.emoStart[i + 1]!; o < end; o++) {
      const packed = log.emo[o]!;
      const ec = packed % OCC_UNIT;
      const id = (packed - ec) / OCC_UNIT;
      if (!sc.emoSeen[id]) {
        sc.emoSeen[id] = 1;
        touchedEmo.push(id);
      }
      sc.emo[id * STRIDE + e]! += ec;
    }
  }

  /* ---- assemble ---- */
  const overallVibes = rankVibes(Y.subarray(A_VIBE, A_VIBE + 8), yText, false);
  const eras: Era[] = [];
  let prevTrait: EraTrait | null = null;
  for (let e = 0; e < K; e++) {
    const w0 = starts[e]!;
    const w1 = e + 1 < K ? starts[e + 1]! : W;
    const E = new Float64Array(NA);
    const zMean = new Float64Array(NF);
    for (let w = w0; w < w1; w++) {
      for (let a = 0; a < NA; a++) E[a]! += agg[w * NA + a]!;
      for (let f = 0; f < NF; f++) zMean[f]! += Zu[w * NF + f]! / (w1 - w0);
    }
    const eStart = startDay + 7 * w0;
    const eEnd = w1 === W ? endDay : startDay + 7 * w1 - 1;
    const days = eEnd - eStart + 1;
    const msgs = E[A_MSG]!;
    const text = E[A_TEXT]!;
    const perDay = msgs / days;

    // traits: strongest positive deviations from the entity's own year
    const cands: Cand[] = [];
    const push = (trait: EraTrait, score: number, ok: boolean) => {
      if (ok && score > MIN_TRAIT_SCORE) cands.push({ trait, score });
    };
    push('busy', zMean[F_VOL]!, perDay >= BUSY_RATIO * yearPerDay);
    push('quiet', -zMean[F_VOL]!, perDay <= QUIET_RATIO * yearPerDay);
    push('night', zMean[F_NIGHT]!, E[A_NIGHT]! >= TRAIT_MIN_COUNT && safeDiv(E[A_NIGHT]!, msgs) > prior[F_NIGHT]!);
    push('memes', zMean[F_MEDIA]!, E[A_MEDIA]! >= TRAIT_MIN_COUNT && safeDiv(E[A_MEDIA]!, msgs) > prior[F_MEDIA]!);
    push('gaali', zMean[F_SWEAR]!, E[A_SWEAR]! >= TRAIT_MIN_COUNT && safeDiv(E[A_SWEAR]!, text) > prior[F_SWEAR]!);
    push('laughs', zMean[F_LAUGH]!, E[A_LAUGH]! >= TRAIT_MIN_COUNT && safeDiv(E[A_LAUGH]!, text) > prior[F_LAUGH]!);
    for (let b = 0; b < 8; b++) {
      const hits = E[A_VIBE + b]!;
      push(VIBE_IDS[b]!, zMean[F_VIBE + b]!, hits >= VIBE_TRAIT_MIN_HITS && safeDiv(hits, text) > prior[F_VIBE + b]!);
    }
    cands.sort(byScore);
    if (cands.length > 1 && cands[0]!.trait === prevTrait && cands[1]!.score >= CLOSE_RATIO * cands[0]!.score) {
      [cands[0], cands[1]] = [cands[1]!, cands[0]!];
    }
    const traits: EraTrait[] = cands.slice(0, 3).map((c) => c.trait);
    const eraVibes = rankVibes(E.subarray(A_VIBE, A_VIBE + 8), text, true);
    const fill = [...eraVibes, ...overallVibes];
    if (traits.length === 0) {
      // fallback: the entity's overall top keyword vibe, unless the previous era already has it
      const first = overallVibes[0]!;
      traits.push(first === prevTrait ? (fill.find((t) => t !== prevTrait) ?? first) : first);
    }
    for (const t of fill) {
      if (traits.length >= 2) break;
      if (!traits.includes(t)) traits.push(t);
    }

    // most-used emoji, peak hour, top sender
    let topEmoji: string | null = null;
    let topEmojiCount = 0;
    for (const id of touchedEmo) {
      const c = sc.emo[id * STRIDE + e]!;
      const em = log.emojis[id]!;
      if (c > topEmojiCount || (c === topEmojiCount && c > 0 && topEmoji !== null && em < topEmoji)) {
        topEmoji = em;
        topEmojiCount = c;
      }
    }
    let peakHour = 0;
    for (let h = 1; h < 24; h++) if (hours[e * 24 + h]! > hours[e * 24 + peakHour]!) peakHour = h;
    let topMemberId: string | null = null;
    if (senders) {
      let best = -1;
      for (let m = 0; m < M; m++) {
        const c = senders[e * M + m]!;
        if (c === 0) continue;
        const bc = best < 0 ? 0 : senders[e * M + best]!;
        if (best < 0 || c > bc || (c === bc && compareNames(ctx.memberNames[m]!, ctx.memberNames[best]!) < 0)) best = m;
      }
      topMemberId = best >= 0 ? ctx.memberIds[best]! : null;
    }

    eras.push({
      start: dayKey(eStart),
      end: dayKey(eEnd),
      messages: msgs,
      perDay,
      share: safeDiv(msgs, yMsg),
      trait: traits[0]!,
      traits,
      topWord: distinctiveWord(ctx, sc, touchedTok, e, eraTok[e]!, allTok, entity.group),
      topEmoji,
      peakHour,
      topMemberId,
    });
    prevTrait = traits[0]!;
  }

  // reset touched scratch for the next entity
  for (const tok of touchedTok) {
    sc.tokYear[tok] = 0;
    sc.rec.fill(0, tok * STRIDE * REC, (tok + 1) * STRIDE * REC);
  }
  for (const id of touchedEmo) {
    sc.emoSeen[id] = 0;
    for (let e = 0; e < STRIDE; e++) sc.emo[id * STRIDE + e] = 0;
  }
  return eras;
}

/**
 * Most distinctive word of era e vs the rest of the entity's year: smoothed log-odds ratio
 * z = ln(ratio) / sqrt(1/(y_e+.5) + 1/(y_r+.5)), with ratio = ((y_e+.5)/n_e) / ((y_r+.5)/n_r).
 * Needs >= 5 uses on >= 3 distinct days (and >= 2 senders for the group) and ratio >= 2.
 * Ties -> alphabetical. null when nothing qualifies.
 */
function distinctiveWord(
  ctx: EraContext,
  sc: EraScratch,
  touched: readonly number[],
  e: number,
  ne: number,
  all: number,
  group: boolean,
): string | null {
  const nr = all - ne;
  if (ne <= 0 || nr <= 0) return null;
  let best: string | null = null;
  let bestZ = Number.NEGATIVE_INFINITY;
  for (const tok of touched) {
    if (ctx.excludedTokens[tok]) continue;
    const r = (tok * STRIDE + e) * REC;
    const ye = sc.rec[r + R_CNT]!;
    if (ye < ERA_WORD_MIN_USES || sc.rec[r + R_DAYS]! < ERA_WORD_MIN_DAYS) continue;
    if (group && ERA_WORD_MIN_SENDERS_GROUP > 1 && sc.rec[r + R_SENDER] !== -1) continue;
    const yr = sc.tokYear[tok]! - ye;
    const ratio = (ye + 0.5) / ne / ((yr + 0.5) / nr);
    if (ratio < ERA_WORD_MIN_RATIO) continue;
    const z = Math.log(ratio) / Math.sqrt(1 / (ye + 0.5) + 1 / (yr + 0.5));
    const word = ctx.log.tokens[tok]!;
    if (z > bestZ || (z === bestZ && best !== null && word < best)) {
      bestZ = z;
      best = word;
    }
  }
  return best;
}
