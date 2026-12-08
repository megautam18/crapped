/**
 * File names for exported cards. They carry no chat content beyond the member's display name
 * and the card id: `wrapped-<year>-<name>-<card>.png` for a member story,
 * `wrapped-<year>-group-<card>.png` / `wrapped-<year>-dm-<card>.png` for the shared stories.
 *
 * Names are reduced to ASCII (accents dropped, everything else becomes "-"). A masked phone
 * number, or a name with nothing ASCII left (Devanagari, emoji only), becomes `member-<rank>`, so
 * no digits of an unsaved number ever reach a file name.
 */

export type StoryKind = 'member' | 'group' | 'dm';

const MAX_NAME = 32;
const MAX_CARD = 40;

/** Latin letters that NFKD does not split into base letter + accent. */
const LATIN_EXTRA: Record<string, string> = {
  '\u{00DF}': 'ss',
  '\u{00E6}': 'ae',
  '\u{00F0}': 'd',
  '\u{00F8}': 'o',
  '\u{00FE}': 'th',
  '\u{0111}': 'd',
  '\u{0131}': 'i',
  '\u{0142}': 'l',
  '\u{0153}': 'oe',
};
const LATIN_EXTRA_RE = /[\u{00DF}\u{00E6}\u{00F0}\u{00F8}\u{00FE}\u{0111}\u{0131}\u{0142}\u{0153}]/gu;
const COMBINING_RE = /[\u{0300}-\u{036F}]/gu;

/** Lower-case ASCII slug: letters and digits joined by single dashes, at most `max` chars. */
export function slugify(input: string, max = MAX_NAME): string {
  return input
    .normalize('NFKD')
    .replace(COMBINING_RE, '')
    .toLowerCase()
    .replace(LATIN_EXTRA_RE, (c) => LATIN_EXTRA[c] ?? '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
}

/**
 * True for a (masked) phone number such as "+91 98\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}210":
 * only digits, "+", spaces, mask bullets and number punctuation. Deliberately broad: a purely
 * numeric nickname also falls back to `member-<rank>`, which is the safe direction.
 */
export function looksLikePhoneNumber(name: string): boolean {
  const t = name.trim();
  return /\d/.test(t) && /^[+\d\s\u{2022}*().-]+$/u.test(t);
}

/** The name part of a member file name. */
export function memberSlug(name: string, rank: number): string {
  const slug = looksLikePhoneNumber(name) ? '' : slugify(name, MAX_NAME);
  const r = Number.isFinite(rank) && rank > 0 ? Math.trunc(rank) : 0;
  return slug || (r ? `member-${r}` : 'member');
}

/** Card id without the story prefix the registry uses to keep ids unique ("g-titles" -> "titles"). */
export function cardSlug(kind: StoryKind, cardId: string): string {
  const id = kind === 'group' ? cardId.replace(/^g-/, '') : kind === 'dm' ? cardId.replace(/^d-/, '') : cardId;
  return slugify(id, MAX_CARD) || 'card';
}

export interface FileNameInput {
  kind: StoryKind;
  /** Stats year (not the calendar year). */
  year: number;
  cardId: string;
  /** The member whose story it is (member stories only). */
  member?: { name: string; rank: number } | null;
}

export function shareFileName({ kind, year, cardId, member }: FileNameInput): string {
  const y = Number.isFinite(year) ? `-${Math.trunc(year)}` : '';
  const who = kind === 'member' ? (member ? memberSlug(member.name, member.rank) : 'member') : kind;
  return `wrapped${y}-${who}-${cardSlug(kind, cardId)}.png`;
}

/** Title handed to the share sheet: no names, no chat content. */
export function shareTitle(year: number): string {
  return Number.isFinite(year) ? `Chat Wrapped ${Math.trunc(year)}` : 'Chat Wrapped';
}
