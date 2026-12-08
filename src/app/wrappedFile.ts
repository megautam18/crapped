/**
 * "Wrapped file": a finished Wrapped (stats + AI results, no messages) saved as JSON, so the
 * creator can post it in the group and friends open the story instantly: no chat export, no
 * model download, nothing on any server.
 *
 * Export (privacy):
 *  - member ids are replaced by opaque ids (m0, m1, ...) everywhere they are referenced, because
 *    an unsaved contact's id is their raw phone number (display names are already masked);
 *  - AiInput (sampled message text) is never included, only AiResults;
 *  - first-message text is blanked unless "Show message text" was on, and even then only the
 *    snippet the intro card shows is kept (firstTextSnippet, about 70 characters);
 *  - "which one is you" is not included: every friend picks themselves.
 *
 * Import is a trust boundary (anyone can craft a file): size cap, format + version check and a
 * strict shape validator that rebuilds every object from known fields and rejects the whole file
 * on any mismatch. Links must be Spotify search URLs. Nothing is stored.
 */
import type {
  Activity,
  AiResults,
  Award,
  Count,
  Era,
  EraTrait,
  GroupStats,
  MediaType,
  MemberAi,
  MemberStats,
  Moment,
  MomentKind,
  RoastLevel,
  SongPick,
  Streak,
  StyleVector,
  TextTwin,
  TitleAssignment,
  TitleId,
  VibeId,
  VibeMix,
  WrappedStats,
} from '../types';
import { GROUP_MOMENT_KINDS, MEMBER_MOMENT_KINDS, VIBE_IDS } from '../types';
import { looksLikePhoneNumber, slugify } from '../share/filename';
import { FIRST_TEXT_MAX, FIRST_TEXT_MAX_UNITS, firstTextSnippet, graphemes } from '../ui/snippet';
import type { ChatMeta } from './protocol';

export const WRAPPED_FORMAT = 'chat-wrapped-2026';
export const WRAPPED_VERSION = 1;
/** Real files are tens of KB; anything bigger is not ours. */
export const WRAPPED_MAX_BYTES = 2_000_000;
const SPOTIFY_SEARCH = 'https://open.spotify.com/search/';
const MAX_ERAS = 4;
const MAX_MOMENTS = 12;
const MAX_MOMENT_MEMBERS = 50;
const ERA_WORD_MAX = 40;
const ERA_EMOJI_MAX = 16;

export interface WrappedFile {
  meta: ChatMeta;
  stats: WrappedStats;
  ai: AiResults;
  roastLevel: RoastLevel;
  showText: boolean;
}

export class WrappedFileError extends Error {
  constructor(message = 'This is not a Wrapped file we can open.') {
    super(message);
    this.name = 'WrappedFileError';
  }
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

export function serializeWrapped(w: WrappedFile): string {
  const ids = new Map(w.stats.members.map((m, i) => [m.id, `m${i}`]));
  const id = (raw: string): string => {
    const v = ids.get(raw);
    if (v === undefined) throw new Error('unknown member id');
    return v;
  };
  const count = (c: Count | null): Count | null => (c ? { value: id(c.value), count: c.count } : null);
  const award = (a: Award | null): Award | null => (a ? { ...a, memberId: id(a.memberId) } : null);
  const song = (s: SongPick | null): SongPick | null => (s ? { ...s } : null);
  // Eras and moments are newer and optional. Anything the importer would reject (a reference to
  // someone outside the member list, an over-long word, too many entries) is trimmed here rather
  // than failing the save.
  const eraOut = (e: Era): Era => ({
    ...e,
    traits: e.traits.length ? e.traits.slice(0, 3) : [e.trait],
    topWord: e.topWord !== null && e.topWord.length <= ERA_WORD_MAX ? e.topWord : null,
    topEmoji: e.topEmoji !== null && e.topEmoji.length <= ERA_EMOJI_MAX ? e.topEmoji : null,
    topMemberId: e.topMemberId !== null && ids.has(e.topMemberId) ? id(e.topMemberId) : null,
  });
  const momentOut = (m: Moment): Moment => ({
    ...m,
    memberIds: m.memberIds
      .filter((v) => ids.has(v))
      .slice(0, MAX_MOMENT_MEMBERS)
      .map(id),
  });
  const erasOut = (list: Era[] | undefined) => list?.slice(0, MAX_ERAS).map(eraOut);
  const momentsOut = (list: Moment[] | undefined) => list?.slice(0, MAX_MOMENTS).map(momentOut);

  const members: MemberStats[] = w.stats.members.map((m) => ({
    ...m,
    id: id(m.id),
    mentions: { ...m.mentions, topTarget: count(m.mentions.topTarget) },
    repliesMostTo: count(m.repliesMostTo),
    // exactly the quote the intro card shows, and only when "Show message text" was on
    firstMessage: m.firstMessage
      ? { ...m.firstMessage, text: w.showText && m.firstMessage.kind === 'text' ? firstTextSnippet(m.firstMessage.text) : '' }
      : null,
    eras: erasOut(m.eras),
    moments: momentsOut(m.moments),
  }));
  const g = w.stats.group;
  const awards = Object.fromEntries(Object.entries(g.awards).map(([k, a]) => [k, award(a)])) as GroupStats['awards'];
  const group: GroupStats = {
    ...g,
    leaderboard: g.leaderboard.map((l) => ({ ...l, memberId: id(l.memberId) })),
    awards,
    topDuo: g.topDuo ? { ...g.topDuo, a: id(g.topDuo.a), b: id(g.topDuo.b) } : null,
    eras: erasOut(g.eras),
    moments: momentsOut(g.moments),
  };
  const titles: Record<string, TitleAssignment> = {};
  for (const [k, t] of Object.entries(w.stats.titles)) titles[id(k)] = { ...t, memberId: id(t.memberId) };

  const aiMembers: Record<string, MemberAi> = {};
  for (const [k, a] of Object.entries(w.ai.members)) {
    if (!ids.has(k)) continue;
    aiMembers[id(k)] = {
      vibe: { ...a.vibe },
      twin: a.twin
        ? { ...a.twin, memberId: id(a.twin.memberId), opposite: { ...a.twin.opposite, memberId: id(a.twin.opposite.memberId) } }
        : null,
      song: song(a.song),
    };
  }

  const out = {
    format: WRAPPED_FORMAT,
    version: WRAPPED_VERSION,
    meta: { ...w.meta },
    stats: { ...w.stats, members, group, titles, eligibleMemberIds: w.stats.eligibleMemberIds.map(id) },
    ai: { source: w.ai.source, members: aiMembers, group: { vibe: { ...w.ai.group.vibe }, song: song(w.ai.group.song) } },
    roastLevel: w.roastLevel,
    showText: w.showText,
  };
  return JSON.stringify(out);
}

/**
 * File name like "wrapped-2026-chai-and-chaos.json" (ASCII only, the share-card slug rules).
 * No digits of an unsaved number ever reach it: a DM title "Aarav & +91 90\u{2022}\u{2022}\u{2022}234" where
 * either name looks like a phone number becomes "dm", and any other title containing one drops
 * the name ("wrapped-2026.json").
 */
export function wrappedFileName(title: string, year: number): string {
  const parts = title
    .split('&')
    .map((s) => s.trim())
    .filter(Boolean);
  const slug = parts.some(looksLikePhoneNumber) ? (parts.length === 2 ? 'dm' : '') : slugify(title, 40);
  return `wrapped-${year}${slug ? `-${slug}` : ''}.json`;
}

/* ------------------------------------------------------------------ */
/* Import: strict validation                                           */
/* ------------------------------------------------------------------ */

type V<T> = (x: unknown, path: string) => T;

function fail(path: string): never {
  throw new WrappedFileError(`This Wrapped file is damaged (${path}).`);
}

const num =
  (min = -Infinity, max = Infinity): V<number> =>
  (x, p) =>
    typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : fail(p);
const int =
  (min: number, max: number): V<number> =>
  (x, p) =>
    typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max ? x : fail(p);
const count0 = num(0, 1e9);
const share = num(0, 1);
const ts = num(-1e14, 1e14);
const str =
  (max = 200): V<string> =>
  (x, p) =>
    typeof x === 'string' && x.length <= max ? x : fail(p);
const bool: V<boolean> = (x, p) => (typeof x === 'boolean' ? x : fail(p));
const oneOf =
  <T extends string>(vals: readonly T[]): V<T> =>
  (x, p) =>
    vals.includes(x as T) ? (x as T) : fail(p);
const nullable =
  <T>(v: V<T>): V<T | null> =>
  (x, p) =>
    x === null ? null : v(x, p);
/** A key older files may lack: absent stays absent. */
const optional =
  <T>(v: V<T>): V<T | undefined> =>
  (x, p) =>
    x === undefined ? undefined : v(x, p);
const arr =
  <T>(v: V<T>, max: number, exact?: number, min = 0): V<T[]> =>
  (x, p) => {
    if (!Array.isArray(x) || x.length > max || x.length < min || (exact !== undefined && x.length !== exact)) fail(p);
    return x.map((e, i) => v(e, `${p}[${i}]`));
  };
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
/**
 * Every key of T must be listed and valid (optional keys through `optional`, and an absent
 * optional key stays absent); unknown keys reject the file.
 */
const obj =
  <T>(shape: { [K in keyof Required<T>]: V<T[K]> }): V<T> =>
  (x, p) => {
    if (!isObj(x)) fail(p);
    const keys = Object.keys(shape) as (keyof T & string)[];
    for (const k of Object.keys(x)) if (!(k in shape)) fail(`${p}.${k}`);
    const out = {} as T;
    for (const k of keys) {
      const v = shape[k](x[k], `${p}.${k}`);
      if (v !== undefined) out[k] = v;
    }
    return out;
  };
/** Record with keys from `keyV` (all optional) and values from `v`. */
const rec =
  <K extends string, T>(keyV: V<K>, v: V<T>, max: number): V<Partial<Record<K, T>>> =>
  (x, p) => {
    if (!isObj(x) || Object.keys(x).length > max) fail(p);
    const out: Partial<Record<K, T>> = {};
    for (const [k, val] of Object.entries(x)) out[keyV(k, `${p}.${k}`)] = v(val, `${p}.${k}`);
    return out;
  };

const MEMBER_ID_RE = /^m\d{1,4}$/;
const memberId: V<string> = (x, p) => (typeof x === 'string' && MEMBER_ID_RE.test(x) ? x : fail(p));
const day: V<string> = (x, p) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : fail(p));
const name = str(120);

const MEDIA_TYPES: readonly MediaType[] = ['photo', 'video', 'gif', 'sticker', 'voice', 'audio', 'document', 'contact', 'location', 'poll', 'unknown'];
const TITLE_IDS: readonly TitleId[] = [
  'unemployed', 'night_owl', 'read_at_2019', 'buzzkill', 'hype_man', 'machine_gun', 'gutter_mouth', 'essayist', 'meme_dealer', 'coward',
  'laugh_track', 'emoji_addict', 'the_tagger', 'speed_demon', 'link_lord', 'the_editor', 'dry_texter', 'weekend_warrior', 'early_bird', 'ghost', 'npc',
];

const countOf = (valueV: V<string>): V<Count> => obj<Count>({ value: valueV, count: count0 });
/** The intro card's first-message snippet (see ui/snippet.ts): at most FIRST_TEXT_MAX graphemes. */
const snippetText: V<string> = (x, p) =>
  typeof x === 'string' && x.length <= FIRST_TEXT_MAX_UNITS && graphemes(x).length <= FIRST_TEXT_MAX ? x : fail(p);

const ERA_TRAITS: readonly EraTrait[] = [...VIBE_IDS, 'night', 'quiet', 'busy', 'memes', 'gaali', 'laughs'];
const MOMENT_KINDS: readonly MomentKind[] = [...new Set([...GROUP_MOMENT_KINDS, ...MEMBER_MOMENT_KINDS])];
const eraTrait = oneOf(ERA_TRAITS);
const era = obj<Era>({
  start: day,
  end: day,
  messages: int(0, 1e9),
  perDay: count0,
  share,
  trait: eraTrait,
  traits: arr(eraTrait, 3, undefined, 1),
  topWord: nullable(str(ERA_WORD_MAX)),
  topEmoji: nullable(str(ERA_EMOJI_MAX)),
  peakHour: int(0, 23),
  topMemberId: nullable(memberId),
});
const momentShape = obj<Moment>({
  kind: oneOf(MOMENT_KINDS),
  start: ts,
  end: ts,
  value: num(0),
  extra: num(0),
  memberIds: arr(memberId, MAX_MOMENT_MEMBERS),
});
const moment: V<Moment> = (x, p) => {
  const m = momentShape(x, p);
  if (m.end < m.start) fail(`${p}.end`);
  return m;
};
const eras = optional(arr(era, MAX_ERAS));
const moments = optional(arr(moment, MAX_MOMENTS));
const words = arr(countOf(str(80)), 20);
const byType = rec(oneOf(MEDIA_TYPES), count0, MEDIA_TYPES.length);

const activity = obj<Activity>({
  hours: arr(count0, 24, 24),
  weekdays: arr(count0, 7, 7),
  months: arr(count0, 12, 12),
  busiestHour: num(0, 23),
  busiestWeekday: num(0, 6),
  busiestMonth: num(0, 11),
  busiestDay: nullable(obj({ date: day, count: count0 })),
  activeDays: num(0, 400),
});
const streak = obj<Streak>({ days: num(0, 400), start: nullable(day), end: nullable(day) });
const style = obj<StyleVector>({
  avgChars: count0,
  avgWords: count0,
  emojiRate: count0,
  capsRatio: share,
  punctuationRate: count0,
  questionRate: share,
  laughRate: count0,
});

const member = obj<MemberStats>({
  id: memberId,
  name,
  messages: count0,
  textMessages: count0,
  words: count0,
  avgWords: count0,
  share,
  rank: num(1, 1e5),
  activity,
  streak,
  night: obj({ count: count0, share }),
  starters: count0,
  killers: count0,
  reply: obj({ medianMs: nullable(num(0, 1e9)), samples: count0 }),
  bursts: obj({ count: count0, longest: count0 }),
  topWords: words,
  topEmojis: words,
  emojis: count0,
  swears: obj({ count: count0, top: words }),
  laughs: count0,
  media: obj({ total: count0, byType }),
  links: count0,
  deleted: count0,
  edited: count0,
  mentions: obj({ made: count0, received: count0, topTarget: nullable(countOf(memberId)) }),
  repliesMostTo: nullable(countOf(memberId)),
  firstMessage: nullable(obj({ ts, text: snippetText, kind: oneOf(['text', 'media', 'deleted'] as const) })),
  style,
  eras,
  moments,
});

const award = nullable(obj<Award>({ memberId, name, value: num(0, 1e12) }));
const group = obj<GroupStats>({
  totals: obj({
    messages: count0,
    textMessages: count0,
    words: count0,
    members: count0,
    emojis: count0,
    swears: count0,
    laughs: count0,
    media: count0,
    mediaByType: byType,
    links: count0,
    deleted: count0,
    edited: count0,
    systemEvents: count0,
  }),
  avgWords: count0,
  leaderboard: arr(obj({ memberId, name, messages: count0, share }), 2000),
  activity,
  streak,
  topWords: words,
  topEmojis: words,
  awards: obj({
    nightOwl: award,
    starter: award,
    killer: award,
    fastestReply: award,
    slowestReply: award,
    spammer: award,
    swearer: award,
    laugher: award,
    mediaDealer: award,
    tagger: award,
  }),
  topDuo: nullable(obj({ a: memberId, b: memberId, aName: name, bName: name, score: num(0, 1e12) })),
  eras,
  moments,
});

const roastVars = rec(oneOf(['name', 'n', 'pct', 't', 'rank', 'total', 'group'] as const), str(160), 7);
const title = obj<TitleAssignment>({ memberId, titleId: oneOf(TITLE_IDS), z: num(-1e6, 1e6), vars: roastVars });

const stats = obj<WrappedStats>({
  year: num(1970, 2200),
  rangeStart: ts,
  rangeEnd: ts,
  members: arr(member, 2000),
  group,
  titles: (x, p) => rec(memberId, title, 2000)(x, p) as Record<string, TitleAssignment>,
  eligibleMemberIds: arr(memberId, 2000),
});

const vibeMix: V<VibeMix> = (x, p) => {
  const r = rec(oneOf<VibeId>(VIBE_IDS), num(0, 100), VIBE_IDS.length)(x, p);
  for (const v of VIBE_IDS) if (r[v] === undefined) fail(`${p}.${v}`);
  return r as VibeMix;
};
const spotifyUrl: V<string> = (x, p) => {
  const s = str(500)(x, p);
  if (!s.startsWith(SPOTIFY_SEARCH)) fail(p);
  try {
    if (new URL(s).origin !== 'https://open.spotify.com') fail(p);
  } catch {
    fail(p);
  }
  return s;
};
const songPick = nullable(
  obj<SongPick>({ songId: str(120), title: str(200), artist: str(200), language: str(12), reason: str(300), spotifyUrl }),
);
const twin = nullable(
  obj<TextTwin>({
    memberId,
    name,
    matchPct: num(0, 100),
    traits: arr(str(120), 3, 3),
    opposite: obj({ memberId, name, matchPct: num(0, 100) }),
  }),
);
const ai = obj<AiResults>({
  source: oneOf(['model', 'rules'] as const),
  members: (x, p) => rec(memberId, obj<MemberAi>({ vibe: vibeMix, twin, song: songPick }), 2000)(x, p) as Record<string, MemberAi>,
  group: obj({ vibe: vibeMix, song: songPick }),
});

const meta = obj<ChatMeta>({
  title: nullable(str(200)),
  platform: oneOf(['android', 'ios', 'unknown'] as const),
  year: num(1970, 2200),
  requestedYear: num(1970, 2200),
  isFallbackYear: bool,
  rangeStart: ts,
  rangeEnd: ts,
  truncatedStart: nullable(ts),
  dateOrder: oneOf(['DMY', 'MDY'] as const),
});

const file = obj<WrappedFile & { format: string; version: number }>({
  format: (x, p) => (x === WRAPPED_FORMAT ? WRAPPED_FORMAT : fail(p)),
  version: (x, p) => (x === WRAPPED_VERSION ? WRAPPED_VERSION : fail(p)),
  meta,
  stats,
  ai,
  roastLevel: oneOf(['savage', 'mild'] as const),
  showText: bool,
});

/** Parses and validates a Wrapped file. Throws WrappedFileError (user-safe message) on anything off. */
export function parseWrapped(text: string): WrappedFile {
  if (text.length > WRAPPED_MAX_BYTES) throw new WrappedFileError();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new WrappedFileError();
  }
  if (!isObj(raw) || raw.format !== WRAPPED_FORMAT) throw new WrappedFileError();
  if (raw.version !== WRAPPED_VERSION) throw new WrappedFileError('This Wrapped file was made by a different version of the site.');
  const f = file(raw, 'file');

  // Cross-references must point at members in the file.
  const known = new Set(f.stats.members.map((m) => m.id));
  if (known.size !== f.stats.members.length) fail('members');
  const ref = (v: string, p: string) => (known.has(v) ? v : fail(p));
  const refEras = (list: Era[] | undefined, p: string) => list?.forEach((e) => e.topMemberId !== null && ref(e.topMemberId, p));
  const refMoments = (list: Moment[] | undefined, p: string) => list?.forEach((m) => m.memberIds.forEach((v) => ref(v, p)));
  f.stats.members.forEach((m, i) => {
    if (m.repliesMostTo) ref(m.repliesMostTo.value, `members[${i}].repliesMostTo`);
    if (m.mentions.topTarget) ref(m.mentions.topTarget.value, `members[${i}].mentions`);
    refEras(m.eras, `members[${i}].eras`);
    refMoments(m.moments, `members[${i}].moments`);
  });
  refEras(f.stats.group.eras, 'group.eras');
  refMoments(f.stats.group.moments, 'group.moments');
  f.stats.group.leaderboard.forEach((l) => ref(l.memberId, 'leaderboard'));
  for (const a of Object.values(f.stats.group.awards)) if (a) ref(a.memberId, 'awards');
  if (f.stats.group.topDuo) (ref(f.stats.group.topDuo.a, 'topDuo'), ref(f.stats.group.topDuo.b, 'topDuo'));
  for (const [k, t] of Object.entries(f.stats.titles)) if (ref(k, 'titles') !== t.memberId) fail('titles');
  f.stats.eligibleMemberIds.forEach((v) => ref(v, 'eligibleMemberIds'));
  for (const [k, a] of Object.entries(f.ai.members)) {
    ref(k, 'ai.members');
    if (a.twin) (ref(a.twin.memberId, 'ai.twin'), ref(a.twin.opposite.memberId, 'ai.twin'));
  }
  return f;
}
