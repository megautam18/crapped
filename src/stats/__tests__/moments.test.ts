import { describe, expect, it } from 'vitest';
import type { Moment, MomentKind } from '../../types';
import { GROUP_MOMENT_KINDS, MEMBER_MOMENT_KINDS } from '../../types';
import { computeStats } from '../index';
import { NO_VIBES } from './eraFixtures';
import { chat, series, ts, type Row } from './helpers';

const OPTS = { vibes: NO_VIBES, stopwords: new Set<string>(), swears: [] as string[] };
const run = (rows: Row[]) => computeStats(chat(rows), OPTS);
const groupMoment = (rows: Row[], kind: MomentKind): Moment | undefined =>
  run(rows).group.moments!.find((m) => m.kind === kind);
const memberMoment = (rows: Row[], member: string, kind: MomentKind): Moment | undefined =>
  run(rows)
    .members.find((m) => m.id === member)!
    .moments!.find((m) => m.kind === kind);

describe('group moments', () => {
  it('come in GROUP_MOMENT_KINDS order, and member moments in MEMBER_MOMENT_KINDS order', () => {
    const rows: Row[] = [
      ...series('Asha', '2026-01-01 01:00', 6, 2),
      ...series('Bilal', '2026-01-01 01:20', 6, 2),
      ...series('Chen', '2026-01-01 01:40', 4, 2),
      { t: '2026-01-02 01:00', s: 'Asha' },
      { t: '2026-01-03 01:00', s: 'Asha' },
      { t: '2026-01-04 01:00', s: 'Asha' },
      { t: '2026-01-05 01:00', s: 'Bilal' },
      { t: '2026-01-07 01:00', s: 'Asha' },
    ];
    const s = run(rows);
    expect(s.group.moments!.map((m) => m.kind)).toEqual(GROUP_MOMENT_KINDS);
    const kinds = s.members.find((m) => m.id === 'Asha')!.moments!.map((m) => m.kind);
    expect(kinds).toEqual(MEMBER_MOMENT_KINDS);
  });

  describe('peak-hour', () => {
    const rows: Row[] = [
      { t: '2026-01-02 10:00:00', s: 'Asha' },
      { t: '2026-01-02 10:30:00', s: 'Bilal' },
      { t: '2026-01-02 10:59:59', s: 'Asha' },
      { t: '2026-01-02 11:00:00', s: 'Chen' }, // outside [10:00, 11:00)
    ];
    it('uses a 60-minute window [start, start + 60m) and keeps the earliest of tied windows', () => {
      // windows from 10:00 and from 10:30 both hold 3 messages
      expect(groupMoment(rows, 'peak-hour')).toEqual({
        kind: 'peak-hour',
        start: ts('2026-01-02 10:00:00'),
        end: ts('2026-01-02 10:59:59'),
        value: 3,
        extra: 2,
        memberIds: ['Asha', 'Bilal'],
      });
    });
  });

  it('peak-day starts at the busiest hour inside the busiest day', () => {
    const m = groupMoment(
      [
        { t: '2026-01-04 10:00', s: 'Asha' },
        { t: '2026-01-04 11:00', s: 'Bilal' },
        { t: '2026-01-04 12:00', s: 'Chen' },
        { t: '2026-01-05 00:10', s: 'Bilal' },
        { t: '2026-01-05 02:47', s: 'Asha' },
        { t: '2026-01-05 02:50', s: 'Bilal' },
        { t: '2026-01-05 02:55', s: 'Asha' },
        { t: '2026-01-05 14:00', s: 'Asha' },
      ],
      'peak-day',
    );
    expect(m).toMatchObject({ start: ts('2026-01-05 02:47'), value: 5, extra: 2, memberIds: ['Asha', 'Bilal'] });
    expect(m!.end).toBe(m!.start);
  });

  it('peak-day ties -> earliest day', () => {
    const m = groupMoment(
      [
        { t: '2026-01-04 10:00', s: 'Asha' },
        { t: '2026-01-04 11:00', s: 'Bilal' },
        { t: '2026-01-05 09:00', s: 'Asha' },
        { t: '2026-01-05 09:10', s: 'Bilal' },
      ],
      'peak-day',
    );
    expect(m!.start).toBe(ts('2026-01-04 10:00'));
  });

  describe('longest-silence (>= 24h)', () => {
    it('includes exactly 24h; value in hours; memberIds = who broke it', () => {
      expect(
        groupMoment(
          [
            { t: '2026-01-02 10:00', s: 'Asha' },
            { t: '2026-01-02 12:00', s: 'Bilal' },
            { t: '2026-01-03 12:00', s: 'Chen' },
          ],
          'longest-silence',
        ),
      ).toEqual({
        kind: 'longest-silence',
        start: ts('2026-01-02 12:00'),
        end: ts('2026-01-03 12:00'),
        value: 24,
        extra: 0,
        memberIds: ['Chen'],
      });
    });

    it('omits a gap of 23:59:59 and rounds hours; ties -> earliest', () => {
      expect(
        groupMoment(
          [
            { t: '2026-01-02 12:00:00', s: 'Asha' },
            { t: '2026-01-03 11:59:59', s: 'Bilal' },
          ],
          'longest-silence',
        ),
      ).toBeUndefined();
      const m = groupMoment(
        [
          { t: '2026-01-01 00:00', s: 'Asha' },
          { t: '2026-01-03 06:31', s: 'Bilal' }, // 54h31m -> 55
          { t: '2026-01-05 13:02', s: 'Chen' }, // same gap, later
        ],
        'longest-silence',
      );
      expect(m).toMatchObject({ value: 55, memberIds: ['Bilal'], start: ts('2026-01-01 00:00') });
    });
  });

  describe('full-house', () => {
    it('day with the most distinct senders (>= 3); extra = messages that day', () => {
      const m = groupMoment(
        [
          { t: '2026-01-02 09:00', s: 'Asha' },
          { t: '2026-01-02 10:00', s: 'Bilal' },
          { t: '2026-01-03 09:00', s: 'Chen' },
          { t: '2026-01-03 09:05', s: 'Bilal' },
          { t: '2026-01-03 09:10', s: 'Asha' },
          { t: '2026-01-03 09:20', s: 'Bilal' },
        ],
        'full-house',
      );
      expect(m).toEqual({
        kind: 'full-house',
        start: ts('2026-01-03 09:00'),
        end: ts('2026-01-03 09:00'),
        value: 3,
        extra: 4,
        memberIds: ['Bilal', 'Asha', 'Chen'],
      });
    });

    it('omitted with only 2 senders that day, or fewer than 3 members', () => {
      expect(
        groupMoment(
          [
            { t: '2026-01-02 09:00', s: 'Asha' },
            { t: '2026-01-02 10:00', s: 'Bilal' },
            { t: '2026-01-03 09:00', s: 'Chen' },
          ],
          'full-house',
        ),
      ).toBeUndefined();
      expect(
        groupMoment(
          [
            { t: '2026-01-02 09:00', s: 'Asha' },
            { t: '2026-01-02 10:00', s: 'Bilal' },
          ],
          'full-house',
        ),
      ).toBeUndefined();
    });
  });

  describe('night-summit', () => {
    const every30 = (from: string, n: number, who: string[]): Row[] =>
      Array.from({ length: n }, (_, k) => {
        const t = new Date(ts(from) + k * 30 * 60_000).toISOString().slice(0, 19).replace('T', ' ');
        return { t, s: who[k % who.length]! };
      });

    it('joins gaps of exactly 30 min inside 00:00-04:59 of one night; edges excluded', () => {
      const rows: Row[] = [
        { t: '2026-01-01 23:50', s: 'Chen' }, // previous evening: not night
        ...every30('2026-01-02 00:00', 10, ['Asha', 'Bilal', 'Asha']), // 00:00 ... 04:30
        { t: '2026-01-02 04:59', s: 'Chen' }, // 29 min later: joins
        { t: '2026-01-02 05:00', s: 'Asha' }, // 05:00 is not night
      ];
      expect(groupMoment(rows, 'night-summit')).toEqual({
        kind: 'night-summit',
        start: ts('2026-01-02 00:00'),
        end: ts('2026-01-02 04:59'),
        value: 11,
        extra: 3,
        memberIds: ['Asha', 'Bilal', 'Chen'],
      });
    });

    it('a 31-minute gap splits the session; under 10 messages is omitted', () => {
      const rows: Row[] = [
        ...every30('2026-01-02 00:00', 5, ['Asha', 'Bilal']), // 00:00-02:00
        ...every30('2026-01-02 02:31', 5, ['Asha', 'Bilal']), // starts 31 min later
      ];
      expect(groupMoment(rows, 'night-summit')).toBeUndefined();
      expect(groupMoment(every30('2026-01-02 00:00', 9, ['Asha', 'Bilal']), 'night-summit')).toBeUndefined();
    });

    it('sessions never span two nights', () => {
      const rows: Row[] = [...every30('2026-01-02 03:00', 4, ['Asha']), ...every30('2026-01-03 00:00', 6, ['Bilal'])];
      expect(groupMoment(rows, 'night-summit')).toBeUndefined();
    });
  });

  it('opener is the first message of the year', () => {
    expect(
      groupMoment(
        [
          { t: '2026-01-01 00:03', s: 'Bilal' },
          { t: '2026-01-01 00:04', s: 'Asha' },
        ],
        'opener',
      ),
    ).toEqual({
      kind: 'opener',
      start: ts('2026-01-01 00:03'),
      end: ts('2026-01-01 00:03'),
      value: 0,
      extra: 0,
      memberIds: ['Bilal'],
    });
  });
});

describe('member moments', () => {
  it('my-peak-day: their busiest day, from their first message that day; ties -> earliest', () => {
    const rows: Row[] = [
      { t: '2026-01-02 08:00', s: 'Asha' },
      { t: '2026-01-02 09:00', s: 'Asha' },
      { t: '2026-01-03 09:00', s: 'Asha' },
      { t: '2026-01-03 09:30', s: 'Bilal' },
      { t: '2026-01-03 10:00', s: 'Asha' },
      { t: '2026-01-03 23:00', s: 'Asha' },
      { t: '2026-01-04 09:00', s: 'Asha' },
      { t: '2026-01-04 10:00', s: 'Asha' },
      { t: '2026-01-04 11:00', s: 'Asha' },
    ];
    expect(memberMoment(rows, 'Asha', 'my-peak-day')).toEqual({
      kind: 'my-peak-day',
      start: ts('2026-01-03 09:00'),
      end: ts('2026-01-03 09:00'),
      value: 3,
      extra: 0,
      memberIds: ['Asha'],
    });
  });

  it('latest-night: largest minutes after midnight in 00:00-04:59; 05:00 does not count; ties -> earliest', () => {
    const rows: Row[] = [
      { t: '2026-01-02 01:30', s: 'Asha' },
      { t: '2026-01-03 04:59', s: 'Asha' },
      { t: '2026-01-04 04:59:59', s: 'Asha' }, // same minute, later night
      { t: '2026-01-05 05:00', s: 'Asha' },
    ];
    expect(memberMoment(rows, 'Asha', 'latest-night')).toMatchObject({ start: ts('2026-01-03 04:59'), value: 299 });
    expect(memberMoment([{ t: '2026-01-02 05:00', s: 'Asha' }], 'Asha', 'latest-night')).toBeUndefined();
    expect(memberMoment([{ t: '2026-01-02 00:00', s: 'Asha' }], 'Asha', 'latest-night')).toMatchObject({ value: 0 });
  });

  describe('longest-absence', () => {
    it('largest own gap while the group kept talking; value = whole days, extra = group messages', () => {
      const rows: Row[] = [
        { t: '2026-01-01 10:00', s: 'Asha' },
        { t: '2026-01-01 11:00', s: 'Asha' }, // gap 1h, no one in between
        { t: '2026-01-02 09:00', s: 'Bilal' },
        { t: '2026-01-03 09:00', s: 'Chen' },
        { t: '2026-01-04 12:00', s: 'Asha' }, // 3d 1h after 01-01 11:00
      ];
      expect(memberMoment(rows, 'Asha', 'longest-absence')).toEqual({
        kind: 'longest-absence',
        start: ts('2026-01-01 11:00'),
        end: ts('2026-01-04 12:00'),
        value: 3,
        extra: 2,
        memberIds: ['Asha'],
      });
    });

    it('omitted under 2 days, and gaps with no group messages do not count', () => {
      expect(
        memberMoment(
          [
            { t: '2026-01-01 10:00', s: 'Asha' },
            { t: '2026-01-02 09:00', s: 'Bilal' },
            { t: '2026-01-03 09:59', s: 'Asha' }, // 1d 23h 59m
          ],
          'Asha',
          'longest-absence',
        ),
      ).toBeUndefined();
      expect(
        memberMoment(
          [
            { t: '2026-01-01 10:00', s: 'Asha' },
            { t: '2026-01-09 10:00', s: 'Asha' }, // 8 days, but the group was silent too
            { t: '2026-01-10 10:00', s: 'Bilal' },
          ],
          'Asha',
          'longest-absence',
        ),
      ).toBeUndefined();
    });
  });

  describe('longest-monologue', () => {
    it('longest same-sender run with start/end; ties -> earliest', () => {
      const rows: Row[] = [
        ...series('Asha', '2026-01-02 10:00', 5),
        { t: '2026-01-02 10:30', s: 'Bilal' },
        ...series('Asha', '2026-01-02 11:00', 6),
        { t: '2026-01-02 11:30', s: 'Bilal' },
        ...series('Asha', '2026-01-02 12:00', 6),
      ];
      expect(memberMoment(rows, 'Asha', 'longest-monologue')).toEqual({
        kind: 'longest-monologue',
        start: ts('2026-01-02 11:00'),
        end: ts('2026-01-02 11:05'),
        value: 6,
        extra: 0,
        memberIds: ['Asha'],
      });
    });

    it('omitted under 5, and broken by 6h of silence like bursts', () => {
      expect(memberMoment(series('Asha', '2026-01-02 10:00', 4), 'Asha', 'longest-monologue')).toBeUndefined();
      const split = [...series('Asha', '2026-01-02 10:00', 3), ...series('Asha', '2026-01-02 16:02', 2)];
      expect(memberMoment(split, 'Asha', 'longest-monologue')).toBeUndefined();
    });
  });

  describe('streak', () => {
    it('3+ days -> moment from the first to the last day (midnight ts)', () => {
      const rows: Row[] = ['2026-01-30', '2026-01-31', '2026-02-01'].map((d) => ({ t: `${d} 12:00`, s: 'Asha' }));
      expect(memberMoment(rows, 'Asha', 'streak')).toEqual({
        kind: 'streak',
        start: ts('2026-01-30'),
        end: ts('2026-02-01'),
        value: 3,
        extra: 0,
        memberIds: ['Asha'],
      });
    });

    it('omitted under 3 days', () => {
      const rows: Row[] = ['2026-01-30', '2026-01-31'].map((d) => ({ t: `${d} 12:00`, s: 'Asha' }));
      expect(memberMoment(rows, 'Asha', 'streak')).toBeUndefined();
    });
  });
});
