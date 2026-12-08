import { describe, expect, it } from 'vitest';
import type { Era, Message, VibesFile } from '../../types';
import { computeStats } from '../index';
import { DAY, NO_VIBES, daysOf, seasonsChat } from './eraFixtures';
import { chat, chatFromMessages, ts } from './helpers';

const PLAIN = { vibes: NO_VIBES, stopwords: new Set<string>(), swears: [] as string[] };
const dayNo = (date: string) => Math.round(ts(date) / DAY);
const eras = (e: Era[] | undefined): Era[] => {
  expect(e).toBeDefined();
  return e!;
};

describe('eras: seasons (quiet spring, busy night summer, meme autumn)', () => {
  const s = computeStats(seasonsChat(), PLAIN);
  const g = eras(s.group.eras);

  it('finds exactly 3 eras with the right dominant traits', () => {
    expect(g).toHaveLength(3);
    expect(g[0]!.trait).toBe('quiet');
    expect(g[1]!.traits).toEqual(expect.arrayContaining(['busy', 'night']));
    expect(['busy', 'night']).toContain(g[1]!.trait);
    expect(g[2]!.trait).toBe('memes');
  });

  it('puts boundaries within a week of the real changes and covers the range contiguously', () => {
    expect(g[0]!.start).toBe('2026-03-01');
    expect(g[2]!.end).toBe('2026-11-29');
    expect(Math.abs(dayNo(g[1]!.start) - dayNo('2026-06-01'))).toBeLessThanOrEqual(7);
    expect(Math.abs(dayNo(g[2]!.start) - dayNo('2026-09-01'))).toBeLessThanOrEqual(7);
    for (let i = 1; i < g.length; i++) expect(dayNo(g[i]!.start)).toBe(dayNo(g[i - 1]!.end) + 1);
  });

  it('fills counts, shares and per-era details', () => {
    expect(g.reduce((n, e) => n + e.messages, 0)).toBe(s.group.totals.messages);
    expect(g.reduce((n, e) => n + e.share, 0)).toBeCloseTo(1);
    expect(g[0]!.perDay).toBe(2);
    expect(g[0]!.peakHour).toBe(12); // 12:00 and 18:00 tie -> lowest hour
    expect(g[1]!.peakHour).toBe(1); // 01:00 and 20:00 tie -> lowest hour
    expect(g[2]!.topEmoji).toBe('\u{1F525}');
    expect(g[0]!.topEmoji).toBeNull();
    for (const e of g) {
      expect(e.traits.length).toBeGreaterThanOrEqual(2);
      expect(e.traits.length).toBeLessThanOrEqual(3);
      expect(e.traits[0]).toBe(e.trait);
      expect(new Set(e.traits).size).toBe(e.traits.length);
      expect(['Asha', 'Bilal', 'Chen']).toContain(e.topMemberId);
    }
  });

  it('topWord is the era-specific word, null when nothing is distinctive', () => {
    expect(g.map((e) => e.topWord)).toEqual([null, 'goa', null]);
  });

  it('members get their own eras; member eras have no topMemberId', () => {
    for (const m of s.members) {
      const me = eras(m.eras);
      expect(me).toHaveLength(3);
      expect(me.map((e) => e.trait)).toEqual(['quiet', g[1]!.trait, 'memes']);
      expect(me.every((e) => e.topMemberId === null)).toBe(true);
      expect(me.reduce((n, e) => n + e.share, 0)).toBeCloseTo(1);
    }
  });
});

describe('eras: range length', () => {
  const daily = (days: number) =>
    chatFromMessages(
      daysOf('2026-01-01', new Date(ts('2026-01-01') + (days - 1) * DAY).toISOString().slice(0, 10), (d) => [
        [10, 0, d % 2 ? 'Asha' : 'Bilal', 'text', 'msg'],
        [11, 0, d % 2 ? 'Bilal' : 'Asha', 'text', 'msg'],
      ]),
    );

  it('under 8 weeks -> []', () => {
    const s = computeStats(daily(55), PLAIN);
    expect(s.group.eras).toEqual([]);
  });

  it('exactly 8 weeks -> 2 eras of 4 weeks', () => {
    const g = eras(computeStats(daily(56), PLAIN).group.eras);
    expect(g).toHaveLength(2);
    expect(g.map((e) => [e.start, e.end])).toEqual([
      ['2026-01-01', '2026-01-28'],
      ['2026-01-29', '2026-02-25'],
    ]);
  });

  it('empty chat -> [] eras and moments, and members always carry arrays', () => {
    const empty = computeStats(chat([]), PLAIN);
    expect(empty.group.eras).toEqual([]);
    expect(empty.group.moments).toEqual([]);
    const one = computeStats(chat([{ t: '2026-01-01 10:00', s: 'Asha' }]), PLAIN);
    expect(one.members[0]!.eras).toEqual([]);
    expect(Array.isArray(one.members[0]!.moments)).toBe(true);
    expect(one.group.eras).toEqual([]);
  });
});

describe('eras: topWord exclusions', () => {
  // Shared everyday words (in both halves, so never distinctive) ...
  const BASE = 'msg chai pani dost kal';
  // ... and words only the busy half uses: a member name + surname, a stopword, a swear,
  // laughter, a 2-letter word and a number. Each would be the most distinctive word if allowed.
  const BUSY_ONLY = 'rohit kumar yaar bc hahaha ok 2026';
  /** 6 quiet weeks then 6 busy weeks (14 messages a day). */
  function noisyChat(goa: 'both' | 'asha' | 'none') {
    const msgs: Message[] = [
      ...daysOf('2026-01-01', '2026-02-11', (d) => [
        [10, 0, 'Asha', 'text', BASE],
        [11, 0, d % 2 ? 'Bilal' : 'Rohit Kumar', 'text', BASE],
      ]),
      ...daysOf('2026-02-12', '2026-03-25', (d) => {
        const rows: [number, number, string, 'text', string][] = [];
        for (let k = 0; k < 14; k++) {
          const who = k % 2 ? 'Bilal' : 'Asha';
          const goaDay = d % 7 === 0 && k < 6;
          const says = goa === 'both' || (goa === 'asha' && who === 'Asha');
          rows.push([18, k, who, 'text', goaDay && says ? `goa ${BASE}` : `${BASE} ${BUSY_ONLY}`]);
        }
        return rows;
      }),
    ];
    return chatFromMessages(msgs);
  }
  const opts = { vibes: NO_VIBES, stopwords: new Set(['yaar']), swears: ['bc'] };

  it('picks "goa" over member names, stopwords, swears, laughter, short words and numbers', () => {
    const g = eras(computeStats(noisyChat('both'), opts).group.eras);
    expect(g).toHaveLength(2);
    expect(g.map((e) => e.topWord)).toEqual([null, 'goa']);
  });

  it('nothing distinctive left -> null', () => {
    const g = eras(computeStats(noisyChat('none'), opts).group.eras);
    expect(g.map((e) => e.topWord)).toEqual([null, null]);
  });

  it('group words need 2 senders; a member era can still have its own word', () => {
    const s = computeStats(noisyChat('asha'), opts);
    expect(eras(s.group.eras)[1]!.topWord).toBeNull();
    const asha = s.members.find((m) => m.id === 'Asha')!;
    expect(asha.messages).toBeGreaterThanOrEqual(300);
    expect(eras(asha.eras).at(-1)!.topWord).toBe('goa');
  });
});

describe('eras: member gating (>= 300 messages over >= 8 active weeks)', () => {
  // 70-day chat (10 weeks). Dev sends on the last day so every member's range runs to day 69.
  const per = (who: string, days: number, perDay: number, extra = 0): Message[] =>
    daysOf('2026-01-01', new Date(ts('2026-01-01') + (days - 1) * DAY).toISOString().slice(0, 10), (d) =>
      Array.from({ length: perDay + (d < extra ? 1 : 0) }, (_, k) => [9 + (k % 12), k, who, 'text', 'msg'] as [number, number, string, 'text', string]),
    );
  const msgs = [
    ...per('Asha', 60, 5), // 300 over weeks 0-8
    ...per('Bilal', 60, 5).slice(1), // 299
    ...per('Chen', 28, 14, 8), // 400 inside 4 weeks
    ...per('Eve', 56, 6, 14), // 350 over exactly 8 active weeks
    ...per('Fay', 49, 7, 7), // 350 over 7 active weeks
    { ts: ts('2026-03-11 12:00'), sender: 'Dev', text: 'last', kind: 'text' as const },
  ].sort((a, b) => a.ts - b.ts);
  const s = computeStats(chatFromMessages(msgs), PLAIN);
  const byId = (id: string) => s.members.find((m) => m.id === id)!;

  it('has the intended message counts', () => {
    expect([byId('Asha').messages, byId('Bilal').messages, byId('Chen').messages]).toEqual([300, 299, 400]);
    expect([byId('Eve').messages, byId('Fay').messages]).toEqual([350, 350]);
  });

  it('applies the 300-message and 8-active-week rules', () => {
    expect(eras(byId('Asha').eras).length).toBeGreaterThanOrEqual(2);
    expect(byId('Bilal').eras).toEqual([]);
    expect(byId('Chen').eras).toEqual([]);
    expect(eras(byId('Eve').eras).length).toBeGreaterThanOrEqual(2);
    expect(byId('Fay').eras).toEqual([]);
    expect(byId('Dev').eras).toEqual([]);
  });

  it('member eras start at their first message and end with the chat', () => {
    const a = eras(byId('Asha').eras);
    expect(a[0]!.start).toBe('2026-01-01');
    expect(a.at(-1)!.end).toBe('2026-03-11');
  });
});

describe('eras: vibe traits from vibes.json keywords, phrases and emojis', () => {
  const vibes: VibesFile = {
    version: 1,
    vibes: [
      { id: 'flirty', label: 'Flirty', emoji: '', description: '', examples: [], keywords: ['jaan'], emojis: ['\u{1F618}'] },
      { id: 'planner', label: 'Planner', emoji: '', description: '', examples: [], keywords: ['book kar', 'itinerary'], emojis: [] },
    ],
  };
  // 8 plain weeks, then 8 weeks of flirting and (phrase-only) planning
  const msgs = [
    ...daysOf('2026-01-01', '2026-02-25', () => [
      [10, 0, 'Asha', 'text', 'msg'],
      [11, 0, 'Bilal', 'text', 'book msg'],
    ]),
    ...daysOf('2026-02-26', '2026-04-22', () => [
      [10, 0, 'Asha', 'text', 'hi \u{1F618}'],
      [11, 0, 'Bilal', 'text', 'chalo book kar do'],
    ]),
  ];
  const g = eras(computeStats(chatFromMessages(msgs), { ...PLAIN, vibes }).group.eras);

  it('maps keyword, phrase and emoji hits to vibe traits', () => {
    expect(g).toHaveLength(2);
    expect(g[1]!.traits).toEqual(expect.arrayContaining(['flirty', 'planner']));
  });

  it('adjacent eras prefer different dominant traits', () => {
    // era 1 has no hits and falls back to the overall top vibe; era 2 then leads with the other one
    expect(['flirty', 'planner']).toContain(g[0]!.trait);
    expect(g[1]!.trait).not.toBe(g[0]!.trait);
  });

  it('a single word of a phrase ("book") is not a hit', () => {
    const plain = eras(
      computeStats(
        chatFromMessages(
          daysOf('2026-01-01', '2026-03-25', (d) => [[10, 0, 'Asha', 'text', d < 40 ? 'msg' : 'book it']]),
        ),
        { ...PLAIN, vibes },
      ).group.eras,
    );
    expect(plain.flatMap((e) => e.traits)).not.toContain('planner' as never);
  });
});
