import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiResults, AiStatus } from '../types';
import { hinglishGroup, SONGS_FIXTURE, VIBES_FIXTURE } from './__fixtures__/hinglish';
import { mergeWithFallback, runAiWith, type WorkerLike } from './client-core';
import { sanitizeContent } from './content';
import type { MainToWorker, WorkerToMain } from './protocol';
import { computeRulesAi } from './rules';

const CONTENT = sanitizeContent({ vibes: VIBES_FIXTURE, songs: SONGS_FIXTURE });

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike['onmessage'] = null;
  onerror: WorkerLike['onerror'] = null;
  onmessageerror: WorkerLike['onmessageerror'] = null;
  posted: MainToWorker[] = [];
  terminated = false;
  postMessage(message: MainToWorker) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  emit(msg: WorkerToMain) {
    this.onmessage?.({ data: msg } as MessageEvent<WorkerToMain>);
  }
}

function setup(opts: { stallTimeoutMs?: number; signal?: AbortSignal } = {}) {
  const worker = new FakeWorker();
  const statuses: AiStatus[] = [];
  const input = hinglishGroup();
  const promise = runAiWith({ content: CONTENT, createWorker: () => worker }, input, {
    onStatus: (s) => statuses.push(s),
    ...opts,
  });
  return { worker, statuses, input, promise };
}

function modelResults(): AiResults {
  return { ...computeRulesAi(hinglishGroup(), CONTENT), source: 'model' };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('runAi client', () => {
  it('uses the precomputed rules results as the fallback instead of recomputing (H1)', async () => {
    const worker = new FakeWorker();
    const input = hinglishGroup();
    const pre = computeRulesAi(input, CONTENT);
    const ctrl = new AbortController();
    const promise = runAiWith({ content: CONTENT, createWorker: () => worker }, input, {
      onStatus: () => {},
      signal: ctrl.signal,
      fallback: pre,
    });
    ctrl.abort();
    expect(await promise).toBe(pre);
  });

  it('sends the input + content and reports downloading -> running -> done', async () => {
    const { worker, statuses, promise } = setup();
    expect(worker.posted).toHaveLength(1);
    expect(worker.posted[0]!.type).toBe('run');
    expect(worker.posted[0]!.content.songs.songs.length).toBe(SONGS_FIXTURE.songs.length);
    worker.emit({ type: 'started' });
    worker.emit({ type: 'download', progress: 0.5, loadedBytes: 50, totalBytes: 100 });
    worker.emit({ type: 'running', progress: 0.25 });
    const results = modelResults();
    worker.emit({ type: 'done', results });
    const out = await promise;
    expect(out.source).toBe('model');
    expect(statuses.map((s) => s.state)).toEqual(['downloading', 'downloading', 'running', 'done']);
    expect(statuses[1]).toEqual({ state: 'downloading', progress: 0.5, loadedBytes: 50, totalBytes: 100 });
    expect(worker.terminated).toBe(true);
  });

  it('falls back to rules with a failed status when the worker reports an error', async () => {
    const { worker, statuses, promise } = setup();
    worker.emit({ type: 'error', error: 'model not available (HTTP 404)' });
    const out = await promise;
    expect(out.source).toBe('rules');
    const last = statuses.at(-1)!;
    expect(last.state).toBe('failed');
    expect(last.state === 'failed' && last.error).toContain('404');
    expect(worker.terminated).toBe(true);
  });

  it('falls back when the worker script fails to load', async () => {
    const { worker, statuses, promise } = setup();
    worker.onerror?.({ message: 'Failed to fetch dynamically imported module', preventDefault() {} } as unknown as ErrorEvent);
    expect((await promise).source).toBe('rules');
    expect(statuses.at(-1)!.state).toBe('failed');
  });

  it('user skip (abort) terminates the worker and resolves with rules results', async () => {
    const ctrl = new AbortController();
    const { worker, statuses, promise } = setup({ signal: ctrl.signal });
    worker.emit({ type: 'download', progress: 0.1 });
    ctrl.abort();
    const out = await promise;
    expect(out.source).toBe('rules');
    expect(statuses.at(-1)!.state).toBe('skipped');
    expect(worker.terminated).toBe(true);
    // Late messages are ignored: exactly one terminal status.
    worker.emit({ type: 'done', results: modelResults() });
    expect(statuses.filter((s) => ['done', 'skipped', 'failed'].includes(s.state))).toHaveLength(1);
  });

  it('an already-aborted signal skips without spawning a worker', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const create = vi.fn();
    const statuses: AiStatus[] = [];
    const out = await runAiWith({ content: CONTENT, createWorker: create }, hinglishGroup(), {
      onStatus: (s) => statuses.push(s),
      signal: ctrl.signal,
    });
    expect(create).not.toHaveBeenCalled();
    expect(out.source).toBe('rules');
    expect(statuses.map((s) => s.state)).toEqual(['skipped']);
  });

  it('times out when the worker goes silent', async () => {
    vi.useFakeTimers();
    const { worker, statuses, promise } = setup({ stallTimeoutMs: 1000 });
    worker.emit({ type: 'download', progress: 0.2 });
    vi.advanceTimersByTime(900);
    worker.emit({ type: 'download', progress: 0.3 }); // progress resets the stall timer
    vi.advanceTimersByTime(900);
    expect(statuses.at(-1)!.state).toBe('downloading');
    vi.advanceTimersByTime(200);
    const out = await promise;
    expect(out.source).toBe('rules');
    const last = statuses.at(-1)!;
    expect(last.state === 'failed' && last.error).toBe('timeout');
    expect(worker.terminated).toBe(true);
  });

  it('rejects malformed model results in favour of the fallback', async () => {
    const { worker, statuses, promise } = setup();
    worker.emit({ type: 'done', results: { nonsense: true } as unknown as AiResults });
    expect((await promise).source).toBe('rules');
    expect(statuses.at(-1)!.state).toBe('failed');
  });

  it('never rejects, even if the Worker constructor or the status callback throws', async () => {
    const out = await runAiWith(
      {
        content: CONTENT,
        createWorker: () => {
          throw new Error('Worker is not defined');
        },
      },
      hinglishGroup(),
      {
        onStatus: () => {
          throw new Error('ui bug');
        },
      },
    );
    expect(out.source).toBe('rules');
  });

  it('empty groups resolve immediately with rules results', async () => {
    const statuses: AiStatus[] = [];
    const out = await runAiWith(
      { content: CONTENT, createWorker: () => new FakeWorker() },
      { year: 2026, members: [] },
      { onStatus: (s) => statuses.push(s) },
    );
    expect(out.members).toEqual({});
    expect(statuses.map((s) => s.state)).toEqual(['done']);
  });
});

describe('mergeWithFallback', () => {
  it('patches members missing from the model results', () => {
    const input = hinglishGroup();
    const fallback = computeRulesAi(input, CONTENT);
    const partial = modelResults();
    delete partial.members.vikram;
    partial.members.rohan = { ...partial.members.rohan!, vibe: { ...partial.members.rohan!.vibe, chaotic: 1000 } };
    const merged = mergeWithFallback(partial, fallback, input)!;
    expect(merged.source).toBe('model');
    expect(merged.members.vikram).toEqual(fallback.members.vikram);
    expect(merged.members.rohan).toEqual(fallback.members.rohan);
    expect(merged.members.priya).toEqual(partial.members.priya);
  });
});
