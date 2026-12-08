/// <reference lib="webworker" />
/**
 * Pipeline Web Worker: reads the upload, parses it, and (after the Setup screen) applies merges,
 * filters the year, computes stats, builds the AI input and the instant rules AI results. The parsed RawChat stays here between
 * steps; only summaries, stats and the AI samples are posted back.
 *
 * Privacy: nothing is logged, stored or fetched. Error messages are user-safe (see toErrorPayload).
 */
import { PipelineError, buildWrapped, loadChat, reparseChat, summariseChat, toErrorPayload, type LoadedChat } from './pipelineCore';
import { loadAiContent } from '../ai/load';
import type { MainToPipeline, PipelineStage, PipelineToMain } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

let loaded: LoadedChat | null = null;

function post(msg: PipelineToMain): void {
  self.postMessage(msg);
}

async function handle(msg: MainToPipeline): Promise<void> {
  const progress = (stage: PipelineStage) => post({ type: 'progress', id: msg.id, stage });
  try {
    switch (msg.type) {
      case 'load': {
        loaded = null;
        loaded = await loadChat(msg.file, msg.fileName, progress);
        progress('summarising');
        post({ type: 'parsed', id: msg.id, summary: summariseChat(loaded) });
        break;
      }
      case 'reparse': {
        if (!loaded) throw new PipelineError('no-chat-loaded');
        loaded = reparseChat(loaded, msg.dateOrder, progress);
        progress('summarising');
        post({ type: 'parsed', id: msg.id, summary: summariseChat(loaded) });
        break;
      }
      case 'build': {
        if (!loaded) throw new PipelineError('no-chat-loaded');
        // the song catalogue is a lazy chunk: load it here so the rules AI runs off the main thread (H1)
        const aiContent = await loadAiContent();
        const result = buildWrapped(loaded.raw, msg.senderMap, msg.year, { onProgress: progress, aiContent });
        post({ type: 'built', id: msg.id, result });
        break;
      }
      default:
        break;
    }
  } catch (err) {
    post({ type: 'error', id: msg.id, ...toErrorPayload(err) });
  }
}

// Requests are handled one at a time, in order.
let queue: Promise<void> = Promise.resolve();
self.onmessage = (ev: MessageEvent<MainToPipeline>) => {
  const msg = ev.data;
  queue = queue.then(() => handle(msg));
};
