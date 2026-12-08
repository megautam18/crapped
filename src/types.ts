/**
 * Shared contracts for WhatsApp Chat Wrapped 2026.
 *
 * Every module (parser, stats, ui, ai, share) builds against these types.
 * Treat this file as FROZEN: if a module needs something else, add it to that
 * module's own types and report the proposed contract change instead of editing here.
 *
 * TIME CONVENTION (important):
 *   WhatsApp exports are local wall-clock times with no timezone. Every timestamp in
 *   this app is "floating" wall-clock time encoded as Date.UTC(y, m, d, h, min, s).
 *   Always read them with getUTCHours()/getUTCDay()/getUTCFullYear()/etc., never the
 *   local getters. This keeps results identical on every device and in tests, and
 *   avoids DST gaps.
 */

/* ------------------------------------------------------------------ */
/* Parser                                                              */
/* ------------------------------------------------------------------ */

export type DateOrder = 'DMY' | 'MDY';
export type Platform = 'android' | 'ios' | 'unknown';

export type MessageKind = 'text' | 'media' | 'deleted';

/** Only set when the export actually names the type; otherwise 'unknown'. */
export type MediaType =
  | 'photo'
  | 'video'
  | 'gif'
  | 'sticker'
  | 'voice'
  | 'audio'
  | 'document'
  | 'contact'
  | 'location'
  | 'poll'
  | 'unknown';

export interface Message {
  /** Floating wall-clock ms (see TIME CONVENTION). */
  ts: number;
  /** Sender id. Before merging this is the raw export name; after applySenderMap it is the merged id. */
  sender: string;
  /**
   * Cleaned message text (invisible chars stripped, multi-line joined with \n,
   * "<This message was edited>" marker removed). '' for media and deleted messages.
   */
  text: string;
  kind: MessageKind;
  /** Present only when kind === 'media'. */
  media?: MediaType;
  /** True when the export carried an edited marker. */
  edited?: boolean;
  /** Number of URLs in text (0/undefined when none). */
  links?: number;
}

export type SystemEventType =
  | 'encryption'
  | 'created'
  | 'join'
  | 'leave'
  | 'removed'
  | 'subject'
  | 'icon'
  | 'description'
  | 'settings'
  | 'number-change'
  | 'other';

export interface SystemEvent {
  ts: number;
  type: SystemEventType;
  /** Raw system text (no message content; safe to show). */
  text: string;
}

export interface SenderInfo {
  /** Stable id used in Message.sender. */
  id: string;
  /** Name to show. Unsaved phone numbers are masked, e.g. "+91 98•••••210". */
  displayName: string;
  /** True when the raw export name is a phone number (unsaved contact). */
  isPhoneNumber: boolean;
  /** Messages by this sender in the containing collection. */
  messageCount: number;
}

/** Full-file parse result, all years, before merging/filtering. */
export interface RawChat {
  messages: Message[]; // chronological
  systemEvents: SystemEvent[];
  senders: SenderInfo[]; // sorted by messageCount desc
  platform: Platform;
  dateOrder: DateOrder;
  /** True when the whole file could not settle DD/MM vs MM/DD. UI must ask, then re-parse with opts.dateOrder. */
  ambiguousDateOrder: boolean;
  /** Distinct years present, ascending. */
  years: number[];
  /** Chat/group name if it can be inferred (e.g. from the file name "WhatsApp Chat with X.txt"). */
  title?: string;
  diagnostics: { lines: number; unparsedLines: number };
}

export interface ParseOptions {
  /** Force a date order (after the user answered the DD/MM prompt). */
  dateOrder?: DateOrder;
  /** Used for the title inference only. */
  fileName?: string;
}

/**
 * Merge/rename map, applied before stats.
 * Key: original sender id. Value: target display name. Senders mapped to the
 * same display name are merged into one sender whose id is that name.
 */
export type SenderMap = Record<string, string>;

/** Year-filtered chat: the input to the stats engine. */
export interface ParsedChat {
  messages: Message[]; // only messages within [rangeStart, rangeEnd]
  systemEvents: SystemEvent[]; // same range
  senders: SenderInfo[]; // counts within range, sorted desc
  year: number;
  /** ts of 1 Jan 00:00 of `year`. */
  rangeStart: number;
  /** ts of the latest message of `year`. */
  rangeEnd: number;
  dateOrder: DateOrder;
  ambiguousDateOrder: boolean;
  platform: Platform;
  title?: string;
  /** True when the requested (current) year had no messages and the latest year in the file was used instead. */
  isFallbackYear: boolean;
  /**
   * Set when the export looks capped by WhatsApp (file starts after 1 Jan and holds
   * ~40,000 or ~10,000 messages). UI shows "Your Wrapped starts from <date>".
   */
  truncatedStart?: number;
}

export type YearSelection =
  | { ok: true; chat: ParsedChat }
  | {
      ok: false;
      reason: 'no-messages-in-year';
      requestedYear: number;
      /** Latest year that has messages, or null if the file has none. */
      latestYear: number | null;
    };

/* ------------------------------------------------------------------ */
/* Stats                                                               */
/* ------------------------------------------------------------------ */

export interface Count<T = string> {
  value: T;
  count: number;
}

export interface Activity {
  /** 24 buckets, index = hour (0-23). */
  hours: number[];
  /** 7 buckets, index = getUTCDay() (0 = Sunday). */
  weekdays: number[];
  /** 12 buckets, index = getUTCMonth() (0 = January). */
  months: number[];
  busiestHour: number;
  busiestWeekday: number;
  busiestMonth: number;
  /** Busiest single day, date as 'YYYY-MM-DD'. null when there are no messages. */
  busiestDay: { date: string; count: number } | null;
  /** Number of distinct days with at least one message. */
  activeDays: number;
}

export interface Streak {
  days: number;
  start: string | null; // 'YYYY-MM-DD'
  end: string | null;
}

/** Per-member style features (also used by the AI Text Twin). Rates are per text message. */
export interface StyleVector {
  avgChars: number;
  avgWords: number;
  emojiRate: number; // emojis per text message
  capsRatio: number; // uppercase letters / letters, 0-1
  punctuationRate: number; // ! and ? per text message
  questionRate: number; // share of text messages containing '?', 0-1
  laughRate: number; // laughter matches per text message
}

export interface MemberStats {
  id: string;
  name: string;
  /** All messages (text + media + deleted). */
  messages: number;
  textMessages: number;
  /** Words in text messages only (no media/deleted/link tokens). */
  words: number;
  /** Words per text message. */
  avgWords: number;
  /** Share of the group's messages, 0-1. */
  share: number;
  /** 1-based position by message count. */
  rank: number;
  activity: Activity;
  streak: Streak;
  /** Messages sent 00:00-04:59, and their share of this member's messages (0-1). */
  night: { count: number; share: number };
  /** First message after 6+ hours of group silence (the first message of the range counts). */
  starters: number;
  /** Last message before 6+ hours of group silence (the last message of the range does not count). */
  killers: number;
  /** Median ms between another person's message and this member's next message; gaps > 6h ignored. null if no samples. */
  reply: { medianMs: number | null; samples: number };
  /** Runs of 5+ consecutive messages by this member. */
  bursts: { count: number; longest: number };
  topWords: Count[]; // up to 5
  topEmojis: Count[]; // up to 5
  emojis: number;
  swears: { count: number; top: Count[] };
  laughs: number;
  media: { total: number; byType: Partial<Record<MediaType, number>> };
  links: number;
  deleted: number;
  edited: number;
  /** @mentions this member made / received, and who they tag most. */
  mentions: { made: number; received: number; topTarget: Count | null };
  /** Who this member most often replies right after (sender id + count). */
  repliesMostTo: Count | null;
  /** First message of the year by this member (text may be '' for media). */
  firstMessage: { ts: number; text: string; kind: MessageKind } | null;
  style: StyleVector;
  /** This member's year in eras; empty when there isn't enough history (see Era). Optional: older saved files lack it. */
  eras?: Era[];
  /** This member's dated moments (MEMBER_MOMENT_KINDS). Optional: older saved files lack it. */
  moments?: Moment[];
}

/* ------------------------------------------------------------------ */
/* Eras and moments ("your year in eras", "moments, not metrics")      */
/* ------------------------------------------------------------------ */

/**
 * What defines an era. VibeIds come from keyword/emoji matches against src/data/vibes.json
 * (rules only, no AI); the rest from activity:
 *   night = high 00:00-05:00 share, quiet = low volume, busy = volume spike,
 *   memes = high media share, gaali = high swear rate, laughs = high laughter rate.
 */
export type EraTrait = VibeId | 'night' | 'quiet' | 'busy' | 'memes' | 'gaali' | 'laughs';

/**
 * A contiguous phase of the year with its own character (like Wrapped's music evolution).
 * The year is split into 2-4 eras at the points where the chat's behaviour shifts most.
 */
export interface Era {
  start: string; // 'YYYY-MM-DD'
  end: string; // 'YYYY-MM-DD'
  messages: number;
  /** Messages per day within the era. */
  perDay: number;
  /** Share of the year's messages (group) or of the member's messages (member), 0-1. */
  share: number;
  /** Dominant trait, what the era is named after. */
  trait: EraTrait;
  /** Top 2-3 traits, strongest first (traits[0] === trait). */
  traits: EraTrait[];
  /** Most distinctive word of this era compared with the rest of the year (no stopwords or swears), or null. */
  topWord: string | null;
  topEmoji: string | null;
  peakHour: number;
  /** Group eras: who sent the most in this era. Member eras: null. */
  topMemberId: string | null;
}

/**
 * Dated events that replace plain metric cards. No message text, only times, counts and who.
 * `value` meaning per kind:
 *   group:  peak-hour (messages in the busiest 60-minute window), peak-day (messages that day),
 *           longest-silence (hours of group silence), full-house (distinct senders in one day),
 *           night-summit (messages in the biggest 00:00-05:00 session), opener (0: who opened the year)
 *   member: my-peak-day (messages that day), latest-night (minutes after midnight of the latest
 *           00:00-05:00 message), longest-absence (days without a message while the group kept going),
 *           longest-monologue (messages in the longest burst), streak (days)
 */
export type MomentKind =
  | 'peak-hour'
  | 'peak-day'
  | 'longest-silence'
  | 'full-house'
  | 'night-summit'
  | 'opener'
  | 'my-peak-day'
  | 'latest-night'
  | 'longest-absence'
  | 'longest-monologue'
  | 'streak';

export const GROUP_MOMENT_KINDS: MomentKind[] = ['peak-hour', 'peak-day', 'longest-silence', 'full-house', 'night-summit', 'opener'];
export const MEMBER_MOMENT_KINDS: MomentKind[] = ['my-peak-day', 'latest-night', 'longest-absence', 'longest-monologue', 'streak'];

export interface Moment {
  kind: MomentKind;
  /** Floating ts (see TIME CONVENTION). */
  start: number;
  /** End of the span for silence/absence/monologue/streak/session moments; otherwise === start. */
  end: number;
  value: number;
  /** Secondary number where useful: group messages missed during an absence, senders in a session/window. 0 otherwise. */
  extra: number;
  /** Members involved: the top sender(s) of the window, the participants, or the member themself. */
  memberIds: string[];
}

/**
 * Shape of src/data/eras.json: era names. Placeholders: {word} (Era.topWord, only in withWord),
 * {month} (start month name), {name} (member display name, member eras only).
 */
export interface ErasFile {
  version: 1;
  traits: Record<EraTrait, Record<RoastLevel, string[]>>;
  /** Used when the era has a topWord, e.g. "The {word} Era". */
  withWord: Record<RoastLevel, string[]>;
}

/**
 * Shape of src/data/moments.json: headline + subline per moment kind. Placeholders:
 * {date} ("14 Feb"), {time} ("2:47am"), {n} (Moment.value formatted), {extra}, {days}, {hours},
 * {name} (member), {names} (people involved, "Asha and Rohan"), {group} (chat title or "the group"/"the chat").
 */
export interface MomentsFile {
  version: 1;
  moments: Record<MomentKind, Record<RoastLevel, { headline: string; sub: string }[]>>;
}

export interface Award {
  memberId: string;
  name: string;
  /** Raw metric value (count, share 0-1, or ms depending on the award). */
  value: number;
}

export interface GroupStats {
  totals: {
    messages: number;
    textMessages: number;
    words: number;
    members: number; // senders with >= 1 message in range
    emojis: number;
    swears: number;
    laughs: number;
    media: number;
    mediaByType: Partial<Record<MediaType, number>>;
    links: number;
    deleted: number;
    edited: number;
    systemEvents: number;
  };
  avgWords: number;
  leaderboard: { memberId: string; name: string; messages: number; share: number }[];
  activity: Activity;
  streak: Streak;
  topWords: Count[];
  topEmojis: Count[];
  awards: {
    nightOwl: Award | null; // highest night share (min 50 messages)
    starter: Award | null;
    killer: Award | null;
    fastestReply: Award | null; // lowest median reply ms (min 10 samples)
    slowestReply: Award | null; // highest median reply ms (min 10 samples)
    spammer: Award | null; // most bursts
    swearer: Award | null;
    laugher: Award | null;
    mediaDealer: Award | null;
    tagger: Award | null; // most mentions made
  };
  /** Pair with the most back-and-forth (replies after each other + mentions). */
  topDuo: { a: string; b: string; aName: string; bName: string; score: number } | null;
  /** The group's year in 2-4 eras (empty when the range is too short). Optional: older saved files lack it. */
  eras?: Era[];
  /** Group moments (GROUP_MOMENT_KINDS); a kind is omitted when it doesn't apply. Optional: older saved files lack it. */
  moments?: Moment[];
}

/* ------------------------------------------------------------------ */
/* Titles & roasts                                                     */
/* ------------------------------------------------------------------ */

export type RoastLevel = 'savage' | 'mild';

/**
 * Title ids. Metric each one is scored on (z-score vs the group, higher = more
 * deserving) is defined by `TITLE_METRICS`. 'ghost' and 'npc' are not scored:
 * ghost = under 50 messages; npc = catch-all when no unique scored title is left.
 */
export type TitleId =
  | 'unemployed'
  | 'night_owl'
  | 'read_at_2019'
  | 'buzzkill'
  | 'hype_man'
  | 'machine_gun'
  | 'gutter_mouth'
  | 'essayist'
  | 'meme_dealer'
  | 'coward'
  // fallbacks for large groups
  | 'laugh_track'
  | 'emoji_addict'
  | 'the_tagger'
  | 'speed_demon'
  | 'link_lord'
  | 'the_editor'
  | 'dry_texter'
  | 'weekend_warrior'
  | 'early_bird'
  // unscored
  | 'ghost'
  | 'npc';

export const TITLE_METRICS: Record<Exclude<TitleId, 'ghost' | 'npc'>, string> = {
  unemployed: 'message count',
  night_owl: 'night share (00:00-05:00)',
  read_at_2019: 'median reply time (slowest)',
  buzzkill: 'conversation kills per message',
  hype_man: 'conversation starts per message',
  machine_gun: 'spam bursts per message',
  gutter_mouth: 'swears per text message',
  essayist: 'average words per message',
  meme_dealer: 'media per message',
  coward: 'deleted per message',
  laugh_track: 'laughs per text message',
  emoji_addict: 'emojis per text message',
  the_tagger: 'mentions made per message',
  speed_demon: 'median reply time (fastest)',
  link_lord: 'links per message',
  the_editor: 'edits per message',
  dry_texter: 'average words per message (lowest)',
  weekend_warrior: 'weekend share (Sat+Sun)',
  early_bird: 'morning share (05:00-09:00)',
};

/**
 * Placeholders available to every roast template. Stats fills all that apply:
 *   {name} display name, {n} the title's headline count, {pct} integer percent,
 *   {t} human duration like "3h 12m" or "47s", {rank} message rank, {total} member's message count,
 *   {group} group/chat title or "the group".
 * Templates should only use placeholders their title can fill (see titles.json "vars").
 */
export type RoastVars = Partial<Record<'name' | 'n' | 'pct' | 't' | 'rank' | 'total' | 'group', string>>;

export interface TitleAssignment {
  memberId: string;
  titleId: TitleId;
  /** z-score that won the title (0 for ghost/npc). */
  z: number;
  vars: RoastVars;
}

/** Shape of src/data/titles.json */
export interface TitlesFile {
  version: 1;
  titles: TitleDef[];
}
export interface TitleDef {
  id: TitleId;
  name: string; // e.g. "The Unemployed"
  emoji: string;
  /** Short plain description of what triggered it, e.g. "Most messages in the group". */
  trigger: string;
  /** Placeholders this title's templates may use. */
  vars: (keyof RoastVars)[];
  roasts: Record<RoastLevel, string[]>; // >= 3 each
}

/* ------------------------------------------------------------------ */
/* Content data                                                        */
/* ------------------------------------------------------------------ */

export type VibeId = 'chaotic' | 'wholesome' | 'dry' | 'dramatic' | 'flirty' | 'unhinged' | 'nerdy' | 'planner';
export const VIBE_IDS: VibeId[] = ['chaotic', 'wholesome', 'dry', 'dramatic', 'flirty', 'unhinged', 'nerdy', 'planner'];

/** Shape of src/data/vibes.json */
export interface VibesFile {
  version: 1;
  vibes: VibeDef[];
}
export interface VibeDef {
  id: VibeId;
  label: string;
  emoji: string;
  description: string; // one line, for the vibe card
  /** Savage-mode wording for the vibe card (crude); label/description are used in Mild and when this is missing. */
  savage?: { label: string; description: string };
  examples: string[]; // 10-20 example chat messages (English, Hindi, Hinglish) used as embedding anchors
  keywords: string[]; // lowercase words/phrases for the rule-based fallback
  emojis: string[]; // emojis that signal this vibe in the fallback
}

export type SongTag =
  | VibeId
  | 'night-owl'
  | 'party'
  | 'chill'
  | 'romantic'
  | 'sad'
  | 'hype'
  | 'nostalgic'
  | 'savage'
  | 'spammy'
  | 'quiet'
  | 'funny'
  | 'squad';

/**
 * ISO 639-1 code: 'en', 'hi', and regional languages added by the phase-7 catalogue
 * (e.g. 'pa', 'ta', 'te', 'bn', 'mr', 'ml', 'kn', 'gu').
 */
export type SongLanguage = string;

/** Audio-feature style mood numbers (Spotify Tracks dataset scale, or estimated from Last.fm crowd tags). */
export interface SongMood {
  valence: number; // 0-1, sad -> happy
  energy: number; // 0-1
  danceability: number; // 0-1
  tempo?: number; // BPM
}

/**
 * Shape of every song file: the starter src/data/songs.json now, and the phase-7
 * per-language catalogue files under src/data/songs/ later. All song access goes
 * through the single loader + scorer in src/ai/, so the catalogue can be swapped
 * without touching the UI.
 */
export interface SongsFile {
  version: 1;
  songs: SongDef[];
}
export interface SongDef {
  id: string; // slug, unique across the whole catalogue
  title: string;
  artist: string;
  language: SongLanguage;
  /** One original line written for this project (no lyrics). Starter list only; catalogue songs have none. */
  vibe?: string;
  tags: SongTag[];
  /** Present for catalogue songs; score on it when available. */
  mood?: SongMood;
  year?: number;
  popularity?: number; // 0-100
}

/* ------------------------------------------------------------------ */
/* AI                                                                  */
/* ------------------------------------------------------------------ */

/** Percentages per vibe, integers summing to 100. */
export type VibeMix = Record<VibeId, number>;

/** What the AI worker receives: built off the main thread from ParsedChat + WrappedStats. No raw chat beyond the samples. */
export interface AiMemberInput {
  id: string;
  name: string;
  messages: number;
  /** Up to 500 text messages spread evenly across the year (no media/deleted/link-only). */
  samples: string[];
  style: StyleVector;
  hours: number[]; // 24 buckets
  habits: {
    nightShare: number;
    swearRate: number;
    laughRate: number;
    emojiRate: number;
    avgWords: number;
    mediaRate: number;
    burstRate: number;
    replyMedianMs: number | null;
  };
  topEmojis: string[];
}

export interface AiInput {
  year: number;
  members: AiMemberInput[];
}

export interface SongPick {
  songId: string;
  title: string;
  artist: string;
  language: SongLanguage;
  /** One-line reason for this pick, generated at match time from the profile (no chat text quoted). */
  reason: string;
  /** https://open.spotify.com/search/<encoded "title artist"> - a link only, never fetched. */
  spotifyUrl: string;
}

export interface TextTwin {
  memberId: string;
  name: string;
  matchPct: number; // 0-100
  traits: string[]; // exactly 3 shared traits, short phrases
  opposite: { memberId: string; name: string; matchPct: number };
}

export interface MemberAi {
  vibe: VibeMix;
  /** null when fewer than 3 eligible (>= 50 messages) members, or this member is not eligible. */
  twin: TextTwin | null;
  song: SongPick | null;
}

export interface AiResults {
  /** 'model' when embeddings were used, 'rules' for the keyword/tag fallback. */
  source: 'model' | 'rules';
  members: Record<string, MemberAi>;
  group: { vibe: VibeMix; song: SongPick | null };
}

export type AiStatus =
  | { state: 'idle' }
  | { state: 'downloading'; progress: number /* 0-1 */; loadedBytes?: number; totalBytes?: number }
  | { state: 'running'; progress: number }
  | { state: 'done'; results: AiResults }
  | { state: 'skipped'; results: AiResults } // user skipped: rules results
  | { state: 'failed'; results: AiResults; error: string }; // model failed: rules results

/* ------------------------------------------------------------------ */
/* Top level                                                           */
/* ------------------------------------------------------------------ */

export interface WrappedStats {
  year: number;
  rangeStart: number;
  rangeEnd: number;
  /** Sorted by rank (most messages first). */
  members: MemberStats[];
  group: GroupStats;
  /** One per member, keyed by member id. */
  titles: Record<string, TitleAssignment>;
  /** Members with >= 50 messages (eligible for scored titles and the Text Twin). */
  eligibleMemberIds: string[];
}
