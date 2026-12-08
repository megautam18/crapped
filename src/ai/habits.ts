/**
 * Texting habits derived from AiMemberInput.habits/style: used for vibe nudges (rules),
 * song tags, song-profile text and the one-line song reasons. Never touches message text.
 */
import type { AiInput, AiMemberInput, SongTag, StyleVector, VibeId } from '../types';
import { VIBE_IDS } from '../types';
import { clamp01, emptyVibeWeights, rescale, type VibeWeights } from './scoring';

export type HabitKey =
  | 'night'
  | 'spam'
  | 'laugh'
  | 'swear'
  | 'emoji'
  | 'essay'
  | 'dry'
  | 'media'
  | 'fast'
  | 'slow'
  | 'caps'
  | 'questions'
  | 'lurker'
  // group-only signals (groupSignals)
  | 'balanced'
  | 'carried'
  | 'busy'
  | 'dead';

export type TagWeights = Partial<Record<SongTag, number>>;

export interface HabitSignal {
  key: HabitKey;
  /** 0-1. Only signals with strength > 0 are returned. */
  strength: number;
  /** Noun phrase for reasons/profiles, e.g. "late-night texting". */
  phrase: string;
  tags: TagWeights;
}

interface HabitDef {
  key: HabitKey;
  phrase: string;
  tags: TagWeights;
  nudge: Partial<Record<VibeId, number>>;
  strength: (m: AiMemberInput, ctx: HabitContext) => number;
}

export interface HabitContext {
  /** Members in the group (for the lurker signal). */
  memberCount: number;
  /** Total messages in the group. */
  totalMessages: number;
}

const MIN = 60_000;

const HABITS: HabitDef[] = [
  {
    key: 'night',
    phrase: 'late-night texting',
    tags: { 'night-owl': 1, unhinged: 0.2 },
    nudge: { unhinged: 0.18, chaotic: 0.08 },
    strength: (m) => rescale(m.habits.nightShare, 0.06, 0.25),
  },
  {
    key: 'spam',
    phrase: 'spamming in bursts',
    tags: { spammy: 1, chaotic: 0.3, hype: 0.3 },
    nudge: { chaotic: 0.15 },
    strength: (m) => rescale(m.habits.burstRate, 0.01, 0.05),
  },
  {
    key: 'laugh',
    phrase: 'laughing at everything',
    tags: { funny: 1, chaotic: 0.2 },
    nudge: { chaotic: 0.2 },
    strength: (m) => rescale(m.habits.laughRate, 0.15, 0.5),
  },
  {
    key: 'swear',
    phrase: 'a filthy mouth',
    tags: { savage: 1, unhinged: 0.3 },
    nudge: { unhinged: 0.2, chaotic: 0.05 },
    strength: (m) => rescale(m.habits.swearRate, 0.02, 0.12),
  },
  {
    key: 'emoji',
    phrase: 'emoji overload',
    tags: { hype: 0.6, funny: 0.3 },
    nudge: { chaotic: 0.05, wholesome: 0.03 },
    strength: (m) => rescale(m.habits.emojiRate, 0.5, 1.5),
  },
  {
    key: 'essay',
    phrase: 'essay-length texts',
    tags: { dramatic: 0.3, nerdy: 0.3, nostalgic: 0.3 },
    nudge: { dramatic: 0.1, nerdy: 0.1 },
    strength: (m) => rescale(m.habits.avgWords, 10, 22),
  },
  {
    key: 'dry',
    phrase: 'one-word replies',
    tags: { quiet: 0.8, chill: 0.6, dry: 0.4 },
    nudge: { dry: 0.35 },
    strength: (m) => (m.habits.avgWords > 0 ? 1 - rescale(m.habits.avgWords, 2, 4) : 0),
  },
  {
    key: 'media',
    phrase: 'meme dumps',
    tags: { funny: 0.6, party: 0.4 },
    nudge: { chaotic: 0.06 },
    strength: (m) => rescale(m.habits.mediaRate, 0.12, 0.35),
  },
  {
    key: 'fast',
    phrase: 'instant replies',
    tags: { hype: 0.5 },
    nudge: { chaotic: 0.03 },
    strength: (m) => (m.habits.replyMedianMs === null ? 0 : 1 - rescale(m.habits.replyMedianMs, 0.5 * MIN, 2 * MIN)),
  },
  {
    key: 'slow',
    phrase: 'leaving people on read',
    tags: { chill: 0.6, quiet: 0.4 },
    nudge: { dry: 0.06 },
    strength: (m) => (m.habits.replyMedianMs === null ? 0 : rescale(m.habits.replyMedianMs, 30 * MIN, 180 * MIN)),
  },
  {
    key: 'caps',
    phrase: 'CAPS LOCK energy',
    tags: { hype: 0.6, unhinged: 0.3 },
    nudge: { unhinged: 0.08, chaotic: 0.05 },
    strength: (m) => rescale(m.style.capsRatio, 0.2, 0.45),
  },
  {
    key: 'questions',
    phrase: 'a million questions',
    tags: {},
    nudge: { planner: 0.05, nerdy: 0.03 },
    strength: (m) => rescale(m.style.questionRate, 0.25, 0.5),
  },
  {
    key: 'lurker',
    phrase: 'lurking in silence',
    tags: { quiet: 1, chill: 0.3 },
    nudge: { dry: 0.1 },
    strength: (m, ctx) => {
      if (ctx.memberCount < 3 || ctx.totalMessages <= 0) return 0;
      const ratio = m.messages / ctx.totalMessages / (1 / ctx.memberCount);
      return 1 - rescale(ratio, 0.25, 0.6);
    },
  },
];

export function habitContext(input: AiInput): HabitContext {
  return {
    memberCount: input.members.length,
    totalMessages: input.members.reduce((a, m) => a + Math.max(0, m.messages), 0),
  };
}

/** Habit signals with strength > 0, strongest first. */
export function habitSignals(m: AiMemberInput, ctx: HabitContext): HabitSignal[] {
  const out: HabitSignal[] = [];
  for (const h of HABITS) {
    const strength = clamp01(h.strength(m, ctx));
    if (strength > 0) out.push({ key: h.key, strength, phrase: h.phrase, tags: h.tags });
  }
  return out.sort((a, b) => b.strength - a.strength);
}

/** Days the Wrapped covers, for messages-per-day. The year filter keeps 1 Jan to the last message. */
const GROUP_DAYS = 330;

/**
 * Signals about the chat as a whole (group song only): how evenly people talk, whether one person
 * carries it, and how busy or dead it is. Strongest first, strength > 0 only.
 */
export function groupSignals(input: AiInput): HabitSignal[] {
  const ms = input.members.filter((m) => m.messages > 0);
  const total = ms.reduce((a, m) => a + m.messages, 0);
  const perDay = total / GROUP_DAYS;
  // "everyone talks equally" only reads as a squad when the chat is actually alive
  const alive = rescale(perDay, 0.5, 3);
  const out: HabitSignal[] = [];
  if (ms.length >= 3 && total > 0) {
    // normalised entropy of message shares: 1 = everyone talks equally
    let h = 0;
    for (const m of ms) {
      const p = m.messages / total;
      h -= p * Math.log(p);
    }
    const balance = h / Math.log(ms.length);
    const top = Math.max(...ms.map((m) => m.messages)) / total;
    out.push({ key: 'balanced', strength: alive * rescale(balance, 0.75, 0.95), phrase: 'everyone chipping in', tags: { squad: 1, wholesome: 0.3 } });
    out.push({ key: 'carried', strength: rescale(top, 0.4, 0.65), phrase: 'one person carrying the whole chat', tags: { dramatic: 0.6, savage: 0.5, hype: 0.3 } });
  }
  out.push({ key: 'busy', strength: rescale(perDay, 15, 80), phrase: 'a chat that never sleeps', tags: { party: 1, hype: 0.6, chaotic: 0.4 } });
  out.push({ key: 'dead', strength: 0.8 * (1 - rescale(perDay, 0.3, 1.5)), phrase: 'a chat that is mostly dead', tags: { quiet: 1, sad: 0.6, dry: 0.4 } });
  return out.filter((s) => s.strength > 0).sort((a, b) => b.strength - a.strength);
}

/** Additive vibe nudges from habits (rules fallback and model prior), in "matched-sample rate" units. */
export function habitVibeNudges(m: AiMemberInput, ctx: HabitContext): VibeWeights {
  const w = emptyVibeWeights();
  for (const h of HABITS) {
    const s = clamp01(h.strength(m, ctx));
    if (s <= 0) continue;
    for (const [id, k] of Object.entries(h.nudge) as [VibeId, number][]) w[id] += k * s;
  }
  return w;
}

/** Song tags each vibe implies (vibe ids are tags themselves). */
export const VIBE_TAGS: Record<VibeId, TagWeights> = {
  chaotic: { chaotic: 1, party: 0.4, funny: 0.4 },
  wholesome: { wholesome: 1, squad: 0.4, nostalgic: 0.3, romantic: 0.2 },
  dry: { dry: 1, chill: 0.5, quiet: 0.4 },
  dramatic: { dramatic: 1, sad: 0.5, romantic: 0.2 },
  flirty: { flirty: 1, romantic: 0.7, party: 0.2 },
  unhinged: { unhinged: 1, savage: 0.5, 'night-owl': 0.2, party: 0.2 },
  nerdy: { nerdy: 1, chill: 0.3, quiet: 0.2 },
  planner: { planner: 1, squad: 0.4, hype: 0.2 },
};

/**
 * Tag weights for song matching: vibe distribution (sums to 1) spread through VIBE_TAGS,
 * plus half-weight habit tags. `extra` adds fixed tags (e.g. squad for the group).
 */
export function profileTags(dist: VibeWeights, signals: readonly HabitSignal[], extra: TagWeights = {}): TagWeights {
  const out: TagWeights = {};
  const add = (t: SongTag, w: number) => {
    out[t] = (out[t] ?? 0) + w;
  };
  for (const id of VIBE_IDS) {
    const p = dist[id];
    if (p <= 0) continue;
    for (const [t, w] of Object.entries(VIBE_TAGS[id]) as [SongTag, number][]) add(t, p * w);
  }
  for (const s of signals) {
    for (const [t, w] of Object.entries(s.tags) as [SongTag, number][]) add(t, 0.5 * s.strength * w);
  }
  for (const [t, w] of Object.entries(extra) as [SongTag, number][]) add(t, w);
  return out;
}

function weightedStyle(members: readonly AiMemberInput[], weights: readonly number[], total: number): StyleVector {
  const keys: (keyof StyleVector)[] = ['avgChars', 'avgWords', 'emojiRate', 'capsRatio', 'punctuationRate', 'questionRate', 'laughRate'];
  const out = {} as StyleVector;
  for (const k of keys) {
    let s = 0;
    members.forEach((m, i) => (s += (Number(m.style[k]) || 0) * (weights[i] as number)));
    out[k] = total > 0 ? s / total : 0;
  }
  return out;
}

/** The whole group as one pseudo-member (habits/style weighted by messages, hours summed). */
export function groupAsMember(input: AiInput): AiMemberInput {
  const ms = input.members;
  const weights = ms.map((m) => Math.max(0, m.messages));
  const total = weights.reduce((a, b) => a + b, 0);
  const wavg = (f: (m: AiMemberInput) => number) => {
    if (total <= 0) return 0;
    let s = 0;
    ms.forEach((m, i) => (s += (Number(f(m)) || 0) * (weights[i] as number)));
    return s / total;
  };
  let replyW = 0;
  let replyS = 0;
  ms.forEach((m, i) => {
    if (m.habits.replyMedianMs !== null) {
      replyS += m.habits.replyMedianMs * (weights[i] as number);
      replyW += weights[i] as number;
    }
  });
  const hours = new Array<number>(24).fill(0);
  for (const m of ms) for (let h = 0; h < 24; h++) hours[h] = (hours[h] as number) + (m.hours[h] ?? 0);
  const emojiCount = new Map<string, number>();
  for (const m of ms) m.topEmojis.forEach((e, i) => emojiCount.set(e, (emojiCount.get(e) ?? 0) + (5 - Math.min(i, 4))));
  return {
    id: '__group__',
    name: 'Group',
    messages: total,
    samples: [],
    style: weightedStyle(ms, weights, total),
    hours,
    habits: {
      nightShare: wavg((m) => m.habits.nightShare),
      swearRate: wavg((m) => m.habits.swearRate),
      laughRate: wavg((m) => m.habits.laughRate),
      emojiRate: wavg((m) => m.habits.emojiRate),
      avgWords: wavg((m) => m.habits.avgWords),
      mediaRate: wavg((m) => m.habits.mediaRate),
      burstRate: wavg((m) => m.habits.burstRate),
      replyMedianMs: replyW > 0 ? replyS / replyW : null,
    },
    topEmojis: [...emojiCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([e]) => e),
  };
}
