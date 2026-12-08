import { describe, expect, it } from 'vitest';
import { cardSlug, looksLikePhoneNumber, memberSlug, shareFileName, shareTitle, slugify } from './filename';

const DEVANAGARI = '\u{0930}\u{093E}\u{0939}\u{0941}\u{0932}'; // "Rahul" in Devanagari
const MASKED = '+91 98\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}210';

describe('slugify', () => {
  it('lower-cases and joins words with dashes', () => {
    expect(slugify('Aarav Mehta')).toBe('aarav-mehta');
    expect(slugify('  Riya  &  Dev ')).toBe('riya-and-dev');
  });
  it('drops accents and maps letters NFKD cannot split', () => {
    expect(slugify('Jos\u{00E9} \u{00C9}lodie')).toBe('jose-elodie');
    expect(slugify('\u{0141}ukasz \u{00D8}stergaard')).toBe('lukasz-ostergaard');
    expect(slugify('Stra\u{00DF}e')).toBe('strasse');
  });
  it('removes emoji and anything non-ASCII', () => {
    expect(slugify('Riya \u{1F338}')).toBe('riya');
    expect(slugify('\u{1F525}\u{1F525}\u{1F525}')).toBe('');
    expect(slugify(DEVANAGARI)).toBe('');
  });
  it('caps the length without a trailing dash', () => {
    const s = slugify('a'.repeat(31) + ' bcd');
    expect(s.length).toBeLessThanOrEqual(32);
    expect(s.endsWith('-')).toBe(false);
  });
});

describe('looksLikePhoneNumber', () => {
  it('catches masked and raw numbers', () => {
    expect(looksLikePhoneNumber(MASKED)).toBe(true);
    expect(looksLikePhoneNumber('+1 (555) 010-0199')).toBe(true);
    expect(looksLikePhoneNumber('98\u{2022}\u{2022}\u{2022}10')).toBe(true);
  });
  it('leaves names alone', () => {
    expect(looksLikePhoneNumber('Aarav')).toBe(false);
    expect(looksLikePhoneNumber('Agent 47')).toBe(false);
    expect(looksLikePhoneNumber('')).toBe(false);
  });
});

describe('memberSlug', () => {
  it('uses the slugified name', () => {
    expect(memberSlug('Priya Sharma', 2)).toBe('priya-sharma');
    expect(memberSlug('Riya \u{1F338}', 3)).toBe('riya');
  });
  it('falls back to member-<rank> for masked numbers, Devanagari and emoji-only names', () => {
    expect(memberSlug(MASKED, 4)).toBe('member-4');
    expect(memberSlug(DEVANAGARI, 1)).toBe('member-1');
    expect(memberSlug('\u{1F525}\u{1F525}', 7)).toBe('member-7');
  });
  it('never leaks digits of a masked number', () => {
    expect(memberSlug(MASKED, 4)).not.toMatch(/98|210/);
  });
});

describe('cardSlug', () => {
  it('drops the registry prefix of shared stories only', () => {
    expect(cardSlug('group', 'g-titles')).toBe('titles');
    expect(cardSlug('group', 'g-awards-2')).toBe('awards-2');
    expect(cardSlug('dm', 'd-split')).toBe('split');
    expect(cardSlug('member', 'title')).toBe('title');
  });
});

describe('shareFileName', () => {
  it('names member cards after the member and the card', () => {
    expect(shareFileName({ kind: 'member', year: 2026, cardId: 'title', member: { name: 'Aarav Mehta', rank: 1 } })).toBe('wrapped-2026-aarav-mehta-title.png');
  });
  it('uses the stats year, not a fixed 2026', () => {
    expect(shareFileName({ kind: 'member', year: 2025, cardId: 'volume', member: { name: 'Kabir', rank: 2 } })).toBe('wrapped-2025-kabir-volume.png');
  });
  it('uses member-<rank> for a masked number or a non-Latin name', () => {
    expect(shareFileName({ kind: 'member', year: 2026, cardId: 'summary', member: { name: MASKED, rank: 5 } })).toBe('wrapped-2026-member-5-summary.png');
    expect(shareFileName({ kind: 'member', year: 2026, cardId: 'intro', member: { name: DEVANAGARI, rank: 3 } })).toBe('wrapped-2026-member-3-intro.png');
  });
  it('names group and DM cards without any names', () => {
    expect(shareFileName({ kind: 'group', year: 2026, cardId: 'g-leaderboard', member: null })).toBe('wrapped-2026-group-leaderboard.png');
    expect(shareFileName({ kind: 'dm', year: 2026, cardId: 'd-title' })).toBe('wrapped-2026-dm-title.png');
  });
  it('produces ASCII-only names', () => {
    const n = shareFileName({ kind: 'member', year: 2026, cardId: 'words', member: { name: 'Zo\u{00EB} \u{1F338} ' + DEVANAGARI, rank: 9 } });
    expect(n).toBe('wrapped-2026-zoe-words.png');
    expect(n).toMatch(/^[a-z0-9.-]+$/);
  });
});

describe('shareTitle', () => {
  it('carries only the year', () => {
    expect(shareTitle(2026)).toBe('Chat Wrapped 2026');
  });
});
