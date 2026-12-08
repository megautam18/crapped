/**
 * Copy for the era and moment cards: fills the templates in src/data/eras.json and
 * src/data/moments.json, and picks which moments get a card. Pure (no React), so the live story
 * and the share export render exactly the same text: every choice is a hash of the data, never
 * random.
 */
import erasJson from '../../data/eras.json';
import momentsJson from '../../data/moments.json';
import type { Era, ErasFile, Moment, MomentKind, MomentsFile, RoastLevel } from '../../types';
import { formatDate, formatNumber, formatTime, monthName } from '../format';

export const ERAS: ErasFile = erasJson as unknown as ErasFile;
export const MOMENTS: MomentsFile = momentsJson as unknown as MomentsFile;

/** Which moments get a card first (the rest are dropped when the story has no room). */
export const MEMBER_MOMENT_PRIORITY: MomentKind[] = ['my-peak-day', 'latest-night', 'longest-monologue', 'streak', 'longest-absence'];
export const GROUP_MOMENT_PRIORITY: MomentKind[] = ['peak-day', 'night-summit', 'longest-silence', 'peak-hour', 'full-house', 'opener'];

/** FNV-1a, for stable variant picks. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** "goa trip" -> "Goa Trip". Scripts without case (Devanagari, emoji) are left alone. */
export function titleCase(word: string): string {
  return word.replace(/(^|[\s\-'/])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** Upper-cases the first letter of a sentence (after leading quotes or punctuation, not after a number). */
function capitalise(s: string): string {
  return s.replace(/^([^\p{L}\p{N}]*)(\p{Ll})/u, (_m, pre: string, ch: string) => pre + ch.toUpperCase());
}

/** Replaces {key} placeholders; unknown keys become ''. Whitespace is tidied. */
export function fillTemplate(template: string, vars: Readonly<Record<string, string>>): string {
  const out = template
    .replace(/\{(\w+)\}/g, (_m, key: string) => vars[key] ?? '')
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return capitalise(out);
}

/** "Asha", "Asha and Rohan", "Asha, Rohan and Meera". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function dateOfKey(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/** Era date range for display: "3 Jan – 18 Mar". */
export function eraRange(era: Era): string {
  return `${formatDate(dateOfKey(era.start), { year: false })} – ${formatDate(dateOfKey(era.end), { year: false })}`;
}

/**
 * One name per era, unique within the timeline. Eras with a distinctive word alternate between
 * the word templates ("The Goa Era") and the trait names, so a timeline doesn't read as four
 * "The X Era"s. `key` makes the picks differ between the group and each member.
 */
export function eraNames(eras: readonly Era[], opts: { level: RoastLevel; key: string; name?: string; data?: ErasFile }): string[] {
  const data = opts.data ?? ERAS;
  const used = new Set<string>();
  return eras.map((era, i) => {
    const h = hash(`${opts.key}|${era.start}|${era.trait}`);
    const traitNames = data.traits[era.trait]?.[opts.level] ?? [];
    const wordNames = era.topWord ? (data.withWord[opts.level] ?? []) : [];
    const useWord = wordNames.length > 0 && (traitNames.length === 0 || (h + i) % 2 === 0);
    const pool = useWord ? wordNames : traitNames;
    const vars = {
      word: era.topWord ? titleCase(era.topWord) : '',
      month: monthName(new Date(dateOfKey(era.start)).getUTCMonth()),
      name: opts.name ?? '',
    };
    if (pool.length === 0) return `Era ${i + 1}`;
    for (let k = 0; k < pool.length; k++) {
      const name = fillTemplate(pool[(h + k) % pool.length]!, vars);
      if (!used.has(name)) {
        used.add(name);
        return name;
      }
    }
    return `${fillTemplate(pool[h % pool.length]!, vars)} ${i + 1}`;
  });
}

export interface MomentCopyOptions {
  level: RoastLevel;
  /** "the group" or "the chat". */
  group: string;
  /** Display names for member ids (first names read best). */
  nameOf: (id: string) => string;
  /** The member whose story this is (member moments), for {name}. */
  memberName?: string;
  data?: MomentsFile;
}

export interface MomentCopy {
  headline: string;
  sub: string;
}

/** The variables a moment template can use (see MomentsFile in src/types.ts). */
export function momentVars(m: Moment, opts: MomentCopyOptions): Record<string, string> {
  const names = m.memberIds.map(opts.nameOf).filter(Boolean);
  return {
    date: formatDate(m.start, { year: false }),
    time: formatTime(m.start),
    n: formatNumber(m.value),
    extra: formatNumber(m.extra),
    days: formatNumber(m.value),
    hours: formatNumber(m.value),
    name: opts.memberName ?? names[0] ?? '',
    names: joinNames(names.slice(0, 3)),
    group: opts.group,
  };
}

/** Headline + subline for a moment, one stable variant per moment. */
export function momentCopy(m: Moment, opts: MomentCopyOptions): MomentCopy {
  const data = opts.data ?? MOMENTS;
  const pool = data.moments[m.kind]?.[opts.level] ?? [];
  if (pool.length === 0) return { headline: '', sub: '' };
  const pick = pool[hash(`${m.kind}|${m.start}|${m.memberIds.join(',')}`) % pool.length]!;
  const vars = momentVars(m, opts);
  return { headline: fillTemplate(pick.headline, vars), sub: fillTemplate(pick.sub, vars) };
}

/** Up to `max` moments, in priority order. */
export function pickMoments(moments: readonly Moment[] | undefined, priority: readonly MomentKind[], max: number): Moment[] {
  if (!moments?.length || max <= 0) return [];
  const out: Moment[] = [];
  for (const kind of priority) {
    const m = moments.find((x) => x.kind === kind);
    if (m) out.push(m);
    if (out.length >= max) break;
  }
  return out;
}
