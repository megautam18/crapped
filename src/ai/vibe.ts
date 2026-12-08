/**
 * Vibe scoring.
 *  - Rules: keyword / emoji / pattern evidence per sample (vibes.json + built-in lexicon) plus
 *    habit nudges, smoothed into a distribution.
 *  - Model: per-sample similarity to vibe anchors (example sentences), turned into soft votes.
 */
import type { AiMemberInput, VibeId } from '../types';
import { VIBE_IDS } from '../types';
import type { AiContent } from './content';
import { habitVibeNudges, type HabitContext } from './habits';
import { BUILTIN_LEXICON, WEAK_WEIGHT, type PatternSignal } from './lexicon';
import {
  clamp,
  cosine,
  emptyVibeWeights,
  normalizeVibeWeights,
  softmax,
  type Vec,
  type VibeWeights,
} from './scoring';
import { matchKeyword, normEmoji, prepareKeyword, toMatchText, type MatchText, type PreparedKeyword } from './text';

/* ------------------------------------------------------------------ */
/* Rules                                                               */
/* ------------------------------------------------------------------ */

interface CompiledVibe {
  keywords: { kw: PreparedKeyword; w: number }[];
  emojis: string[];
  patterns: PatternSignal[];
}
/**
 * Keyword lookup built once per compile, so a sample costs one pass over its own tokens instead
 * of one substring scan per keyword (H1: the rules fallback must stay fast for 150-member groups).
 *  - single-word keywords: Map from the normalised token (squeeze-2 form, and squeeze-1 form when
 *    matchKeyword would also try it) to the keyword entries it matches;
 *  - phrases: bucketed by their first token, so only phrases whose first word occurs are checked;
 *  - symbol keywords ("!!!"): few, checked as raw substrings.
 * Matches are exactly those of matchKeyword (see vibe.test.ts).
 */
interface KeywordEntry {
  /** Unique per (vibe, keyword): a keyword counts once per sample even if both forms match. */
  uid: number;
  vibe: VibeId;
  w: number;
  kw: PreparedKeyword;
}
interface KeywordIndex {
  singleA: Map<string, KeywordEntry[]>;
  singleB: Map<string, KeywordEntry[]>;
  phraseA: Map<string, KeywordEntry[]>;
  phraseB: Map<string, KeywordEntry[]>;
  symbols: KeywordEntry[];
}
export type CompiledVibeRules = Record<VibeId, CompiledVibe> & { readonly index: KeywordIndex };

/** Per-sample evidence cap, so one over-the-top message cannot dominate. */
const SAMPLE_CAP = 2;
const EMOJI_WEIGHT = 0.8;
/** Dry keywords ("ok", "hmm") only count in short replies. */
const DRY_MAX_TOKENS = 4;
const NON_ASCII_RE = /[^\u{0}-\u{7F}]/u;

export function compileVibeRules(content: AiContent): CompiledVibeRules {
  const out = {} as CompiledVibeRules;
  for (const id of VIBE_IDS) {
    const def = content.vibes.vibes.find((v) => v.id === id);
    const lex = BUILTIN_LEXICON[id];
    const byKey = new Map<string, { kw: PreparedKeyword; w: number }>();
    const add = (word: string, w: number) => {
      const kw = prepareKeyword(word);
      if (!kw) return;
      const key = kw.symbol ?? kw.a;
      const prev = byKey.get(key);
      if (!prev || prev.w < w) byKey.set(key, { kw, w });
    };
    for (const k of lex.weak) add(k, WEAK_WEIGHT);
    for (const k of lex.strong) add(k, 1);
    for (const k of def?.keywords ?? []) add(k, 1);
    const emojis = new Set<string>();
    for (const e of [...lex.emojis, ...(def?.emojis ?? [])]) {
      const n = normEmoji(e).trim();
      if (n) emojis.add(n);
    }
    out[id] = { keywords: [...byKey.values()], emojis: [...emojis], patterns: lex.patterns };
  }
  return Object.assign(out, { index: buildKeywordIndex(out) });
}

function pushTo(map: Map<string, KeywordEntry[]>, key: string, e: KeywordEntry): void {
  const list = map.get(key);
  if (list) list.push(e);
  else map.set(key, [e]);
}

function buildKeywordIndex(rules: Record<VibeId, CompiledVibe>): KeywordIndex {
  const index: KeywordIndex = { singleA: new Map(), singleB: new Map(), phraseA: new Map(), phraseB: new Map(), symbols: [] };
  let uid = 0;
  for (const vibe of VIBE_IDS) {
    for (const { kw, w } of rules[vibe].keywords) {
      const e: KeywordEntry = { uid: uid++, vibe, w, kw };
      if (kw.symbol !== null) {
        index.symbols.push(e);
        continue;
      }
      // kw.a / kw.b are " tok tok " (padded): a single word has no inner space
      const a = kw.a.slice(1, -1);
      const b = kw.b.slice(1, -1);
      const useB = kw.b.length > 3;
      if (!a.includes(' ')) {
        pushTo(index.singleA, a, e);
        if (useB) pushTo(index.singleB, b, e);
      } else {
        pushTo(index.phraseA, a.slice(0, a.indexOf(' ')), e);
        if (useB) pushTo(index.phraseB, b.slice(0, b.indexOf(' ')), e);
      }
    }
  }
  return index;
}

/** Sum of keyword weights per vibe for one sample (each keyword counted at most once). */
function keywordScores(t: MatchText, tokens: number, index: KeywordIndex, out: VibeWeights): void {
  const seen = new Set<number>();
  const hit = (e: KeywordEntry) => {
    if (seen.has(e.uid)) return;
    if (e.vibe === 'dry' && tokens > DRY_MAX_TOKENS) return;
    seen.add(e.uid);
    out[e.vibe] += e.w;
  };
  const a = t.a.trim();
  const b = t.b.trim();
  if (a) {
    for (const tok of a.split(' ')) {
      const singles = index.singleA.get(tok);
      if (singles) for (const e of singles) hit(e);
      const phrases = index.phraseA.get(tok);
      if (phrases) for (const e of phrases) if (!seen.has(e.uid) && t.a.includes(e.kw.a)) hit(e);
    }
  }
  if (b) {
    for (const tok of b.split(' ')) {
      const singles = index.singleB.get(tok);
      if (singles) for (const e of singles) hit(e);
      const phrases = index.phraseB.get(tok);
      if (phrases) for (const e of phrases) if (!seen.has(e.uid) && t.b.includes(e.kw.b)) hit(e);
    }
  }
  for (const e of index.symbols) if (!seen.has(e.uid) && t.raw.includes(e.kw.symbol as string)) hit(e);
}

export interface KeywordEvidence {
  /** Mean capped evidence per sample, per vibe. */
  rates: VibeWeights;
  /** Share of samples with no evidence for any vibe (0-1). */
  unmatchedShare: number;
  samples: number;
}

export function sampleVibeEvidence(sample: string, rules: CompiledVibeRules): VibeWeights {
  const t = toMatchText(sample);
  const tokens = t.a.trim() ? t.a.trim().split(' ').length : 0;
  const out = emptyVibeWeights();
  keywordScores(t, tokens, rules.index, out);
  // every emoji is non-ASCII, so a plain-ASCII sample skips the emoji scan
  const maybeEmoji = NON_ASCII_RE.test(sample);
  for (const id of VIBE_IDS) {
    const r = rules[id];
    let s = out[id];
    if (maybeEmoji) for (const e of r.emojis) if (t.emoji.includes(e)) s += EMOJI_WEIGHT;
    for (const p of r.patterns) if (p.re.test(p.cased ? sample : t.raw)) s += p.w;
    out[id] = Math.min(SAMPLE_CAP, s);
  }
  return out;
}

/**
 * Reference implementation (one substring scan per keyword). Kept for the equivalence test
 * that guards the indexed version; not used at runtime.
 */
export function sampleVibeEvidenceNaive(sample: string, rules: CompiledVibeRules): VibeWeights {
  const t = toMatchText(sample);
  const tokens = t.a.trim() ? t.a.trim().split(' ').length : 0;
  const out = emptyVibeWeights();
  for (const id of VIBE_IDS) {
    const r = rules[id];
    let s = 0;
    if (id !== 'dry' || tokens <= DRY_MAX_TOKENS) {
      for (const { kw, w } of r.keywords) if (matchKeyword(t, kw)) s += w;
    }
    for (const e of r.emojis) if (t.emoji.includes(e)) s += EMOJI_WEIGHT;
    for (const p of r.patterns) if (p.re.test(p.cased ? sample : t.raw)) s += p.w;
    out[id] = Math.min(SAMPLE_CAP, s);
  }
  return out;
}

export function keywordEvidence(samples: readonly string[], rules: CompiledVibeRules): KeywordEvidence {
  const rates = emptyVibeWeights();
  let unmatched = 0;
  for (const s of samples) {
    const ev = sampleVibeEvidence(s, rules);
    let any = false;
    for (const id of VIBE_IDS) {
      rates[id] += ev[id];
      if (ev[id] > 0) any = true;
    }
    if (!any) unmatched++;
  }
  const n = samples.length;
  if (n > 0) for (const id of VIBE_IDS) rates[id] /= n;
  return { rates, unmatchedShare: n > 0 ? unmatched / n : 0, samples: n };
}

/** Evidence from the member's top emojis (from stats, so it covers every message, not just samples). */
function topEmojiEvidence(m: AiMemberInput, rules: CompiledVibeRules): VibeWeights {
  const out = emptyVibeWeights();
  m.topEmojis.slice(0, 5).forEach((e, i) => {
    const n = normEmoji(e);
    for (const id of VIBE_IDS) if (rules[id].emojis.includes(n)) out[id] += 0.06 * (1 - i * 0.15);
  });
  return out;
}

/** Smoothing: tiny additive prior, then a uniform blend so nobody is 100% one vibe unless extreme. */
const RULES_EPSILON = 0.012;
const RULES_UNIFORM_BLEND = 0.08;
/** Messages that match nothing read as plain/dry texting. */
const UNMATCHED_DRY = 0.12;

/** Raw (unnormalised) rules evidence for one member: keywords + emojis + habit nudges. */
export function rulesVibeRaw(m: AiMemberInput, ctx: HabitContext, rules: CompiledVibeRules): VibeWeights {
  const ev = keywordEvidence(m.samples, rules);
  const nudges = habitVibeNudges(m, ctx);
  const emo = topEmojiEvidence(m, rules);
  const raw = emptyVibeWeights();
  for (const id of VIBE_IDS) raw[id] = ev.rates[id] + nudges[id] + emo[id];
  raw.dry += UNMATCHED_DRY * ev.unmatchedShare;
  if (ev.samples === 0) raw.dry += 0.05; // nothing to read: lean dry
  return raw;
}

/** Rules vibe distribution (sums to 1), smoothed. */
export function rulesVibeDistribution(m: AiMemberInput, ctx: HabitContext, rules: CompiledVibeRules): VibeWeights {
  const raw = rulesVibeRaw(m, ctx, rules);
  for (const id of VIBE_IDS) raw[id] = Math.max(0, raw[id]) + RULES_EPSILON;
  const p = normalizeVibeWeights(raw);
  for (const id of VIBE_IDS) p[id] = p[id] * (1 - RULES_UNIFORM_BLEND) + RULES_UNIFORM_BLEND / VIBE_IDS.length;
  return p;
}

/**
 * Average of member distributions weighted by sqrt(messages): busy members count more, but the
 * two loudest people can't drown out everyone else (10x the messages = ~3x the say).
 */
export function groupVibeDistribution(dists: readonly VibeWeights[], messages: readonly number[]): VibeWeights {
  const out = emptyVibeWeights();
  let total = 0;
  dists.forEach((d, i) => {
    const w = Math.sqrt(Math.max(0, messages[i] ?? 0) || 0);
    total += w;
    for (const id of VIBE_IDS) out[id] += d[id] * w;
  });
  if (total <= 0) {
    dists.forEach((d) => {
      for (const id of VIBE_IDS) out[id] += d[id];
    });
  }
  return normalizeVibeWeights(out);
}

/* ------------------------------------------------------------------ */
/* Model                                                               */
/* ------------------------------------------------------------------ */

export interface VibeAnchors {
  /** Normalised mean of each vibe's example embeddings. */
  centroids: Record<VibeId, Float32Array | null>;
  /** Each vibe's example embeddings (normalised). */
  examples: Record<VibeId, Float32Array[]>;
  /**
   * Mean anchorScores of plain, vibe-less reference messages (calibration.ts). Subtracted from
   * every sample's scores so vibes whose anchors sit near generic chat do not win by default.
   */
  baseline: VibeWeights;
}

/** Tunables for turning per-sample similarities into a vibe mix (calibrated on the real model). */
export const MODEL_VIBE = {
  /** Weight of centroid similarity vs. top-k nearest example similarity. */
  centroidWeight: 0.4,
  topK: 2,
  /** Softmax temperature over baseline-corrected per-sample scores. */
  temperature: 0.05,
  /**
   * Confidence weight of a sample from its best baseline-corrected score: <= 0 (no closer to any
   * vibe than plain chat) gives minWeight, >= `full` gives 1.
   */
  full: 0.2,
  minWeight: 0.05,
  /** Share of the final mix taken from the rules distribution (keywords + habits). */
  rulesBlend: 0.35,
};

/** Per-vibe similarity of one (normalised) sample embedding to the anchors. */
export function anchorScores(e: Vec, anchors: Pick<VibeAnchors, 'centroids' | 'examples'>): VibeWeights {
  const out = emptyVibeWeights();
  for (const id of VIBE_IDS) {
    const c = anchors.centroids[id];
    const ex = anchors.examples[id];
    if (!c || ex.length === 0) {
      out[id] = -1;
      continue;
    }
    const cs = cosine(e, c);
    const sims = ex.map((x) => cosine(e, x)).sort((a, b) => b - a);
    const k = Math.min(MODEL_VIBE.topK, sims.length);
    let top = 0;
    for (let i = 0; i < k; i++) top += sims[i] as number;
    top /= k;
    out[id] = MODEL_VIBE.centroidWeight * cs + (1 - MODEL_VIBE.centroidWeight) * top;
  }
  return out;
}

/**
 * Soft vote for one sample: softmax over baseline-corrected anchor scores, plus a confidence
 * weight (plain messages that are no closer to any vibe than everyday chat barely count).
 */
export function sampleVote(scores: VibeWeights, baseline?: VibeWeights): { vote: VibeWeights; weight: number } {
  const valid = VIBE_IDS.filter((id) => scores[id] > -1);
  const vote = emptyVibeWeights();
  if (valid.length === 0) return { vote, weight: 0 };
  const vals = valid.map((id) => scores[id] - (baseline ? baseline[id] : 0));
  const p = softmax(vals, MODEL_VIBE.temperature);
  valid.forEach((id, i) => (vote[id] = p[i] as number));
  const best = Math.max(...vals);
  const weight = clamp(best / MODEL_VIBE.full, MODEL_VIBE.minWeight, 1);
  return { vote, weight };
}

/** Mean anchor scores of reference embeddings (the per-vibe baseline). */
export function anchorBaseline(refs: readonly Vec[], anchors: Pick<VibeAnchors, 'centroids' | 'examples'>): VibeWeights {
  const out = emptyVibeWeights();
  if (refs.length === 0) return out;
  for (const r of refs) {
    const s = anchorScores(r, anchors);
    for (const id of VIBE_IDS) out[id] += s[id] > -1 ? s[id] : 0;
  }
  for (const id of VIBE_IDS) out[id] /= refs.length;
  return out;
}

/** Accumulates weighted soft votes across a member's samples. */
export class VibeVoteAccumulator {
  private readonly sum = emptyVibeWeights();
  private total = 0;
  count = 0;

  constructor(private readonly baseline?: VibeWeights) {}

  add(scores: VibeWeights): void {
    const { vote, weight } = sampleVote(scores, this.baseline);
    if (weight <= 0) return;
    for (const id of VIBE_IDS) this.sum[id] += vote[id] * weight;
    this.total += weight;
    this.count++;
  }

  /** Distribution (sums to 1), or null when nothing was added. */
  distribution(): VibeWeights | null {
    if (this.total <= 0) return null;
    const out = emptyVibeWeights();
    for (const id of VIBE_IDS) out[id] = this.sum[id] / this.total;
    return out;
  }
}
