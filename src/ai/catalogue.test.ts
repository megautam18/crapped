/**
 * The real song catalogue (src/data/songs/<lang>.json, built by scripts/songs/build.mjs), as the
 * app loads it: file invariants, and rules-mode song picks that follow the group's language.
 */
import { describe, expect, it } from 'vitest';
import type { AiInput, SongDef, SongTag } from '../types';
import { VIBE_IDS } from '../types';
import { CHAOTIC_TEXTS, DRY_TEXTS, hinglishGroup, makeMember, PLANNER_TEXTS, WHOLESOME_TEXTS } from './__fixtures__/hinglish';
import { AI_VIBES } from './data';
import { computeRulesAi } from './rules';
import { loadSongCatalogue, TAG_MOOD } from './songs';

const LANGS = ['en', 'hi', 'pa', 'ta', 'te'];
const CAPS: Record<string, number> = { en: 2000, hi: 1500, pa: 600, ta: 600, te: 600 };
const TAGS = new Set(Object.keys(TAG_MOOD) as SongTag[]);

const songs: SongDef[] = await loadSongCatalogue();
const byId = new Map(songs.map((s) => [s.id, s]));

function picksOf(input: AiInput): SongDef[] {
  const res = computeRulesAi(input, { vibes: AI_VIBES, songs: { version: 1, songs } });
  return [...Object.values(res.members).map((m) => m.song), res.group.song].map((p) => byId.get(p!.songId)!);
}

const repeatTo = (texts: readonly string[], n: number) => Array.from({ length: n }, (_, i) => texts[i % texts.length] as string);

describe('song catalogue files', () => {
  it('has every language, within its cap, with unique ids', () => {
    expect(new Set(songs.map((s) => s.id)).size).toBe(songs.length);
    for (const l of LANGS) {
      const n = songs.filter((s) => s.language === l).length;
      expect(n).toBeGreaterThan(0);
      expect(n).toBeLessThanOrEqual(CAPS[l]!);
    }
    expect(songs.every((s) => LANGS.includes(s.language))).toBe(true);
  });

  it('every song has a title, an artist and 2-5 distinct valid tags', () => {
    for (const s of songs) {
      expect(s.title.trim().length).toBeGreaterThan(0);
      expect(s.artist.trim().length).toBeGreaterThan(0);
      expect(s.tags.length).toBeGreaterThanOrEqual(2);
      expect(s.tags.length).toBeLessThanOrEqual(5);
      expect(new Set(s.tags).size).toBe(s.tags.length);
      for (const t of s.tags) expect(TAGS.has(t)).toBe(true);
    }
  });

  it('keeps the hand-picked songs with their vibe lines; generated songs have mood numbers instead', () => {
    const withLine = songs.filter((s) => s.vibe);
    expect(withLine.length).toBeGreaterThanOrEqual(150);
    const generated = songs.filter((s) => !s.vibe);
    expect(generated.length).toBeGreaterThan(1000);
    for (const s of generated) {
      expect(s.mood).toBeDefined();
      for (const k of ['valence', 'energy', 'danceability'] as const) {
        expect(s.mood![k]).toBeGreaterThanOrEqual(0);
        expect(s.mood![k]).toBeLessThanOrEqual(1);
      }
      expect(s.popularity).toBeGreaterThanOrEqual(0);
      expect(s.popularity).toBeLessThanOrEqual(100);
    }
  });
});

describe('rules-mode picks follow the language of the chat', () => {
  it('a Hinglish group gets mostly Hindi/Punjabi songs', () => {
    const picks = picksOf(hinglishGroup());
    const desi = picks.filter((s) => s.language === 'hi' || s.language === 'pa').length;
    expect(desi).toBeGreaterThanOrEqual(Math.ceil(picks.length / 2));
    expect(new Set(picks.map((s) => s.id)).size).toBe(picks.length);
  });

  it('an all-Hinglish group gets Hindi/Punjabi songs for (nearly) everyone', () => {
    const HINGLISH_DRY = ['haan theek hai', 'acha thik hai', 'hmm ok bhai', 'theek hai yaar', 'haan bhai', 'kal dekhte hai'];
    const HINGLISH_WHOLESOME = ['love you yaar, tum sab meri family ho', 'bohot proud hai tum pe yaar', 'happy birthday bhai, bohot saara pyaar', 'miss kar rahi hoon tum sab ko yaar', 'thank you yaar, tum log best ho'];
    const input: AiInput = {
      year: 2026,
      members: [
        makeMember({ id: 'a', name: 'A', messages: 120, texts: repeatTo(CHAOTIC_TEXTS, 120), peakHour: 23, habits: { nightShare: 0.2 } }),
        makeMember({ id: 'b', name: 'B', messages: 90, texts: repeatTo(PLANNER_TEXTS, 90), peakHour: 11 }),
        makeMember({ id: 'c', name: 'C', messages: 80, texts: repeatTo(HINGLISH_WHOLESOME, 80), peakHour: 20 }),
        makeMember({ id: 'd', name: 'D', messages: 70, texts: repeatTo(HINGLISH_DRY, 70), peakHour: 14 }),
      ],
    };
    const picks = picksOf(input);
    const desi = picks.filter((s) => s.language === 'hi' || s.language === 'pa').length;
    expect(desi).toBeGreaterThanOrEqual(picks.length - 1);
  });

  it('an English-heavy group gets English songs', () => {
    const EN_CHAOTIC = ['lmao what is even happening \u{1F602}\u{1F602}', 'this group is a circus lol', 'im literally screaming \u{1F480}', 'bro you are insane \u{1F602}', 'no way hahaha \u{1F923}', 'wait what lmao', 'who let him cook \u{1F480}\u{1F480}'];
    const EN_PLANNER = ['meeting at 5 pm tomorrow, everyone confirm please', 'I booked the table for 8, be on time', 'send your share of the bill by tonight', 'cab is booked for 6:30', 'itinerary is ready, check the doc', 'reminder: flight at 10 am sunday'];
    const EN_WHOLESOME = ['love you guys \u{2764}\u{FE0F}', 'so proud of you!!', 'happy birthday, have the best day \u{1F970}', 'thank you for always being there \u{1F917}', 'miss you all so much', 'you guys are the best'];
    const EN_DRY = ['ok', 'hmm', 'fine', 'sure', 'noted', 'cool', 'okay then', 'sounds good'];
    const input: AiInput = {
      year: 2026,
      members: [
        makeMember({ id: 'a', name: 'A', messages: 120, texts: repeatTo(EN_CHAOTIC, 120), peakHour: 23, habits: { nightShare: 0.2 } }),
        makeMember({ id: 'b', name: 'B', messages: 90, texts: repeatTo(EN_PLANNER, 90), peakHour: 11 }),
        makeMember({ id: 'c', name: 'C', messages: 80, texts: repeatTo(EN_WHOLESOME, 80), peakHour: 20 }),
        makeMember({ id: 'd', name: 'D', messages: 70, texts: repeatTo(EN_DRY, 70), peakHour: 14 }),
        makeMember({ id: 'e', name: 'E', messages: 60, texts: repeatTo(DRY_TEXTS.filter((t) => !/acha|achha|theek|thik|haan/.test(t)), 60), peakHour: 16 }),
        makeMember({ id: 'f', name: 'F', messages: 100, texts: repeatTo(WHOLESOME_TEXTS.filter((t) => !/bohot|tum|sab|bhai/.test(t)), 100), peakHour: 21 }),
      ],
    };
    const picks = picksOf(input);
    const en = picks.filter((s) => s.language === 'en').length;
    expect(en).toBeGreaterThanOrEqual(picks.length - 1);
  });

  it('every vibe id still has songs to match on', () => {
    for (const v of VIBE_IDS) expect(songs.filter((s) => s.tags.includes(v)).length).toBeGreaterThan(5);
  });
});
