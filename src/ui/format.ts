/**
 * Display helpers for the story UI. Timestamps are floating wall-clock ms (see src/types.ts):
 * everything here reads UTC fields / formats with timeZone 'UTC'.
 */
import { formatDuration, formatNumber } from '../stats';
import { graphemes, truncateSnippet } from './snippet';

export { formatDuration, formatNumber, truncateSnippet };

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function weekdayName(i: number): string {
  return WEEKDAYS[((i % 7) + 7) % 7] ?? '';
}

export function monthName(i: number): string {
  return MONTHS[((i % 12) + 12) % 12] ?? '';
}

/** "1 Jan 2026" */
export function formatDate(ts: number, opts: { year?: boolean } = {}): string {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const base = `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()] ?? ''}`;
  return opts.year === false ? base : `${base} ${d.getUTCFullYear()}`;
}

/** "Thu, 1 Jan" (+ year when asked) */
export function formatDayLong(ts: number, opts: { year?: boolean } = {}): string {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  return `${WEEKDAYS_SHORT[d.getUTCDay()] ?? ''}, ${formatDate(ts, opts)}`;
}

/** 'YYYY-MM-DD' -> floating ms, or NaN. */
export function dayKeyToTs(key: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return Number.NaN;
  const d = new Date(0);
  d.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getTime();
}

/** "Sat, 14 Mar" for a 'YYYY-MM-DD' key. */
export function formatDayKey(key: string | null, opts: { year?: boolean; weekday?: boolean } = {}): string {
  if (!key) return '';
  const ts = dayKeyToTs(key);
  if (!Number.isFinite(ts)) return key;
  return opts.weekday === false ? formatDate(ts, { year: opts.year ?? false }) : formatDayLong(ts, { year: opts.year ?? false });
}

/** "9:05 pm" */
export function formatTime(ts: number): string {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

/** 0 -> "12 am", 13 -> "1 pm" */
export function formatHour(h: number): string {
  const hh = ((Math.floor(h) % 24) + 24) % 24;
  return `${hh % 12 === 0 ? 12 : hh % 12} ${hh < 12 ? 'am' : 'pm'}`;
}

/** "11 pm – 12 am" */
export function formatHourRange(h: number): string {
  return `${formatHour(h)} – ${formatHour(h + 1)}`;
}

/** 0.347 -> "35%", tiny non-zero shares -> "<1%". */
export function formatPct(share: number): string {
  if (!Number.isFinite(share) || share <= 0) return '0%';
  const p = share * 100;
  if (p < 1) return '<1%';
  return `${Math.round(p)}%`;
}

/** Range label "1 Jan – 6 Dec 2026". */
export function formatRange(start: number, end: number): string {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '';
  const a = new Date(start);
  const b = new Date(end);
  if (a.getUTCFullYear() === b.getUTCFullYear()) return `${formatDate(start, { year: false })} – ${formatDate(end)}`;
  return `${formatDate(start)} – ${formatDate(end)}`;
}

/** Name for display at a size: very long names get shortened with an ellipsis. */
export function shortName(name: string, max = 22): string {
  const chars = graphemes(name.trim());
  return chars.length <= max ? name.trim() : `${chars.slice(0, max - 1).join('').trim()}…`;
}

/** First name-ish token for casual copy ("Aarav Mehta" -> "Aarav"); masked numbers stay whole. */
export function firstName(name: string): string {
  const t = name.trim();
  if (/^\+?[\d\s•*-]+$/.test(t)) return t;
  const first = t.split(/\s+/)[0] ?? t;
  return first.length >= 2 ? first : t;
}

/** Font size (px) that keeps a headline of `text` within a width: shrinks for long text. */
export function fitFontSize(text: string, opts: { max: number; min: number; width: number; charWidth?: number }): number {
  const n = Math.max(1, graphemes(text).length);
  const cw = opts.charWidth ?? 0.58;
  const size = opts.width / (n * cw);
  return Math.max(opts.min, Math.min(opts.max, Math.floor(size)));
}

/** Plural helper: plural(1, 'message') -> "1 message"; plural(3, 'message') -> "3 messages". */
export function plural(n: number, word: string, pluralWord = `${word}s`): string {
  return `${formatNumber(n)} ${n === 1 ? word : pluralWord}`;
}

/** "1st", "2nd", "3rd", "11th" */
export function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}
