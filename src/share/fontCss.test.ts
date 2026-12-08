import { describe, expect, it } from 'vitest';
import { codePoints, isEmbeddedFace, keepEmbeddedFaces, parseUnicodeRange, splitFontFaces, trimFontCss } from './fontCss';

const DATA = 'data:font/woff2;base64,d09GMgABAAAAA+/=';
const face = (family: string, range: string | null, url = DATA) =>
  `@font-face { font-family: "${family}"; font-weight: 100 900; src: url("${url}") format("woff2-variations");${range ? ` unicode-range: ${range};` : ''} }`;

const LATIN = face('Inter Variable', 'U+0000-00FF, U+0131, U+0152-0153, U+2000-206F');
const CYRILLIC = face('Inter Variable', 'U+0301, U+0400-045F, U+0490-0491');
const DEVA = face('Noto Sans Devanagari Variable', 'U+0900-097F, U+1CD0-1CF9, U+200C-200D');
const NO_RANGE = face('Fraunces Variable', null);

describe('parseUnicodeRange', () => {
  it('parses single points, ranges and wildcards', () => {
    expect(parseUnicodeRange('U+0000-00FF, U+0131,u+4??')).toEqual([
      [0, 255],
      [0x131, 0x131],
      [0x400, 0x4ff],
    ]);
  });
  it('ignores junk', () => {
    expect(parseUnicodeRange(' , U+zz, U+20-10')).toEqual([]);
  });
});

describe('splitFontFaces / isEmbeddedFace', () => {
  it('splits joined rules', () => {
    expect(splitFontFaces([LATIN, CYRILLIC, DEVA].join('\n'))).toHaveLength(3);
  });
  it('keeps only faces whose every url is a data URL', () => {
    const remote = face('Inter Variable', 'U+0000-00FF', 'https://fonts.example.com/inter.woff2');
    const relative = face('Inter Variable', 'U+0000-00FF', '/assets/inter.woff2');
    const empty = face('Inter Variable', 'U+0000-00FF', '');
    expect(isEmbeddedFace(LATIN)).toBe(true);
    expect(isEmbeddedFace(remote)).toBe(false);
    expect(isEmbeddedFace(relative)).toBe(false);
    expect(isEmbeddedFace(empty)).toBe(false);
    expect(keepEmbeddedFaces([LATIN, remote, relative, DEVA].join('\n'))).toBe([LATIN, DEVA].join('\n'));
  });
});

describe('trimFontCss', () => {
  const all = [LATIN, CYRILLIC, DEVA, NO_RANGE].join('\n');
  it('keeps only the subsets the card text needs', () => {
    expect(trimFontCss(all, 'You sent 1,204 messages')).toBe([LATIN, NO_RANGE].join('\n'));
  });
  it('keeps the Devanagari subset for Devanagari text', () => {
    const out = trimFontCss(all, 'Hey \u{0930}\u{093E}\u{0939}\u{0941}\u{0932}.');
    expect(out).toContain('Noto Sans Devanagari Variable');
    expect(out).not.toContain('U+0400-045F');
  });
  it('keeps the latin subset for the mask bullet', () => {
    expect(trimFontCss(LATIN, '\u{2022}')).toBe(LATIN);
  });
  it('returns an empty string when nothing is needed', () => {
    expect(trimFontCss([CYRILLIC, DEVA].join('\n'), 'abc')).toBe('');
  });
});

describe('codePoints', () => {
  it('includes the upper-case form (labels use text-transform)', () => {
    const cps = codePoints('\u{00DF}');
    expect(cps.has(0xdf)).toBe(true);
    expect(cps.has('S'.codePointAt(0)!)).toBe(true);
  });
  it('keeps astral characters whole', () => {
    expect(codePoints('\u{1F525}').has(0x1f525)).toBe(true);
  });
});
