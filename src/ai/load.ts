/**
 * Loads the AI content (vibes + the lazily bundled song catalogue). Safe to import from any
 * thread: the pipeline worker uses it to compute the instant rules results, the main thread to
 * hand the content to the AI worker. Never rejects (an unloadable catalogue means no songs).
 */
import type { AiContent } from './content';
import { AI_VIBES } from './data';
import { loadSongCatalogue } from './songs';

export async function loadAiContent(): Promise<AiContent> {
  const songs = await loadSongCatalogue().catch(() => []);
  return { vibes: AI_VIBES, songs: { version: 1, songs } };
}
