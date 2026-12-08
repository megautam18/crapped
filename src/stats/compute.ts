import type {
  Award,
  Count,
  GroupStats,
  MediaType,
  MemberStats,
  Message,
  ParsedChat,
  VibesFile,
  WrappedStats,
} from '../types';
import { DayTracker } from './activity';
import { MEMBER_ERA_MIN_ACTIVE_WEEKS, MEMBER_ERA_MIN_MESSAGES, computeEras, createEraContext } from './eras';
import { KIND_DELETED, KIND_MEDIA, clampU16, createMessageLog, indicesBySender, packOcc } from './log';
import { groupMoments, longestRuns, memberMoments } from './moments';
import { bundledVibeLexicon, compileVibeLexicon } from './vibeLexicon';
import {
  SPAM_REPEAT_MAX,
  BURST_MIN,
  DAY_MS,
  ELIGIBLE_MIN_MESSAGES,
  HOUR_MS,
  MAX_REPLY_GAP_MS,
  NIGHT_END_HOUR,
  REPLY_AWARD_MIN_SAMPLES,
  SILENCE_MS,
  TOP_N,
} from './constants';
import { createMentionResolver, phoneDigitsOf } from './mentions';
import { STOPWORDS } from './stopwords';
import { SWEARS } from './swears';
import {
  LAUGH_EMOJIS,
  buildSwearMatcher,
  createEmojiExtractor,
  forEachToken,
  isLaughToken,
  stripMentions,
  stripUrls,
  styleCounts,
} from './text';
import { assignTitles } from './titles';
import { compareNames, inc, median, safeDiv, topK, topKBy } from './util';

export interface ComputeOptions {
  /** Overrides the swear list from swears.ts. */
  swears?: readonly string[];
  /** Overrides the stopword set from stopwords.ts. */
  stopwords?: ReadonlySet<string>;
  /** Overrides src/data/vibes.json for era vibe features/traits (tests). */
  vibes?: VibesFile;
}

/** Per-member mutable accumulator for the single pass. */
interface MemberAcc {
  index: number;
  id: string;
  name: string;
  phoneDigits: string | null;
  messages: number;
  textMessages: number;
  words: number;
  night: number;
  starters: number;
  killers: number;
  replyGaps: number[];
  burstCount: number;
  burstLongest: number;
  /** Token id (MessageLog.tokens) -> count. */
  tokens: Map<number, number>;
  emojis: Map<string, number>;
  emojiCount: number;
  laughEmojis: number;
  media: number;
  mediaByType: Partial<Record<MediaType, number>>;
  links: number;
  deleted: number;
  edited: number;
  chars: number;
  upper: number;
  letters: number;
  punct: number;
  questionMsgs: number;
  mentionKeys: Map<string, number>;
  /** prev sender index -> times this member spoke right after them (gap <= 6h). */
  repliesAfter: Map<number, number>;
  first: MemberStats['firstMessage'];
  days: DayTracker;
}

/*
 * Token info = id * INFO_UNIT + flags (one cached Map lookup gives the interned id and every
 * classification). Flags: bits 0-4 below, bits 5-12 = vibe keyword mask (VIBE_IDS order).
 */
const FLAG_SWEAR = 1;
const FLAG_LAUGH = 2;
const FLAG_TOPWORD = 4;
/** Candidate era topWord: >= 3 chars, not a stopword, swear or laughter token. */
const FLAG_ERA_WORD = 8;
/** First token of a multi-token vibe keyword phrase. */
const FLAG_PHRASE_FIRST = 16;
const VIBE_SHIFT = 5;
const INFO_UNIT = 1 << 13;
/** Emoji info = id * 256 + vibe mask. */
const EMOJI_UNIT = 256;

function ensureChronological(messages: readonly Message[]): readonly Message[] {
  for (let i = 1; i < messages.length; i++) {
    if (messages[i]!.ts < messages[i - 1]!.ts) {
      return messages.slice().sort((a, b) => a.ts - b.ts); // stable
    }
  }
  return messages;
}

/** Highest count wins; ties -> alphabetical by member name. Value = member id. */
function topMember(map: ReadonlyMap<number, number>, accs: readonly MemberAcc[]): Count | null {
  let best: MemberAcc | null = null;
  let bestCount = 0;
  for (const [idx, count] of map) {
    const acc = accs[idx]!;
    if (count > bestCount || (count === bestCount && best !== null && compareNames(acc.name, best.name) < 0)) {
      best = acc;
      bestCount = count;
    }
  }
  return best && bestCount > 0 ? { value: best.id, count: bestCount } : null;
}

interface AwardRule {
  value: (m: MemberStats) => number | null;
  /** 'high' = highest value wins (default), 'low' = lowest wins. */
  direction?: 'high' | 'low';
  minMessages?: number;
  minSamples?: number;
  /** When false (default) a winning value of 0 yields null. */
  allowZero?: boolean;
}

/** Award winner: best value, ties -> more messages, then alphabetical. null when nobody qualifies or value is 0. */
export function pickAward(members: readonly MemberStats[], rule: AwardRule): Award | null {
  const low = rule.direction === 'low';
  let best: MemberStats | null = null;
  let bestValue = 0;
  for (const m of members) {
    if (rule.minMessages !== undefined && m.messages < rule.minMessages) continue;
    if (rule.minSamples !== undefined && m.reply.samples < rule.minSamples) continue;
    const v = rule.value(m);
    if (v === null || !Number.isFinite(v)) continue;
    if (best === null) {
      best = m;
      bestValue = v;
      continue;
    }
    const better = low ? v < bestValue : v > bestValue;
    const tie = v === bestValue;
    if (
      better ||
      (tie && (m.messages > best.messages || (m.messages === best.messages && compareNames(m.name, best.name) < 0)))
    ) {
      best = m;
      bestValue = v;
    }
  }
  if (!best) return null;
  if (bestValue === 0 && !rule.allowZero) return null;
  return { memberId: best.id, name: best.name, value: bestValue };
}

/**
 * Computes every stat in one chronological pass over the messages, then a short
 * per-member finalisation (top-k, medians, mention resolution) and title assignment.
 */
export function computeStats(chat: ParsedChat, opts: ComputeOptions = {}): WrappedStats {
  const messages = ensureChronological(chat.messages);
  const stopwords = new Set<string>();
  for (const w of opts.stopwords ?? STOPWORDS) stopwords.add(w.toLowerCase());
  const isSwear = buildSwearMatcher(opts.swears ?? SWEARS);
  const forEachEmoji = createEmojiExtractor();
  const lex = opts.vibes ? compileVibeLexicon(opts.vibes) : bundledVibeLexicon();
  const log = createMessageLog(messages.length);

  // Token interning + classification: one string lookup per token occurrence; everything
  // after that (per-message counts, member counts, flags, phrases) works on integer ids.
  const tokenInfo = new Map<string, number>();
  const tokFlags: number[] = [];
  const msgCount: number[] = []; // current message's count per token id (reset by flushMessage)
  const intern = (tok: string): number => {
    let info = tokenInfo.get(tok);
    if (info === undefined) {
      let f = 0;
      const swear = isSwear(tok);
      const laugh = isLaughToken(tok);
      const stop = stopwords.has(tok);
      if (swear) f |= FLAG_SWEAR;
      if (laugh) f |= FLAG_LAUGH;
      if (tok.length >= 2 && !stop) f |= FLAG_TOPWORD;
      if (tok.length >= 3 && !stop && !swear && !laugh) f |= FLAG_ERA_WORD;
      if (lex.phraseFirst.has(tok)) f |= FLAG_PHRASE_FIRST;
      f |= (lex.tokenMask.get(tok) ?? 0) << VIBE_SHIFT;
      info = log.tokens.length * INFO_UNIT + f;
      log.tokens.push(tok);
      tokFlags.push(f);
      msgCount.push(0);
      tokenInfo.set(tok, info);
    }
    return info;
  };
  const tokenOf = (id: number) => log.tokens[id]!;
  const isTopWordId = (id: number) => (tokFlags[id]! & FLAG_TOPWORD) !== 0;
  // multi-token vibe phrases as token-id sequences, grouped by first token
  const phrasesByFirst = new Map<number, { rest: number[]; mask: number }[]>();
  for (const [phrase, mask] of lex.phraseMask) {
    const ids = phrase.split(' ').map((t) => Math.floor(intern(t) / INFO_UNIT));
    let list = phrasesByFirst.get(ids[0]!);
    if (!list) phrasesByFirst.set(ids[0]!, (list = []));
    list.push({ rest: ids.slice(1), mask });
  }
  const phraseHits = (seq: readonly number[]): number => {
    let mask = 0;
    for (let p = 0; p < seq.length - 1; p++) {
      if (!(tokFlags[seq[p]!]! & FLAG_PHRASE_FIRST)) continue;
      for (const ph of phrasesByFirst.get(seq[p]!) ?? []) {
        const r = ph.rest;
        if (p + r.length >= seq.length) continue;
        let q = 0;
        while (q < r.length && seq[p + 1 + q] === r[q]) q++;
        if (q === r.length) mask |= ph.mask;
      }
    }
    return mask;
  };
  const emojiInfo = new Map<string, number>();
  const emojiInfoOf = (e: string): number => {
    let info = emojiInfo.get(e);
    if (info === undefined) {
      info = log.emojis.length * EMOJI_UNIT + (lex.emojiMask.get(e) ?? 0);
      log.emojis.push(e);
      emojiInfo.set(e, info);
    }
    return info;
  };

  const infoById = new Map(chat.senders.map((s) => [s.id, s]));
  const indexById = new Map<string, number>();
  const accs: MemberAcc[] = [];

  const newAcc = (id: string): MemberAcc => {
    const info = infoById.get(id);
    const name = info?.displayName || id;
    return {
      index: accs.length,
      id,
      name,
      phoneDigits: phoneDigitsOf(id, name, info?.isPhoneNumber ?? false),
      messages: 0,
      textMessages: 0,
      words: 0,
      night: 0,
      starters: 0,
      killers: 0,
      replyGaps: [],
      burstCount: 0,
      burstLongest: 0,
      tokens: new Map(),
      emojis: new Map(),
      emojiCount: 0,
      laughEmojis: 0,
      media: 0,
      mediaByType: {},
      links: 0,
      deleted: 0,
      edited: 0,
      chars: 0,
      upper: 0,
      letters: 0,
      punct: 0,
      questionMsgs: 0,
      mentionKeys: new Map(),
      repliesAfter: new Map(),
      first: null,
      days: new DayTracker(),
    };
  };

  const groupDays = new DayTracker();

  // timing state
  let prevTs = 0;
  let prevIdx = -1;
  let runIdx = -1;
  let runLen = 0;
  const closeRun = () => {
    if (runIdx >= 0 && runLen >= BURST_MIN) {
      const a = accs[runIdx]!;
      a.burstCount++;
      if (runLen > a.burstLongest) a.burstLongest = runLen;
    }
  };

  // per-day calendar cache (one Date per distinct day, using UTC getters per the time convention)
  let cachedDay = Number.NaN;
  let cachedWeekday = 0;
  let cachedMonth = 0;

  // current text accumulator target (avoids allocating closures per message)
  let cur: MemberAcc | null = null;
  const onMention = (key: string) => inc(cur!.mentionKeys, key);
  // Per-message counts (reused), flushed with the SPAM_REPEAT_MAX cap.
  const msgIds: number[] = []; // distinct token ids of the current message, first-seen order
  const msgSeq: number[] = []; // token ids in order (multi-token vibe phrases)
  let msgPhrase = false;
  const msgEmojis = new Map<string, number>();
  const onToken = (tok: string) => {
    const info = intern(tok);
    const f = info % INFO_UNIT;
    const id = (info - f) / INFO_UNIT;
    if (msgCount[id] === 0) msgIds.push(id);
    msgCount[id]!++;
    msgSeq.push(id);
    if (f & FLAG_PHRASE_FIRST) msgPhrase = true;
  };
  const onEmoji = (e: string) => inc(msgEmojis, e);
  /** Folds one text message into its member and records its per-message facts in the log. */
  const flushMessage = (a: MemberAcc, i: number) => {
    let words = 0;
    let swears = 0;
    let laughs = 0;
    let vibes = 0;
    for (let k = 0; k < msgIds.length; k++) {
      const id = msgIds[k]!;
      const c = msgCount[id]!;
      msgCount[id] = 0;
      const n = c > SPAM_REPEAT_MAX ? 1 : c;
      words += n;
      inc(a.tokens, id, n);
      const f = tokFlags[id]!;
      if (f & FLAG_SWEAR) swears += n;
      if (f & FLAG_LAUGH) laughs += n;
      if (f & FLAG_ERA_WORD) {
        log.occ.push(packOcc(id, n));
      }
      vibes |= f >> VIBE_SHIFT;
    }
    if (msgPhrase && msgSeq.length > 1) vibes |= phraseHits(msgSeq);
    a.words += words;
    for (const [e, c] of msgEmojis) {
      const n = c > SPAM_REPEAT_MAX ? 1 : c;
      a.emojiCount += n;
      inc(a.emojis, e, n);
      if (LAUGH_EMOJIS.has(e)) {
        a.laughEmojis += n;
        laughs += n;
      }
      const info = emojiInfoOf(e);
      const mask = info % EMOJI_UNIT;
      vibes |= mask;
      log.emo.push(packOcc((info - mask) / EMOJI_UNIT, n));
    }
    log.words[i] = clampU16(words);
    log.swears[i] = clampU16(swears);
    log.laughs[i] = clampU16(laughs);
    log.vibes[i] = vibes;
    msgIds.length = 0;
    msgSeq.length = 0;
    msgPhrase = false;
    msgEmojis.clear();
  };

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    let idx = indexById.get(m.sender);
    if (idx === undefined) {
      idx = accs.length;
      indexById.set(m.sender, idx);
      accs.push(newAcc(m.sender));
    }
    const a = accs[idx]!;
    const ts = m.ts;

    // calendar
    const day = Math.floor(ts / DAY_MS);
    if (day !== cachedDay) {
      cachedDay = day;
      const d = new Date(day * DAY_MS);
      cachedWeekday = d.getUTCDay();
      cachedMonth = d.getUTCMonth();
    }
    const hour = Math.floor((ts - day * DAY_MS) / HOUR_MS);
    log.ts[i] = ts;
    log.day[i] = day;
    log.hour[i] = hour;
    log.sender[i] = idx;
    log.occStart[i] = log.occ.length;
    log.emoStart[i] = log.emo.length;
    groupDays.add(day, hour, cachedWeekday, cachedMonth);
    a.days.add(day, hour, cachedWeekday, cachedMonth);

    a.messages++;
    if (hour < NIGHT_END_HOUR) a.night++;
    if (a.first === null) a.first = { ts, text: m.text, kind: m.kind };

    // silence, replies, transitions, bursts
    if (i === 0) {
      a.starters++; // the first message of the range is a starter
      runIdx = idx;
      runLen = 1;
    } else {
      const gap = ts - prevTs;
      const silence = gap >= SILENCE_MS;
      if (silence) {
        a.starters++;
        accs[prevIdx]!.killers++;
      }
      if (prevIdx !== idx && gap <= MAX_REPLY_GAP_MS) {
        a.replyGaps.push(gap);
        inc(a.repliesAfter, prevIdx);
      }
      if (idx === runIdx && !silence) {
        runLen++;
      } else {
        closeRun();
        runIdx = idx;
        runLen = 1;
      }
    }
    prevTs = ts;
    prevIdx = idx;

    // content
    if (m.edited) a.edited++;
    if (m.links) a.links += m.links;
    if (m.kind === 'media') {
      log.kind[i] = KIND_MEDIA;
      a.media++;
      const t = m.media;
      if (t && t !== 'unknown') a.mediaByType[t] = (a.mediaByType[t] ?? 0) + 1;
    } else if (m.kind === 'deleted') {
      log.kind[i] = KIND_DELETED;
      a.deleted++;
    } else {
      a.textMessages++;
      if (m.text) {
        cur = a;
        const clean = stripUrls(stripMentions(m.text, onMention));
        const sc = styleCounts(clean);
        a.chars += sc.chars;
        a.upper += sc.upper;
        a.letters += sc.letters;
        a.punct += sc.punct;
        if (sc.hasQuestion) a.questionMsgs++;
        forEachToken(clean, onToken);
        forEachEmoji(clean, onEmoji);
        flushMessage(a, i);
        cur = null;
      }
    }
  }
  closeRun();
  log.occStart[messages.length] = log.occ.length;
  log.emoStart[messages.length] = log.emo.length;

  /* ---------------- finalise ---------------- */

  const total = messages.length;

  // mentions (resolved after the pass, when every member is known)
  const resolve = createMentionResolver(
    accs.map((a) => ({ index: a.index, id: a.id, name: a.name, phoneDigits: a.phoneDigits })),
  );
  const mentionsMade = new Array<number>(accs.length).fill(0);
  const mentionsReceived = new Array<number>(accs.length).fill(0);
  const mentionTargets = accs.map(() => new Map<number, number>());
  for (const a of accs) {
    for (const [key, count] of a.mentionKeys) {
      const t = resolve(key);
      if (t === null || t === a.index) continue; // not a mention, or a self-mention
      mentionsMade[a.index]! += count;
      if (t >= 0) {
        mentionsReceived[t]! += count;
        inc(mentionTargets[a.index]!, t, count);
      }
    }
  }

  const groupTokens = new Map<number, number>();
  const groupEmojis = new Map<string, number>();
  const groupMediaByType: Partial<Record<MediaType, number>> = {};

  const unsorted: MemberStats[] = accs.map((a) => {
    let swears = 0;
    let laughs = a.laughEmojis;
    const swearCounts = new Map<string, number>();
    for (const [id, count] of a.tokens) {
      const f = tokFlags[id]!;
      if (f & FLAG_SWEAR) {
        swears += count;
        swearCounts.set(log.tokens[id]!, count);
      }
      if (f & FLAG_LAUGH) laughs += count;
      if (f & FLAG_TOPWORD) inc(groupTokens, id, count);
    }
    for (const [e, count] of a.emojis) inc(groupEmojis, e, count);
    for (const [t, count] of Object.entries(a.mediaByType) as [MediaType, number][]) {
      groupMediaByType[t] = (groupMediaByType[t] ?? 0) + count;
    }

    const { activity, streak } = a.days.finish();
    const tm = a.textMessages;
    const avgWords = safeDiv(a.words, tm);
    return {
      id: a.id,
      name: a.name,
      messages: a.messages,
      textMessages: tm,
      words: a.words,
      avgWords,
      share: safeDiv(a.messages, total),
      rank: 0, // set after sorting
      activity,
      streak,
      night: { count: a.night, share: safeDiv(a.night, a.messages) },
      starters: a.starters,
      killers: a.killers,
      reply: { medianMs: median(a.replyGaps), samples: a.replyGaps.length },
      bursts: { count: a.burstCount, longest: a.burstLongest },
      topWords: topKBy(a.tokens, TOP_N, tokenOf, isTopWordId),
      topEmojis: topK(a.emojis, TOP_N),
      emojis: a.emojiCount,
      swears: { count: swears, top: topK(swearCounts, TOP_N) },
      laughs,
      media: { total: a.media, byType: a.mediaByType },
      links: a.links,
      deleted: a.deleted,
      edited: a.edited,
      mentions: {
        made: mentionsMade[a.index]!,
        received: mentionsReceived[a.index]!,
        topTarget: topMember(mentionTargets[a.index]!, accs),
      },
      repliesMostTo: topMember(a.repliesAfter, accs),
      firstMessage: a.first,
      style: {
        avgChars: safeDiv(a.chars, tm),
        avgWords,
        emojiRate: safeDiv(a.emojiCount, tm),
        capsRatio: safeDiv(a.upper, a.letters),
        punctuationRate: safeDiv(a.punct, tm),
        questionRate: safeDiv(a.questionMsgs, tm),
        laughRate: safeDiv(laughs, tm),
      },
      eras: [], // filled after the pass (kept in the literal so every MemberStats has one shape)
      moments: [],
    };
  });

  // rank: messages desc, ties -> alphabetical by name, then id
  const members = unsorted
    .slice()
    .sort((x, y) => y.messages - x.messages || compareNames(x.name, y.name) || compareNames(x.id, y.id));
  members.forEach((m, i) => (m.rank = i + 1));

  const group = buildGroup(chat, members, accs, mentionTargets, groupDays, {
    groupTokens,
    groupEmojis,
    groupMediaByType,
    tokenOf,
    isTopWord: isTopWordId,
  });

  /* ---------------- eras and moments (post-pass over the compact log) ---------------- */
  const memberIds = accs.map((a) => a.id);
  const memberNames = accs.map((a) => a.name);
  // people's names often top word lists: every word of every display name / id is excluded
  const excludedTokens = new Uint8Array(log.tokens.length);
  for (const a of accs) {
    for (const s of [a.name, a.id]) {
      forEachToken(s, (t) => {
        const info = tokenInfo.get(t);
        if (info !== undefined) excludedTokens[Math.floor(info / INFO_UNIT)] = 1;
      });
    }
  }
  const n = messages.length;
  const lastDay = n ? log.day[n - 1]! : 0;
  const eraCtx = createEraContext(log, memberIds, memberNames, excludedTokens);
  const momentCtx = { log, memberIds, memberNames };
  const everyMessage = new Int32Array(n);
  for (let i = 0; i < n; i++) everyMessage[i] = i;
  group.eras = n ? computeEras(eraCtx, { indices: everyMessage, startDay: log.day[0]!, endDay: lastDay, group: true }) : [];
  group.moments = groupMoments(momentCtx);
  const byMember = indicesBySender(log, accs.length);
  const runs = longestRuns(log, accs.length);
  for (const a of accs) {
    const ms = unsorted[a.index]!;
    const idx = byMember[a.index]!;
    // member eras run from their first message to the end of the chat, so going quiet late shows up
    ms.eras =
      a.messages >= MEMBER_ERA_MIN_MESSAGES
        ? computeEras(eraCtx, {
            indices: idx,
            startDay: log.day[idx[0]!]!,
            endDay: lastDay,
            group: false,
            minActiveWeeks: MEMBER_ERA_MIN_ACTIVE_WEEKS,
          })
        : [];
    ms.moments = memberMoments(momentCtx, a.index, idx, ms.streak, runs[a.index] ?? null);
  }

  const eligibleMemberIds = members.filter((m) => m.messages >= ELIGIBLE_MIN_MESSAGES).map((m) => m.id);

  return {
    year: chat.year,
    rangeStart: chat.rangeStart,
    rangeEnd: chat.rangeEnd,
    members,
    group,
    titles: assignTitles(members, eligibleMemberIds, chat.title),
    eligibleMemberIds,
  };
}

function buildGroup(
  chat: ParsedChat,
  members: readonly MemberStats[],
  accs: readonly MemberAcc[],
  mentionTargets: readonly Map<number, number>[],
  groupDays: DayTracker,
  agg: {
    groupTokens: Map<number, number>;
    groupEmojis: Map<string, number>;
    groupMediaByType: Partial<Record<MediaType, number>>;
    tokenOf: (id: number) => string;
    isTopWord: (id: number) => boolean;
  },
): GroupStats {
  const sum = (f: (m: MemberStats) => number) => members.reduce((s, m) => s + f(m), 0);
  const messages = sum((m) => m.messages);
  const textMessages = sum((m) => m.textMessages);
  const words = sum((m) => m.words);
  const { activity, streak } = groupDays.finish();

  return {
    totals: {
      messages,
      textMessages,
      words,
      members: members.length,
      emojis: sum((m) => m.emojis),
      swears: sum((m) => m.swears.count),
      laughs: sum((m) => m.laughs),
      media: sum((m) => m.media.total),
      mediaByType: agg.groupMediaByType,
      links: sum((m) => m.links),
      deleted: sum((m) => m.deleted),
      edited: sum((m) => m.edited),
      systemEvents: chat.systemEvents.length,
    },
    avgWords: safeDiv(words, textMessages),
    leaderboard: members.map((m) => ({ memberId: m.id, name: m.name, messages: m.messages, share: m.share })),
    activity,
    streak,
    topWords: topKBy(agg.groupTokens, TOP_N, agg.tokenOf, agg.isTopWord),
    topEmojis: topK(agg.groupEmojis, TOP_N),
    awards: {
      nightOwl: pickAward(members, { value: (m) => m.night.share, minMessages: ELIGIBLE_MIN_MESSAGES }),
      starter: pickAward(members, { value: (m) => m.starters }),
      killer: pickAward(members, { value: (m) => m.killers }),
      // A 0ms median is a real (instant, same-minute) reply, so zero is allowed for the fastest award.
      fastestReply: pickAward(members, {
        value: (m) => m.reply.medianMs,
        direction: 'low',
        minSamples: REPLY_AWARD_MIN_SAMPLES,
        allowZero: true,
      }),
      slowestReply: slowestReply(members),
      spammer: pickAward(members, { value: (m) => m.bursts.count }),
      swearer: pickAward(members, { value: (m) => m.swears.count }),
      laugher: pickAward(members, { value: (m) => m.laughs }),
      mediaDealer: pickAward(members, { value: (m) => m.media.total }),
      tagger: pickAward(members, { value: (m) => m.mentions.made }),
    },
    topDuo: topDuo(accs, mentionTargets),
    eras: [],
    moments: [],
  };
}

/** Slowest replier (min 10 samples). null when fewer than 2 members qualify (would equal the fastest). */
function slowestReply(members: readonly MemberStats[]): Award | null {
  const qualified = members.filter((m) => m.reply.medianMs !== null && m.reply.samples >= REPLY_AWARD_MIN_SAMPLES);
  if (qualified.length < 2) return null;
  return pickAward(qualified, { value: (m) => m.reply.medianMs });
}

/**
 * Pair score = A->B + B->A reply transitions (gap <= 6h) + mentions both ways.
 * Highest score wins; ties -> alphabetical (first name of the pair, then second).
 * a/b are returned in alphabetical order.
 */
function topDuo(accs: readonly MemberAcc[], mentionTargets: readonly Map<number, number>[]): GroupStats['topDuo'] {
  const n = accs.length;
  const scores = new Map<number, number>();
  const add = (x: number, y: number, c: number) => {
    if (x === y) return;
    const [lo, hi] = x < y ? [x, y] : [y, x];
    inc(scores, lo * n + hi, c);
  };
  for (const a of accs) {
    for (const [prev, c] of a.repliesAfter) add(prev, a.index, c);
    for (const [t, c] of mentionTargets[a.index]!) add(a.index, t, c);
  }

  let best: { a: MemberAcc; b: MemberAcc; score: number } | null = null;
  for (const [key, score] of scores) {
    if (score <= 0) continue;
    let a = accs[Math.floor(key / n)]!;
    let b = accs[key % n]!;
    if (compareNames(a.name, b.name) > 0) [a, b] = [b, a];
    if (
      !best ||
      score > best.score ||
      (score === best.score &&
        (compareNames(a.name, best.a.name) < 0 ||
          (compareNames(a.name, best.a.name) === 0 && compareNames(b.name, best.b.name) < 0)))
    ) {
      best = { a, b, score };
    }
  }
  return best ? { a: best.a.id, b: best.b.id, aName: best.a.name, bName: best.b.name, score: best.score } : null;
}
