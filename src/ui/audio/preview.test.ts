import { describe, expect, it } from 'vitest';
import { artistNames, normalize, pickPreview, versionPart } from './preview';

const clip = (id: string) => `https://audio-ssl.itunes.apple.com/itunes-assets/x/${id}.m4a`;
const page = (id: string) => `https://music.apple.com/in/album/x/${id}`;
const r = (trackName: string, artistName: string, id: string) => ({
  kind: 'song',
  trackName,
  artistName,
  previewUrl: clip(id),
  trackViewUrl: page(id),
});

describe('normalize', () => {
  it('drops brackets, feat. parts, dashes, accents and punctuation', () => {
    expect(normalize('Kesariya (From "Brahmastra")')).toBe('kesariya');
    expect(normalize('Despacito - Remix')).toBe('despacito');
    expect(normalize('Senorita feat. Camila')).toBe('senorita');
    expect(normalize('Señorita')).toBe('senorita');
  });
});

describe('artistNames', () => {
  it('splits credits', () => {
    expect(artistNames('Pritam, Arijit Singh & Amitabh Bhattacharya')).toEqual(['pritam', 'arijit singh', 'amitabh bhattacharya']);
  });
});

describe('versionPart', () => {
  it('returns bracketed and dashed extras', () => {
    expect(versionPart('Tum Hi Ho (Remix)')).toContain('remix');
    expect(versionPart('Song - Live at X')).toContain('live');
    expect(versionPart('Live Forever')).toBe('');
  });
});

describe('pickPreview', () => {
  it('prefers the plain original over a soundtrack-tagged copy and skips remixes', () => {
    const got = pickPreview(
      [
        r('Kesariya (Remix)', 'Arijit Singh', 'remix'),
        r('Kesariya (From "Brahmastra")', 'Pritam, Arijit Singh & Amitabh Bhattacharya', 'ost'),
        r('Kesariya', 'Pritam, Arijit Singh & Amitabh Bhattacharya', 'plain'),
      ],
      'Kesariya',
      'Arijit Singh',
    );
    expect(got).toEqual({ url: clip('plain'), pageUrl: page('plain') });
  });

  it('needs a shared artist', () => {
    expect(pickPreview([r('Blinding Lights', 'Some Cover Band', 'cover')], 'Blinding Lights', 'The Weeknd')).toBeNull();
  });

  it('rejects karaoke and live versions unless asked for', () => {
    expect(pickPreview([r('Tum Hi Ho (Karaoke Version)', 'Arijit Singh', 'k')], 'Tum Hi Ho', 'Arijit Singh')).toBeNull();
    expect(pickPreview([r('Yellow - Live', 'Coldplay', 'l')], 'Yellow', 'Coldplay')).toBeNull();
    expect(pickPreview([r('Yellow - Live', 'Coldplay', 'l')], 'Yellow - Live', 'Coldplay')?.url).toBe(clip('l'));
  });

  it('accepts a near title only when nothing exact exists', () => {
    const near = r('Naatu Naatu From RRR', 'Rahul Sipligunj & Kaala Bhairava', 'near');
    expect(pickPreview([near], 'Naatu Naatu', 'Rahul Sipligunj')?.url).toBe(clip('near'));
    const exact = r('Naatu Naatu', 'Rahul Sipligunj', 'exact');
    expect(pickPreview([near, exact], 'Naatu Naatu', 'Rahul Sipligunj')?.url).toBe(clip('exact'));
  });

  it('ignores clips and pages from unexpected hosts', () => {
    const bad = { kind: 'song', trackName: 'Yellow', artistName: 'Coldplay', previewUrl: 'https://evil.example/x.m4a', trackViewUrl: page('x') };
    expect(pickPreview([bad], 'Yellow', 'Coldplay')).toBeNull();
    const badPage = { ...r('Yellow', 'Coldplay', 'y'), trackViewUrl: 'https://evil.example/' };
    expect(pickPreview([badPage], 'Yellow', 'Coldplay')).toEqual({ url: clip('y'), pageUrl: '' });
  });
});
