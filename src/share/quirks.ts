/**
 * Export geometry and browser-quirk helpers (pure, unit-tested).
 */

/** Logical card size: every card is laid out in this frame. */
export const LOGICAL_WIDTH = 360;
export const LOGICAL_HEIGHT = 640;
export const PIXEL_RATIO = 3;
/** Output PNG size. */
export const EXPORT_WIDTH = LOGICAL_WIDTH * PIXEL_RATIO; // 1080
export const EXPORT_HEIGHT = LOGICAL_HEIGHT * PIXEL_RATIO; // 1920

/**
 * WebKit (Safari, and every iOS browser, which all use WebKit) often draws the first SVG
 * foreignObject render before its embedded fonts are ready, giving a blank or fallback-font
 * image. Gecko has a similar first-render race. Those get a throwaway warm-up render first.
 * Blink (desktop and Android Chrome, Edge, Samsung Internet) does not need it.
 */
export function needsWarmupRender(userAgent: string): boolean {
  if (/(?:CriOS|FxiOS|EdgiOS)\//.test(userAgent)) return true;
  return !/(?:Chrome|Chromium)\//.test(userAgent);
}

/** True when any pixel in RGBA data has non-zero alpha. */
export function hasVisiblePixels(rgba: ArrayLike<number>): boolean {
  for (let i = 3; i < rgba.length; i += 4) if ((rgba[i] ?? 0) > 0) return true;
  return false;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Reads width and height from a PNG's IHDR chunk (first 24 bytes), or null if it isn't a PNG. */
export function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) if (bytes[i] !== PNG_SIGNATURE[i]) return null;
  if (String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== 'IHDR') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
