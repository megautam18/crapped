#!/usr/bin/env node
/**
 * Offline, deterministic build of the song catalogue (PRD phase 7):
 *
 *   scripts/songs/data/spotify_tracks.csv  (Spotify Tracks dataset, gitignored)
 *   scripts/songs/manual.json              (hand-picked list with vibe lines: always in, wins duplicates)
 *   scripts/songs/raw/                     (the MusicBrainz/ListenBrainz pull, gitignored)
 *        -> src/data/songs/{en,hi,pa,ta,te}.json   (committed; each a SongsFile)
 *
 *   npm run songs:build
 *
 * No network. Same inputs -> byte-identical outputs. Prints counts, tag distribution and sizes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  baseSongId,
  CAPS,
  capSongs,
  crowdTagsAndMood,
  datasetMood,
  datasetTags,
  displayTitle,
  INDIAN_GENRES,
  LANGS,
  listensToPopularity,
  looksEnglish,
  majority,
  mbLanguage,
  nonEnglishArtistSet,
  prepareDataset,
  quantile,
  resolveDatasetLanguage,
  SONG_TAGS,
  splitCredit,
  TitleIndex,
  uniqueId,
  unwantedReason,
  artistLanguageCounts,
} from './lib.mjs';
import { buildPool, datasetSearchReleases, RAW_DIR, rawSummary, releaseInfo } from './raw.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const CSV_PATH = path.join(HERE, 'data', 'spotify_tracks.csv');
const MANUAL_PATH = path.join(HERE, 'manual.json');
const OUT_DIR = path.join(ROOT, 'src', 'data', 'songs');

/** Share of each language's cap kept for songs first released in 2023 or later (recent hits). */
const RECENT_SHARE = 0.2;
const RECENT_YEAR = 2023;
const TAG_SET = new Set(SONG_TAGS);

const inc = (obj, k, n = 1) => {
  obj[k] = (obj[k] ?? 0) + n;
};

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

function loadManual() {
  const file = JSON.parse(fs.readFileSync(MANUAL_PATH, 'utf8'));
  const songs = (file.songs ?? []).map((s) => ({
    ...s,
    source: 'manual',
    artists: [s.artist, ...splitCredit(s.artist)],
  }));
  const ids = new Set();
  for (const s of songs) {
    if (ids.has(s.id)) throw new Error(`manual.json: duplicate id ${s.id}`);
    ids.add(s.id);
    if (!LANGS.includes(s.language)) throw new Error(`manual.json: ${s.id} has language ${s.language} (expected one of ${LANGS})`);
    if (!Array.isArray(s.tags) || s.tags.length < 2 || s.tags.length > 5 || s.tags.some((t) => !TAG_SET.has(t))) {
      throw new Error(`manual.json: ${s.id} needs 2-5 valid tags`);
    }
  }
  return songs;
}

/** Dataset tracks -> catalogue candidates with a language (en from non-Indian genres, else resolved). */
function datasetSongs(pool, report) {
  if (!fs.existsSync(CSV_PATH)) {
    console.warn(`! dataset not found (${CSV_PATH}); building without it`);
    return [];
  }
  const { rows, tracks, dropped, duplicates } = prepareDataset(fs.readFileSync(CSV_PATH, 'utf8'));
  report.dataset = { rows, unique: tracks.length, duplicates, dropped };
  const nonEnglish = nonEnglishArtistSet(tracks);
  const placed = pool.filter((p) => p.lang);
  const poolIndex = new TitleIndex();
  for (const p of placed) poolIndex.add(p);
  const artistCounts = artistLanguageCounts(placed);
  const rel = releaseInfo();
  const searchLangs = new Map();
  for (const [key, ids] of datasetSearchReleases()) {
    const l = majority(ids.map((id) => mbLanguage(rel.get(id)?.lang)).filter(Boolean));
    if (l) searchLangs.set(key, l);
  }
  const out = [];
  const via = {};
  const viaOther = {};
  const skipped = {};
  const ctx = { pool: poolIndex, searchLangs, artistCounts, nonEnglishArtists: nonEnglish };
  for (const t of tracks) {
    const indian = t.genres.some((g) => INDIAN_GENRES.has(g));
    const r = resolveDatasetLanguage(t, ctx);
    if (indian) inc(via, `${r.via}:${r.lang ?? 'none'}`);
    else if (r.via !== 'english' && r.via !== 'not-english') inc(viaOther, `${r.via}:${r.lang}`);
    const lang = r.lang;
    if (!lang || !LANGS.includes(lang)) {
      inc(skipped, indian ? `indian:${lang ?? 'unresolved'}` : `other-genres:${lang ?? 'not-english'}`);
      continue;
    }
    const match = poolIndex.find(t.title, t.artists);
    out.push({
      source: 'dataset',
      rawTitle: t.title,
      title: displayTitle(t.title),
      artists: t.artists,
      artist: t.artists.slice(0, 3).join(', '),
      language: lang,
      tags: datasetTags(t),
      mood: datasetMood(t),
      year: match?.year ?? undefined,
      popularity: Math.round(t.popularity),
    });
  }
  report.datasetLanguageVia = via;
  report.datasetOtherGenresMoved = viaOther;
  report.datasetSkipped = skipped;
  return out;
}

/** Pool recordings -> catalogue candidates (en: 2023+ English hits only). */
function mbSongs(pool, report) {
  const dropped = {};
  const keep = [];
  for (const p of pool) {
    if (!p.lang || !LANGS.includes(p.lang)) {
      inc(dropped, `lang:${p.lang ?? 'unknown'}`);
      continue;
    }
    const reason = unwantedReason(p.title, { artists: p.artists });
    if (reason) {
      inc(dropped, reason);
      continue;
    }
    if (p.lengthMs && (p.lengthMs < 60_000 || p.lengthMs > 900_000)) {
      inc(dropped, 'length');
      continue;
    }
    if (p.lang === 'en') {
      if (!(p.year >= RECENT_YEAR)) {
        inc(dropped, 'en-before-2023');
        continue;
      }
      if (p.nonEnglishArtist || !looksEnglish(p.title, p.artists)) {
        inc(dropped, 'en-not-english');
        continue;
      }
    }
    keep.push(p);
  }
  const ref = {};
  for (const l of LANGS) ref[l] = quantile(keep.filter((p) => p.lang === l).map((p) => p.listens), 0.99);
  report.mbDropped = dropped;
  report.listenRef = ref;
  const defaulted = {};
  const out = keep.map((p) => {
    const { tags, mood, defaulted: d } = crowdTagsAndMood(p.tags, p.year ?? NaN, p.lang);
    if (d) inc(defaulted, p.lang);
    return {
      source: 'mb',
      rawTitle: p.title,
      title: displayTitle(p.title),
      artists: p.artists,
      artist: p.artists.length > 3 ? p.artists.slice(0, 3).join(', ') : p.credit,
      language: p.lang,
      tags,
      mood,
      year: p.year ?? undefined,
      popularity: listensToPopularity(p.listens, ref[p.lang]),
      listens: p.listens,
      langVia: p.langVia,
    };
  });
  report.mbDefaultTags = defaulted;
  return out;
}

/* ------------------------------------------------------------------ */
/* Merge, cap, ids                                                     */
/* ------------------------------------------------------------------ */

const byPopularity = (a, b) =>
  (b.popularity ?? 0) - (a.popularity ?? 0) ||
  (b.listens ?? 0) - (a.listens ?? 0) ||
  (a.rawTitle < b.rawTitle ? -1 : a.rawTitle > b.rawTitle ? 1 : 0) ||
  (a.artist < b.artist ? -1 : a.artist > b.artist ? 1 : 0);

/**
 * One catalogue: manual songs win duplicates (and pick up mood/year/popularity from the
 * duplicate when they have none), then dataset songs, then MusicBrainz songs. Duplicates =
 * same base title and an overlapping artist, across all languages.
 */
function merge(manual, dataset, mb, report) {
  const index = new TitleIndex();
  for (const m of manual) index.add(m);
  const enriched = new Set();
  const dupes = { dataset: 0, mb: 0 };
  const kept = [];
  const enrich = (target, from) => {
    if (target.source !== 'manual') {
      if (target.year === undefined && from.year !== undefined) target.year = from.year;
      return;
    }
    if (target.mood === undefined && from.source === 'dataset') target.mood = from.mood;
    if (target.year === undefined && from.year !== undefined) target.year = from.year;
    if (target.popularity === undefined && from.source === 'dataset') target.popularity = from.popularity;
    enriched.add(target.id);
  };
  for (const list of [[...dataset].sort(byPopularity), [...mb].sort(byPopularity)]) {
    for (const s of list) {
      const hit = index.find(s.rawTitle, s.artists) ?? index.find(s.title, s.artists);
      if (hit) {
        enrich(hit, s);
        dupes[s.source]++;
        continue;
      }
      index.add(s);
      kept.push(s);
    }
  }
  // Manual songs still without popularity: borrow a MusicBrainz duplicate's (same scale per language).
  for (const s of mb) {
    const hit = index.find(s.rawTitle, s.artists);
    if (hit?.source === 'manual' && hit.popularity === undefined) hit.popularity = s.popularity;
  }
  report.duplicatesDropped = dupes;
  report.manualEnriched = enriched.size;
  return kept;
}

function toSongDef(s) {
  const out = { id: s.id, title: s.title, artist: s.artist, language: s.language };
  if (s.vibe) out.vibe = s.vibe;
  out.tags = s.tags;
  if (s.mood) out.mood = s.mood;
  if (Number.isFinite(s.year)) out.year = s.year;
  if (Number.isFinite(s.popularity)) out.popularity = s.popularity;
  return out;
}

function validate(files, manual) {
  const ids = new Set();
  const out = new Map(Object.values(files).flatMap((f) => f.songs.map((s) => [s.id, s])));
  for (const m of manual) {
    const s = out.get(m.id);
    if (!s || s.vibe !== m.vibe || s.language !== m.language) throw new Error(`manual song ${m.id} missing or changed in the output`);
  }
  for (const [lang, file] of Object.entries(files)) {
    if (file.version !== 1 || !Array.isArray(file.songs)) throw new Error(`${lang}: not a SongsFile`);
    if (file.songs.length > CAPS[lang]) throw new Error(`${lang}: ${file.songs.length} songs > cap ${CAPS[lang]}`);
    for (const s of file.songs) {
      if (ids.has(s.id)) throw new Error(`duplicate id ${s.id}`);
      ids.add(s.id);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.id)) throw new Error(`bad id ${s.id}`);
      if (!s.title.trim() || !s.artist.trim()) throw new Error(`${s.id}: empty title/artist`);
      if (s.language !== lang) throw new Error(`${s.id}: language ${s.language} in ${lang}.json`);
      if (s.tags.length < 2 || s.tags.length > 5 || new Set(s.tags).size !== s.tags.length || s.tags.some((t) => !TAG_SET.has(t))) {
        throw new Error(`${s.id}: needs 2-5 distinct valid tags, has ${s.tags}`);
      }
      if (s.mood) for (const k of ['valence', 'energy', 'danceability']) if (!(s.mood[k] >= 0 && s.mood[k] <= 1)) throw new Error(`${s.id}: bad mood`);
      if (s.popularity !== undefined && !(s.popularity >= 0 && s.popularity <= 100)) throw new Error(`${s.id}: bad popularity`);
    }
  }
}

function serialise(file) {
  return `{"version":1,"songs":[\n${file.songs.map((s) => JSON.stringify(s)).join(',\n')}\n]}\n`;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

function main() {
  const report = {};
  const manual = loadManual();
  const hasRaw = Object.keys(rawSummary()).length > 0;
  if (!hasRaw) console.warn(`! no raw pull data in ${RAW_DIR}; building from the dataset + manual list only`);
  const pool = hasRaw ? buildPool() : [];
  report.pool = { recordings: pool.length, byLang: {} };
  for (const p of pool) inc(report.pool.byLang, `${p.lang ?? 'unknown'}${p.langVia ? `(${p.langVia})` : ''}`);

  const dataset = datasetSongs(pool, report);
  const mb = mbSongs(pool, report);
  const candidates = merge(manual, dataset, mb, report);

  const used = new Set(manual.map((m) => m.id));
  const files = {};
  const counts = {};
  for (const lang of LANGS) {
    const man = manual.filter((m) => m.language === lang);
    const rest = candidates.filter((s) => s.language === lang);
    const cap = CAPS[lang];
    const chosen = capSongs(
      man.map((m) => ({ ...m, popularity: m.popularity })),
      rest.map((s) => ({ ...s, id: `${s.rawTitle}|${s.artist}` })),
      cap,
      { count: Math.round(cap * RECENT_SHARE), test: (s) => (s.year ?? 0) >= RECENT_YEAR },
    );
    const generated = chosen.filter((s) => s.source !== 'manual').sort(byPopularity);
    for (const s of generated) s.id = uniqueId(baseSongId(s.title, s.artist), lang, used);
    const songs = [...chosen.filter((s) => s.source === 'manual'), ...generated];
    files[lang] = { version: 1, songs: songs.map(toSongDef) };
    counts[lang] = {
      total: songs.length,
      manual: man.length,
      dataset: generated.filter((s) => s.source === 'dataset').length,
      musicbrainz: generated.filter((s) => s.source === 'mb').length,
      recent2023: songs.filter((s) => (s.year ?? 0) >= RECENT_YEAR).length,
      available: { dataset: rest.filter((s) => s.source === 'dataset').length, musicbrainz: rest.filter((s) => s.source === 'mb').length },
    };
  }
  validate(files, manual);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const sizes = {};
  for (const lang of LANGS) {
    const text = serialise(files[lang]);
    const f = path.join(OUT_DIR, `${lang}.json`);
    fs.writeFileSync(f, text);
    sizes[lang] = { bytes: Buffer.byteLength(text), gzip: zlib.gzipSync(text, { level: 9 }).length };
  }

  const tagDist = {};
  const tagDistByLang = {};
  for (const lang of LANGS) {
    tagDistByLang[lang] = {};
    for (const s of files[lang].songs) for (const t of s.tags) {
      inc(tagDist, t);
      inc(tagDistByLang[lang], t);
    }
  }
  const sortObj = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));

  console.log('song catalogue build');
  console.log('  inputs:', JSON.stringify({ manual: manual.length, dataset: report.dataset ?? null, pool: report.pool.recordings }));
  console.log('  pool languages:', JSON.stringify(sortObj(report.pool.byLang)));
  if (report.datasetLanguageVia) console.log('  dataset indian language via:', JSON.stringify(sortObj(report.datasetLanguageVia)));
  if (report.datasetOtherGenresMoved) console.log('  dataset non-indian genres, language from MusicBrainz:', JSON.stringify(sortObj(report.datasetOtherGenresMoved)));
  if (report.datasetSkipped) console.log('  dataset skipped:', JSON.stringify(sortObj(report.datasetSkipped)));
  console.log('  musicbrainz dropped:', JSON.stringify(sortObj(report.mbDropped ?? {})));
  console.log('  musicbrainz default tags (no usable crowd tags):', JSON.stringify(report.mbDefaultTags ?? {}));
  console.log('  listen-count reference (p99 -> popularity 90):', JSON.stringify(report.listenRef ?? {}));
  console.log('  duplicates dropped:', JSON.stringify(report.duplicatesDropped), 'manual songs enriched:', report.manualEnriched);
  for (const lang of LANGS) {
    const s = sizes[lang];
    console.log(
      `  ${lang}: ${JSON.stringify(counts[lang])}  ${(s.bytes / 1024).toFixed(1)} KB, gzip ${(s.gzip / 1024).toFixed(1)} KB`,
    );
  }
  const total = Object.values(sizes).reduce((a, s) => ({ bytes: a.bytes + s.bytes, gzip: a.gzip + s.gzip }), { bytes: 0, gzip: 0 });
  console.log(`  total: ${LANGS.reduce((n, l) => n + files[l].songs.length, 0)} songs, ${(total.bytes / 1024).toFixed(1)} KB, gzip ${(total.gzip / 1024).toFixed(1)} KB`);
  console.log('  tags:', JSON.stringify(sortObj(tagDist)));
  for (const lang of LANGS) console.log(`  tags ${lang}:`, JSON.stringify(sortObj(tagDistByLang[lang])));
}

main();
