import { describe, expect, it, vi } from 'vitest';
import { canShareFiles, canShareImages, deliverFile, isAbortError, type ShareNavigator } from './deliver';

const png = () => new File([new Uint8Array([137, 80, 78, 71])], 'wrapped-2026-group-intro.png', { type: 'image/png' });

function nav(opts: { canShare?: boolean | 'throws' | 'missing'; share?: 'ok' | 'abort' | 'not-allowed' | 'type-error' | 'missing' }): ShareNavigator & {
  share: ReturnType<typeof vi.fn> | undefined;
} {
  const n: { share?: ReturnType<typeof vi.fn>; canShare?: ReturnType<typeof vi.fn> } = {};
  if (opts.share !== 'missing') {
    n.share = vi.fn(function (this: unknown) {
      // a real navigator.share throws "Illegal invocation" when called unbound
      if (this !== n) return Promise.reject(new TypeError('Illegal invocation'));
      switch (opts.share) {
        case 'abort':
          return Promise.reject(new DOMException('Share canceled', 'AbortError'));
        case 'not-allowed':
          return Promise.reject(new DOMException('Must be handling a user gesture', 'NotAllowedError'));
        case 'type-error':
          return Promise.reject(new TypeError('bad data'));
        default:
          return Promise.resolve();
      }
    });
  }
  if (opts.canShare !== 'missing') {
    n.canShare = vi.fn(() => {
      if (opts.canShare === 'throws') throw new TypeError('nope');
      return opts.canShare ?? true;
    });
  }
  return n as ShareNavigator & { share: ReturnType<typeof vi.fn> | undefined };
}

describe('canShareFiles', () => {
  it('needs both share and a canShare that accepts the files', () => {
    expect(canShareFiles(nav({}), [png()])).toBe(true);
    expect(canShareFiles(nav({ canShare: false }), [png()])).toBe(false);
    expect(canShareFiles(nav({ canShare: 'missing' }), [png()])).toBe(false);
    expect(canShareFiles(nav({ share: 'missing' }), [png()])).toBe(false);
    expect(canShareFiles(nav({ canShare: 'throws' }), [png()])).toBe(false);
    expect(canShareFiles(undefined, [png()])).toBe(false);
    expect(canShareFiles(null, [png()])).toBe(false);
  });
  it('canShareImages asks about a PNG file', () => {
    const n = nav({});
    expect(canShareImages(n)).toBe(true);
    const arg = (n.canShare as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ShareData;
    expect(arg.files?.[0]?.type).toBe('image/png');
    expect(canShareImages({})).toBe(false);
  });
});

describe('isAbortError', () => {
  it('matches only AbortError', () => {
    expect(isAbortError(new DOMException('x', 'AbortError'))).toBe(true);
    expect(isAbortError(new DOMException('x', 'NotAllowedError'))).toBe(false);
    expect(isAbortError(new Error('AbortError'))).toBe(false);
    expect(isAbortError(null)).toBe(false);
    expect(isAbortError('AbortError')).toBe(false);
  });
});

describe('deliverFile', () => {
  it('shares the file with a title when the browser can share files', async () => {
    const n = nav({});
    const download = vi.fn();
    const file = png();
    await expect(deliverFile(file, { title: 'Chat Wrapped 2026', nav: n, download })).resolves.toBe('shared');
    expect(n.share).toHaveBeenCalledWith({ files: [file], title: 'Chat Wrapped 2026' });
    expect(download).not.toHaveBeenCalled();
  });

  it('downloads when canShare rejects files', async () => {
    const n = nav({ canShare: false });
    const download = vi.fn();
    await expect(deliverFile(png(), { title: 't', nav: n, download })).resolves.toBe('downloaded');
    expect(n.share).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('downloads when there is no Web Share API', async () => {
    const download = vi.fn();
    await expect(deliverFile(png(), { title: 't', nav: {}, download })).resolves.toBe('downloaded');
    await expect(deliverFile(png(), { title: 't', nav: null, download })).resolves.toBe('downloaded');
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('does nothing when the user cancels the share sheet (AbortError)', async () => {
    const download = vi.fn();
    await expect(deliverFile(png(), { title: 't', nav: nav({ share: 'abort' }), download })).resolves.toBe('cancelled');
    expect(download).not.toHaveBeenCalled();
  });

  it('falls back to download on other share errors', async () => {
    for (const share of ['not-allowed', 'type-error'] as const) {
      const download = vi.fn();
      const file = png();
      await expect(deliverFile(file, { title: 't', nav: nav({ share }), download })).resolves.toBe('downloaded');
      expect(download).toHaveBeenCalledWith(file);
    }
  });
});
