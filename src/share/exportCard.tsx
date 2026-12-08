/**
 * Renders one story card to a 1080x1920 PNG.
 *
 *  1. A fresh copy of the card is mounted OFF-SCREEN (not the live, scaled view) with
 *     `still: true` (final values, no motion, no sound) in a fixed 360x640 frame that carries the
 *     same data-skin attribute, palette variables and ink colour as the live frame. It gets the
 *     same StoryCtx object as the live story, so the "Show message text" toggle, masked numbers
 *     and the AI results currently showing (model or rules) are exactly what the viewer sees.
 *  2. Fonts: document.fonts.ready plus an explicit load of every face the card uses; the
 *     embedded @font-face CSS is built once per skin (same-origin only) and trimmed per card.
 *  3. Background: one frame of the WebGL field at 1080x1920 (see field.ts), painted into the
 *     output canvas.
 *  4. Card layer: html-to-image toCanvas at pixelRatio 3 with a transparent background (toPng
 *     is toCanvas + toDataURL, so this is the same render without an extra decode). WebKit and
 *     Gecko get a throwaway warm-up render first; a blank layer is retried.
 *  5. The layer is drawn over the background at exactly 1080x1920 (scaling it if a browser
 *     returned another size), encoded, and the PNG header is checked for 1080x1920.
 * Exports run one at a time, and the off-screen node and every canvas are released afterwards.
 */
import { toCanvas } from 'html-to-image';
import type { CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { paletteFor, regionMask } from '../ui/skins';
import { CardEnvContext, type CardEnv } from '../ui/story/kit';
import type { CardSpec, StoryCtx } from '../ui/story/types';
import { paintBackground, type BackgroundSource } from './field';
import { shareFileName } from './filename';
import { trimFontCss } from './fontCss';
import { SAME_ORIGIN_FETCH, fontCssForSkin, waitForFonts } from './fonts';
import { EXPORT_HEIGHT, EXPORT_WIDTH, LOGICAL_HEIGHT, LOGICAL_WIDTH, PIXEL_RATIO, hasVisiblePixels, needsWarmupRender, pngDimensions } from './quirks';

type CaptureOptions = NonNullable<Parameters<typeof toCanvas>[1]>;

export interface ExportRequest {
  /** The live story's context, passed through unchanged (never a modified copy). */
  ctx: StoryCtx;
  cards: CardSpec[];
  index: number;
}

export interface ExportedCard {
  blob: Blob;
  fileName: string;
  width: number;
  height: number;
  background: BackgroundSource;
}

export type ExportFailure = 'no-card' | 'no-canvas' | 'blank' | 'encode' | 'size';

export class ExportError extends Error {
  readonly reason: ExportFailure;
  constructor(reason: ExportFailure) {
    super(`Card export failed (${reason})`);
    this.name = 'ExportError';
    this.reason = reason;
  }
}

/** Same seed as the live story's field. */
const FIELD_SEED = 3.7;
const noop = () => undefined;

function ExportFrame({ ctx, card, index, total }: { ctx: StoryCtx; card: CardSpec; index: number; total: number }) {
  const skin = ctx.skin;
  const pal = paletteFor(skin, index);
  const env: CardEnv = { still: true, beat: ctx.beat, skin: skin.id, region: card.field, index, total, interact: noop, sfx: noop };
  const style = {
    '--ink': skin.ink,
    '--muted': skin.muted,
    '--accent': pal.accent,
    '--panel': skin.panel,
    '--line': skin.panel,
    '--bg': pal.bg ?? skin.bg,
    position: 'relative',
    overflow: 'hidden',
    width: LOGICAL_WIDTH,
    height: LOGICAL_HEIGHT,
    color: skin.ink,
  } as CSSProperties;
  const Comp = card.Component;
  return (
    <div data-skin={skin.id} className="story-frame" style={style}>
      <CardEnvContext.Provider value={env}>
        <div className="absolute inset-0">
          <Comp ctx={ctx} still />
        </div>
      </CardEnvContext.Provider>
    </div>
  );
}

let queue: Promise<unknown> = Promise.resolve();

/** Exports a card; calls are queued so only one export (and one set of canvases) exists at a time. */
export function exportCard(req: ExportRequest): Promise<ExportedCard> {
  const run = queue.then(() => renderCard(req));
  queue = run.catch(() => undefined);
  return run;
}

/** One animation frame, or 100 ms if rAF is throttled (background tab). */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, 100);
    requestAnimationFrame(() => {
      clearTimeout(t);
      resolve();
    });
  });
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Frees a canvas's backing store now (iOS Safari counts canvas memory until GC). */
function release(c: HTMLCanvasElement): void {
  c.width = 0;
  c.height = 0;
}

/** False when the captured layer is fully transparent (the WebKit blank first render). */
function layerHasContent(layer: HTMLCanvasElement): boolean {
  const probe = makeCanvas(90, 160);
  try {
    const p = probe.getContext('2d', { willReadFrequently: true });
    if (!p) return true;
    p.drawImage(layer, 0, 0, 90, 160);
    return hasVisiblePixels(p.getImageData(0, 0, 90, 160).data);
  } catch {
    return true;
  } finally {
    release(probe);
  }
}

function encodePng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b && b.size > 0 ? resolve(b) : reject(new ExportError('encode'))), 'image/png');
  });
}

async function captureLayer(node: HTMLElement, fontCss: string, track: HTMLCanvasElement[]): Promise<HTMLCanvasElement> {
  const opts: CaptureOptions = {
    width: LOGICAL_WIDTH,
    height: LOGICAL_HEIGHT,
    canvasWidth: LOGICAL_WIDTH,
    canvasHeight: LOGICAL_HEIGHT,
    pixelRatio: PIXEL_RATIO,
    // always a string ('' when nothing matched) so html-to-image never fetches fonts by itself
    fontEmbedCSS: fontCss,
    cacheBust: false,
    skipAutoScale: true,
    fetchRequestInit: SAME_ORIGIN_FETCH,
  };
  if (needsWarmupRender(navigator.userAgent)) {
    // same SVG at 1x: WebKit decodes the embedded fonts, the real render below then has them
    try {
      release(await toCanvas(node, { ...opts, pixelRatio: 1 }));
    } catch {
      /* the real render reports errors */
    }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const layer = await toCanvas(node, opts);
    track.push(layer);
    if (layerHasContent(layer)) return layer;
    release(layer);
    await nextFrame();
  }
  throw new ExportError('blank');
}

async function renderCard({ ctx, cards, index }: ExportRequest): Promise<ExportedCard> {
  const card = cards[index];
  if (!card) throw new ExportError('no-card');
  const skin = ctx.skin;
  const pal = paletteFor(skin, index);

  // Off-screen host. The offset lives on the host, not on the captured node, so the clone
  // html-to-image makes sits at 0,0 inside its SVG.
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${LOGICAL_WIDTH}px;height:${LOGICAL_HEIGHT}px;overflow:hidden;pointer-events:none;`;
  const mount = document.createElement('div');
  host.appendChild(mount);
  document.body.appendChild(host);
  const root = createRoot(mount);
  const canvases: HTMLCanvasElement[] = [];
  try {
    flushSync(() => root.render(<ExportFrame ctx={ctx} card={card} index={index} total={cards.length} />));
    const node = mount.firstElementChild;
    if (!(node instanceof HTMLElement)) throw new ExportError('no-card');
    await nextFrame();
    await nextFrame();
    await waitForFonts(node);
    const fontCss = trimFontCss(await fontCssForSkin(skin.id, host), node.textContent ?? '');

    const out = makeCanvas(EXPORT_WIDTH, EXPORT_HEIGHT);
    canvases.push(out);
    const o = out.getContext('2d');
    if (!o) throw new ExportError('no-canvas');
    const background = paintBackground(o, EXPORT_WIDTH, EXPORT_HEIGHT, {
      mode: skin.mode,
      bg: pal.bg ?? skin.bg,
      stops: pal.stops,
      mask: regionMask(card.field),
      strength: card.field === 'full' ? skin.fullStrength : 1,
      pitch: skin.pitch,
      seed: FIELD_SEED,
      time: FIELD_SEED * 13.1 + index * 9.1,
      logicalWidth: LOGICAL_WIDTH,
    });

    const layer = await captureLayer(node, fontCss, canvases);
    // pixelRatio 3 gives 1080x1920; anything else a browser returns is scaled to fit here
    o.drawImage(layer, 0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);
    release(layer);
    if (out.width !== EXPORT_WIDTH || out.height !== EXPORT_HEIGHT) throw new ExportError('size');

    const blob = await encodePng(out);
    const dims = pngDimensions(new Uint8Array(await blob.slice(0, 24).arrayBuffer()));
    if (!dims || dims.width !== EXPORT_WIDTH || dims.height !== EXPORT_HEIGHT) throw new ExportError('size');
    return {
      blob,
      width: dims.width,
      height: dims.height,
      background,
      fileName: shareFileName({ kind: ctx.kind, year: ctx.stats.year, cardId: card.id, member: ctx.member }),
    };
  } finally {
    root.unmount();
    host.remove();
    for (const c of canvases) release(c);
  }
}
