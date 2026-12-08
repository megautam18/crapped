/**
 * Export a card and hand it to the user (share sheet, or download as the fallback).
 *
 * The export code (exportCard, the field snapshot, font embedding and html-to-image) is a
 * separate chunk loaded on demand, so it stays out of the main bundle. `loadExporter` is
 * memoised and called early (idle time after a story opens, and on pointerdown / hover / focus
 * of the share button) so a tap doesn't spend its user activation, which `navigator.share`
 * needs, downloading code.
 */
import { deliverFile, downloadFile, type ShareNavigator, type ShareOutcome } from './deliver';
import type { ExportRequest } from './exportCard';
import { shareTitle } from './filename';

type Exporter = typeof import('./exportCard');

let loading: Promise<Exporter> | null = null;

/** Loads the export chunk once. A failed load (offline, new deploy) is retried on the next call. */
export function loadExporter(): Promise<Exporter> {
  if (!loading) {
    loading = import('./exportCard').catch((e: unknown) => {
      loading = null;
      throw e;
    });
  }
  return loading;
}

/** Fire-and-forget warm-up for event handlers and idle callbacks. */
export function prefetchExporter(): void {
  loadExporter().catch(() => undefined);
}

export async function shareCard(req: ExportRequest, nav: ShareNavigator | null = globalThis.navigator ?? null): Promise<ShareOutcome> {
  const { exportCard } = await loadExporter();
  const card = await exportCard(req);
  const file = new File([card.blob], card.fileName, { type: 'image/png', lastModified: Date.now() });
  return deliverFile(file, { title: shareTitle(req.ctx.stats.year), nav, download: downloadFile });
}
