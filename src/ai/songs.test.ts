import { describe, expect, it } from 'vitest';
import type { AiInput, SongDef, SongsFile } from '../types';
import { hinglishGroup, makeMember, SONGS_FIXTURE, VIBES_FIXTURE } from './__fixtures__/hinglish';
import { groupSignals } from './habits';
import { sanitizeContent } from './content';
import { computeRulesAi } from './rules';
import {
  chatMood,
  languageAffinity,
  loadSongCatalogue,
  mergeSongFiles,
  moodFromTags,
  moodSimilarity,
  sanitizeSong,
  songMood,
  spotifySearchUrl,
  spreadMoods,
} from './songs';
import { languageShares, latinLanguage, romanisedIndicLanguage } from './text';

/** Catalogue-style songs: tags + mood numbers, no vibe line (like the phase-7 catalogue). */
const MOOD_CATALOGUE: SongsFile = {
  version: 1,
  songs: [
    { id: 'party-banger', title: 'Party Banger', artist: 'DJ A', language: 'en', tags: ['party', 'hype'], mood: { valence: 0.8, energy: 0.92, danceability: 0.88, tempo: 128 } },
    { id: 'lofi-study', title: 'Lofi Study', artist: 'Beats B', language: 'en', tags: ['chill', 'nerdy'], mood: { valence: 0.5, energy: 0.2, danceability: 0.45 } },
    { id: 'heartbreak', title: 'Heartbreak', artist: 'Sad C', language: 'hi', tags: ['sad', 'dramatic'], mood: { valence: 0.12, energy: 0.35, danceability: 0.3 } },
    { id: 'love-ballad', title: 'Love Ballad', artist: 'Croon D', language: 'hi', tags: ['romantic', 'wholesome'], mood: { valence: 0.7, energy: 0.35, danceability: 0.5 } },
    { id: 'friends-forever', title: 'Friends Forever', artist: 'Band E', language: 'hi', tags: ['squad', 'wholesome', 'nostalgic'], mood: { valence: 0.82, energy: 0.5, danceability: 0.6 } },
    { id: 'quiet-storm', title: 'Quiet Storm', artist: 'Calm F', language: 'en', tags: ['quiet', 'dry', 'chill'], mood: { valence: 0.4, energy: 0.15, danceability: 0.35 } },
    { id: 'roadtrip', title: 'Roadtrip', artist: 'Wheels G', language: 'hi', tags: ['planner', 'squad', 'hype'], mood: { valence: 0.75, energy: 0.75, danceability: 0.65 } },
    { id: '3am-thoughts', title: '3AM Thoughts', artist: 'Owl H', language: 'en', tags: ['night-owl', 'unhinged'], mood: { valence: 0.3, energy: 0.55, danceability: 0.5 } },
    { id: 'clown-music', title: 'Clown Music', artist: 'Circus I', language: 'hi', tags: ['funny', 'chaotic'], mood: { valence: 0.85, energy: 0.85, danceability: 0.8 } },
    { id: 'savage-anthem', title: 'Savage Anthem', artist: 'Roast J', language: 'pa', tags: ['savage', 'hype'], mood: { valence: 0.4, energy: 0.9, danceability: 0.75 } },
  ],
};

const byId = (id: string) => MOOD_CATALOGUE.songs.find((s) => s.id === id)!;

describe('song loader', () => {
  it('merges several SongsFile inputs and dedupes ids (first file wins)', () => {
    const a: SongsFile = {
      version: 1,
      songs: [
        { id: 'x', title: 'X', artist: 'A', language: 'en', vibe: 'starter line', tags: ['party'] },
        { id: 'y', title: 'Y', artist: 'B', language: 'hi', tags: ['sad'] },
      ],
    };
    const b: SongsFile = {
      version: 1,
      songs: [
        { id: 'x', title: 'X (catalogue)', artist: 'A', language: 'en', tags: ['chill'], mood: { valence: 0.5, energy: 0.5, danceability: 0.5 } },
        { id: 'z', title: 'Z', artist: 'C', language: 'ta', tags: ['hype'], mood: { valence: 0.9, energy: 0.9, danceability: 0.9 }, year: 2024, popularity: 71 },
      ],
    };
    const merged = mergeSongFiles([a, b]);
    expect(merged.map((s) => s.id)).toEqual(['x', 'y', 'z']);
    expect(merged[0]!.title).toBe('X');
    expect(merged[0]!.vibe).toBe('starter line');
    expect(merged[2]).toEqual(b.songs[1]);
  });

  it('skips malformed files and entries, unknown tags and bad mood numbers', () => {
    const merged = mergeSongFiles([
      null,
      { songs: 'nope' },
      {
        version: 1,
        songs: [
          { id: 'ok', title: 'Ok', artist: 'A', language: 'PA', tags: ['party', 'bogus', 'party'], mood: { valence: 2, energy: 0.5, danceability: 0.4 } },
          { id: 'bad-mood', title: 'B', artist: 'B', language: 'english!!', tags: [], mood: { valence: 'x' } },
          { id: '', title: 'Nope', artist: 'Z', language: 'en', tags: [] },
          { title: 'No id', artist: 'Z', language: 'en', tags: [] },
        ],
      },
    ]);
    expect(merged.map((s) => s.id)).toEqual(['ok', 'bad-mood']);
    expect(merged[0]).toEqual({ id: 'ok', title: 'Ok', artist: 'A', language: 'pa', tags: ['party'], mood: { valence: 1, energy: 0.5, danceability: 0.4 } });
    expect(merged[1]!.language).toBe('en');
    expect(merged[1]!.mood).toBeUndefined();
    expect(sanitizeSong({ id: 'v', title: 'V', artist: 'W', language: 'en', tags: [], vibe: '   ' })!.vibe).toBeUndefined();
  });

  it('content accepts one SongsFile or several', () => {
    const one = sanitizeContent({ vibes: VIBES_FIXTURE, songs: SONGS_FIXTURE });
    const many = sanitizeContent({ vibes: VIBES_FIXTURE, songs: [SONGS_FIXTURE, MOOD_CATALOGUE, SONGS_FIXTURE] });
    expect(one.songs.songs).toHaveLength(SONGS_FIXTURE.songs.length);
    expect(many.songs.songs).toHaveLength(SONGS_FIXTURE.songs.length + MOOD_CATALOGUE.songs.length);
  });

  it('loadSongCatalogue resolves to a deduped list and is cached', async () => {
    const p1 = loadSongCatalogue();
    expect(loadSongCatalogue()).toBe(p1);
    const songs = await p1;
    expect(Array.isArray(songs)).toBe(true);
    expect(new Set(songs.map((s) => s.id)).size).toBe(songs.length);
  });
});

describe('mood', () => {
  it('maps tags to a target mood in the expected direction', () => {
    const party = moodFromTags({ party: 1, chaotic: 1 });
    const sad = moodFromTags({ sad: 1, dramatic: 1 });
    const night = moodFromTags({ 'night-owl': 1 });
    const chill = moodFromTags({ chill: 1 });
    expect(party.energy).toBeGreaterThan(0.8);
    expect(moodFromTags({ wholesome: 1 }).valence).toBeGreaterThan(0.8);
    expect(sad.valence).toBeLessThan(0.3);
    expect(night.energy).toBeLessThan(0.5);
    expect(night.valence).toBeLessThan(0.5);
    expect(chill.energy).toBeLessThan(0.3);
    expect(moodFromTags({})).toEqual({ valence: 0.5, energy: 0.5, danceability: 0.5 });
  });

  it('uses the song mood when present, else estimates it from tags', () => {
    expect(songMood(byId('heartbreak')).valence).toBe(0.12);
    const tagOnly: SongDef = { id: 't', title: 'T', artist: 'A', language: 'en', tags: ['party'] };
    expect(songMood(tagOnly).energy).toBeGreaterThan(0.8);
  });

  it('similarity is 1 for identical moods and falls with distance', () => {
    const a = { valence: 0.5, energy: 0.5, danceability: 0.5 };
    expect(moodSimilarity(a, a)).toBe(1);
    expect(moodSimilarity(a, { valence: 0.6, energy: 0.5, danceability: 0.5 })).toBeGreaterThan(
      moodSimilarity(a, { valence: 0.9, energy: 0.5, danceability: 0.5 }),
    );
    expect(moodSimilarity({ valence: 0, energy: 0, danceability: 0 }, { valence: 1, energy: 1, danceability: 1 })).toBe(0);
  });
});

describe('rules song match with a mood + tag catalogue (no vibe lines)', () => {
  const input = hinglishGroup();
  const res = computeRulesAi(input, { vibes: VIBES_FIXTURE, songs: MOOD_CATALOGUE });
  const song = (id: string) => byId(res.members[id]!.song!.songId);

  it('gives everyone a unique song', () => {
    const ids = [...Object.values(res.members).map((m) => m.song!.songId), res.group.song!.songId];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('matches sensibly on tags and mood', () => {
    expect(song('priya').tags).toContain('planner');
    expect(song('ananya').tags).toContain('wholesome');
    expect(song('vikram').mood!.energy).toBeLessThanOrEqual(0.2);
    // the chaotic group picks its anthem first; with only three loud songs in this tiny catalogue
    // the two chaotic members and the group can't all get one, but most do
    expect(byId(res.group.song!.songId).mood!.energy).toBeGreaterThanOrEqual(0.7);
    const loud = [song('rohan'), song('kabir'), byId(res.group.song!.songId)].filter((s) => s.mood!.energy >= 0.75);
    expect(loud.length).toBeGreaterThanOrEqual(2);
  });

  it('writes the reason from the profile, with a Spotify search link', () => {
    for (const m of Object.values(res.members)) {
      expect(m.song!.reason).toMatch(/\w/);
      expect(m.song!.spotifyUrl).toBe(spotifySearchUrl(m.song!.title, m.song!.artist));
    }
    expect(res.members.rohan!.song!.language).toBe(song('rohan').language);
  });

  it('can match on mood alone when songs have no tags', () => {
    const untagged: SongsFile = {
      version: 1,
      songs: [
        { id: 'hyper', title: 'Hyper', artist: 'A', language: 'en', tags: [], mood: { valence: 0.75, energy: 0.85, danceability: 0.75 } },
        { id: 'bright', title: 'Bright', artist: 'A', language: 'en', tags: [], mood: { valence: 0.85, energy: 0.55, danceability: 0.6 } },
        { id: 'steady', title: 'Steady', artist: 'A', language: 'en', tags: [], mood: { valence: 0.65, energy: 0.6, danceability: 0.55 } },
        { id: 'calm', title: 'Calm', artist: 'A', language: 'en', tags: [], mood: { valence: 0.45, energy: 0.25, danceability: 0.45 } },
        { id: 'gloom', title: 'Gloom', artist: 'A', language: 'en', tags: [], mood: { valence: 0.1, energy: 0.2, danceability: 0.2 } },
        { id: 'rage', title: 'Rage', artist: 'A', language: 'en', tags: [], mood: { valence: 0.2, energy: 0.95, danceability: 0.5 } },
        { id: 'groove', title: 'Groove', artist: 'A', language: 'en', tags: [], mood: { valence: 0.7, energy: 0.75, danceability: 0.9 } },
        { id: 'bounce', title: 'Bounce', artist: 'A', language: 'en', tags: [], mood: { valence: 0.7, energy: 0.8, danceability: 0.75 } },
        { id: 'sunny', title: 'Sunny', artist: 'A', language: 'en', tags: [], mood: { valence: 0.8, energy: 0.7, danceability: 0.7 } },
      ],
    };
    const r = computeRulesAi(input, { vibes: VIBES_FIXTURE, songs: untagged });
    const mood = (id: string) => untagged.songs.find((s) => s.id === r.members[id]!.song!.songId)!.mood!;
    expect(r.members.vikram!.song!.songId).toBe('calm');
    for (const id of ['rohan', 'kabir']) {
      expect(mood(id).energy).toBeGreaterThanOrEqual(0.7);
      expect(mood(id).valence).toBeGreaterThanOrEqual(0.5);
    }
    expect(['gloom', 'rage']).not.toContain(r.members.ananya!.song!.songId);
  });
});

describe('languageShares', () => {
  it('detects Hinglish, English and Indic scripts', () => {
    const s = languageShares(['bhai kya scene hai', 'see you tomorrow', '\u{0A38}\u{0A24} \u{0A38}\u{0A4D}\u{0A30}\u{0A40}', '\u{1F602}']);
    expect(s.hi).toBeCloseTo(1 / 3, 5);
    expect(s.en).toBeCloseTo(1 / 3, 5);
    expect(s.pa).toBeCloseTo(1 / 3, 5);
    expect(languageShares([])).toEqual({});
  });
});

describe('romanised Punjabi / Tamil / Telugu', () => {
  it('detects each language from marker words and leaves Hinglish and English alone', () => {
    expect(romanisedIndicLanguage('machan enna panra da')).toBe('ta');
    expect(romanisedIndicLanguage('nenu vastunna ra, emaindi')).toBe('te');
    expect(romanisedIndicLanguage('oye paaji kithe ho')).toBe('pa');
    expect(romanisedIndicLanguage('bhai kya scene hai aaj')).toBeNull();
    expect(romanisedIndicLanguage('see you at the cafe tomorrow')).toBeNull();
    const s = languageShares(['machan enna panra', 'dei enga iruka', 'ok see you']);
    expect(s.ta).toBeCloseTo(2 / 3, 5);
  });
});

describe('language affinity', () => {
  const song = (language: string) => ({ id: 'x', title: 'X', artist: 'A', language, tags: [] }) as SongDef;
  it('scores the main language 1 and related languages lower', () => {
    const hinglish = { hi: 0.9, en: 0.1 };
    expect(languageAffinity(hinglish, song('hi'))).toBe(1);
    expect(languageAffinity(hinglish, song('pa'))).toBeCloseTo(0.7, 5);
    expect(languageAffinity(hinglish, song('en'))).toBeCloseTo(0.3, 5);
    expect(languageAffinity(hinglish, song('ta'))).toBe(0);
    expect(languageAffinity({ en: 0.5, hi: 0.5 }, song('hi'))).toBe(1);
    expect(languageAffinity({}, song('en'))).toBe(0);
  });
});

describe('chat mood', () => {
  it('reads loud, laughing texters as happier and more energetic than dry ones', () => {
    const [loud, dry] = hinglishGroup().members.filter((m) => m.id === 'rohan' || m.id === 'vikram').sort((a) => (a.id === 'rohan' ? -1 : 1));
    const a = chatMood(loud!);
    const b = chatMood(dry!);
    expect(a.valence).toBeGreaterThan(b.valence + 0.2);
    expect(a.energy).toBeGreaterThan(b.energy + 0.2);
  });

  it('spreadMoods pushes members apart from the group average and stays in range', () => {
    const out = spreadMoods([
      { valence: 0.6, energy: 0.6, danceability: 0.6 },
      { valence: 0.4, energy: 0.4, danceability: 0.4 },
    ]);
    expect(out[0]!.valence).toBeGreaterThan(0.6);
    expect(out[1]!.energy).toBeLessThan(0.4);
    for (const m of spreadMoods([{ valence: 1, energy: 0, danceability: 0.5 }, { valence: 0, energy: 1, danceability: 0.5 }])) {
      for (const v of Object.values(m)) expect(v >= 0.05 && v <= 0.95).toBe(true);
    }
  });
});

describe('group song', () => {
  const texts = ['haan', 'ok', 'hmm'];
  const group = (perMember: number[]): AiInput => ({
    year: 2026,
    members: perMember.map((n, i) => makeMember({ id: `m${i}`, name: `M${i}`, messages: n, texts, peakHour: 12 })),
  });

  it('reads busy, dead, balanced and carried chats', () => {
    const keys = (input: AiInput) => groupSignals(input).map((s) => s.key);
    expect(keys(group([9000, 8000, 7000]))).toContain('busy');
    expect(keys(group([9000, 8000, 7000]))).toContain('balanced');
    expect(keys(group([40, 30, 20]))).toContain('dead');
    expect(keys(group([40, 30, 20]))).not.toContain('balanced');
    expect(keys(group([5000, 300, 200]))).toContain('carried');
  });

  it('no longer forces a squad anthem and picks before the members', () => {
    const res = computeRulesAi(hinglishGroup(), { vibes: VIBES_FIXTURE, songs: MOOD_CATALOGUE });
    // the chaotic group's single best song in this catalogue
    expect(res.group.song!.songId).toBe('clown-music');
  });
});

describe('Hinglish vs English per message', () => {
  it('counts short Hinglish as Hindi, ignores filler, and keeps English English', () => {
    for (const t of ['kya hua', 'arre yaar', 'abe chup', 'kidhar hai', 'acha', 'bhot sahi', 'mera phone', 'chalo done']) expect(latinLanguage(t)).toBe('hi');
    for (const t of ['ok', 'lol', 'haha', 'hmm', 'omg']) expect(latinLanguage(t)).toBeNull();
    for (const t of ['are you coming tonight', 'see you tomorrow', 'that was so funny', 'where are you']) expect(latinLanguage(t)).toBe('en');
    const everyday = ['kya hua', 'haan bhai', 'kaha hai tu', 'arre yaar', 'ok', 'lol', 'mujhe nahi pata', 'sahi hai', 'are you coming', 'abe chup'];
    expect(languageShares(everyday).hi!).toBeGreaterThan(0.85);
  });
});
