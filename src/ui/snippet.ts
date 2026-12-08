/**
 * Message snippets, shared by the intro card and the saved Wrapped file so the file stores
 * exactly what the card shows and nothing more. No imports: safe to use from workers and tests.
 */

/** Graphemes of the first-message quote on the member intro card (plus an ellipsis when cut). */
export const FIRST_TEXT_SNIPPET = 70;
/** Validator cap for a saved first-message text, in graphemes: the snippet plus slack. */
export const FIRST_TEXT_MAX = 80;
/** Hard cap in UTF-16 units: one grapheme can hide hundreds of combining marks. */
export const FIRST_TEXT_MAX_UNITS = FIRST_TEXT_MAX * 8;

type SegmenterCtor = new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> };

/** Splits text into user-perceived characters (keeps emoji sequences intact when Intl.Segmenter exists). */
export function graphemes(text: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  if (Seg) {
    const out: string[] = [];
    for (const s of new Seg(undefined, { granularity: 'grapheme' }).segment(text)) out.push(s.segment);
    return out;
  }
  return Array.from(text);
}

/**
 * Short single-line snippet: whitespace collapsed, cut at `max` characters (on a word
 * boundary when possible) with an ellipsis.
 */
export function truncateSnippet(text: string, max = 60): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = graphemes(flat);
  if (chars.length <= max) return flat;
  let cut = chars.slice(0, max).join('');
  const space = cut.lastIndexOf(' ');
  if (space > max * 0.6) cut = cut.slice(0, space);
  return `${cut.replace(/[\s.,;:!?-]+$/u, '')}\u{2026}`;
}

/**
 * The first-message quote exactly as the intro card shows it. Text whose graphemes are
 * unusually long (stacked combining marks) is cut further so it always fits
 * FIRST_TEXT_MAX_UNITS; '' when nothing fits.
 */
export function firstTextSnippet(text: string): string {
  const s = truncateSnippet(text, FIRST_TEXT_SNIPPET);
  if (s.length <= FIRST_TEXT_MAX_UNITS) return s;
  let out = '';
  for (const g of graphemes(s)) {
    if (out.length + g.length + 1 > FIRST_TEXT_MAX_UNITS) break;
    out += g;
  }
  out = out.trimEnd();
  return out ? `${out}\u{2026}` : '';
}
