/**
 * String helpers for the @font-face CSS that html-to-image embeds into the card SVG.
 *
 * `getFontEmbedCSS` returns every unicode-range subset of every font family the skin uses
 * (latin, latin-ext, cyrillic, greek, vietnamese, devanagari...), each as a base64 data URL.
 * The SVG is rebuilt for every render, so per card we keep only the faces whose unicode-range
 * covers a character the card actually shows. Faces that still point at a URL (a failed or
 * cross-origin fetch) are dropped: an SVG image could not load them anyway.
 */

export type CodeRange = readonly [number, number];

/** "U+0000-00FF, U+0131, U+4??" -> [[0, 255], [305, 305], [1024, 1279]] */
export function parseUnicodeRange(value: string): CodeRange[] {
  const out: CodeRange[] = [];
  for (const raw of value.split(',')) {
    const part = raw.trim().replace(/^u\+/i, '');
    if (!part) continue;
    let lo: number;
    let hi: number;
    if (part.includes('?')) {
      lo = parseInt(part.replace(/\?/g, '0'), 16);
      hi = parseInt(part.replace(/\?/g, 'F'), 16);
    } else if (part.includes('-')) {
      const [a = '', b = ''] = part.split('-');
      lo = parseInt(a, 16);
      hi = parseInt(b, 16);
    } else {
      lo = parseInt(part, 16);
      hi = lo;
    }
    if (Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi) out.push([lo, hi]);
  }
  return out;
}

/** Splits CSS into its @font-face blocks (data URLs never contain a closing brace). */
export function splitFontFaces(css: string): string[] {
  return css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
}

/** True when the face has at least one url() and every url() is an embedded data URL. */
export function isEmbeddedFace(rule: string): boolean {
  const urls = Array.from(rule.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g), (m) => (m[2] ?? '').trim());
  return urls.length > 0 && urls.every((u) => /^data:/i.test(u));
}

/** Keeps only fully embedded faces. */
export function keepEmbeddedFaces(css: string): string {
  return splitFontFaces(css).filter(isEmbeddedFace).join('\n');
}

/** Code points shown by `text`, including its upper-case form (labels use text-transform). */
export function codePoints(text: string): Set<number> {
  const set = new Set<number>();
  for (const s of [text, text.toUpperCase()]) {
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      if (cp !== undefined) set.add(cp);
    }
  }
  return set;
}

/** Keeps the faces without a unicode-range, and those whose range covers a character of `text`. */
export function trimFontCss(css: string, text: string): string {
  const cps = codePoints(text);
  return splitFontFaces(css)
    .filter((rule) => {
      const m = /unicode-range\s*:\s*([^;}]+)/i.exec(rule);
      if (!m) return true;
      const ranges = parseUnicodeRange(m[1] ?? '');
      if (!ranges.length) return true;
      for (const cp of cps) {
        for (const [lo, hi] of ranges) if (cp >= lo && cp <= hi) return true;
      }
      return false;
    })
    .join('\n');
}
