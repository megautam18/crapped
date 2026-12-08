import { describe, expect, it } from 'vitest';
import { EXPORT_HEIGHT, EXPORT_WIDTH, hasVisiblePixels, needsWarmupRender, pngDimensions } from './quirks';

const UA = {
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
};

describe('needsWarmupRender', () => {
  it('warms up WebKit (every iOS browser) and Gecko', () => {
    expect(needsWarmupRender(UA.iosSafari)).toBe(true);
    expect(needsWarmupRender(UA.iosChrome)).toBe(true);
    expect(needsWarmupRender(UA.macSafari)).toBe(true);
    expect(needsWarmupRender(UA.firefox)).toBe(true);
  });
  it('skips it on Blink', () => {
    expect(needsWarmupRender(UA.chrome)).toBe(false);
    expect(needsWarmupRender(UA.androidChrome)).toBe(false);
    expect(needsWarmupRender(UA.edge)).toBe(false);
  });
});

describe('hasVisiblePixels', () => {
  it('looks at alpha only', () => {
    expect(hasVisiblePixels(new Uint8ClampedArray([255, 255, 255, 0, 0, 0, 0, 0]))).toBe(false);
    expect(hasVisiblePixels(new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 1]))).toBe(true);
    expect(hasVisiblePixels([])).toBe(false);
  });
});

describe('pngDimensions', () => {
  const header = (w: number, h: number, type = 'IHDR') => {
    const b = new Uint8Array(33);
    b.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
    const v = new DataView(b.buffer);
    v.setUint32(8, 13);
    for (let i = 0; i < 4; i++) b[12 + i] = type.charCodeAt(i);
    v.setUint32(16, w);
    v.setUint32(20, h);
    return b;
  };
  it('reads the IHDR size', () => {
    expect(pngDimensions(header(EXPORT_WIDTH, EXPORT_HEIGHT))).toEqual({ width: 1080, height: 1920 });
    expect(pngDimensions(header(720, 1280))).toEqual({ width: 720, height: 1280 });
  });
  it('rejects non-PNG data', () => {
    expect(pngDimensions(new Uint8Array(10))).toBeNull();
    const jpeg = header(1080, 1920);
    jpeg[0] = 0xff;
    expect(pngDimensions(jpeg)).toBeNull();
    expect(pngDimensions(header(1080, 1920, 'IDAT'))).toBeNull();
  });
  it('exports at 1080x1920', () => {
    expect([EXPORT_WIDTH, EXPORT_HEIGHT]).toEqual([1080, 1920]);
  });
});
