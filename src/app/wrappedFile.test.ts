import { describe, expect, it } from 'vitest';
import { computeFallbackAi } from '../ai/client';
import { parseChatText } from '../parser';
import type { Era, Moment, WrappedStats } from '../types';
import { buildDemoChat, buildDemoDm } from '../ui/demo';
import { FIRST_TEXT_SNIPPET, firstTextSnippet, graphemes, truncateSnippet } from '../ui/snippet';
import { buildWrapped } from './pipelineCore';
import { WrappedFileError, parseWrapped, serializeWrapped, wrappedFileName, type WrappedFile } from './wrappedFile';

const NOW = new Date(Date.UTC(2026, 11, 8, 12));

async function demo(showText = false) {
  const raw = parseChatText(buildDemoChat(2026), { fileName: 'WhatsApp Chat with Taco Tuesday Crew.txt' });
  const r = buildWrapped(raw, {}, 2026, { now: NOW });
  const ai = await computeFallbackAi(r.aiInput);
  const w: WrappedFile = { meta: r.meta, stats: r.stats, ai, roastLevel: 'savage', showText };
  return { raw, r, w, json: serializeWrapped(w) };
}

describe('Wrapped file', () => {
  it('round-trips: same numbers, names, titles and AI picks under opaque ids', async () => {
    const { r, w, json } = await demo();
    const back = parseWrapped(json);
    expect(back.stats.members.map((m) => m.id)).toEqual(r.stats.members.map((_, i) => `m${i}`));
    expect(back.stats.members.map((m) => [m.name, m.messages, m.rank])).toEqual(r.stats.members.map((m) => [m.name, m.messages, m.rank]));
    expect(back.stats.group.totals).toEqual(r.stats.group.totals);
    const first = r.stats.members[0]!;
    expect(back.stats.titles.m0!.titleId).toBe(r.stats.titles[first.id]!.titleId);
    expect(back.ai.members.m0!.vibe).toEqual(w.ai.members[first.id]!.vibe);
    expect(back.ai.members.m0!.song?.songId).toBe(w.ai.members[first.id]!.song?.songId);
    expect(back.meta).toEqual(r.meta);
    // every id reference resolves
    const ids = new Set(back.stats.members.map((m) => m.id));
    for (const l of back.stats.group.leaderboard) expect(ids.has(l.memberId)).toBe(true);
  });

  it('leaks no phone numbers and no message text', async () => {
    const { raw, r, json } = await demo();
    const phones = raw.senders.filter((s) => s.isPhoneNumber);
    expect(phones.length).toBeGreaterThan(0);
    for (const p of phones) {
      expect(json).not.toContain(p.id);
      expect(json).not.toContain(p.id.replace(/\D/g, ''));
    }
    for (const m of r.aiInput.members) for (const s of m.samples) if (s.length > 25) expect(json).not.toContain(JSON.stringify(s).slice(1, -1));
    expect(JSON.parse(json).stats.members.every((m: { firstMessage: { text: string } | null }) => !m.firstMessage?.text)).toBe(true);
  });

  it('keeps first-message text only when "show message text" was on', async () => {
    const { r, json } = await demo(true);
    const firstText = r.stats.members.find((m) => m.firstMessage?.kind === 'text' && m.firstMessage.text)?.firstMessage?.text;
    expect(firstText).toBeTruthy();
    expect(parseWrapped(json).stats.members.some((m) => m.firstMessage?.text === firstTextSnippet(firstText!))).toBe(true);
  });

  it('stores exactly the snippet the intro card shows, never more', async () => {
    const { r, json } = await demo(true);
    const back = parseWrapped(json);
    r.stats.members.forEach((m, i) => {
      const f = m.firstMessage;
      const shown = f && f.kind === 'text' ? firstTextSnippet(f.text) : '';
      expect(back.stats.members[i]!.firstMessage?.text ?? '').toBe(shown);
    });
  });

  it('cuts a long first message to the card snippet', async () => {
    const { w } = await demo(true);
    const text = 'so basically the plan for tonight is that we all meet at the station around nine and then take the last train to the beach, ok?? '.repeat(40);
    const long = { ...w, stats: { ...w.stats, members: w.stats.members.map((m, i) => (i === 0 && m.firstMessage ? { ...m, firstMessage: { ...m.firstMessage, kind: 'text' as const, text } } : m)) } };
    const json = serializeWrapped(long);
    const stored = parseWrapped(json).stats.members[0]!.firstMessage!.text;
    expect(stored).toBe(truncateSnippet(text, FIRST_TEXT_SNIPPET));
    expect(stored.endsWith('\u{2026}')).toBe(true);
    expect(graphemes(stored).length).toBeLessThanOrEqual(FIRST_TEXT_SNIPPET + 1);
    expect(json).not.toContain('the last train to the beach');
  });

  it('fits Hindi, emoji and stacked combining marks into the saved snippet', async () => {
    const { w } = await demo(true);
    const withFirst = (text: string) =>
      serializeWrapped({ ...w, stats: { ...w.stats, members: w.stats.members.map((m, i) => (i === 0 ? { ...m, firstMessage: { ts: w.stats.rangeStart, kind: 'text' as const, text } } : m)) } });
    const hindi = '\u{0928}\u{092E}\u{0938}\u{094D}\u{0924}\u{0947} '.repeat(30);
    const family = '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}'.repeat(80);
    const zalgo = `z${'\u{0301}'.repeat(300)} `.repeat(10);
    for (const text of [hindi, family, zalgo]) {
      const stored = parseWrapped(withFirst(text)).stats.members[0]!.firstMessage!.text;
      expect(stored).toBe(firstTextSnippet(text));
      expect(stored.length).toBeGreaterThan(0);
    }
  });

  it('drops first-message text for media and deleted firsts', async () => {
    const { w } = await demo(true);
    const media = { ...w, stats: { ...w.stats, members: w.stats.members.map((m, i) => (i === 0 ? { ...m, firstMessage: { ts: w.stats.rangeStart, kind: 'media' as const, text: 'IMG-20260101-WA0001.jpg (file attached)' } } : m)) } };
    expect(parseWrapped(serializeWrapped(media)).stats.members[0]!.firstMessage!.text).toBe('');
  });

  it('rejects anything malformed or tampered', async () => {
    const { json } = await demo();
    const bad = (mut: (o: any) => void) => {
      const o = JSON.parse(json);
      mut(o);
      return () => parseWrapped(JSON.stringify(o));
    };
    expect(() => parseWrapped('not json')).toThrow(WrappedFileError);
    expect(() => parseWrapped('{"format":"other"}')).toThrow(WrappedFileError);
    expect(() => parseWrapped('x'.repeat(2_000_001))).toThrow(WrappedFileError);
    expect(bad((o) => (o.version = 99))).toThrow(/different version/);
    expect(bad((o) => (o.stats.members[0].messages = 'lots'))).toThrow(WrappedFileError);
    expect(bad((o) => (o.stats.members[0].activity.hours = [1, 2]))).toThrow(WrappedFileError);
    expect(bad((o) => (o.stats.members[0].extra = 1))).toThrow(WrappedFileError);
    expect(bad((o) => (o.stats.members[0].id = '+919876543210'))).toThrow(WrappedFileError);
    expect(bad((o) => (o.stats.group.leaderboard[0].memberId = 'm999'))).toThrow(WrappedFileError);
    expect(bad((o) => (o.stats.members[0].rank = Number.POSITIVE_INFINITY))).toThrow(WrappedFileError); // JSON -> null
    expect(
      bad((o) => {
        const k = Object.keys(o.ai.members).find((id) => o.ai.members[id].song)!;
        o.ai.members[k].song.spotifyUrl = 'javascript:alert(1)';
      }),
    ).toThrow(WrappedFileError);
    expect(bad((o) => (o.ai.group.song = { ...o.ai.group.song, spotifyUrl: 'https://open.spotify.com.evil.test/search/x' }))).toThrow(WrappedFileError);
    // first-message text longer than the card snippet (a crafted file smuggling message text)
    expect(bad((o) => (o.stats.members[0].firstMessage = { ts: o.stats.rangeStart, kind: 'text', text: 'word '.repeat(17) }))).toThrow(WrappedFileError);
    expect(bad((o) => (o.stats.members[0].firstMessage = { ts: o.stats.rangeStart, kind: 'text', text: `a${'\u{0301}'.repeat(700)}` }))).toThrow(WrappedFileError);
  });

  it('round-trips a one-on-one chat (no Text Twin)', async () => {
    const raw = parseChatText(buildDemoDm(2026), { fileName: 'WhatsApp Chat with Emma Johnson.txt' });
    const r = buildWrapped(raw, {}, 2026, { now: NOW });
    const ai = await computeFallbackAi(r.aiInput);
    const back = parseWrapped(serializeWrapped({ meta: r.meta, stats: r.stats, ai, roastLevel: 'mild', showText: true }));
    expect(back.stats.members).toHaveLength(2);
    expect(Object.values(back.ai.members).every((m) => m.twin === null)).toBe(true);
    expect(back.roastLevel).toBe('mild');
  });

  it('trims a very long first message so the file still opens', async () => {
    const { w } = await demo(true);
    const long = { ...w, stats: { ...w.stats, members: w.stats.members.map((m, i) => (i === 0 && m.firstMessage ? { ...m, firstMessage: { ...m.firstMessage, kind: 'text' as const, text: 'a'.repeat(9000) } } : m)) } };
    expect(parseWrapped(serializeWrapped(long)).stats.members[0]!.firstMessage!.text).toBe(`${'a'.repeat(FIRST_TEXT_SNIPPET)}\u{2026}`);
  });

  it('builds an ASCII file name', () => {
    expect(wrappedFileName('Chai & Chaos', 2026)).toBe('wrapped-2026-chai-and-chaos.json');
    expect(wrappedFileName('\u{1F525}\u{1F525}', 2026)).toBe('wrapped-2026.json');
    expect(wrappedFileName('Jos\u{00E9} & Zo\u{00EB}', 2026)).toBe('wrapped-2026-jose-and-zoe.json');
  });

  it('keeps masked phone-number digits out of the file name', () => {
    // a DM with an unsaved contact is titled "<name> & <masked number>"
    const masked = '+91 90\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}234';
    expect(wrappedFileName(`Aarav & ${masked}`, 2026)).toBe('wrapped-2026-dm.json');
    expect(wrappedFileName(`${masked} & Aarav`, 2026)).toBe('wrapped-2026-dm.json');
    expect(wrappedFileName(masked, 2026)).toBe('wrapped-2026.json');
    expect(wrappedFileName(`Goa Gang & ${masked} & Aarav`, 2026)).toBe('wrapped-2026.json');
    for (const t of [`Aarav & ${masked}`, masked]) expect(wrappedFileName(t, 2026).replace('2026', '')).not.toMatch(/\d/);
  });

  describe('eras and moments', () => {
    const era = (over: Partial<Era> = {}): Era => ({
      start: '2026-01-01',
      end: '2026-04-30',
      messages: 120,
      perDay: 1,
      share: 0.4,
      trait: 'night',
      traits: ['night', 'chaotic'],
      topWord: 'chai',
      topEmoji: '\u{1F602}',
      peakHour: 23,
      topMemberId: null,
      ...over,
    });
    const moment = (over: Partial<Moment> = {}): Moment => ({ kind: 'peak-day', start: 1000, end: 1000, value: 42, extra: 0, memberIds: [], ...over });
    const withExtras = (w: WrappedFile): WrappedFile => {
      const [a, b] = w.stats.members;
      const stats: WrappedStats = {
        ...w.stats,
        members: w.stats.members.map((m, i) =>
          i === 0 ? { ...m, eras: [era(), era({ start: '2026-05-01', end: '2026-12-08', trait: 'busy', traits: ['busy'], topWord: null })], moments: [moment({ kind: 'streak', end: 9000, value: 12, memberIds: [m.id] })] } : m,
        ),
        group: {
          ...w.stats.group,
          eras: [era({ topMemberId: a!.id }), era({ start: '2026-05-01', topMemberId: b!.id })],
          moments: [moment({ memberIds: [a!.id, b!.id] }), moment({ kind: 'longest-silence', start: 10, end: 500, value: 70, extra: 3 })],
        },
      };
      return { ...w, stats };
    };

    it('round-trips eras and moments under opaque ids', async () => {
      const { w } = await demo();
      const json = serializeWrapped(withExtras(w));
      const back = parseWrapped(json);
      expect(back.stats.group.eras?.map((e) => e.topMemberId)).toEqual(['m0', 'm1']);
      expect(back.stats.group.moments?.[0]!.memberIds).toEqual(['m0', 'm1']);
      expect(back.stats.group.moments?.[1]).toEqual(moment({ kind: 'longest-silence', start: 10, end: 500, value: 70, extra: 3 }));
      expect(back.stats.members[0]!.eras).toHaveLength(2);
      expect(back.stats.members[0]!.eras![0]).toEqual(era());
      expect(back.stats.members[0]!.moments![0]!.memberIds).toEqual(['m0']);
      for (const m of w.stats.members) if (/\d/.test(m.id)) expect(json).not.toContain(m.id);
    });

    it('still opens an older file without them', async () => {
      const { w } = await demo();
      const o = JSON.parse(serializeWrapped(withExtras(w)));
      // a file saved before eras and moments existed has neither key
      for (const s of [o.stats.group, ...o.stats.members]) {
        delete s.eras;
        delete s.moments;
      }
      const back = parseWrapped(JSON.stringify(o));
      expect(back.stats.group.eras).toBeUndefined();
      expect('moments' in back.stats.group).toBe(false);
      expect(back.stats.members.every((m) => !('eras' in m) && !('moments' in m))).toBe(true);
    });

    it('trims what the importer would reject instead of failing the save', async () => {
      const { w } = await demo();
      const ids = w.stats.members.map((m) => m.id);
      const many: WrappedFile = {
        ...w,
        stats: {
          ...w.stats,
          group: {
            ...w.stats.group,
            eras: Array.from({ length: 6 }, () => era({ topMemberId: 'someone-gone', topWord: 'x'.repeat(60) })),
            moments: Array.from({ length: 15 }, () => moment({ kind: 'full-house', memberIds: [...ids, 'someone-gone', ...Array.from({ length: 60 }, () => ids[0]!)] })),
          },
        },
      };
      const back = parseWrapped(serializeWrapped(many));
      expect(back.stats.group.eras).toHaveLength(4);
      expect(back.stats.group.eras![0]!.topMemberId).toBeNull();
      expect(back.stats.group.eras![0]!.topWord).toBeNull();
      expect(back.stats.group.moments).toHaveLength(12);
      expect(back.stats.group.moments![0]!.memberIds).toHaveLength(50);
    });

    it('rejects a bad trait, a dangling member id or a malformed entry', async () => {
      const { w } = await demo();
      const json = serializeWrapped(withExtras(w));
      const bad = (mut: (o: any) => void) => {
        const o = JSON.parse(json);
        mut(o);
        return () => parseWrapped(JSON.stringify(o));
      };
      expect(bad(() => undefined)).not.toThrow();
      expect(bad((o) => (o.stats.group.eras[0].trait = 'evil'))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.members[0].eras[0].traits = ['night', 'busy', 'quiet', 'memes']))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.members[0].eras[0].traits = []))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.eras[0].topMemberId = 'm999'))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.moments[0].memberIds = ['m0', 'm999']))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.members[0].moments[0].memberIds = ['+919876543210']))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.moments[0].kind = 'secret'))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.moments[1].end = 5))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.moments[0].value = -1))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.eras[0].messages = 1.5))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.eras[0].peakHour = 24))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.eras[0].start = 'Jan 1'))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.eras[0].topWord = 'w'.repeat(41)))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.eras[0].topEmoji = 'e'.repeat(17)))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.eras[0].extra = 1))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.eras = Array.from({ length: 5 }, () => o.stats.group.eras[0])))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.moments = Array.from({ length: 13 }, () => o.stats.group.moments[0])))).toThrow(WrappedFileError);
      expect(bad((o) => (o.stats.group.eras = null))).toThrow(WrappedFileError);
    });
  });
});
