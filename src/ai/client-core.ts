/**
 * Main-thread runner for the AI worker, with the worker factory and content injected
 * (client.ts binds the real ones). Guarantees:
 *  - never rejects: any failure resolves with the rules fallback;
 *  - exactly one terminal status (done | skipped | failed);
 *  - the worker is terminated on every exit path (done, skip/abort, error, stall timeout).
 */
import type { AiInput, AiResults, AiStatus, MemberAi } from '../types';
import { VIBE_IDS } from '../types';
import type { AiContent } from './content';
import type { MainToWorker, WorkerToMain } from './protocol';
import { computeRulesAi } from './rules';
import { emptyVibeWeights, toVibeMix } from './scoring';

/** The subset of Worker used here (lets tests pass a fake). */
export interface WorkerLike {
  postMessage(message: MainToWorker): void;
  terminate(): void;
  onmessage: ((ev: MessageEvent<WorkerToMain>) => unknown) | null;
  onerror: ((ev: ErrorEvent) => unknown) | null;
  onmessageerror: ((ev: MessageEvent) => unknown) | null;
}

export interface RunAiOptions {
  onStatus: (status: AiStatus) => void;
  /** Abort = user skipped the AI: the worker is terminated and the rules results are used. */
  signal?: AbortSignal;
  /** Fail over to the rules results when the worker is silent this long. Default 90 s. */
  stallTimeoutMs?: number;
  /**
   * Rules results already computed for this input (the pipeline worker sends them as
   * BuildResult.rulesAi). Saves recomputing them on the main thread; computed here only if absent.
   */
  fallback?: AiResults;
}

export interface RunAiDeps {
  content: AiContent;
  createWorker: () => WorkerLike;
}

export const DEFAULT_STALL_TIMEOUT_MS = 90_000;

/** Rules results that cannot throw (last resort: flat mixes, no twins/songs). */
export function safeRulesAi(input: AiInput, content: AiContent): AiResults {
  try {
    return computeRulesAi(input, content);
  } catch {
    const flat = toVibeMix(emptyVibeWeights(1));
    const members: Record<string, MemberAi> = {};
    for (const m of input.members ?? []) members[m.id] = { vibe: { ...flat }, twin: null, song: null };
    return { source: 'rules', members, group: { vibe: { ...flat }, song: null } };
  }
}

function isValidMix(x: unknown): boolean {
  if (!x || typeof x !== 'object') return false;
  let sum = 0;
  for (const id of VIBE_IDS) {
    const v = (x as Record<string, unknown>)[id];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return false;
    sum += v;
  }
  return sum === 100;
}

/** Model results with any missing/invalid member or group entries patched from the fallback. */
export function mergeWithFallback(model: unknown, fallback: AiResults, input: AiInput): AiResults | null {
  if (!model || typeof model !== 'object') return null;
  const r = model as Partial<AiResults>;
  if (!r.members || typeof r.members !== 'object' || !r.group || !isValidMix(r.group.vibe)) return null;
  const members: Record<string, MemberAi> = {};
  for (const m of input.members) {
    const got = (r.members as Record<string, MemberAi | undefined>)[m.id];
    const fb = fallback.members[m.id] as MemberAi;
    members[m.id] = got && isValidMix(got.vibe) ? { vibe: got.vibe, twin: got.twin ?? null, song: got.song ?? null } : fb;
  }
  return { source: 'model', members, group: { vibe: r.group.vibe, song: r.group.song ?? fallback.group.song } };
}

export function runAiWith(deps: RunAiDeps, input: AiInput, opts: RunAiOptions): Promise<AiResults> {
  const fallback = opts.fallback ?? safeRulesAi(input, deps.content);
  const emit = (s: AiStatus) => {
    try {
      opts.onStatus(s);
    } catch {
      /* a UI callback error must not break the run */
    }
  };

  if (opts.signal?.aborted) {
    emit({ state: 'skipped', results: fallback });
    return Promise.resolve(fallback);
  }
  if (!input.members || input.members.length === 0) {
    emit({ state: 'done', results: fallback });
    return Promise.resolve(fallback);
  }

  return new Promise<AiResults>((resolve) => {
    let worker: WorkerLike | null = null;
    let finished = false;
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const stallMs = opts.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;

    const finish = (status: AiStatus, results: AiResults) => {
      if (finished) return;
      finished = true;
      if (stallTimer !== undefined) clearTimeout(stallTimer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        try {
          worker.terminate();
        } catch {
          /* ignore */
        }
        worker = null;
      }
      emit(status);
      resolve(results);
    };
    const fail = (error: string) => finish({ state: 'failed', results: fallback, error }, fallback);
    const armStall = () => {
      if (stallTimer !== undefined) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => fail('timeout'), stallMs);
    };
    function onAbort() {
      finish({ state: 'skipped', results: fallback }, fallback);
    }

    opts.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      worker = deps.createWorker();
    } catch (err) {
      fail(err instanceof Error ? err.message : 'worker unavailable');
      return;
    }

    worker.onmessage = (ev) => {
      if (finished) return;
      const msg = ev.data;
      armStall();
      switch (msg?.type) {
        case 'started':
          break;
        case 'download':
          emit({
            state: 'downloading',
            progress: clampProgress(msg.progress),
            ...(msg.loadedBytes !== undefined ? { loadedBytes: msg.loadedBytes } : {}),
            ...(msg.totalBytes !== undefined ? { totalBytes: msg.totalBytes } : {}),
          });
          break;
        case 'running':
          emit({ state: 'running', progress: clampProgress(msg.progress) });
          break;
        case 'done': {
          const merged = mergeWithFallback(msg.results, fallback, input);
          if (merged) finish({ state: 'done', results: merged }, merged);
          else fail('invalid model results');
          break;
        }
        case 'error':
          fail(typeof msg.error === 'string' && msg.error ? msg.error : 'model error');
          break;
        default:
          break;
      }
    };
    worker.onerror = (ev) => {
      // Usually the worker script or a dependency failed to load.
      const text = (ev as Partial<ErrorEvent>).message;
      const message = typeof text === 'string' && text ? text : 'worker failed to start';
      if (typeof ev.preventDefault === 'function') ev.preventDefault();
      fail(message);
    };
    worker.onmessageerror = () => fail('worker message error');

    emit({ state: 'downloading', progress: 0 });
    armStall();
    try {
      worker.postMessage({ type: 'run', input, content: deps.content });
    } catch (err) {
      fail(err instanceof Error ? err.message : 'could not start the model');
    }
  });
}

function clampProgress(p: unknown): number {
  const n = typeof p === 'number' && Number.isFinite(p) ? p : 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}
