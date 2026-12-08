/**
 * Hands a finished PNG to the user: the native share sheet when the browser can share files,
 * otherwise a plain download. Cancelling the share sheet does nothing; any other share failure
 * (no user activation left, permission policy, target error) falls back to the download.
 */

export type ShareOutcome = 'shared' | 'cancelled' | 'downloaded';

/** The slice of `navigator` this module uses (mockable in tests). */
export interface ShareNavigator {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data?: ShareData) => boolean;
}

/** True when `navigator.share` exists and `navigator.canShare` accepts these files. */
export function canShareFiles(nav: ShareNavigator | null | undefined, files: File[]): boolean {
  if (!nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false;
  try {
    return nav.canShare({ files }) === true;
  } catch {
    return false;
  }
}

/** Used for the button's icon and label only; the real decision is made per file. */
export function canShareImages(nav: ShareNavigator | null | undefined = globalThis.navigator): boolean {
  try {
    return canShareFiles(nav, [new File([new Uint8Array(8)], 'card.png', { type: 'image/png' })]);
  } catch {
    return false;
  }
}

export function isAbortError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError';
}

export interface DeliverOptions {
  /** Share-sheet title (no chat content). */
  title: string;
  nav?: ShareNavigator | null;
  download: (file: File) => void;
}

export async function deliverFile(file: File, { title, nav, download }: DeliverOptions): Promise<ShareOutcome> {
  if (nav && canShareFiles(nav, [file])) {
    try {
      // called as a method: an unbound navigator.share throws "Illegal invocation"
      await nav.share!({ files: [file], title });
      return 'shared';
    } catch (e) {
      if (isAbortError(e)) return 'cancelled';
      // NotAllowedError (the tap's user activation ran out while rendering), DataError, ...
    }
  }
  download(file);
  return 'downloaded';
}

/** How long a download's object URL stays alive (iOS asks before saving; revoking early breaks it). */
const REVOKE_AFTER_MS = 60_000;

/** Saves a file through a temporary `<a download>`; the object URL is revoked afterwards. */
export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
  }
}
