/**
 * Pure pipeline steps run by the pipeline worker (and by tests in Node):
 *   loadChat     read the upload (.txt/.zip) and parse every year
 *   summarise    sender list + flags for the Setup screen
 *   buildWrapped merges -> year filter -> stats -> AI input -> instant rules AI
 * Nothing here touches the DOM, storage or the console.
 */
import { safeRulesAi } from '../ai/client-core';
import type { AiContent } from '../ai/content';
import { AI_VIBES } from '../ai/data';
import { buildAiInput } from '../ai/input';
import { ParseError, applySenderMap, parseChatText, readChatFile, selectYear } from '../parser';
import { computeStats } from '../stats';
import type { DateOrder, ParsedChat, RawChat, SenderMap } from '../types';
import type {
  BuildResult,
  ChatMeta,
  DateExample,
  ParseSummary,
  PipelineErrorCode,
  PipelineStage,
  YearPreview,
} from './protocol';

export class PipelineError extends Error {
  readonly code: PipelineErrorCode;
  constructor(code: PipelineErrorCode, message?: string) {
    super(message ?? defaultMessage(code));
    this.name = 'PipelineError';
    this.code = code;
  }
}

function defaultMessage(code: PipelineErrorCode): string {
  switch (code) {
    case 'no-messages':
      return 'This chat has no messages we could read.';
    case 'no-chat-loaded':
      return 'No chat is loaded yet.';
    case 'terminated':
      return 'Processing was cancelled.';
    case 'internal':
      return 'Something went wrong while reading this chat.';
    default:
      return new ParseError(code).message;
  }
}

/**
 * Converts any thrown value into a user-safe { code, message }. Messages of unexpected errors
 * are replaced by a generic one so nothing derived from chat content can leak into the UI.
 */
export function toErrorPayload(err: unknown): { code: PipelineErrorCode; message: string } {
  if (err instanceof PipelineError) return { code: err.code, message: err.message };
  if (err instanceof ParseError) return { code: err.code, message: err.message };
  return { code: 'internal', message: defaultMessage('internal') };
}

type Progress = (stage: PipelineStage) => void;
const noop: Progress = () => undefined;

/** Worker-side state kept between steps. `text` is kept only when the date order may need re-parsing. */
export interface LoadedChat {
  raw: RawChat;
  text: string | null;
  fileName: string;
}

export async function loadChat(file: Blob, fileName?: string, onProgress: Progress = noop): Promise<LoadedChat> {
  onProgress('reading');
  const read = await readChatFile(file, fileName);
  onProgress('parsing');
  const raw = parseChatText(read.text, { fileName: read.fileName });
  if (raw.messages.length === 0) throw new PipelineError('no-messages');
  return { raw, text: raw.ambiguousDateOrder ? read.text : null, fileName: read.fileName };
}

/** Re-parse with the date order the user picked. Needs the text kept by loadChat. */
export function reparseChat(loaded: LoadedChat, dateOrder: DateOrder, onProgress: Progress = noop): LoadedChat {
  if (loaded.text === null) {
    // The order was not ambiguous, so the parse cannot change; keep the current result.
    return loaded;
  }
  onProgress('parsing');
  const raw = parseChatText(loaded.text, { fileName: loaded.fileName, dateOrder });
  if (raw.messages.length === 0) throw new PipelineError('no-messages');
  // Still keep the text: the user may flip the answer again before building.
  return { raw, text: loaded.text, fileName: loaded.fileName };
}

/**
 * Picks the year for the Wrapped: the current year, or (if it has no messages) the latest
 * year in the file, flagged as a fallback.
 */
export function selectWrappedYear(raw: RawChat, opts: { year?: number; now?: Date } = {}): ParsedChat {
  const now = opts.now ?? new Date();
  const first = selectYear(raw, opts.year !== undefined ? { year: opts.year, now } : { now });
  if (first.ok) return first.chat;
  if (first.latestYear === null) throw new PipelineError('no-messages');
  const fallback = selectYear(raw, { year: first.latestYear, now });
  if (!fallback.ok) throw new PipelineError('no-messages');
  return fallback.chat;
}

function previewOf(chat: ParsedChat, now: Date): YearPreview {
  return {
    year: chat.year,
    requestedYear: now.getFullYear(),
    isFallbackYear: chat.isFallbackYear,
    rangeStart: chat.rangeStart,
    rangeEnd: chat.rangeEnd,
    truncatedStart: chat.truncatedStart ?? null,
    messages: chat.messages.length,
    senders: chat.senders.map((s) => ({ ...s })),
  };
}

/**
 * An example date as written in the file, for the DD/MM vs MM/DD prompt. Prefers a date whose
 * two numbers differ (03/04 rather than 05/05) so the two readings are visibly different.
 */
export function findDateExample(raw: RawChat): DateExample | null {
  let fallback: DateExample | null = null;
  for (let i = 0; i < raw.messages.length; i += Math.max(1, Math.floor(raw.messages.length / 500))) {
    const m = raw.messages[i];
    if (!m) continue;
    const d = new Date(m.ts);
    const day = d.getUTCDate();
    const month = d.getUTCMonth() + 1;
    const ex: DateExample =
      raw.dateOrder === 'DMY'
        ? { first: day, second: month, year: d.getUTCFullYear() }
        : { first: month, second: day, year: d.getUTCFullYear() };
    if (ex.first <= 12 && ex.second <= 12 && ex.first !== ex.second) return ex;
    if (!fallback) fallback = ex;
  }
  return fallback;
}

export function summariseChat(loaded: LoadedChat, opts: { now?: Date } = {}): ParseSummary {
  const now = opts.now ?? new Date();
  const { raw } = loaded;
  const chat = selectWrappedYear(raw, { now });
  return {
    title: raw.title ?? null,
    platform: raw.platform,
    dateOrder: raw.dateOrder,
    ambiguousDateOrder: raw.ambiguousDateOrder,
    dateExample: raw.ambiguousDateOrder ? findDateExample(raw) : null,
    years: [...raw.years],
    totalMessages: raw.messages.length,
    preview: previewOf(chat, now),
  };
}

function metaOf(chat: ParsedChat, now: Date): ChatMeta {
  return {
    title: chat.title ?? null,
    platform: chat.platform,
    year: chat.year,
    requestedYear: now.getFullYear(),
    isFallbackYear: chat.isFallbackYear,
    rangeStart: chat.rangeStart,
    rangeEnd: chat.rangeEnd,
    truncatedStart: chat.truncatedStart ?? null,
    dateOrder: chat.dateOrder,
  };
}

const NO_SONGS_CONTENT: AiContent = { vibes: AI_VIBES, songs: { version: 1, songs: [] } };

const clock = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Merges/renames, filters to `year`, computes stats, the AI input and the instant rules AI.
 * `aiContent` (vibes + songs, see loadAiContent) is loaded by the caller because the song
 * catalogue is an async chunk; without it the rules results have vibes and twins but no songs.
 */
export function buildWrapped(
  raw: RawChat,
  senderMap: SenderMap,
  year: number,
  opts: { now?: Date; onProgress?: Progress; aiContent?: AiContent } = {},
): BuildResult {
  const onProgress = opts.onProgress ?? noop;
  const now = opts.now ?? new Date();
  const t0 = clock();
  onProgress('merging');
  const merged = applySenderMap(raw, senderMap);
  onProgress('filtering');
  const chat = selectWrappedYear(merged, { year, now });
  const t1 = clock();
  onProgress('stats');
  const stats = computeStats(chat);
  const t2 = clock();
  onProgress('ai-input');
  const aiInput = buildAiInput(chat, stats);
  const t3 = clock();
  onProgress('ai-rules');
  const rulesAi = safeRulesAi(aiInput, opts.aiContent ?? NO_SONGS_CONTENT);
  const t4 = clock();
  return {
    meta: metaOf(chat, now),
    stats,
    aiInput,
    rulesAi,
    timings: { mergeMs: t1 - t0, statsMs: t2 - t1, aiInputMs: t3 - t2, rulesMs: t4 - t3, totalMs: t4 - t0 },
  };
}
