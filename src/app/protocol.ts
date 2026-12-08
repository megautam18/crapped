/**
 * Typed message protocol between the main thread (pipeline.ts) and the pipeline worker
 * (pipeline.worker.ts). Only what the UI needs crosses the boundary: sender lists, flags,
 * stats and the AI input. The full RawChat stays inside the worker.
 */
import type { ParseErrorCode } from '../parser';
import type { AiInput, AiResults, DateOrder, Platform, SenderInfo, SenderMap, WrappedStats } from '../types';

export type PipelineStage = 'reading' | 'parsing' | 'summarising' | 'merging' | 'filtering' | 'stats' | 'ai-input' | 'ai-rules';

/** The year the Wrapped will cover, as previewed on the Setup screen (before merges). */
export interface YearPreview {
  /** Year the Wrapped covers (the current year, or the latest year in the file as a fallback). */
  year: number;
  /** The year we wanted (the current calendar year). */
  requestedYear: number;
  /** True when `requestedYear` had no messages and `year` is the latest year in the file instead. */
  isFallbackYear: boolean;
  rangeStart: number;
  rangeEnd: number;
  /** Floating ms of the first message in the file when the export looks capped, else null. */
  truncatedStart: number | null;
  /** Messages in `year` (all senders). */
  messages: number;
  /** Senders with messages in `year`, sorted by count desc. Ids are raw export names (may be unmasked numbers). */
  senders: SenderInfo[];
}

/** A date from the file shown both ways for the DD/MM vs MM/DD prompt. */
export interface DateExample {
  /** First number as written in the file. */
  first: number;
  /** Second number as written in the file. */
  second: number;
  /** Full year (e.g. 2026). */
  year: number;
}

export interface ParseSummary {
  title: string | null;
  platform: Platform;
  dateOrder: DateOrder;
  ambiguousDateOrder: boolean;
  /** Present when ambiguousDateOrder; null otherwise. */
  dateExample: DateExample | null;
  years: number[];
  /** All messages in the file (all years). */
  totalMessages: number;
  preview: YearPreview;
}

/** Chat-level facts the story needs (no message content). */
export interface ChatMeta {
  title: string | null;
  platform: Platform;
  year: number;
  requestedYear: number;
  isFallbackYear: boolean;
  rangeStart: number;
  rangeEnd: number;
  truncatedStart: number | null;
  dateOrder: DateOrder;
}

export interface BuildTimings {
  mergeMs: number;
  statsMs: number;
  aiInputMs: number;
  /** Instant rules AI (vibes, twins, songs), computed in the pipeline worker. */
  rulesMs: number;
  totalMs: number;
}

export interface BuildResult {
  meta: ChatMeta;
  stats: WrappedStats;
  /** Sampled texts for the on-device AI worker only. Never rendered, never logged. */
  aiInput: AiInput;
  /** Instant rule-based AI results (shown first; the optional model replaces them). */
  rulesAi: AiResults;
  timings: BuildTimings;
}

export type PipelineErrorCode =
  | ParseErrorCode
  /** The file has no messages at all in any year. */
  | 'no-messages'
  /** A reparse/build arrived before a file was loaded (or after a failed load). */
  | 'no-chat-loaded'
  /** The worker was terminated (start over) while a request was pending. */
  | 'terminated'
  | 'internal';

export type MainToPipeline =
  | { type: 'load'; id: number; file: Blob; fileName?: string }
  | { type: 'reparse'; id: number; dateOrder: DateOrder }
  | { type: 'build'; id: number; senderMap: SenderMap; year: number };

export type PipelineToMain =
  | { type: 'progress'; id: number; stage: PipelineStage }
  | { type: 'parsed'; id: number; summary: ParseSummary }
  | { type: 'built'; id: number; result: BuildResult }
  /** `message` is always user-safe (never contains chat text). */
  | { type: 'error'; id: number; code: PipelineErrorCode; message: string };
