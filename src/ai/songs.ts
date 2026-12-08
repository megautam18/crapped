/**
 * THE song module: every song access in the app goes through here.
 *  - Loader: loadSongCatalogue() reads the per-language catalogue files src/data/songs/<lang>.json
 *    (built by scripts/songs/build.mjs), merges them and dedupes ids. The hand-picked songs with
 *    vibe lines (scripts/songs/manual.json) are embedded in those files and already won every
 *    duplicate at build time. Swapping the catalogue only touches this loader; the UI and worker
 *    protocol stay the same.
 *  - Scorer: tag overlap (always), mood distance (song mood, or estimated from its tags),
 *    language and popularity; the model adds a semantic term only for songs with a vibe line.
 *  - Assignment: greedy unique within the group, one generated reason per pick.
 * Never fetches anything at runtime besides the app's own bundled JSON chunks; the Spotify URL
 * is a search link only.
 */
import type { AiMemberInput, SongDef, SongMood, SongPick, SongTag, SongsFile, VibeId } from '../types';
import { VIBE_IDS } from '../types';
import { SPOTIFY_SEARCH_BASE } from './config';
import type { AiContent } from './content';
import { habitSignals, profileTags, type HabitContext, type HabitSignal, type TagWeights } from './habits';
import { clamp01, greedyUniqueAssign, rankVibes, rescale, type VibeWeights } from './scoring';
import { hashString, languageShares, type LanguageShares } from './text';

export const GROUP_KEY = '__group__';

/* ------------------------------------------------------------------ */
/* Loader                                                              */
/* ------------------------------------------------------------------ */

const SONG_TAGS = new Set<SongTag>([
  ...VIBE_IDS,
  'night-owl',
  'party',
  'chill',
  'romantic',
  'sad',
  'hype',
  'nostalgic',
  'savage',
  'spammy',
  'quiet',
  'funny',
  'squad',
]);

function finite(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

function sanitizeMood(raw: unknown): SongMood | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const m = raw as Partial<SongMood>;
  if (!finite(m.valence) || !finite(m.energy) || !finite(m.danceability)) return undefined;
  const mood: SongMood = { valence: clamp01(m.valence), energy: clamp01(m.energy), danceability: clamp01(m.danceability) };
  if (finite(m.tempo) && m.tempo > 0) mood.tempo = m.tempo;
  return mood;
}

/** Validates one song entry; null when unusable. Unknown tags are dropped, language lowercased. */
export function sanitizeSong(raw: unknown): SongDef | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<SongDef>;
  if (typeof s.id !== 'string' || typeof s.title !== 'string' || typeof s.artist !== 'string') return null;
  const id = s.id.trim();
  const title = s.title.trim();
  const artist = s.artist.trim();
  if (!id || !title || !artist) return null;
  const lang = typeof s.language === 'string' ? s.language.trim().toLowerCase() : '';
  const song: SongDef = {
    id,
    title,
    artist,
    language: /^[a-z]{2,3}$/.test(lang) ? lang : 'en',
    tags: Array.isArray(s.tags) ? [...new Set(s.tags.filter((t): t is SongTag => SONG_TAGS.has(t as SongTag)))] : [],
  };
  if (typeof s.vibe === 'string' && s.vibe.trim()) song.vibe = s.vibe.trim();
  const mood = sanitizeMood(s.mood);
  if (mood) song.mood = mood;
  if (finite(s.year)) song.year = s.year;
  if (finite(s.popularity)) song.popularity = Math.max(0, Math.min(100, s.popularity));
  return song;
}

/**
 * Merges song files (each a SongsFile; malformed files/entries skipped) into one catalogue.
 * Ids are unique across the result: the first file that defines an id wins.
 */
export function mergeSongFiles(files: readonly unknown[]): SongDef[] {
  const seen = new Set<string>();
  const out: SongDef[] = [];
  for (const f of files) {
    const songs = (f as Partial<SongsFile> | null | undefined)?.songs;
    if (!Array.isArray(songs)) continue;
    for (const raw of songs) {
      const s = sanitizeSong(raw);
      if (!s || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
    }
  }
  return out;
}

/**
 * Per-language song files (en, hi, pa, ta, te), each loaded lazily as its own chunk so the
 * catalogue never weighs on first paint. Ids are unique across files (the build guarantees it);
 * if one ever repeats, the first file in sorted order wins.
 */
const SONG_FILES = import.meta.glob<SongsFile>('../data/songs/*.json', { import: 'default' });

let cataloguePromise: Promise<SongDef[]> | null = null;

/** The whole song catalogue (merged + deduped). Cached; never rejects (missing files are skipped). */
export function loadSongCatalogue(): Promise<SongDef[]> {
  cataloguePromise ??= (async () => {
    const keys = Object.keys(SONG_FILES).sort();
    const files = await Promise.all(keys.map((k) => SONG_FILES[k]!().catch(() => null)));
    return mergeSongFiles(files);
  })();
  return cataloguePromise;
}

/* ------------------------------------------------------------------ */
/* Profiles                                                            */
/* ------------------------------------------------------------------ */

/** Target mood on the SongMood scale (0-1 each). */
export interface MoodTarget {
  valence: number;
  energy: number;
  danceability: number;
}

/** Where each tag sits on the mood scale; a profile's target mood is the tag-weighted mean. */
export const TAG_MOOD: Record<SongTag, MoodTarget> = {
  chaotic: { valence: 0.7, energy: 0.85, danceability: 0.75 },
  wholesome: { valence: 0.85, energy: 0.5, danceability: 0.6 },
  dry: { valence: 0.45, energy: 0.3, danceability: 0.45 },
  dramatic: { valence: 0.25, energy: 0.55, danceability: 0.45 },
  flirty: { valence: 0.7, energy: 0.65, danceability: 0.8 },
  unhinged: { valence: 0.45, energy: 0.9, danceability: 0.65 },
  nerdy: { valence: 0.5, energy: 0.4, danceability: 0.45 },
  planner: { valence: 0.65, energy: 0.6, danceability: 0.55 },
  'night-owl': { valence: 0.35, energy: 0.4, danceability: 0.5 },
  party: { valence: 0.75, energy: 0.9, danceability: 0.85 },
  chill: { valence: 0.55, energy: 0.25, danceability: 0.5 },
  romantic: { valence: 0.6, energy: 0.4, danceability: 0.55 },
  sad: { valence: 0.15, energy: 0.3, danceability: 0.35 },
  hype: { valence: 0.7, energy: 0.9, danceability: 0.75 },
  nostalgic: { valence: 0.5, energy: 0.4, danceability: 0.5 },
  savage: { valence: 0.45, energy: 0.8, danceability: 0.7 },
  spammy: { valence: 0.6, energy: 0.85, danceability: 0.7 },
  quiet: { valence: 0.4, energy: 0.2, danceability: 0.4 },
  funny: { valence: 0.8, energy: 0.7, danceability: 0.7 },
  squad: { valence: 0.75, energy: 0.7, danceability: 0.7 },
};

const NEUTRAL_MOOD: MoodTarget = { valence: 0.5, energy: 0.5, danceability: 0.5 };

/** Weighted mean of TAG_MOOD over the given tag weights (neutral when empty). */
export function moodFromTags(tags: TagWeights): MoodTarget {
  let w = 0;
  const out = { valence: 0, energy: 0, danceability: 0 };
  for (const [t, k] of Object.entries(tags) as [SongTag, number][]) {
    const m = TAG_MOOD[t];
    if (!m || !(k > 0)) continue;
    w += k;
    out.valence += m.valence * k;
    out.energy += m.energy * k;
    out.danceability += m.danceability * k;
  }
  if (w <= 0) return { ...NEUTRAL_MOOD };
  return { valence: out.valence / w, energy: out.energy / w, danceability: out.danceability / w };
}

/** The song's mood: its own numbers when present, otherwise estimated from its tags. */
export function songMood(song: SongDef): MoodTarget {
  if (song.mood) return { valence: song.mood.valence, energy: song.mood.energy, danceability: song.mood.danceability };
  const tags: TagWeights = {};
  for (const t of song.tags) tags[t] = 1;
  return moodFromTags(tags);
}

/** Distance at which mood similarity reaches 0. */
const MOOD_SCALE = 0.5;

/** 1 - weighted distance / MOOD_SCALE, clamped to [0, 1]. Valence and energy count double. */
export function moodSimilarity(a: MoodTarget, b: MoodTarget): number {
  const dv = a.valence - b.valence;
  const de = a.energy - b.energy;
  const dd = a.danceability - b.danceability;
  const d = Math.sqrt((2 * dv * dv + 2 * de * de + dd * dd) / 5);
  return clamp01(1 - d / MOOD_SCALE);
}

export interface SongProfile {
  /** Member id, or GROUP_KEY. */
  key: string;
  isGroup: boolean;
  /** Vibe distribution (sums to 1). */
  dist: VibeWeights;
  signals: HabitSignal[];
  tags: TagWeights;
  mood: MoodTarget;
  /** Language mix of the member's texting (soft song-language preference). */
  langs: LanguageShares;
  /** Seed for the variety noise (defaults to `key`); set per chat so picks differ between chats. */
  seed?: string;
}

const clampMood = (x: number) => Math.max(0.05, Math.min(0.95, x));
const MIN_MS = 60_000;

/**
 * Mood read straight from how someone texts (no message text, just rates): laughing and emoji
 * lift valence, late nights and one-word replies lower it slightly (dry is flat, not sad); caps, !!, bursts, swearing and instant
 * replies raise energy; laughing, emoji and memes raise danceability.
 */
export function chatMood(m: AiMemberInput): MoodTarget {
  const h = m.habits;
  const laugh = rescale(h.laughRate, 0.05, 0.45);
  const emoji = rescale(h.emojiRate, 0.15, 1.2);
  const caps = rescale(m.style.capsRatio, 0.08, 0.35);
  const punct = rescale(m.style.punctuationRate, 0.15, 1);
  const burst = rescale(h.burstRate, 0.005, 0.05);
  const night = rescale(h.nightShare, 0.05, 0.3);
  const short = h.avgWords > 0 ? 1 - rescale(h.avgWords, 2, 5) : 0;
  const long = rescale(h.avgWords, 10, 22);
  const swear = rescale(h.swearRate, 0.01, 0.1);
  const media = rescale(h.mediaRate, 0.08, 0.3);
  const fast = h.replyMedianMs === null ? 0 : 1 - rescale(h.replyMedianMs, 0.5 * MIN_MS, 3 * MIN_MS);
  const slow = h.replyMedianMs === null ? 0 : rescale(h.replyMedianMs, 20 * MIN_MS, 180 * MIN_MS);
  return {
    valence: clampMood(0.42 + 0.28 * laugh + 0.15 * emoji - 0.12 * night - 0.04 * short * (1 - emoji) + 0.05 * media - 0.06 * long),
    energy: clampMood(0.35 + 0.18 * caps + 0.12 * punct + 0.18 * burst + 0.12 * laugh + 0.08 * swear + 0.08 * fast - 0.15 * short - 0.1 * slow),
    danceability: clampMood(0.42 + 0.18 * laugh + 0.12 * emoji + 0.1 * media + 0.08 * burst - 0.1 * long - 0.08 * short),
  };
}

/**
 * Pushes each member's chat mood away from the group's average so people in the same chat get
 * clearly different targets ("the calm one", "the loud one"). `spread` 0 = unchanged.
 */
export function spreadMoods(moods: readonly MoodTarget[], spread = 0.6): MoodTarget[] {
  if (moods.length < 2) return moods.map((m) => ({ ...m }));
  const mean = { valence: 0, energy: 0, danceability: 0 };
  for (const m of moods) {
    mean.valence += m.valence / moods.length;
    mean.energy += m.energy / moods.length;
    mean.danceability += m.danceability / moods.length;
  }
  return moods.map((m) => ({
    valence: clampMood(m.valence + spread * (m.valence - mean.valence)),
    energy: clampMood(m.energy + spread * (m.energy - mean.energy)),
    danceability: clampMood(m.danceability + spread * (m.danceability - mean.danceability)),
  }));
}

/** Share of the target mood that comes from texting habits (the rest from the vibe tags). */
export const CHAT_MOOD_SHARE = 0.5;

export function buildSongProfile(
  m: AiMemberInput,
  dist: VibeWeights,
  ctx: HabitContext,
  opts: { isGroup?: boolean; langs?: LanguageShares; chatMood?: MoodTarget; extraSignals?: readonly HabitSignal[] } = {},
): SongProfile {
  const isGroup = opts.isGroup ?? false;
  const signals = [...habitSignals(m, ctx).filter((s) => !(isGroup && s.key === 'lurker')), ...(opts.extraSignals ?? [])].sort(
    (a, b) => b.strength - a.strength,
  );
  const tags = profileTags(dist, signals);
  const tagMood = moodFromTags(tags);
  const cm = opts.chatMood ?? chatMood(m);
  const k = CHAT_MOOD_SHARE;
  return {
    key: isGroup ? GROUP_KEY : m.id,
    isGroup,
    dist,
    signals,
    tags,
    mood: {
      valence: (1 - k) * tagMood.valence + k * cm.valence,
      energy: (1 - k) * tagMood.energy + k * cm.energy,
      danceability: (1 - k) * tagMood.danceability + k * cm.danceability,
    },
    langs: opts.langs ?? languageShares(m.samples),
  };
}

/* ------------------------------------------------------------------ */
/* Scoring                                                             */
/* ------------------------------------------------------------------ */

/**
 * Component weights. Rules score = tag + mood + language + popularity (+ jitter).
 * The model adds `semantic` x (hub-corrected cosine of profile vs. the song's vibe line), only
 * for songs that have one; for the rest that term is 0, the neutral value of a centred cosine.
 */
export const SONG_WEIGHTS = { tag: 0.55, mood: 0.3, language: 0.3, popularity: 0.05, semantic: 0.6, variety: 0.03 };

export function spotifySearchUrl(title: string, artist: string): string {
  return SPOTIFY_SEARCH_BASE + encodeURIComponent(`${title} ${artist}`);
}

/** Raw tag overlap: sum of profile tag weights the song carries, damped by the song's tag count. */
export function tagOverlap(tags: TagWeights, song: SongDef): number {
  const list = song.tags;
  if (list.length === 0) return 0;
  let s = 0;
  // Each distinct tag once (no Set: this runs for every profile x catalogue song).
  for (let i = 0; i < list.length; i++) if (list.indexOf(list[i] as SongTag) === i) s += tags[list[i] as SongTag] ?? 0;
  return s / Math.sqrt(list.length);
}

/** Tag overlaps for every song, scaled so the best song for this profile is 1 (all 0 if none overlap). */
export function normalizedTagScores(p: SongProfile, songs: readonly SongDef[]): number[] {
  const raw = songs.map((s) => tagOverlap(p.tags, s));
  let max = 0;
  for (const r of raw) if (r > max) max = r;
  return raw.map((r) => (max > 0 ? r / max : 0));
}

/**
 * 0-1: how much the profile texts in the song's language, relative to its main language (the main
 * language scores 1, a language used half as often 0.5, one never used 0).
 */
export function languageAffinity(langs: LanguageShares, song: SongDef): number {
  let max = 0;
  for (const v of Object.values(langs)) if (v > max) max = v;
  if (max <= 0) return 0;
  const target = song.language.toLowerCase();
  let best = 0;
  for (const [l, v] of Object.entries(langs)) {
    const rel = l === target ? 1 : (RELATED_LANGUAGES[l]?.[target] ?? 0);
    best = Math.max(best, (v / max) * rel);
  }
  return clamp01(best);
}

/**
 * Songs people listen to outside the language they text in: Hindi and Punjabi chats share a lot of
 * music, and English hits are played everywhere. 1 = same language.
 */
export const RELATED_LANGUAGES: Record<string, Partial<Record<string, number>>> = {
  hi: { pa: 0.7, en: 0.3 },
  pa: { hi: 0.8, en: 0.3 },
  ta: { te: 0.3, en: 0.3 },
  te: { ta: 0.3, hi: 0.2, en: 0.3 },
  en: {},
};

/**
 * Deterministic 0-1 noise per (profile, song): with SONG_WEIGHTS.variety it shuffles near-equal
 * songs, so two people with the same vibe in different chats don't always get the same track.
 */
export function varietyNoise(key: string, songId: string): number {
  return (mixHash(hashString(`v|${key}`), songIdHash(songId)) % 10007) / 10007;
}

const ID_HASHES = new Map<string, number>();
/** hashString(song id), cached: song ids are reused for every profile. */
function songIdHash(id: string): number {
  let h = ID_HASHES.get(id);
  if (h === undefined) {
    h = hashString(id);
    ID_HASHES.set(id, h);
  }
  return h;
}

/** Cheap 32-bit integer mix of two hashes (murmur3 finaliser). */
function mixHash(a: number, b: number): number {
  let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Deterministic tiny jitter (< 1e-4) so exact ties do not always favour the first song in the file. */
export function tieJitter(key: string, songId: string): number {
  return (mixHash(hashString(key), songIdHash(songId)) % 1000) / 1e7;
}

/**
 * Per-song scores for one profile. `semantic[i]` (model only) is the hub-corrected similarity
 * to song i's vibe line, or null/undefined when the song has none.
 */
export function songScores(
  p: SongProfile,
  songs: readonly SongDef[],
  semantic?: readonly (number | null | undefined)[],
): number[] {
  const tag = normalizedTagScores(p, songs);
  const W = SONG_WEIGHTS;
  // per-profile work hoisted out of the per-song loop (this runs profiles x catalogue)
  const langCache = new Map<string, number>();
  const varietySeed = hashString(`v|${p.seed ?? p.key}`);
  const tieSeed = hashString(p.key);
  return songs.map((s, i) => {
    const pop = s.popularity === undefined ? 0.5 : s.popularity / 100;
    const sem = semantic?.[i];
    let lang = langCache.get(s.language);
    if (lang === undefined) {
      lang = languageAffinity(p.langs, s);
      langCache.set(s.language, lang);
    }
    return (
      W.tag * (tag[i] as number) +
      W.mood * moodSimilarity(p.mood, songMood(s)) +
      W.language * lang +
      W.popularity * pop +
      (sem === null || sem === undefined || !Number.isFinite(sem) ? 0 : W.semantic * sem) +
      W.variety * (mixHash(varietySeed, songIdHash(s.id)) % 10007) / 10007 +
      (mixHash(tieSeed, songIdHash(s.id)) % 1000) / 1e7
    );
  });
}

/** Rules-only song scores (no model). */
export function rulesSongScores(p: SongProfile, songs: readonly SongDef[]): number[] {
  return songScores(p, songs);
}

/* ------------------------------------------------------------------ */
/* Reasons + picks                                                     */
/* ------------------------------------------------------------------ */

const TAG_PHRASES: Partial<Record<SongTag, string>> = {
  'night-owl': '2 AM energy',
  party: 'party-mode energy',
  chill: 'zero-stress energy',
  romantic: 'heart-eyes energy',
  sad: 'main-character sadness',
  hype: 'hype-man energy',
  nostalgic: 'pure nostalgia',
  savage: 'a savage streak',
  spammy: 'spam-button energy',
  quiet: 'quiet-mode energy',
  funny: 'comedy-show energy',
  squad: 'squad energy',
};

function strongestSharedTag(p: SongProfile, song: SongDef): SongTag | null {
  let best: SongTag | null = null;
  let bestW = 0;
  for (const t of song.tags) {
    const w = p.tags[t] ?? 0;
    if (w > bestW) {
      bestW = w;
      best = t;
    }
  }
  return best;
}

function moodWord(m: MoodTarget): string {
  if (m.energy >= 0.72) return m.valence >= 0.5 ? 'high-energy' : 'loud and restless';
  if (m.energy <= 0.38) return m.valence >= 0.5 ? 'laid-back' : 'low-key moody';
  return m.valence >= 0.6 ? 'feel-good' : m.valence <= 0.35 ? 'bittersweet' : 'easy-going';
}

/**
 * One generated line explaining the pick, built only from the profile (vibes, habits, tags,
 * mood) at match time. Never uses chat text or the song's own vibe line.
 */
export function songReason(p: SongProfile, song: SongDef, content: AiContent): string {
  const top = rankVibes(p.dist)[0] as VibeId;
  const label = content.vibes.vibes.find((v) => v.id === top)?.label || top;
  const lower = label.toLowerCase();
  const pct = Math.round(p.dist[top] * 100);
  const habit = p.signals.find((s) => s.strength >= 0.35)?.phrase ?? null;
  const tag = strongestSharedTag(p, song);
  const tagPhrase = tag ? (TAG_PHRASES[tag] ?? null) : null;
  const mood = moodWord(songMood(song));
  const pick = (options: string[]) => options[hashString(`${p.key}|${song.id}`) % options.length] as string;

  if (p.isGroup) {
    const opts = [
      `A group chat that runs ${pct}% ${lower} needed an anthem. This is it.`,
      `${label} as a collective${habit ? `, fuelled by ${habit}` : ''}. Press play together.`,
      `A ${mood} anthem for a ${pct}% ${lower} group chat.`,
    ];
    if (habit) opts.push(`Equal parts ${lower} and ${habit}: the official group anthem.`);
    if (tagPhrase) opts.push(`${label} vibes with ${tagPhrase}, just like the chat.`);
    return pick(opts);
  }
  const opts = [
    `Your texts are ${pct}% ${lower}, so this one was inevitable.`,
    `A ${mood} pick for someone who texts ${pct}% ${lower}.`,
  ];
  if (habit) {
    opts.push(`${pct}% ${lower} with a side of ${habit}. This track gets you.`);
    opts.push(`Made for ${habit} and ${lower} energy.`);
  }
  if (tagPhrase) opts.push(`${label} vibes plus ${tagPhrase} add up to this exact song.`);
  return pick(opts);
}

export function makeSongPick(song: SongDef, reason: string): SongPick {
  return {
    songId: song.id,
    title: song.title,
    artist: song.artist,
    language: song.language,
    reason,
    spotifyUrl: spotifySearchUrl(song.title, song.artist),
  };
}

/**
 * Picks one song per profile with greedy unique assignment (strongest matches first; a song is
 * reused only when the group has more profiles than there are songs).
 */
export function assignSongs(
  profiles: readonly SongProfile[],
  scores: readonly (readonly number[])[],
  content: AiContent,
): Map<string, SongPick | null> {
  const out = new Map<string, SongPick | null>();
  const songs = content.songs.songs;
  if (songs.length === 0) {
    for (const p of profiles) out.set(p.key, null);
    return out;
  }
  // The group anthem is shared by everyone, so it picks first; members then share out the rest.
  const gi = profiles.findIndex((p) => p.isGroup);
  let picks: (number | null)[];
  if (gi >= 0 && profiles.length > 1 && songs.length > profiles.length - 1) {
    let best: number | null = null;
    (scores[gi] ?? []).forEach((s, c) => {
      if (Number.isFinite(s) && (best === null || s > (scores[gi]![best] as number))) best = c;
    });
    const memberIdx = profiles.map((_, i) => i).filter((i) => i !== gi);
    const memberScores = memberIdx.map((i) => (scores[i] ?? []).map((s, c) => (c === best ? -Infinity : s)));
    const memberPicks = greedyUniqueAssign(memberScores);
    picks = profiles.map(() => null);
    picks[gi] = best;
    memberIdx.forEach((i, k) => (picks[i] = memberPicks[k] ?? null));
  } else {
    picks = greedyUniqueAssign(scores);
  }
  profiles.forEach((p, i) => {
    const idx = picks[i];
    const song = idx === null || idx === undefined ? undefined : songs[idx];
    out.set(p.key, song ? makeSongPick(song, songReason(p, song, content)) : null);
  });
  return out;
}
