/// <reference lib="webworker" />
/**
 * AI Web Worker: loads the embedding model with transformers.js (WASM, one thread) from the
 * site's own origin and runs the model engine. Spawned per run by client.ts and terminated
 * afterwards (also on skip/cancel).
 *
 * Privacy: every fetch is restricted to the same origin (model + ORT files only); chat text
 * stays in this worker's memory and is never logged, cached or sent anywhere.
 */
import { env, LogLevel, type ProgressInfo } from '@huggingface/transformers';
import { MODEL_EXPECTED_BYTES } from './config';
import { MODEL_CACHE_NAME, modelFileUrl, modelRootUrl, ortWasmPaths } from './assets';
import { loadEmbedder } from './embedder';
import { computeModelAi } from './engine';
import type { MainToWorker, WorkerToMain } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const ORIGIN = self.location.origin;
const MODEL_FILE = 'onnx/model_quantized.onnx';

function post(msg: WorkerToMain): void {
  self.postMessage(msg);
}

function errorText(err: unknown): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return raw.slice(0, 300);
}

/**
 * Refuses anything that is not same-origin. A <meta> CSP does not apply to workers, so this is the
 * only guard wherever the header CSP is missing (`npm run dev`, or a host that does not send the
 * headers from dist/vercel.json). Where the headers are sent, `connect-src 'self'` blocks the same
 * requests too (see vite.config.ts).
 */
const sameOriginFetch: typeof fetch = (input, init) => {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(href, self.location.href);
  if (url.origin !== ORIGIN) return Promise.reject(new Error(`blocked cross-origin request to ${url.origin}`));
  return fetch(input, init);
};

function configureTransformers(): void {
  // Our own origin is the "remote" hub: transformers.js 4.x only checks a file exists (it does
  // so for tokenizer_config.json) on the cache, a filesystem path or the remote host, so a URL
  // localModelPath makes the tokenizer look missing. sameOriginFetch + CSP keep it same-origin.
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.remoteHost = modelRootUrl(ORIGIN);
  env.remotePathTemplate = '{model}/';
  // Cache API for model files only (bucket MODEL_CACHE_NAME). No chat data is ever stored.
  env.useBrowserCache = typeof caches !== 'undefined';
  env.cacheKey = MODEL_CACHE_NAME;
  // Do not pre-cache the ORT runtime: that path imports it from a blob: URL, which a strict
  // script-src 'self' would block. Plain same-origin loading + the HTTP cache is enough.
  env.useWasmCache = false;
  env.fetch = sameOriginFetch;
  env.logLevel = LogLevel.ERROR;
  const wasm = env.backends.onnx.wasm;
  if (wasm) {
    wasm.wasmPaths = ortWasmPaths(ORIGIN);
    wasm.numThreads = 1; // no cross-origin isolation on static hosting -> no SharedArrayBuffer
    wasm.proxy = false;
  }
}

/**
 * Fails fast (before transformers.js touches the Cache API) when the model is not deployed,
 * e.g. a 404 or an SPA fallback serving index.html for /models/... .
 */
async function checkModelAvailable(): Promise<void> {
  const url = modelFileUrl('config.json', ORIGIN);
  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(MODEL_CACHE_NAME);
      if (await cache.match(modelFileUrl(MODEL_FILE, ORIGIN))) return;
    }
  } catch {
    /* Cache API unavailable (e.g. private mode): fall through to the network check */
  }
  const res = await sameOriginFetch(url);
  if (!res.ok) throw new Error(`model not available (HTTP ${res.status})`);
  try {
    const cfg = (await res.json()) as { model_type?: unknown };
    if (!cfg || typeof cfg.model_type !== 'string') throw new Error('bad config');
  } catch {
    throw new Error('model not available (invalid config.json)');
  }
}

function makeThrottle<T extends unknown[]>(fn: (...args: T) => void, ms: number) {
  let last = 0;
  return (force: boolean, ...args: T) => {
    const now = Date.now();
    if (!force && now - last < ms) return;
    last = now;
    fn(...args);
  };
}

let started = false;

async function run(req: Extract<MainToWorker, { type: 'run' }>): Promise<void> {
  configureTransformers();
  await checkModelAvailable();

  const files = new Map<string, { loaded: number; total: number }>();
  const postDownload = makeThrottle((progress: number, loaded: number, total: number) => {
    post({ type: 'download', progress, loadedBytes: loaded, totalBytes: total });
  }, 120);
  const onProgress = (info: ProgressInfo) => {
    if (info.status === 'progress') {
      files.set(info.file, { loaded: info.loaded, total: Math.max(info.total, info.loaded) });
    } else if (info.status === 'done') {
      const f = files.get(info.file);
      if (f) f.loaded = f.total;
    } else {
      return;
    }
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    if (!files.has(MODEL_FILE)) total = Math.max(total, MODEL_EXPECTED_BYTES);
    const progress = total > 0 ? Math.min(1, loaded / total) : 0;
    postDownload(info.status === 'done', progress, loaded, total);
  };

  const embedder = await loadEmbedder({ device: 'wasm', onProgress });
  post({ type: 'running', progress: 0 });
  const postRunning = makeThrottle((progress: number) => post({ type: 'running', progress }), 150);
  try {
    const results = await computeModelAi(req.input, req.content, {
      embed: embedder.embed,
      onProgress: (p) => postRunning(p >= 1, p),
    });
    post({ type: 'done', results });
  } finally {
    await embedder.dispose();
  }
}

self.onmessage = (ev: MessageEvent<MainToWorker>) => {
  const msg = ev.data;
  if (!msg || msg.type !== 'run' || started) return;
  started = true;
  post({ type: 'started' });
  run(msg).catch((err: unknown) => post({ type: 'error', error: errorText(err) }));
};

self.addEventListener('unhandledrejection', (ev) => {
  post({ type: 'error', error: errorText(ev.reason) });
});
