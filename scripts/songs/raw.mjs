/**
 * The raw-response cache under scripts/songs/raw/ (gitignored) and the code that turns cached
 * MusicBrainz/ListenBrainz responses into a song pool. Used by pull.mjs (to decide what to fetch
 * next) and build.mjs (offline). Reads/writes local files only; never touches the network.
 *
 * Layout: raw/<kind>/<slug>-<hash>.json.gz, each an envelope
 *   { kind, key, method, url, body?, status, fetchedAt, data }
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { baseTitle, mbLanguage, nameKey, slugify, tagLanguage, weightedCrowdTags } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RAW_DIR = process.env.SONGS_RAW_DIR ? path.resolve(process.env.SONGS_RAW_DIR) : path.join(HERE, 'raw');

export function keyFile(kind, key) {
  const h = createHash('sha1').update(key).digest('hex').slice(0, 12);
  const slug = slugify(key, 60) || 'k';
  return path.join(RAW_DIR, kind, `${slug}-${h}.json.gz`);
}

export function readEnvelope(kind, key) {
  const f = keyFile(kind, key);
  if (!fs.existsSync(f)) return null;
  try {
    return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));
  } catch {
    return null;
  }
}

export function writeEnvelope(kind, key, env) {
  const f = keyFile(kind, key);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.tmp`;
  fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify({ kind, key, ...env })));
  fs.renameSync(tmp, f);
}

const kindCache = new Map();

/** Every cached envelope of one kind, in file-name order (deterministic). */
export function loadKind(kind, { fresh = false } = {}) {
  if (!fresh && kindCache.has(kind)) return kindCache.get(kind);
  const dir = path.join(RAW_DIR, kind);
  const out = [];
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz')).sort()) {
      try {
        out.push(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString('utf8')));
      } catch {
        /* a half-written file: ignored, the pull refetches it */
      }
    }
  }
  kindCache.set(kind, out);
  return out;
}

export function forgetKind(kind) {
  kindCache.delete(kind);
}

export function rawSummary() {
  if (!fs.existsSync(RAW_DIR)) return {};
  const out = {};
  for (const kind of fs.readdirSync(RAW_DIR).sort()) {
    const dir = path.join(RAW_DIR, kind);
    if (!fs.statSync(dir).isDirectory()) continue;
    const files = fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz'));
    out[kind] = { files: files.length, bytes: files.reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0) };
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Kinds and what they hold                                            */
/* ------------------------------------------------------------------ */

export const KINDS = {
  artistSearch: 'mb-artist-search', // MB /artist?query=tag:... or artist:"name"
  releaseSearch: 'mb-release-search', // MB /release?query=lang:xxx AND date:[...]
  releaseLang: 'mb-release-lang', // MB /release?query=reid:(...) -> text-representation.language
  releaseRecordings: 'mb-release-recordings', // MB /recording?query=reid:(...) (tracks of top releases)
  datasetSearch: 'mb-dataset-search', // MB /recording?query=recording:"t" AND (artist:"a" ...) per dataset track
  artistPop: 'lb-artist-pop', // LB POST /popularity/artist
  releasePop: 'lb-release-pop', // LB POST /popularity/release
  recordingPop: 'lb-recording-pop', // LB POST /popularity/recording
  radioArtist: 'lb-radio-artist', // LB /lb-radio/artist/<mbid>
  radioTags: 'lb-radio-tags', // LB /lb-radio/tags?tag=...
  sitewide: 'lb-sitewide', // LB /stats/sitewide/recordings
  metadata: 'lb-metadata', // LB POST /metadata/recording/
};

/** ids requested by batched envelopes of a kind (`body.ids`), whether or not data came back. */
export function requestedIds(kind) {
  const out = new Set();
  for (const e of loadKind(kind)) for (const id of e.body?.ids ?? []) out.add(id);
  return out;
}

/** MB artist search results (deduped by id): { id, name, tags[{name,count}], country, area, score, query }. */
export function artistSearchResults() {
  const byId = new Map();
  for (const e of loadKind(KINDS.artistSearch)) {
    for (const a of e.data?.artists ?? []) {
      const cur = byId.get(a.id);
      const rec = {
        id: a.id,
        name: a.name,
        aliases: (a.aliases ?? []).map((x) => x.name),
        tags: a.tags ?? [],
        country: a.country ?? null,
        area: a.area?.name ?? null,
        score: a.score ?? 0,
        queries: [...(cur?.queries ?? []), e.key],
      };
      byId.set(a.id, rec);
    }
  }
  return byId;
}

/** releaseId -> { lang (ISO 639-3 or null), date, title, artist } from release searches. */
export function releaseInfo() {
  const out = new Map();
  for (const kind of [KINDS.releaseSearch, KINDS.releaseLang]) {
    for (const e of loadKind(kind)) {
      for (const r of e.data?.releases ?? []) {
        const cur = out.get(r.id);
        if (cur?.lang) continue;
        out.set(r.id, {
          lang: r['text-representation']?.language ?? null,
          date: r.date ?? null,
          title: r.title ?? '',
          artist: (r['artist-credit'] ?? []).map((c) => `${c.name}${c.joinphrase ?? ''}`).join(''),
          primaryType: r['release-group']?.['primary-type'] ?? null,
          secondaryTypes: r['release-group']?.['secondary-types'] ?? [],
          window: cur?.window ?? e.body?.window ?? null,
          iso: cur?.iso ?? e.body?.iso ?? null,
        });
      }
    }
  }
  return out;
}

/** recordingId -> total listen count (LB popularity + radio artist counts; the max wins). */
export function listenCounts() {
  const out = new Map();
  const put = (id, n) => {
    if (!id || !(Number(n) >= 0)) return;
    out.set(id, Math.max(out.get(id) ?? 0, Number(n)));
  };
  for (const e of loadKind(KINDS.recordingPop)) for (const r of Array.isArray(e.data) ? e.data : []) put(r.recording_mbid, r.total_listen_count);
  for (const e of loadKind(KINDS.radioArtist)) {
    for (const list of Object.values(e.data && typeof e.data === 'object' ? e.data : {})) {
      for (const r of Array.isArray(list) ? list : []) put(r.recording_mbid, r.total_listen_count);
    }
  }
  return out;
}

/** releaseId -> total listen count (LB popularity/release). */
export function releaseListenCounts() {
  const out = new Map();
  for (const e of loadKind(KINDS.releasePop)) {
    for (const r of Array.isArray(e.data) ? e.data : []) if (r.release_mbid) out.set(r.release_mbid, Number(r.total_listen_count) || 0);
  }
  return out;
}

/** artistId -> total listen count (LB popularity/artist). */
export function artistListenCounts() {
  const out = new Map();
  for (const e of loadKind(KINDS.artistPop)) {
    for (const r of Array.isArray(e.data) ? e.data : []) if (r.artist_mbid) out.set(r.artist_mbid, Number(r.total_listen_count) || 0);
  }
  return out;
}

/**
 * Candidate recordings and where they came from: recordingId -> Set of source labels
 * ("radio-artist:hi", "radio-tag:punjabi", "sitewide:year", "release:ta").
 */
export function candidateSources() {
  const out = new Map();
  const add = (id, src) => {
    if (!id) return;
    const s = out.get(id) ?? new Set();
    s.add(src);
    out.set(id, s);
  };
  for (const e of loadKind(KINDS.radioArtist)) {
    const lang = e.body?.lang ?? '?';
    for (const list of Object.values(e.data && typeof e.data === 'object' ? e.data : {})) {
      for (const r of Array.isArray(list) ? list : []) add(r.recording_mbid, `radio-artist:${lang}`);
    }
  }
  for (const e of loadKind(KINDS.radioTags)) for (const r of Array.isArray(e.data) ? e.data : []) add(r.recording_mbid, `radio-tag:${e.body?.tag ?? '?'}`);
  for (const e of loadKind(KINDS.sitewide)) for (const r of e.data?.payload?.recordings ?? []) add(r.recording_mbid, `sitewide:${e.body?.range ?? '?'}`);
  for (const e of loadKind(KINDS.releaseRecordings)) for (const r of e.data?.recordings ?? []) add(r.id, `release:${e.body?.lang ?? '?'}`);
  return out;
}

/** recordingId -> release ids it appeared on in the release-recordings searches. */
export function releaseRecordingReleases() {
  const out = new Map();
  for (const e of loadKind(KINDS.releaseRecordings)) {
    const wanted = new Set(e.body?.ids ?? []);
    for (const r of e.data?.recordings ?? []) {
      const ids = (r.releases ?? []).map((x) => x.id).filter((id) => wanted.has(id));
      if (ids.length) out.set(r.id, [...new Set([...(out.get(r.id) ?? []), ...ids])]);
    }
  }
  return out;
}

/** recordingId -> LB metadata entry. */
export function metadataMap() {
  const out = new Map();
  for (const e of loadKind(KINDS.metadata)) {
    if (!e.data || typeof e.data !== 'object') continue;
    for (const [id, m] of Object.entries(e.data)) if (m && typeof m === 'object') out.set(id, m);
  }
  return out;
}

const NON_ENGLISH_AREAS = new Set(
  [
    'South Korea', 'Korea', 'Japan', 'China', 'Taiwan', 'Hong Kong', 'Thailand', 'Indonesia', 'Philippines', 'Vietnam',
    'Malaysia', 'Brazil', 'Mexico', 'Argentina', 'Colombia', 'Puerto Rico', 'Spain', 'Chile', 'Peru', 'Venezuela',
    'Dominican Republic', 'Cuba', 'France', 'Germany', 'Italy', 'Russia', 'Ukraine', 'Turkey', 'Poland', 'Portugal',
  ].map((x) => x.toLowerCase()),
);
const NON_ENGLISH_TAGS = new Set(['k pop', 'kpop', 'j pop', 'jpop', 'c pop', 'mandopop', 'cantopop', 'latin', 'reggaeton', 'latin pop', 'urbano latino', 'anime', 'j rock', 'k rap', 'korean', 'japanese', 'spanish', 'brazilian']);

/**
 * The song pool: one entry per recording with LB metadata, with language resolved from the
 * release language (then the searched release, then language-named crowd tags).
 */
export function buildPool() {
  const meta = metadataMap();
  const rel = releaseInfo();
  const listens = listenCounts();
  const sources = candidateSources();
  const recReleases = releaseRecordingReleases();
  const pool = [];
  for (const [id, m] of meta) {
    const title = m.recording?.name ?? '';
    const artists = (m.artist?.artists ?? []).map((a) => a.name).filter(Boolean);
    const credit = m.artist?.name ?? artists.join(', ');
    const date = m.recording?.first_release_date ?? null;
    const yearNum = date ? Number(String(date).slice(0, 4)) : Number(m.release?.year);
    const year = Number.isFinite(yearNum) && yearNum > 1900 ? yearNum : null;
    const tags = weightedCrowdTags(m.tag);
    const releaseId = m.release?.mbid ?? null;
    let iso = releaseId ? (rel.get(releaseId)?.lang ?? null) : null;
    let via = iso ? 'release' : null;
    if (!iso) {
      const langs = (recReleases.get(id) ?? []).map((r) => rel.get(r)?.lang).filter(Boolean);
      if (langs.length) {
        iso = langs[0];
        via = 'searched-release';
      }
    }
    let lang = mbLanguage(iso);
    if (iso === 'zxx') {
      lang = 'instrumental'; // "no linguistic content": never a catalogue song
    } else if (!lang) {
      const t = tagLanguage(tags);
      if (t) {
        lang = t;
        via = 'tags';
      }
    }
    const areas = (m.artist?.artists ?? []).map((a) => String(a.area ?? '').toLowerCase()).filter(Boolean);
    const tagNames = new Set(tags.map((t) => t.tag.toLowerCase().replace(/[_-]+/g, ' ')));
    pool.push({
      mbid: id,
      title,
      artists: artists.length ? artists : [credit],
      credit,
      year,
      releaseId,
      iso,
      lang,
      langVia: via,
      tags,
      listens: listens.get(id) ?? 0,
      sources: [...(sources.get(id) ?? [])].sort(),
      nonEnglishArtist: areas.some((a) => NON_ENGLISH_AREAS.has(a)) || [...tagNames].some((t) => NON_ENGLISH_TAGS.has(t)),
      lengthMs: Number(m.recording?.length) || null,
    });
  }
  pool.sort((a, b) => b.listens - a.listens || (a.mbid < b.mbid ? -1 : 1));
  return pool;
}

/**
 * Per-track dataset searches -> songKey -> release ids of recordings with the same base title and
 * an overlapping artist (any version: a remix's release language is still the song's language).
 */
export function datasetSearchReleases() {
  const out = new Map();
  for (const e of loadKind(KINDS.datasetSearch)) {
    const want = e.body;
    if (!want?.songKey) continue;
    const bt = baseTitle(want.title);
    const wantArtists = new Set((want.artists ?? []).map(nameKey));
    const ids = [];
    for (const r of e.data?.recordings ?? []) {
      if (baseTitle(r.title) !== bt) continue;
      const names = (r['artist-credit'] ?? []).flatMap((c) => [c.name, c.artist?.name]).filter(Boolean);
      if (!names.some((n) => wantArtists.has(nameKey(n)))) continue;
      for (const x of r.releases ?? []) ids.push(x.id);
    }
    out.set(want.songKey, [...new Set(ids)]);
  }
  return out;
}
