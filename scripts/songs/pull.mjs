#!/usr/bin/env node
/**
 * One-time, resumable MusicBrainz + ListenBrainz pull for the song catalogue (PRD phase 7).
 *
 *   npm run songs:pull                       # everything, ~45 min budget
 *   npm run songs:pull -- --max-minutes=20   # stop starting new requests after 20 minutes
 *   npm run songs:pull -- --dry-run          # show what is cached / would be fetched
 *
 * Every raw response is cached under scripts/songs/raw/ (gitignored), keyed by request, so a
 * re-run only fetches what is missing. Only musicbrainz.org and api.listenbrainz.org are
 * contacted, at most one request per second each, with a generic User-Agent (override with
 * MB_USER_AGENT). No user or chat data is ever sent. The app itself never fetches song data.
 *
 * Stages (see README.md):
 *   1  MB artist search by crowd tag per language, plus a few named seed artists
 *   2  MB release search by release language (hin/pan/tam/tel) and date window
 *   3  LB artist popularity -> pick radio seed artists per language
 *   4  LB radio (seed artist + similar artists, with listen counts) and LB radio by tag
 *   5  LB sitewide top recordings (this year, last year) for recent English hits
 *   6  LB release popularity -> MB recordings on the most-listened releases per language
 *   7  LB recording popularity for every candidate, then LB metadata (tags, artists, dates)
 *   8  MB release languages (batched reid:(...) searches) for every release seen
 *   9  Dataset language labels: MB recording search for `indian`/`pop-film` tracks the pool
 *      cannot place, then their release languages
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  artistLanguageCounts,
  baseTitle,
  INDIAN_GENRES,
  nameKey,
  prepareDataset,
  resolveIndianLanguage,
  songKey,
  TitleIndex,
} from './lib.mjs';
import {
  artistListenCounts,
  artistSearchResults,
  buildPool,
  candidateSources,
  datasetSearchReleases,
  forgetKind,
  KINDS,
  listenCounts,
  loadKind,
  RAW_DIR,
  rawSummary,
  readEnvelope,
  releaseInfo,
  releaseListenCounts,
  requestedIds,
  writeEnvelope,
} from './raw.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CSV_PATH = path.join(HERE, 'data', 'spotify_tracks.csv');

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

const DEFAULTS = {
  'max-minutes': 45,
  'artist-pages': 2, // MB artist search pages (100 each) per tag
  'release-pages': 5, // MB release search pages (100 each, max 5) per language and year, 2023+
  'old-release-pages': 3, // ... per language and window, 2000-2022
  seeds: 10, // LB radio seed artists per language
  'recent-releases': 120, // most-listened 2023+ releases per language to expand into recordings
  'old-releases': 60, // most-listened 2000-2022 releases per language to expand
  'min-listens': 3, // candidates below this many LB listens get no metadata lookup
  'meta-max': 40000, // cap on LB metadata lookups (most-listened first)
  'dataset-limit': 600, // per-track MB searches for dataset Indian tracks
};

function parseArgs(argv) {
  const opts = { ...DEFAULTS, 'dry-run': false, only: null };
  for (const a of argv) {
    const m = a.match(/^--([a-z-]+)(?:=(.*))?$/);
    if (!m) throw new Error(`unknown argument ${a}`);
    const [, k, v] = m;
    if (k === 'dry-run') opts['dry-run'] = true;
    else if (k === 'only') opts.only = new Set(String(v).split(',').map(Number));
    else if (k in DEFAULTS) {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new Error(`--${k} needs a number`);
      opts[k] = n;
    } else if (k === 'help') {
      console.log(`options: ${Object.entries(DEFAULTS).map(([x, d]) => `--${x}=${d}`).join(' ')} --only=1,2 --dry-run`);
      process.exit(0);
    } else throw new Error(`unknown option --${k}`);
  }
  return opts;
}

const OPTS = parseArgs(process.argv.slice(2));
const DRY = OPTS['dry-run'];
const STARTED = Date.now();
const DEADLINE = STARTED + OPTS['max-minutes'] * 60_000;

/* ------------------------------------------------------------------ */
/* What to look for                                                    */
/* ------------------------------------------------------------------ */

const LANG_ISO3 = { hi: 'hin', pa: 'pan', ta: 'tam', te: 'tel' };

/** MB artist crowd tags per language (artist search). */
const ARTIST_TAGS = {
  hi: ['bollywood', 'filmi', 'hindi', 'indian pop', 'desi hip hop', 'hindi pop', 'sufi'],
  pa: ['punjabi', 'bhangra', 'punjabi pop', 'punjabi hip hop'],
  ta: ['tamil', 'kollywood', 'tamil film music'],
  te: ['telugu', 'tollywood'],
};

/** Named seeds (resolved by MB artist search), so the radio always starts from the big names. */
const SEED_NAMES = {
  hi: ['Arijit Singh', 'Pritam', 'Shreya Ghoshal', 'Vishal-Shekhar', 'Badshah', 'Anuv Jain', 'Sachin-Jigar', 'Vishal Mishra'],
  pa: ['Diljit Dosanjh', 'Sidhu Moose Wala', 'AP Dhillon', 'Karan Aujla', 'Guru Randhawa', 'Shubh', 'Ammy Virk', 'B Praak'],
  ta: ['Anirudh Ravichander', 'Yuvan Shankar Raja', 'Harris Jayaraj', 'G. V. Prakash Kumar', 'Sid Sriram', 'Santhosh Narayanan', 'D. Imman', 'A. R. Rahman'],
  te: ['Devi Sri Prasad', 'S. Thaman', 'M. M. Keeravani', 'Mickey J. Meyer', 'Anurag Kulkarni', 'Mangli', 'Rahul Sipligunj', 'Ram Miriyala'],
};

/** LB radio tags (recordings tagged on the recording, release group or artist). */
const RADIO_TAGS = {
  hi: ['bollywood', 'filmi', 'hindi', 'desi hip hop', 'indian pop', 'sufi'],
  pa: ['punjabi', 'bhangra'],
  ta: ['tamil', 'kollywood'],
  te: ['telugu', 'tollywood'],
};

/* ------------------------------------------------------------------ */
/* HTTP: two paced queues, retries, cache                              */
/* ------------------------------------------------------------------ */

const UA = process.env.MB_USER_AGENT || 'chat-wrapped-songs/0.1 ( https://musicbrainz.org/doc/MusicBrainz_API )';
// MusicBrainz answers 503 to roughly 40% of requests spaced 1.1 s apart, so it gets 1.5 s.
const HOSTS = {
  mb: { base: 'https://musicbrainz.org/ws/2/', gapMs: 1500, nextAt: 0, requests: 0, logged503: false },
  lb: { base: 'https://api.listenbrainz.org/1/', gapMs: 1050, nextAt: 0, requests: 0, logged503: false },
};
const stats = { hits: 0, fetched: 0, failed: 0, skippedDeadline: 0, retries: 0 };

class DeadlineError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16);
const elapsed = () => `${((Date.now() - STARTED) / 60000).toFixed(1)}m`;

function log(...a) {
  console.log(`[${elapsed()}]`, ...a);
}

/**
 * Cached request. `desc` is stored with the response (ids, lang, tag...) so the build can read it.
 * Returns the cached/fetched envelope, or null when skipped (deadline, dry run) or failed.
 */
async function request(hostId, { kind, key, method = 'GET', urlPath, params = {}, json, desc = {} }) {
  const cached = readEnvelope(kind, key);
  if (cached) {
    stats.hits++;
    return cached;
  }
  const host = HOSTS[hostId];
  const qs = new URLSearchParams(hostId === 'mb' ? { ...params, fmt: 'json' } : params).toString();
  const url = `${host.base}${urlPath}${qs ? `?${qs}` : ''}`;
  if (!url.startsWith(HOSTS.mb.base) && !url.startsWith(HOSTS.lb.base)) throw new Error('refusing a non-MusicBrainz/ListenBrainz URL');
  if (DRY) {
    stats.skippedDeadline++;
    return null;
  }
  if (Date.now() > DEADLINE) {
    stats.skippedDeadline++;
    throw new DeadlineError('deadline');
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const wait = host.nextAt - Date.now();
    if (wait > 0) await sleep(wait);
    const t0 = Date.now();
    let res;
    let text = '';
    try {
      res = await fetch(url, {
        method,
        headers: {
          'User-Agent': UA,
          Accept: 'application/json',
          ...(json ? { 'Content-Type': 'application/json' } : {}),
        },
        body: json ? JSON.stringify(json) : undefined,
        signal: AbortSignal.timeout(90_000),
      });
      text = await res.text();
    } catch (err) {
      host.nextAt = Date.now() + host.gapMs;
      const backoff = Math.min(60_000, 2000 * 2 ** attempt);
      stats.retries++;
      log(`  ${hostId} network error (${err?.name ?? 'error'}), retry in ${backoff / 1000}s`);
      await sleep(backoff);
      continue;
    }
    host.requests++;
    host.nextAt = Date.now() + host.gapMs;
    const remaining = Number(res.headers.get('x-ratelimit-remaining'));
    const resetIn = Number(res.headers.get('x-ratelimit-reset-in'));
    if (hostId === 'lb' && remaining === 0 && resetIn > 0) host.nextAt = Date.now() + resetIn * 1000 + 200;
    if (res.status === 429 || res.status === 503 || res.status === 502 || res.status === 504 || res.status === 500) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const backoff = Math.max(Number.isFinite(retryAfter) ? retryAfter * 1000 : 0, Math.min(60_000, 3000 * 2 ** attempt), resetIn > 0 ? resetIn * 1000 : 0);
      stats.retries++;
      if (!host.logged503) {
        host.logged503 = true;
        log(`  ${hostId} first HTTP ${res.status} body: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
      }
      log(`  ${hostId} HTTP ${res.status}, retry ${attempt + 1} in ${(backoff / 1000).toFixed(1)}s`);
      host.nextAt = Date.now() + backoff;
      continue;
    }
    let data = null;
    if (res.status === 200 && text) {
      try {
        data = JSON.parse(text);
      } catch {
        log(`  ${hostId} bad JSON for ${kind}, retrying`);
        host.nextAt = Date.now() + 5000;
        continue;
      }
    }
    const env = { method, url, body: desc, status: res.status, fetchedAt: new Date().toISOString(), data };
    if (res.status !== 200 && res.status !== 204) {
      env.error = text.slice(0, 500);
      log(`  ${hostId} HTTP ${res.status} for ${kind} ${key.slice(0, 80)}: ${env.error.slice(0, 120)}`);
    }
    writeEnvelope(kind, key, env);
    stats.fetched++;
    log(`  ${hostId}#${host.requests} ${kind} ${key.slice(0, 70)} -> ${res.status} (${Date.now() - t0}ms)`);
    return { kind, key, ...env };
  }
  stats.failed++;
  log(`  ${hostId} giving up on ${kind} ${key.slice(0, 80)} (re-run to retry)`);
  return null;
}

/** Runs fn, turning a DeadlineError into "stopped" (cached work so far is kept). */
async function guarded(label, fn) {
  try {
    await fn();
    return true;
  } catch (err) {
    if (err instanceof DeadlineError) {
      log(`${label}: stopped at the time limit (re-run to continue)`);
      return false;
    }
    throw err;
  }
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Fetches ids not yet requested for a batched kind, `size` per request. */
async function idBatches(hostId, kind, ids, size, make) {
  const done = requestedIds(kind);
  const missing = [...new Set(ids)].filter((id) => id && !done.has(id)).sort();
  if (missing.length === 0) return 0;
  log(`${kind}: ${missing.length} ids to fetch in ${Math.ceil(missing.length / size)} requests`);
  for (const part of chunk(missing, size)) {
    await request(hostId, { kind, key: `${kind}|${part.length}|${sha(part.join(','))}`, desc: { ids: part }, ...make(part) });
  }
  forgetKind(kind);
  return missing.length;
}

const luceneQuote = (s) => `"${String(s).replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim()}"`;

/* ------------------------------------------------------------------ */
/* Stages                                                              */
/* ------------------------------------------------------------------ */

const want = (n) => !OPTS.only || OPTS.only.has(n);

async function stage1ArtistSearch() {
  for (const [lang, tags] of Object.entries(ARTIST_TAGS)) {
    for (const tag of tags) {
      const query = `tag:${luceneQuote(tag)}`;
      for (let page = 0; page < OPTS['artist-pages']; page++) {
        const offset = page * 100;
        const env = await request('mb', {
          kind: KINDS.artistSearch,
          key: `tag|${tag}|${offset}`,
          urlPath: 'artist/',
          params: { query, limit: '100', offset: String(offset) },
          desc: { lang, tag, offset },
        });
        if (!env?.data || offset + 100 >= Math.min(500, env.data.count ?? 0)) break;
      }
    }
  }
  for (const [lang, names] of Object.entries(SEED_NAMES)) {
    for (const name of names) {
      await request('mb', {
        kind: KINDS.artistSearch,
        key: `name|${name}`,
        urlPath: 'artist/',
        params: { query: `artist:${luceneQuote(name)}`, limit: '5' },
        desc: { lang, seedName: name },
      });
    }
  }
  forgetKind(KINDS.artistSearch);
}

/**
 * MB search returns at most 500 results per query (offset + limit <= 500), so release searches
 * run per year (recent) or per few years (older) to stay under that.
 */
const RELEASE_WINDOWS = [
  { window: 'recent', label: 'y2026', range: '[2026 TO 2027]' },
  { window: 'recent', label: 'y2025', range: '[2025 TO 2025-12-31]' },
  { window: 'recent', label: 'y2024', range: '[2024 TO 2024-12-31]' },
  { window: 'recent', label: 'y2023', range: '[2023 TO 2023-12-31]' },
  { window: 'older', label: 'y2021-22', range: '[2021 TO 2022-12-31]' },
  { window: 'older', label: 'y2018-20', range: '[2018 TO 2020-12-31]' },
  { window: 'older', label: 'y2012-17', range: '[2012 TO 2017-12-31]' },
  { window: 'older', label: 'y2000-11', range: '[2000 TO 2011-12-31]' },
];

async function stage2ReleaseSearch() {
  for (const [lang, iso] of Object.entries(LANG_ISO3)) {
    for (const w of RELEASE_WINDOWS) {
      const query = `lang:${iso} AND status:official AND date:${w.range}`;
      const pages = Math.min(5, w.window === 'recent' ? OPTS['release-pages'] : OPTS['old-release-pages']);
      for (let page = 0; page < pages; page++) {
        const offset = page * 100;
        const env = await request('mb', {
          kind: KINDS.releaseSearch,
          key: `${iso}|${w.label}|${offset}`,
          urlPath: 'release/',
          params: { query, limit: '100', offset: String(offset) },
          desc: { lang, iso, window: w.window, range: w.range, offset },
        });
        if (!env?.data || offset + 100 >= Math.min(500, env.data.count ?? 0)) break;
      }
    }
  }
  forgetKind(KINDS.releaseSearch);
}

/** Seed name -> best MB artist (exact name or alias match, highest score). */
function resolvedSeeds() {
  const out = {};
  for (const e of loadKind(KINDS.artistSearch)) {
    const name = e.body?.seedName;
    if (!name) continue;
    const k = nameKey(name);
    const hits = (e.data?.artists ?? []).filter((a) => nameKey(a.name) === k || (a.aliases ?? []).some((x) => nameKey(x.name) === k));
    const best = hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
    if (best) (out[e.body.lang] ??= []).push({ id: best.id, name: best.name });
  }
  return out;
}

async function stage3ArtistPopularity() {
  const ids = [...artistSearchResults().keys()];
  await idBatches('lb', KINDS.artistPop, ids, 1000, (part) => ({
    method: 'POST',
    urlPath: 'popularity/artist',
    json: { artist_mbids: part },
  }));
}

/** Radio seeds per language: named seeds first, then the most-listened tagged artists. */
function chooseSeeds() {
  const pop = artistListenCounts();
  const named = resolvedSeeds();
  const artists = artistSearchResults();
  const out = {};
  for (const lang of Object.keys(ARTIST_TAGS)) {
    const seen = new Set();
    const list = [];
    for (const a of named[lang] ?? []) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      list.push({ ...a, listens: pop.get(a.id) ?? 0 });
    }
    const tagged = [...artists.values()]
      .filter((a) => a.queries.some((q) => ARTIST_TAGS[lang].some((t) => q === `tag|${t}|0` || q.startsWith(`tag|${t}|`))))
      .map((a) => ({ id: a.id, name: a.name, listens: pop.get(a.id) ?? 0 }))
      .sort((a, b) => b.listens - a.listens || (a.id < b.id ? -1 : 1));
    for (const a of tagged) {
      if (list.length >= Math.max(OPTS.seeds, (named[lang] ?? []).length)) break;
      if (seen.has(a.id) || a.listens <= 0) continue;
      seen.add(a.id);
      list.push(a);
    }
    out[lang] = list.slice(0, Math.max(OPTS.seeds, (named[lang] ?? []).length));
  }
  return out;
}

async function stage4Radio() {
  const seeds = chooseSeeds();
  for (const [lang, list] of Object.entries(seeds)) {
    log(`radio seeds ${lang}: ${list.map((s) => `${s.name} (${s.listens})`).join(', ')}`);
  }
  for (const [lang, list] of Object.entries(seeds)) {
    for (const s of list) {
      await request('lb', {
        kind: KINDS.radioArtist,
        key: `${s.id}|easy|40|50`,
        urlPath: `lb-radio/artist/${s.id}`,
        params: { mode: 'easy', max_similar_artists: '40', max_recordings_per_artist: '50', pop_begin: '0', pop_end: '100' },
        desc: { lang, seed: s.name, seedId: s.id },
      });
    }
  }
  for (const [lang, tags] of Object.entries(RADIO_TAGS)) {
    for (const tag of tags) {
      await request('lb', {
        kind: KINDS.radioTags,
        key: `${tag}|1000`,
        urlPath: 'lb-radio/tags',
        params: { tag, pop_begin: '0', pop_end: '100', count: '1000' },
        desc: { lang, tag },
      });
    }
  }
  forgetKind(KINDS.radioArtist);
  forgetKind(KINDS.radioTags);
}

async function stage5Sitewide() {
  for (const range of ['this_year', 'year']) {
    await request('lb', {
      kind: KINDS.sitewide,
      key: `recordings|${range}|0`,
      urlPath: 'stats/sitewide/recordings',
      params: { range, count: '1000', offset: '0' },
      desc: { range },
    });
  }
  forgetKind(KINDS.sitewide);
}

/** The releases to expand per language: most-listened recent ones, then most-listened older ones. */
function releasesToExpand() {
  const info = releaseInfo();
  const pop = releaseListenCounts();
  const out = {};
  for (const [lang, iso] of Object.entries(LANG_ISO3)) {
    const pick = (window, n) =>
      [...info.entries()]
        .filter(([, r]) => r.iso === iso && r.window === window && r.lang === iso)
        .map(([id]) => ({ id, listens: pop.get(id) ?? 0 }))
        .filter((r) => r.listens > 0)
        .sort((a, b) => b.listens - a.listens || (a.id < b.id ? -1 : 1))
        .slice(0, n)
        .map((r) => r.id);
    out[lang] = [...pick('recent', OPTS['recent-releases']), ...pick('older', OPTS['old-releases'])];
  }
  return out;
}

async function stage6Releases() {
  const info = releaseInfo();
  const searched = [...info.entries()].filter(([, r]) => r.window).map(([id]) => id);
  await idBatches('lb', KINDS.releasePop, searched, 1000, (part) => ({
    method: 'POST',
    urlPath: 'popularity/release',
    json: { release_mbids: part },
  }));
  const expand = releasesToExpand();
  for (const [lang, ids] of Object.entries(expand)) {
    log(`release expansion ${lang}: ${ids.length} releases`);
    for (const part of chunk([...ids].sort(), 20)) {
      const batch = sha(part.join(','));
      for (let page = 0; page < 5; page++) {
        const offset = page * 100;
        const env = await request('mb', {
          kind: KINDS.releaseRecordings,
          key: `${lang}|${batch}|${offset}`,
          urlPath: 'recording/',
          params: { query: `reid:(${part.join(' OR ')})`, limit: '100', offset: String(offset) },
          desc: { lang, ids: part, offset },
        });
        if (!env?.data || offset + 100 >= (env.data.count ?? 0)) break;
      }
    }
  }
  forgetKind(KINDS.releaseRecordings);
}

async function stage7Recordings() {
  const sources = candidateSources();
  const counts = listenCounts();
  const needPop = [...sources.keys()].filter((id) => !counts.has(id));
  await idBatches('lb', KINDS.recordingPop, needPop, 1000, (part) => ({
    method: 'POST',
    urlPath: 'popularity/recording',
    json: { recording_mbids: part },
  }));
  const listens = listenCounts();
  const chosen = [...sources.keys()]
    .map((id) => ({ id, n: listens.get(id) ?? 0 }))
    .filter((r) => r.n >= OPTS['min-listens'])
    .sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1))
    .slice(0, OPTS['meta-max'])
    .map((r) => r.id);
  log(`candidates: ${sources.size} recordings, ${chosen.length} with >= ${OPTS['min-listens']} listens get metadata`);
  await idBatches('lb', KINDS.metadata, chosen, 400, (part) => ({
    method: 'POST',
    urlPath: 'metadata/recording/',
    json: { recording_mbids: part, inc: 'artist tag release' },
  }));
}

async function releaseLanguages(releaseIds) {
  const known = releaseInfo();
  const ids = releaseIds.filter((id) => id && !known.get(id)?.lang);
  await idBatches('mb', KINDS.releaseLang, ids, 80, (part) => ({
    urlPath: 'release/',
    params: { query: `reid:(${part.join(' OR ')})`, limit: '100' },
  }));
}

async function stage8ReleaseLanguages() {
  const pool = buildPool();
  await releaseLanguages(pool.map((p) => p.releaseId));
}

function loadDatasetIndian() {
  if (!fs.existsSync(CSV_PATH)) {
    log(`dataset not found at ${CSV_PATH}; skipping dataset language lookups`);
    return [];
  }
  const { tracks } = prepareDataset(fs.readFileSync(CSV_PATH, 'utf8'));
  return tracks.filter((t) => t.genres.some((g) => INDIAN_GENRES.has(g)));
}

async function stage9Dataset() {
  const indian = loadDatasetIndian();
  if (indian.length === 0) return;
  const pool = buildPool().filter((p) => p.lang);
  const index = new TitleIndex();
  for (const p of pool) index.add(p);
  const counts = artistLanguageCounts(pool);
  const unresolved = [];
  const byPrior = [];
  const via = {};
  for (const t of indian) {
    const r = resolveIndianLanguage(t, { pool: index, searchLangs: null, artistCounts: counts });
    via[r.via] = (via[r.via] ?? 0) + 1;
    if (!r.lang) unresolved.push(t);
    else if (r.via === 'artist') byPrior.push(t);
  }
  log(`dataset indian/pop-film tracks: ${indian.length}; resolved before search: ${JSON.stringify(via)}`);
  const byPop = (a, b) => b.popularity - a.popularity || (a.trackId < b.trackId ? -1 : 1);
  const queue = [...unresolved.sort(byPop), ...byPrior.sort(byPop)].slice(0, OPTS['dataset-limit']);
  log(`dataset searches: ${queue.length} (limit ${OPTS['dataset-limit']}; ${unresolved.length} unresolved, ${byPrior.length} artist-prior only)`);
  for (const t of queue) {
    const artists = t.artists.slice(0, 4);
    const title = baseTitle(t.title) || t.title;
    const query = `recording:${luceneQuote(title)} AND (${artists.map((a) => `artist:${luceneQuote(a)}`).join(' OR ')})`;
    const key = songKey(t.title, t.artists);
    await request('mb', {
      kind: KINDS.datasetSearch,
      key,
      urlPath: 'recording/',
      params: { query, limit: '25' },
      desc: { songKey: key, title: t.title, artists: t.artists },
    });
  }
  forgetKind(KINDS.datasetSearch);
  const releaseIds = [...datasetSearchReleases().values()].flat();
  await releaseLanguages(releaseIds);
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  log(`song pull -> ${RAW_DIR} (UA: ${UA}); time limit ${OPTS['max-minutes']} min${DRY ? ' (dry run)' : ''}`);
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const stages = [
    [1, 'MB artist search', stage1ArtistSearch],
    [2, 'MB release search', stage2ReleaseSearch],
    [3, 'LB artist popularity', stage3ArtistPopularity],
    [4, 'LB radio', stage4Radio],
    [5, 'LB sitewide', stage5Sitewide],
    [6, 'release expansion', stage6Releases],
    [7, 'LB recordings', stage7Recordings],
    [8, 'MB release languages', stage8ReleaseLanguages],
    [9, 'dataset languages', stage9Dataset],
  ];
  const stopped = [];
  const run = async (n) => {
    const [, label, fn] = stages.find((s) => s[0] === n);
    if (!want(n)) return;
    log(`stage ${n}: ${label}`);
    if (!(await guarded(`stage ${n}`, fn))) stopped.push(n);
  };
  // MusicBrainz and ListenBrainz have separate rate limits: stage 2 (MB) runs alongside 3-5 (LB).
  await run(1);
  await Promise.all([
    run(2),
    (async () => {
      await run(3);
      await run(4);
      await run(5);
    })(),
  ]);
  for (const n of [6, 7, 8, 9]) await run(n);
  const summary = rawSummary();
  log('raw cache:', Object.entries(summary).map(([k, v]) => `${k}=${v.files} files/${(v.bytes / 1e6).toFixed(1)}MB`).join(', '));
  log(
    `requests: MB ${HOSTS.mb.requests}, LB ${HOSTS.lb.requests}; cached hits ${stats.hits}, new ${stats.fetched}, failed ${stats.failed}, retries ${stats.retries}, not run (limit/dry) ${stats.skippedDeadline}`,
  );
  if (stopped.length || stats.failed || stats.skippedDeadline) {
    log(`incomplete: stages ${[...new Set(stopped)].join(', ') || '-'}; re-run \`npm run songs:pull\` to fetch the rest (cached responses are skipped)`);
  } else log('pull complete');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
