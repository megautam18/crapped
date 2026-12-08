import { describe, expect, it } from 'vitest';
import type { Era, Moment, MomentKind } from '../../types';
import { ERAS, MOMENTS, eraNames, fillTemplate, joinNames, momentCopy, pickMoments, titleCase } from './moments';

const era = (over: Partial<Era>): Era => ({
  start: '2026-01-01',
  end: '2026-03-31',
  messages: 900,
  perDay: 10,
  share: 0.3,
  trait: 'chaotic',
  traits: ['chaotic'],
  topWord: null,
  topEmoji: null,
  peakHour: 22,
  topMemberId: null,
  ...over,
});

const moment = (kind: MomentKind, over: Partial<Moment> = {}): Moment => ({
  kind,
  start: Date.UTC(2026, 1, 14, 2, 47),
  end: Date.UTC(2026, 1, 14, 3, 30),
  value: 600,
  extra: 4,
  memberIds: ['a', 'b'],
  ...over,
});

const NAMES: Record<string, string> = { a: 'Asha', b: 'Rohan', c: 'Meera' };
const opts = { level: 'savage' as const, group: 'the group', nameOf: (id: string) => NAMES[id] ?? '' };

describe('era and moment copy', () => {
  it('title-cases the era word and fills every placeholder', () => {
    expect(titleCase('goa trip')).toBe('Goa Trip');
    expect(titleCase('\u{0917}\u{094B}\u{0906}')).toBe('\u{0917}\u{094B}\u{0906}');
    for (const level of ['savage', 'mild'] as const) {
      for (const trait of Object.keys(ERAS.traits) as Era['trait'][]) {
        const eras = [era({ trait, topWord: 'goa' }), era({ start: '2026-04-01', end: '2026-06-30', trait, topWord: null })];
        const names = eraNames(eras, { level, key: 'group' });
        expect(new Set(names).size).toBe(2);
        for (const n of names) {
          expect(n).not.toMatch(/[{}]/);
          expect(n.length).toBeGreaterThan(3);
        }
      }
    }
  });

  it('uses the word templates only when the era has a word', () => {
    const withWord = new Set(ERAS.withWord.savage.map((t) => fillTemplate(t, { word: 'Goa' })));
    const names = eraNames([era({ topWord: null })], { level: 'savage', key: 'x' });
    expect(withWord.has(names[0]!)).toBe(false);
  });

  it('is deterministic (story and share export match)', () => {
    const eras = [era({ topWord: 'goa' }), era({ start: '2026-04-01', trait: 'night' })];
    expect(eraNames(eras, { level: 'mild', key: 'm1' })).toEqual(eraNames(eras, { level: 'mild', key: 'm1' }));
    const m = moment('peak-day');
    expect(momentCopy(m, opts)).toEqual(momentCopy(m, opts));
  });

  it('fills every moment template without leftover placeholders', () => {
    for (const kind of Object.keys(MOMENTS.moments) as MomentKind[]) {
      for (const level of ['savage', 'mild'] as const) {
        // every variant: shift the start so each one gets picked at least once
        const seen = new Set<string>();
        for (let i = 0; i < 200 && seen.size < MOMENTS.moments[kind][level].length; i++) {
          const c = momentCopy(moment(kind, { start: Date.UTC(2026, 1, 14, 2, 47) + i * 60_000 }), { ...opts, level, memberName: 'Asha' });
          seen.add(c.headline);
          expect(`${c.headline} ${c.sub}`).not.toMatch(/[{}]/);
          expect(c.headline[0]).toBe(c.headline[0]!.toUpperCase());
        }
        expect(seen.size).toBe(MOMENTS.moments[kind][level].length);
      }
    }
  });

  it('formats names, dates and times', () => {
    expect(joinNames(['Asha'])).toBe('Asha');
    expect(joinNames(['Asha', 'Rohan', 'Meera'])).toBe('Asha, Rohan and Meera');
    const c = momentCopy(moment('opener', { memberIds: ['c'] }), opts);
    expect(`${c.headline} ${c.sub}`).toContain('Meera');
    expect(`${c.headline} ${c.sub}`).toMatch(/14 Feb|2:47 am/);
  });

  it('picks moments in priority order, up to the cap', () => {
    const ms = [moment('opener'), moment('peak-hour'), moment('night-summit'), moment('peak-day')];
    expect(pickMoments(ms, ['peak-day', 'night-summit', 'peak-hour', 'opener'], 2).map((m) => m.kind)).toEqual(['peak-day', 'night-summit']);
    expect(pickMoments(undefined, ['peak-day'], 3)).toEqual([]);
  });
});
