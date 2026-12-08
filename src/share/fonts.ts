/**
 * Fonts for the export.
 *
 * An SVG foreignObject image can't use the page's web fonts, so html-to-image needs @font-face
 * rules with the font files inlined as data URLs. That CSS is built once per skin with
 * `getFontEmbedCSS` on a small probe (one element per type style: display, accent, body, mono)
 * and cached for the session. Every fetch is same-origin only (the fonts are self-hosted by
 * @fontsource and bundled by Vite); a cross-origin URL would be rejected by `mode: same-origin`
 * (and by the CSP), and any face left un-embedded is dropped.
 */
import { getFontEmbedCSS } from 'html-to-image';
import type { SkinId } from '../ui/skins';
import { keepEmbeddedFaces } from './fontCss';

export const SAME_ORIGIN_FETCH: RequestInit = { mode: 'same-origin', credentials: 'same-origin', cache: 'force-cache' };

/** Type styles the cards use; together they name every font family a skin needs. */
const PROBE_CLASSES = ['', 'display', 'display accent', 'body', 'mono', 'chip mono', 'quote'];

const cache = new Map<SkinId, Promise<string>>();

/** Embedded @font-face CSS for a skin (cached; a failure is not cached and yields ''). */
export function fontCssForSkin(skin: SkinId, host: HTMLElement): Promise<string> {
  let p = cache.get(skin);
  if (!p) {
    p = buildFontCss(skin, host).catch(() => {
      cache.delete(skin);
      return '';
    });
    cache.set(skin, p);
  }
  return p;
}

async function buildFontCss(skin: SkinId, host: HTMLElement): Promise<string> {
  const probe = document.createElement('div');
  probe.dataset.skin = skin;
  for (const cls of PROBE_CLASSES) {
    const el = document.createElement('span');
    if (cls) el.className = cls;
    el.textContent = 'Aa';
    probe.appendChild(el);
  }
  host.appendChild(probe);
  try {
    const css = await getFontEmbedCSS(probe, { fetchRequestInit: SAME_ORIGIN_FETCH, cacheBust: false });
    return keepEmbeddedFaces(css);
  } finally {
    probe.remove();
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(undefined), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(undefined);
      },
    );
  });
}

/**
 * Waits for `document.fonts.ready` and explicitly loads every font the mounted card uses
 * (the skin's display face included) for the card's own text, so the right unicode-range
 * subsets are in. Never blocks for more than `timeoutMs`.
 */
export async function waitForFonts(node: HTMLElement, timeoutMs = 4000): Promise<void> {
  const fonts = document.fonts as FontFaceSet | undefined;
  if (!fonts) return;
  const text = (node.textContent ?? '').slice(0, 2000) || 'Aa';
  const shorthands = new Set<string>();
  for (const el of [node, ...Array.from(node.querySelectorAll<HTMLElement>('*'))]) {
    const cs = getComputedStyle(el);
    if (cs.fontFamily) shorthands.add(`${cs.fontStyle} ${cs.fontWeight} 32px ${cs.fontFamily}`);
  }
  const loads = Array.from(shorthands, (f) => fonts.load(f, text).catch(() => []));
  await withTimeout(Promise.all([fonts.ready, ...loads]), timeoutMs);
  await withTimeout(fonts.ready, timeoutMs);
}
