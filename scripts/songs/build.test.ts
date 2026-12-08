/**
 * Unit tests for the song catalogue pipeline helpers (scripts/songs/lib.mjs): genre/feature ->
 * tag/mood mapping, crowd tags, dedupe, filters, language assignment, popularity, ids, caps.
 */
import { describe, expect, it } from 'vitest';
import { TAG_MOOD as APP_TAG_MOOD } from '../../src/ai/songs';
import {
  artistLanguageCounts,
  artistPriorLanguage,
  bracketGroups,
  baseSongId,
  baseTitle,
  capSongs,
  crowdTagsAndMood,
  crowdTagScores,
  datasetAudioReason,
  datasetMood,
  datasetTags,
  datasetTagScores,
  dedupeDataset,
  displayTitle,
  FEATURE_RULES,
  GENRE_TAGS,
  isDatasetEnglish,
  listensToPopularity,
  looksEnglish,
  markerLanguage,
  mbLanguage,
  moodFromTagList,
  nonEnglishArtistSet,
  parseCsv,
  pickTags,
  prepareDataset,
  quantile,
  resolveDatasetLanguage,
  resolveIndianLanguage,
  scriptLanguage,
  slugify,
  SONG_TAGS,
  songKey,
  splitCredit,
  TAG_MOOD,
  tagLanguage,
  TitleIndex,
  uniqueId,
  unwantedReason,
  weightedCrowdTags,
} from './lib.mjs';

type Track = ReturnType<typeof makeTrack>;

/** A dataset track with neutral features; override what the test needs. */
function makeTrack(over: Partial<Record<string, unknown>> = {}) {
  return {
    trackId: 't1',
    title: 'Song',
    album: 'Album',
    artists: ['Artist'],
    popularity: 50,
    durationMs: 200_000,
    explicit: false,
    danceability: 0.5,
    energy: 0.5,
    speechiness: 0.05,
    acousticness: 0.2,
    instrumentalness: 0,
    liveness: 0.1,
    valence: 0.5,
    tempo: 110,
    genres: ['pop'],
    ...over,
  } as {
    trackId: string;
    title: string;
    album: string;
    artists: string[];
    popularity: number;
    durationMs: number;
    explicit: boolean;
    danceability: number;
    energy: number;
    speechiness: number;
    acousticness: number;
    instrumentalness: number;
    liveness: number;
    valence: number;
    tempo: number;
    genres: string[];
  };
}

const VALID = new Set(SONG_TAGS);

describe('tag table mirrors the app', () => {
  it('SONG_TAGS and TAG_MOOD match src/ai/songs.ts exactly', () => {
    expect(new Set(SONG_TAGS)).toEqual(new Set(Object.keys(APP_TAG_MOOD)));
    expect(TAG_MOOD).toEqual(APP_TAG_MOOD);
  });

  it('every genre and feature rule maps only to valid SongTags', () => {
    for (const tags of Object.values(GENRE_TAGS)) for (const t of tags) expect(VALID.has(t)).toBe(true);
    for (const r of FEATURE_RULES) for (const t of r.tags) expect(VALID.has(t)).toBe(true);
  });
});

describe('dataset genre + audio features -> tags and mood', () => {
  it('high energy + danceability -> party and hype', () => {
    const tags = datasetTags(makeTrack({ energy: 0.9, danceability: 0.8, valence: 0.7 }));
    expect(tags).toContain('party');
    expect(tags).toContain('hype');
  });

  it('low valence -> sad', () => {
    expect(datasetTags(makeTrack({ valence: 0.12, energy: 0.3 }))).toContain('sad');
  });

  it('high acousticness + low energy -> chill and quiet', () => {
    const tags = datasetTags(makeTrack({ acousticness: 0.85, energy: 0.2, valence: 0.45 }));
    expect(tags).toContain('chill');
    expect(tags).toContain('quiet');
  });

  it('hip-hop with high speechiness -> savage, plus funny when upbeat', () => {
    const grim = datasetTags(makeTrack({ genres: ['hip-hop'], speechiness: 0.3, valence: 0.3 }));
    expect(grim).toContain('savage');
    expect(grim).not.toContain('funny');
    expect(datasetTags(makeTrack({ genres: ['hip-hop'], speechiness: 0.3, valence: 0.75 }))).toContain('funny');
    // desi hip hop sits under `indian`: very high speechiness counts as rap too
    expect(datasetTags(makeTrack({ genres: ['indian'], speechiness: 0.4, valence: 0.4 }))).toContain('savage');
  });

  it('fast rap -> spammy; flat, low-energy songs -> dry', () => {
    expect(datasetTags(makeTrack({ genres: ['hip-hop'], speechiness: 0.35, tempo: 165, energy: 0.7 }))).toContain('spammy');
    expect(datasetTagScores(makeTrack({ valence: 0.35, energy: 0.3, danceability: 0.4, acousticness: 0.3 })).dry).toBeGreaterThan(0);
    expect(datasetTagScores(makeTrack({ valence: 0.8, energy: 0.3, danceability: 0.4 })).dry).toBeUndefined();
  });

  it('explicit -> savage', () => {
    expect(datasetTagScores(makeTrack({ explicit: true })).savage).toBeGreaterThan(0);
  });

  it('genre table: romance -> romantic, sleep -> quiet, study -> nerdy, happy -> wholesome', () => {
    expect(datasetTags(makeTrack({ genres: ['romance'] }))).toContain('romantic');
    expect(datasetTags(makeTrack({ genres: ['sleep'] }))).toContain('quiet');
    expect(datasetTags(makeTrack({ genres: ['study'] }))).toContain('nerdy');
    expect(datasetTags(makeTrack({ genres: ['happy'] }))).toContain('wholesome');
  });

  it('genres of duplicate rows add up, each diluted by the number of genres', () => {
    const s = datasetTagScores(makeTrack({ genres: ['party', 'dance'] }));
    expect(s.party).toBeCloseTo(2 / Math.sqrt(2), 6);
    expect(s.party).toBeGreaterThan(s.squad!);
    expect(datasetTagScores(makeTrack({ genres: ['romance'] })).romantic).toBe(1);
  });

  it('always gives 2-5 distinct valid tags, padding from the mood when rules are silent', () => {
    const quiet = datasetTags(makeTrack({ genres: ['pop'] })); // neutral: no rule fires
    expect(quiet.length).toBe(2);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const genres = Object.keys(GENRE_TAGS);
    for (let i = 0; i < 500; i++) {
      const tags = datasetTags(
        makeTrack({
          genres: [genres[Math.floor(rnd() * genres.length)]!, genres[Math.floor(rnd() * genres.length)]!],
          valence: rnd(),
          energy: rnd(),
          danceability: rnd(),
          acousticness: rnd(),
          speechiness: rnd() * 0.5,
          tempo: 60 + rnd() * 120,
          explicit: rnd() < 0.2,
        }),
      );
      expect(tags.length).toBeGreaterThanOrEqual(2);
      expect(tags.length).toBeLessThanOrEqual(5);
      expect(new Set(tags).size).toBe(tags.length);
      for (const t of tags) expect(VALID.has(t)).toBe(true);
    }
  });

  it('mood comes straight from the audio features (2 decimals), tempo in whole BPM', () => {
    expect(datasetMood(makeTrack({ valence: 0.12345, energy: 0.9, danceability: 0.4, tempo: 127.6 }))).toEqual({
      valence: 0.12,
      energy: 0.9,
      danceability: 0.4,
      tempo: 128,
    });
  });

  it('pickTags keeps strong tags only, in score order', () => {
    expect(pickTags({ party: 3, hype: 2, chill: 0.5 }, undefined)).toEqual(['party', 'hype']);
    expect(pickTags({ a: 5 } as Record<string, number>, { valence: 0.15, energy: 0.3, danceability: 0.35 })).toContain('sad');
  });
});

describe('MusicBrainz crowd tags -> tags and mood', () => {
  const block = {
    recording: [{ tag: 'sad', count: 3 }],
    release_group: [{ tag: 'bollywood', count: 2 }],
    artist: [{ tag: 'romantic', count: 10, artist_mbid: 'x' }, { tag: 'zero', count: 0 }],
  };

  it('weights recording > release group > artist, by log votes', () => {
    const w = weightedCrowdTags(block);
    expect(w.map((x) => x.tag)).toEqual(['sad', 'bollywood', 'romantic']);
    expect(w[0]!.weight).toBeCloseTo(3 * Math.log1p(3), 6);
    expect(w[2]!.weight).toBeCloseTo(Math.log1p(10), 6);
  });

  it('maps crowd tags into the SongTag union and estimates mood from them', () => {
    const r = crowdTagsAndMood(weightedCrowdTags(block), 2019, 'hi');
    // romantic: artist tag (log 11) + bollywood; sad: recording tag (3 x log 4); bollywood -> dramatic too
    expect(r.tags).toEqual(['romantic', 'sad', 'dramatic']);
    expect(r.defaulted).toBe(false);
    expect(r.mood.valence).toBeLessThan(0.45);
    const party = crowdTagsAndMood([{ tag: 'Bhangra', weight: 2 }, { tag: 'punjabi pop', weight: 1 }], 2021, 'pa');
    expect(party.tags).toContain('party');
    expect(party.mood.energy).toBeGreaterThan(0.75);
  });

  it('old songs lean nostalgic', () => {
    expect(crowdTagScores([{ tag: 'rock', weight: 1 }], 1987).nostalgic).toBeGreaterThan(0);
    expect(crowdTagScores([{ tag: 'rock', weight: 1 }], 2020).nostalgic).toBeUndefined();
  });

  it('songs without usable crowd tags fall back to language defaults (2+ tags)', () => {
    const r = crowdTagsAndMood([{ tag: 'tamil', weight: 2 }], 2024, 'ta');
    expect(r.defaulted).toBe(true);
    expect(r.tags.length).toBeGreaterThanOrEqual(2);
    for (const t of r.tags) expect(VALID.has(t)).toBe(true);
  });

  it('mood from a tag list weighs the first tags most', () => {
    const m = moodFromTagList(['party', 'sad']);
    expect(m.energy).toBeGreaterThan((TAG_MOOD.party.energy + TAG_MOOD.sad.energy) / 2);
    expect(moodFromTagList([])).toEqual({ valence: 0.5, energy: 0.5, danceability: 0.5 });
  });
});

describe('dedupe and normalisation', () => {
  it('base titles drop film/feat/version context and fold accents and punctuation', () => {
    expect(baseTitle('Kesariya (From "Brahmastra")')).toBe('kesariya');
    expect(baseTitle('Thithithara - From \u{201C}Second Show\u{201D}')).toBe('thithithara');
    expect(baseTitle('Ghost - Acoustic')).toBe('ghost');
    expect(baseTitle('Despacito feat. Daddy Yankee')).toBe('despacito');
    expect(baseTitle('Caf\u{E9} & Cr\u{E8}me')).toBe('cafe and creme');
    expect(baseTitle("Don\u{2019}t Stop Me Now")).toBe(baseTitle("Don't Stop Me Now"));
    expect(songKey('Kesariya (From "Brahmastra")', ['Pritam', 'Arijit Singh'])).toBe(songKey('Kesariya', ['Pritam']));
  });

  it('dedupes dataset rows by title + primary artist, keeps the most popular and unions genres', () => {
    const rows = [
      makeTrack({ trackId: 'b', title: 'Tum Hi Ho', artists: ['Arijit Singh'], popularity: 60, genres: ['indian'] }),
      makeTrack({ trackId: 'a', title: 'Tum Hi Ho', artists: ['Arijit Singh'], popularity: 71, genres: ['romance'] }),
      makeTrack({ trackId: 'c', title: 'Tum Hi Ho (From "Aashiqui 2")', artists: ['Arijit Singh', 'Mithoon'], popularity: 65, genres: ['pop-film'] }),
      makeTrack({ trackId: 'd', title: 'Tum Hi Ho', artists: ['Someone Else'], popularity: 20, genres: ['pop'] }),
    ];
    const out = dedupeDataset(rows);
    expect(out).toHaveLength(2);
    const arijit = out.find((t) => t.artists[0] === 'Arijit Singh')!;
    expect(arijit.trackId).toBe('a');
    expect(arijit.popularity).toBe(71);
    expect(arijit.genres).toEqual(['indian', 'pop-film', 'romance']);
  });

  it('title index matches the same song across sources only when an artist overlaps', () => {
    const idx = new TitleIndex();
    idx.add({ title: 'Jai Ho', artists: ['A. R. Rahman', 'Sukhwinder Singh'], lang: 'hi' });
    expect(idx.find('Jai Ho (From "Slumdog Millionaire")', ['A.R. Rahman'])?.lang).toBe('hi');
    expect(idx.find('Jai Ho', ['Somebody'])).toBeNull();
    expect(idx.find('Jai', ['A. R. Rahman'])).toBeNull();
  });

  it('splits credits on commas, ampersands and feat., not inside names', () => {
    expect(splitCredit('Pritam, Arijit Singh & Amitabh Bhattacharya')).toEqual(['Pritam', 'Arijit Singh', 'Amitabh Bhattacharya']);
    expect(splitCredit('Drake feat. Rihanna')).toEqual(['Drake', 'Rihanna']);
    expect(splitCredit('Lil Nas X')).toEqual(['Lil Nas X']);
    expect(splitCredit('Florence and the Machine')).toEqual(['Florence and the Machine']);
  });
});

describe('filters', () => {
  const r = (title: string, opts: { album?: string; artists?: string[] } = {}) => unwantedReason(title, { artists: ['A'], ...opts });

  it('drops karaoke, instrumental, remix, live, slowed, lofi, cover and teaser versions', () => {
    expect(r('Tum Hi Ho (Karaoke Version)')).toBe('karaoke');
    expect(r('Song', { album: 'Karaoke Hits Vol. 3' })).toBe('karaoke');
    expect(r('Kesariya - Instrumental')).toBe('instrumental');
    expect(r('Kesariya (Remix)')).toBe('remix');
    expect(r('Jhoom - R&B Mix')).toBe('remix');
    expect(r('Mashup 2022')).toBe('remix');
    expect(r('Yellow - Live at Glastonbury')).toBe('live');
    expect(r('Wonderwall (Live)')).toBe('live');
    expect(r('Agar Tum Saath Ho (Unplugged)')).toBe('live');
    expect(r('Song', { album: 'Live at Wembley' })).toBe('live');
    expect(r('Pasoori (Slowed + Reverb)')).toBe('slowed');
    expect(r('Kesariya - Sped Up')).toBe('slowed');
    expect(r('Saibo - Lofi Flip')).toBe('remix');
    expect(r('Raataan Lambiyan (Lo-Fi)')).toBe('lofi');
    expect(r('Calm', { artists: ['Lofi Girl'] })).toBe('lofi');
    expect(r('Shape of You (Cover)')).toBe('cover');
    expect(r('Bad Guy', { album: 'A Tribute to Billie Eilish' })).toBe('cover');
    expect(r('Kesariya Audio Teaser')).toBe('teaser');
  });

  it('drops empty titles or artists', () => {
    expect(unwantedReason('', { artists: ['A'] })).toBe('empty');
    expect(unwantedReason('Song', { artists: [] })).toBe('empty');
    expect(unwantedReason('Song', { artists: ['  '] })).toBe('empty');
  });

  it('keeps plain songs whose titles merely contain those words', () => {
    for (const t of ['Live Forever', 'Alive', 'Live in the Moment', 'Mixed Signals', 'Levitating', 'Ghost - Acoustic', 'Bohemian Rhapsody - Remastered 2011', 'Strobe (Original Mix)', 'Cover Me Up', 'Promise']) {
      expect(r(t)).toBeNull();
    }
  });

  it('dataset audio filters: instrumental, spoken word, odd lengths', () => {
    expect(datasetAudioReason(makeTrack())).toBeNull();
    expect(datasetAudioReason(makeTrack({ instrumentalness: 0.9 }))).toBe('instrumental');
    expect(datasetAudioReason(makeTrack({ speechiness: 0.9 }))).toBe('spoken');
    expect(datasetAudioReason(makeTrack({ durationMs: 30_000 }))).toBe('length');
  });

  it('prepareDataset parses, filters and dedupes CSV rows', () => {
    const head = ',track_id,artists,album_name,track_name,popularity,duration_ms,explicit,danceability,energy,key,loudness,mode,speechiness,acousticness,instrumentalness,liveness,valence,tempo,time_signature,track_genre';
    const row = (i: number, id: string, artists: string, title: string, pop: number, genre: string, instr = 0) =>
      `${i},${id},${artists},Album,${title},${pop},200000,False,0.6,0.7,1,-5,1,0.05,0.2,${instr},0.1,0.6,120,4,${genre}`;
    const csv = [
      head,
      row(0, 'a', 'Pritam;Arijit Singh', '"Kesariya (From ""Brahmastra"")"', 80, 'indian'),
      row(1, 'a', 'Pritam;Arijit Singh', '"Kesariya (From ""Brahmastra"")"', 80, 'pop-film'),
      row(2, 'b', 'Somebody', 'Kesariya - Remix', 50, 'indian'),
      row(3, 'c', 'Band', 'Ambient Thing', 40, 'ambient', 0.95),
    ].join('\r\n');
    const parsed = parseCsv(csv);
    expect(parsed[0]!.track_name).toBe('Kesariya (From "Brahmastra")');
    const { tracks, dropped, duplicates } = prepareDataset(csv);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]!.genres).toEqual(['indian', 'pop-film']);
    expect(tracks[0]!.artists).toEqual(['Pritam', 'Arijit Singh']);
    expect(dropped).toEqual({ remix: 1, instrumental: 1 });
    expect(duplicates).toBe(1);
  });
});

describe('language assignment', () => {
  it('reads Indic scripts', () => {
    expect(scriptLanguage('\u{0B87}\u{0BB2}\u{0BCD}\u{0BB2}\u{0BC8}')).toBe('ta');
    expect(scriptLanguage('\u{0C2A}\u{0C3E}\u{0C1F}')).toBe('te');
    expect(scriptLanguage('\u{0A38}\u{0A24}')).toBe('pa');
    expect(scriptLanguage('\u{0928}alla Freestyle')).toBe('hi');
    expect(scriptLanguage('\u{0D2E}\u{0D32}')).toBe('other');
    expect(scriptLanguage('Kesariya')).toBeNull();
  });

  it('reads explicit language words in the title, then the album', () => {
    expect(markerLanguage('Ponni Nadhi - Tamil')).toBe('ta');
    expect(markerLanguage('Allari Motha', 'Brahmastra (Telugu) [Original Motion Picture Soundtrack]')).toBe('te');
    expect(markerLanguage('Kesariya Rangu', 'Brahmastra (Kannada)')).toBe('other');
    expect(markerLanguage('Tum Tum (From "Enemy - Tamil")', 'Hindi Hits')).toBe('ta');
    expect(markerLanguage('Kesariya', 'Brahmastra')).toBeNull();
  });

  it('maps MusicBrainz release languages', () => {
    expect(mbLanguage('hin')).toBe('hi');
    expect(mbLanguage('urd')).toBe('hi');
    expect(mbLanguage('pan')).toBe('pa');
    expect(mbLanguage('tam')).toBe('ta');
    expect(mbLanguage('tel')).toBe('te');
    expect(mbLanguage('eng')).toBe('en');
    expect(mbLanguage('kan')).toBe('other');
    expect(mbLanguage('kor')).toBe('foreign');
    expect(mbLanguage('mul')).toBeNull();
    expect(mbLanguage(null)).toBeNull();
  });

  it('crowd tags name a language only when they agree', () => {
    expect(tagLanguage([{ tag: 'Kollywood', weight: 2 }, { tag: 'film', weight: 1 }])).toBe('ta');
    expect(tagLanguage([{ tag: 'tamil', weight: 1 }, { tag: 'telugu', weight: 1 }])).toBeNull();
    expect(tagLanguage([{ tag: 'rock', weight: 1 }])).toBeNull();
    // a stray language tag on an unrelated act does not count
    expect(tagLanguage([{ tag: 'stoner metal', weight: 5 }, { tag: 'doom metal', weight: 4 }, { tag: 'hindi', weight: 1 }])).toBeNull();
    expect(tagLanguage([{ tag: 'bhangra', weight: 3 }, { tag: 'pop', weight: 2 }])).toBe('pa');
  });

  it('artist prior needs a clear majority over enough songs', () => {
    const counts = artistLanguageCounts([
      ...Array.from({ length: 5 }, () => ({ artists: ['Anirudh Ravichander'], lang: 'ta' })),
      { artists: ['Anirudh Ravichander'], lang: 'te' },
      ...Array.from({ length: 3 }, () => ({ artists: ['A. R. Rahman'], lang: 'ta' })),
      ...Array.from({ length: 3 }, () => ({ artists: ['A.R. Rahman'], lang: 'hi' })),
      { artists: ['Rare Singer'], lang: 'pa' },
    ]);
    expect(artistPriorLanguage(['Anirudh Ravichander'], counts)).toBe('ta');
    expect(artistPriorLanguage(['A. R. Rahman'], counts)).toBeNull(); // split 3/3
    expect(artistPriorLanguage(['Rare Singer'], counts)).toBeNull(); // too few songs
  });

  it('resolves dataset Indian tracks: script > marker > pool > search > artist prior', () => {
    const pool = new TitleIndex();
    pool.add({ title: 'Kesariya', artists: ['Arijit Singh'], lang: 'hi' });
    const counts = artistLanguageCounts(Array.from({ length: 6 }, () => ({ artists: ['Sid Sriram'], lang: 'ta' })));
    const searchLangs = new Map([[songKey('Srivalli', ['Javed Ali']), 'te']]);
    const ctx = { pool, searchLangs, artistCounts: counts };
    const t = (title: string, artists: string[], album = '') => makeTrack({ title, artists, album, genres: ['indian'] }) as Track;
    expect(resolveIndianLanguage(t('\u{0C2A}\u{0C3E}\u{0C1F}', ['X']), ctx)).toEqual({ lang: 'te', via: 'script' });
    expect(resolveIndianLanguage(t('Kesariya - Tamil', ['Arijit Singh']), ctx)).toEqual({ lang: 'ta', via: 'marker' });
    expect(resolveIndianLanguage(t('Kesariya (From "Brahmastra")', ['Pritam', 'Arijit Singh']), ctx)).toEqual({ lang: 'hi', via: 'pool' });
    expect(resolveIndianLanguage(t('Srivalli', ['Javed Ali', 'Devi Sri Prasad']), ctx)).toEqual({ lang: 'te', via: 'search' });
    expect(resolveIndianLanguage(t('Adiye', ['Sid Sriram']), ctx)).toEqual({ lang: 'ta', via: 'artist' });
    expect(resolveIndianLanguage(t('Unknown Song', ['Nobody']), ctx)).toEqual({ lang: null, via: 'none' });
  });

  it('non-Indian genres: MusicBrainz can move a track to an Indian language or drop it; never into English', () => {
    const pool = new TitleIndex();
    pool.add({ title: 'Nah They Cant', artists: ['Prem Dhillon'], lang: 'pa' });
    pool.add({ title: 'Despacito', artists: ['Luis Fonsi'], lang: 'foreign' });
    pool.add({ title: 'Yellow', artists: ['Coldplay'], lang: 'en' });
    const artistCounts = artistLanguageCounts([
      ...Array.from({ length: 4 }, () => ({ artists: ['Sidhu Moose Wala'], lang: 'pa' })),
      ...Array.from({ length: 4 }, () => ({ artists: ['Bad Bunny'], lang: 'foreign' })),
    ]);
    const ctx = { pool, artistCounts, nonEnglishArtists: new Set<string>(), searchLangs: new Map() };
    const t = (title: string, artist: string, genres = ['hip-hop']) => makeTrack({ title, artists: [artist], genres }) as Track;
    expect(resolveDatasetLanguage(t("Nah They Can't", 'Prem Dhillon'), ctx)).toEqual({ lang: 'pa', via: 'pool' });
    expect(resolveDatasetLanguage(t('So High', 'Sidhu Moose Wala'), ctx)).toEqual({ lang: 'pa', via: 'artist' });
    expect(resolveDatasetLanguage(t('Tit\u{ED} Me Pregunt\u{F3}', 'Bad Bunny', ['reggaeton']), ctx).lang).toBe('foreign');
    expect(resolveDatasetLanguage(t('Despacito', 'Luis Fonsi', ['pop']), ctx).lang).toBe('foreign');
    expect(resolveDatasetLanguage(t('Yellow', 'Coldplay', ['pop']), ctx)).toEqual({ lang: 'en', via: 'english' });
    expect(resolveDatasetLanguage(t('Mera Dil Bhi Kitna Pagal Hai - Recreated Version', 'Stebin Ben', ['pop']), ctx).lang).toBeNull();
    expect(resolveDatasetLanguage(t('Kesariya', 'Arijit Singh', ['indian']), ctx)).toEqual({ lang: null, via: 'none' });
  });

  it('English: no foreign genre, artist not mostly foreign, English-looking title', () => {
    const tracks = [
      makeTrack({ title: 'Despacito', artists: ['Luis Fonsi'], genres: ['latin'] }),
      makeTrack({ title: 'Despacito', artists: ['Luis Fonsi'], genres: ['latino'] }),
      makeTrack({ title: 'Echame La Culpa', artists: ['Luis Fonsi'], genres: ['pop'] }),
      makeTrack({ title: 'Yellow', artists: ['Coldplay'], genres: ['pop'] }),
    ];
    const foreign = nonEnglishArtistSet(tracks);
    expect(isDatasetEnglish(tracks[3]!, foreign)).toBe(true);
    expect(isDatasetEnglish(tracks[2]!, foreign)).toBe(false); // artist mostly in latin genres
    expect(isDatasetEnglish(tracks[0]!, foreign)).toBe(false);
    expect(looksEnglish('Bailar Contigo', ['X'])).toBe(false);
    expect(looksEnglish('Caf\u{E9} Society', ['X'])).toBe(false);
    expect(looksEnglish('\u{C0AC}\u{B791}', ['X'])).toBe(false);
    expect(looksEnglish("Don\u{2019}t Stop Me Now \u{1F525}", ['Queen'])).toBe(true);
    expect(looksEnglish('Die For You', ['The Weeknd'])).toBe(true);
  });
});

describe('popularity, ids and caps', () => {
  it('maps listen counts to 0-100 on a log scale (reference -> 90)', () => {
    expect(listensToPopularity(0, 1000)).toBe(0);
    expect(listensToPopularity(1000, 1000)).toBe(90);
    expect(listensToPopularity(10, 1000)).toBeLessThan(listensToPopularity(100, 1000));
    expect(listensToPopularity(1e9, 1000)).toBe(100);
    expect(quantile([5, 1, 3, 2, 4], 0.99)).toBe(5);
    expect(quantile([5, 1, 3, 2, 4], 0.5)).toBe(3);
  });

  it('slugs and ids are ASCII, unique and stable', () => {
    expect(slugify('Kesariya (From "Brahmastra")')).toBe('kesariya-from-brahmastra');
    expect(baseSongId('Kesariya (From "Brahmastra")', 'Pritam, Arijit Singh')).toBe('kesariya-pritam');
    expect(baseSongId('\u{0B87}\u{0BB2}\u{0BCD}', 'Anirudh')).toMatch(/^song-[0-9a-f]{8}-anirudh$/);
    const used = new Set(['kesariya-pritam']);
    expect(uniqueId('kesariya-pritam', 'hi', used)).toBe('kesariya-pritam-hi');
    expect(uniqueId('kesariya-pritam', 'hi', used)).toBe('kesariya-pritam-hi-2');
    expect(uniqueId('fresh', 'en', used)).toBe('fresh');
  });

  it('display titles drop film, language and remaster notes only (nested brackets too)', () => {
    expect(displayTitle('Kesariya (From "Brahmastra")')).toBe('Kesariya');
    expect(displayTitle('Theethiriyaai (From "Brahmastra (Tamil)")')).toBe('Theethiriyaai');
    expect(displayTitle('Thithithara - From \u{201C}Second Show\u{201D}')).toBe('Thithithara');
    expect(displayTitle('Innisai Paadivarum - Language: Tamil; Film: Thullatha Manamum Thullum')).toBe('Innisai Paadivarum');
    expect(displayTitle('Ponni Nadhi - Tamil')).toBe('Ponni Nadhi');
    expect(displayTitle('Bohemian Rhapsody - Remastered 2011')).toBe('Bohemian Rhapsody');
    expect(displayTitle('Starboy (feat. Daft Punk)')).toBe('Starboy (feat. Daft Punk)');
    expect(displayTitle('Ghost - Acoustic')).toBe('Ghost - Acoustic');
    expect(baseTitle('Theethiriyaai (From "Brahmastra (Tamil)")')).toBe('theethiriyaai');
    expect(bracketGroups('A (b (c)) d [e')).toEqual([
      [2, 9],
      [12, 14],
    ]);
  });

  it('caps by popularity, always keeps manual songs and can reserve slots for recent hits', () => {
    const manual = [{ id: 'm1', popularity: undefined }, { id: 'm2', popularity: 1 }];
    const rest = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, popularity: 90 - i, year: i >= 8 ? 2025 : 2010 }));
    const plain = capSongs(manual, rest, 5);
    expect(plain.map((s) => s.id)).toEqual(['m1', 'm2', 's0', 's1', 's2']);
    const reserved = capSongs(manual, rest, 5, { count: 1, test: (s: { year: number }) => s.year >= 2023 });
    expect(reserved.map((s) => s.id)).toEqual(['m1', 'm2', 's0', 's1', 's8']);
    expect(capSongs(manual, rest, 1).map((s) => s.id)).toEqual(['m1', 'm2']);
  });
});
