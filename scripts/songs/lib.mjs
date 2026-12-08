/**
 * Pure helpers for the song catalogue pipeline (PRD phase 7), shared by pull.mjs and build.mjs
 * and unit-tested in build.test.ts. No network and no file I/O in this module.
 *
 * Keep this file ASCII: non-ASCII characters are written as \u{...} escapes in u-flag regexes.
 */

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Output languages (ISO 639-1), in build order. */
export const LANGS = ['en', 'hi', 'pa', 'ta', 'te'];

/** Max songs per language file (manual songs included), chosen by popularity. */
export const CAPS = { en: 2000, hi: 1500, pa: 600, ta: 600, te: 600 };

/** The SongTag union from src/types.ts (VibeId first, in VIBE_IDS order). */
export const SONG_TAGS = [
  'chaotic', 'wholesome', 'dry', 'dramatic', 'flirty', 'unhinged', 'nerdy', 'planner',
  'night-owl', 'party', 'chill', 'romantic', 'sad', 'hype', 'nostalgic', 'savage', 'spammy', 'quiet', 'funny', 'squad',
];
const TAG_SET = new Set(SONG_TAGS);
const TAG_ORDER = new Map(SONG_TAGS.map((t, i) => [t, i]));

/**
 * Mirror of TAG_MOOD in src/ai/songs.ts (where each tag sits on the mood scale). build.test.ts
 * asserts the two stay identical.
 */
export const TAG_MOOD = {
  chaotic: { valence: 0.7, energy: 0.85, danceability: 0.75 },
  wholesome: { valence: 0.85, energy: 0.5, danceability: 0.6 },
  dry: { valence: 0.45, energy: 0.3, danceability: 0.45 },
  dramatic: { valence: 0.25, energy: 0.55, danceability: 0.45 },
  flirty: { valence: 0.7, energy: 0.65, danceability: 0.8 },
  unhinged: { valence: 0.45, energy: 0.9, danceability: 0.65 },
  nerdy: { valence: 0.5, energy: 0.4, danceability: 0.45 },
  planner: { valence: 0.65, energy: 0.6, danceability: 0.55 },
  'night-owl': { valence: 0.35, energy: 0.4, danceability: 0.5 },
  party: { valence: 0.75, energy: 0.9, danceability: 0.85 },
  chill: { valence: 0.55, energy: 0.25, danceability: 0.5 },
  romantic: { valence: 0.6, energy: 0.4, danceability: 0.55 },
  sad: { valence: 0.15, energy: 0.3, danceability: 0.35 },
  hype: { valence: 0.7, energy: 0.9, danceability: 0.75 },
  nostalgic: { valence: 0.5, energy: 0.4, danceability: 0.5 },
  savage: { valence: 0.45, energy: 0.8, danceability: 0.7 },
  spammy: { valence: 0.6, energy: 0.85, danceability: 0.7 },
  quiet: { valence: 0.4, energy: 0.2, danceability: 0.4 },
  funny: { valence: 0.8, energy: 0.7, danceability: 0.7 },
  squad: { valence: 0.75, energy: 0.7, danceability: 0.7 },
};

/** MusicBrainz release language (ISO 639-3) -> output language. Urdu releases count as Hindi (Hindustani). */
export const ISO3_TO_LANG = { eng: 'en', hin: 'hi', urd: 'hi', pan: 'pa', tam: 'ta', tel: 'te' };

/** Other Indian languages we recognise only so we can leave them out. */
const OTHER_INDIC_ISO3 = new Set(['ben', 'mar', 'mal', 'kan', 'guj', 'ori', 'asm', 'bho', 'raj', 'kok', 'snd', 'nep', 'sin']);

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

/** RFC 4180 CSV -> array of row arrays (quoted fields, doubled quotes, CRLF). */
export function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** CSV text -> objects keyed by the header row (an unnamed first column becomes "_index"). */
export function parseCsv(text) {
  const rows = parseCsvRows(text);
  const head = (rows.shift() ?? []).map((h, i) => h || (i === 0 ? '_index' : `_col${i}`));
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

/** One Spotify Tracks dataset row -> typed track (artists split on ';'). */
export function datasetTrack(row) {
  const num = (k) => {
    const v = Number(row[k]);
    return Number.isFinite(v) ? v : NaN;
  };
  return {
    trackId: row.track_id ?? '',
    title: (row.track_name ?? '').trim(),
    album: (row.album_name ?? '').trim(),
    artists: splitArtists(row.artists ?? ''),
    popularity: num('popularity'),
    durationMs: num('duration_ms'),
    explicit: String(row.explicit).toLowerCase() === 'true',
    danceability: num('danceability'),
    energy: num('energy'),
    speechiness: num('speechiness'),
    acousticness: num('acousticness'),
    instrumentalness: num('instrumentalness'),
    liveness: num('liveness'),
    valence: num('valence'),
    tempo: num('tempo'),
    genres: [row.track_genre ?? ''].filter(Boolean),
  };
}

export function splitArtists(s) {
  return String(s)
    .split(';')
    .map((a) => a.trim())
    .filter(Boolean);
}

/** Split a credit string ("A, B & C feat. D") into artist names (the manual list uses ", "). */
export function splitCredit(s) {
  return String(s ?? '')
    .split(/\s*(?:,|;|&|\b[Ff]eat\.?(?=\s)|\b[Ff]t\.(?=\s)|\b[Ff]eaturing\b|\s+x\s+)\s*/)
    .map((a) => a.trim())
    .filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* Text normalisation                                                  */
/* ------------------------------------------------------------------ */

/**
 * Lowercase, Latin diacritics removed, quotes unified, & -> and, punctuation -> spaces.
 * Letters and combining marks of every script are kept (Indic vowel signs are marks).
 */
export function fold(s) {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[\u{300}-\u{36F}]/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u{2018}\u{2019}\u{201B}\u{2032}`]/gu, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

/** Artist name key: folded with spaces removed ("A.R. Rahman" == "A. R. Rahman"). */
export function nameKey(s) {
  return fold(s).replace(/ /g, '');
}

const DASH_SUFFIX_RE = /\s+[-\u{2013}\u{2014}]\s+.*$/u;
const FEAT_RE = /\s+(?:feat\.?|ft\.?|featuring)\s.*$/i;
const OPENERS = '([{';
const CLOSERS = ')]}';

/**
 * Top-level bracket groups of a string as [start, end) ranges, nesting-aware:
 * 'A (From "B (Tamil)") C' has one group. An unclosed group runs to the end.
 */
export function bracketGroups(s) {
  const out = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < s.length; i++) {
    if (OPENERS.includes(s[i])) {
      if (depth === 0) start = i;
      depth++;
    } else if (CLOSERS.includes(s[i]) && depth > 0) {
      depth--;
      if (depth === 0) out.push([start, i + 1]);
    }
  }
  if (depth > 0) out.push([start, s.length]);
  return out;
}

/** Rebuilds a string keeping or dropping each top-level bracket group (`keep(groupText)`). */
function filterBrackets(s, keep) {
  let out = '';
  let last = 0;
  for (const [a, b] of bracketGroups(s)) {
    out += s.slice(last, a);
    const g = s.slice(a, b);
    out += keep(g) ? g : ' ';
    last = b;
  }
  return (out + s.slice(last)).replace(/\s+/g, ' ').trim();
}

/** Title without bracketed parts, " - ..." suffixes and "feat." tails, folded ("Kesariya (From X)" -> "kesariya"). */
export function baseTitle(title) {
  const raw = String(title ?? '');
  const stripped = filterBrackets(raw, () => false).replace(DASH_SUFFIX_RE, '').replace(FEAT_RE, '');
  return fold(stripped) || fold(raw);
}

/** The version/context parts of a title that baseTitle drops (lowercased), e.g. "(live) - remastered 2011". */
export function versionText(title) {
  const raw = String(title ?? '');
  const parts = bracketGroups(raw).map(([a, b]) => raw.slice(a, b));
  const dash = filterBrackets(raw, () => false).match(DASH_SUFFIX_RE);
  if (dash) parts.push(dash[0]);
  return parts.join(' ').toLowerCase();
}

/** Dedupe key: normalised base title + primary artist. */
export function songKey(title, artists) {
  return `${baseTitle(title)}|${nameKey(artists[0] ?? '')}`;
}

/** URL-safe ASCII slug; empty when nothing ASCII is left. */
export function slugify(s, max = 60) {
  const out = String(s ?? '')
    .normalize('NFKD')
    .replace(/[\u{300}-\u{36F}]/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u{2018}\u{2019}`]/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return out.slice(0, max).replace(/-+$/g, '');
}

/** FNV-1a 32-bit, hex (stable ids for titles with no ASCII letters). */
export function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Base id for a song: "<title>-<primary artist>" slug (hash fallback for non-Latin titles). */
export function baseSongId(title, artist) {
  const stripped = filterBrackets(String(title ?? ''), () => false).replace(DASH_SUFFIX_RE, '').replace(FEAT_RE, '');
  const t = slugify(stripped.trim() ? stripped : title, 40);
  const a = slugify(splitCredit(artist)[0] ?? artist, 24);
  const core = [t || `song-${hash32(`${title}|${artist}`)}`, a].filter(Boolean).join('-');
  return core.replace(/-+/g, '-');
}

const CONTEXT_RE =
  /\b(?:from|film|movie|language|original motion picture|soundtrack|ost|remaster(?:ed)?|bonus track|deluxe|album version|single version|tamil|telugu|hindi|punjabi)\b/i;

/** Display title: drops "(From "Film")", soundtrack, language and remaster notes; keeps everything else. */
export function displayTitle(title) {
  const raw = String(title ?? '').trim();
  let out = filterBrackets(raw, (g) => !CONTEXT_RE.test(g));
  const dash = out.match(DASH_SUFFIX_RE);
  if (dash && CONTEXT_RE.test(dash[0])) out = out.slice(0, dash.index);
  out = out.replace(/\s+/g, ' ').trim();
  return out || raw;
}

/** Unique id: base, then "-<lang>", then "-2", "-3", ... Adds the result to `used`. */
export function uniqueId(base, lang, used) {
  const candidates = [base, `${base}-${lang}`];
  for (const c of candidates) {
    if (!used.has(c)) {
      used.add(c);
      return c;
    }
  }
  for (let n = 2; ; n++) {
    const c = `${base}-${lang}-${n}`;
    if (!used.has(c)) {
      used.add(c);
      return c;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Filters                                                             */
/* ------------------------------------------------------------------ */

/**
 * Why a title is not the plain studio song, or null. Checks the title's version parts, the
 * whole title, the album and the artist names for karaoke, instrumental, remix, live, slowed,
 * lofi, cover, mashup and teaser versions.
 */
export function unwantedReason(title, opts = {}) {
  const t = String(title ?? '').trim();
  const artists = (opts.artists ?? []).join(' ; ');
  if (!t || !artists.trim()) return 'empty';
  const lower = t.toLowerCase();
  const ver = versionText(t);
  const album = String(opts.album ?? '').toLowerCase();
  const art = artists.toLowerCase();
  const all = `${lower} || ${album}`;
  if (/karaoke/.test(all) || /karaoke/.test(art)) return 'karaoke';
  if (/\binstrumental\b/.test(all) || /\bbgm\b/.test(ver)) return 'instrumental';
  const verNoOriginal = ver.replace(/\boriginal mix\b/g, ' ');
  if (/\bre-?mix(?:es|ed)?\b|\brmx\b|\bmash-?up\b|\bmedley\b|\bbootleg\b/.test(all) || /\bmix\b|\bflip\b|\bdj\b.*\bedit\b|\bvip\b/.test(verNoOriginal)) return 'remix';
  if (/\bslowed\b|\breverb\b|\bsped[ -]?up\b|\bnightcore\b|\b8d\b/.test(all)) return 'slowed';
  if (/\blo-?fi\b/.test(all) || /\blo-?fi\b/.test(art)) return 'lofi';
  if (/\blive\b|\bunplugged\b/.test(ver)) return 'live';
  if (/\blive (?:at|from|in|on)\b|[([]live[)\]]|\bunplugged\b|\s-\slive$/.test(album)) return 'live';
  if (/\bcover\b/.test(ver) || /\b(?:tribute to|in the style of|made famous by|originally performed by)\b/.test(all)) return 'cover';
  if (/\b(?:tribute|cover band|karaoke)\b/.test(art)) return 'cover';
  if (/\b(?:teaser|snippet|promo)\b/.test(all)) return 'teaser';
  return null;
}

/** Numeric dataset filters (vocals present, not spoken word, song-length). */
export function datasetAudioReason(t) {
  if (!(t.popularity >= 0)) return 'bad-row';
  if (!Number.isFinite(t.valence) || !Number.isFinite(t.energy) || !Number.isFinite(t.danceability)) return 'bad-row';
  if (t.instrumentalness >= 0.6) return 'instrumental';
  if (t.speechiness >= 0.66) return 'spoken';
  if (t.durationMs < 60_000 || t.durationMs > 900_000) return 'length';
  return null;
}

/* ------------------------------------------------------------------ */
/* Language                                                            */
/* ------------------------------------------------------------------ */

/** Dataset genres that are (almost) never English songs. `indian` and `pop-film` are resolved per track. */
export const NON_ENGLISH_GENRES = new Set([
  'anime', 'brazil', 'cantopop', 'classical', 'forro', 'french', 'german', 'iranian', 'j-dance', 'j-idol', 'j-pop', 'j-rock',
  'k-pop', 'latin', 'latino', 'malay', 'mandopop', 'mpb', 'opera', 'pagode', 'reggaeton', 'salsa', 'samba', 'sertanejo',
  'spanish', 'swedish', 'tango', 'turkish', 'world-music',
]);
export const INDIAN_GENRES = new Set(['indian', 'pop-film']);

const SCRIPT_LANGS = [
  { re: /[\u{900}-\u{97F}]/u, lang: 'hi' },
  { re: /[\u{A00}-\u{A7F}]/u, lang: 'pa' },
  { re: /[\u{B80}-\u{BFF}]/u, lang: 'ta' },
  { re: /[\u{C00}-\u{C7F}]/u, lang: 'te' },
  { re: /[\u{980}-\u{9FF}\u{A80}-\u{AFF}\u{B00}-\u{B7F}\u{C80}-\u{CFF}\u{D00}-\u{D7F}]/u, lang: 'other' },
];

/** Language from the writing system of a title (Indic scripts only), or null. */
export function scriptLanguage(s) {
  for (const { re, lang } of SCRIPT_LANGS) if (re.test(s)) return lang;
  return null;
}

const MARKER_LANGS = [
  { re: /\btamil\b/i, lang: 'ta' },
  { re: /\btelugu\b/i, lang: 'te' },
  { re: /\bpunjabi\b/i, lang: 'pa' },
  { re: /\bhindi\b/i, lang: 'hi' },
  { re: /\b(?:kannada|malayalam|marathi|bengali|bangla|gujarati|bhojpuri|odia)\b/i, lang: 'other' },
];

/** Explicit language word in a title or album ("Ponni Nadhi - Tamil", "Brahmastra (Telugu)"), or null. Title wins. */
export function markerLanguage(title, album = '') {
  for (const s of [title, album]) {
    for (const { re, lang } of MARKER_LANGS) if (re.test(String(s ?? ''))) return lang;
  }
  return null;
}

/** MusicBrainz ISO 639-3 release language -> output language, 'other' for other Indian languages, else null. */
export function mbLanguage(iso3) {
  if (!iso3) return null;
  const k = String(iso3).toLowerCase();
  if (ISO3_TO_LANG[k]) return ISO3_TO_LANG[k];
  if (OTHER_INDIC_ISO3.has(k)) return 'other';
  return k === 'mul' || k === 'zxx' || k === 'und' ? null : 'foreign';
}

/** Crowd tags that name a language (used only when a release has no language). */
const TAG_LANGS = {
  bollywood: 'hi', hindi: 'hi', 'hindi pop': 'hi', 'hindi film': 'hi',
  punjabi: 'pa', 'punjabi pop': 'pa', bhangra: 'pa', 'punjabi hip hop': 'pa',
  tamil: 'ta', kollywood: 'ta', 'tamil pop': 'ta', 'tamil film': 'ta', kuthu: 'ta', gaana: 'ta',
  telugu: 'te', tollywood: 'te', 'telugu film': 'te',
  kannada: 'other', sandalwood: 'other', malayalam: 'other', mollywood: 'other', marathi: 'other', bengali: 'other', bangla: 'other',
};

/**
 * Language named by weighted crowd tags ({ tag, weight }[]), or null when none, mixed, or when
 * language tags are under `minShare` of all tag weight (a stray "hindi" tag on a metal band).
 */
export function tagLanguage(tags, { minShare = 0.25 } = {}) {
  const score = {};
  let total = 0;
  for (const { tag, weight } of tags) {
    total += weight;
    const l = TAG_LANGS[normTag(tag)];
    if (l) score[l] = (score[l] ?? 0) + weight;
  }
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0) return null;
  if (ranked.length > 1 && ranked[1][1] >= ranked[0][1] * 0.6) return null;
  const langWeight = ranked.reduce((s, [, w]) => s + w, 0);
  if (total > 0 && langWeight / total < minShare) return null;
  return ranked[0][0];
}

/**
 * Words that mark a Latin-script title as not English (Spanish, Portuguese, French, German,
 * Italian, Swedish). Only distinctive words: none of these are common English words.
 */
const FOREIGN_WORDS = new Set(
  (
    'el los las que del amor corazon quiero eres contigo bailar noche vida pero todo nada estoy para por una ' +
    'mami papi perreo baila dame cancion ojos cielo mundo fuego sabor nosotros tengo puedo hasta siempre nunca ' +
    'je moi pas avec pour sans toujours mon ma mes est cest une ' +
    'und ich nicht der das ein eine mein dich mich wir ist auf ' +
    'och jag det inte min ' +
    'meu minha voce nao com ela ele eu beijo saudade muito tudo agora sou ' +
    'della sono ragazza amore cuore questo ' +
    // romanised Hindi / Punjabi (songs from the dataset's non-Indian genres)
    'mera meri mere tera teri tere dil hai hain bhi kitna kya nahi nahin tujhe mujhe pyaar pyar ishq ishqa jaan ' +
    'sajna yaara yaar mahi soniye kudi kudiye munda mundeya jatt jatti zindagi khuda rabba sanu tainu mainu ' +
    'teriyan galla naal kyun pagal deewana diwana sapna saath sanam raat baarish chann sohneya gabru akhiyan ' +
    'nachle dholna kudiyan mitran yaari dosti'
  ).split(/\s+/),
);

/** True when a Latin-script title/artist looks English (no non-Latin letters, no foreign function words). */
export function looksEnglish(title, artists = []) {
  const text = `${title} ${artists.join(' ')}`;
  if (/[^\u{0}-\u{24F}\u{2000}-\u{206F}\u{20A0}-\u{20CF}\u{2100}-\u{214F}\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u.test(text)) return false;
  if (/[\u{C0}-\u{24F}]/u.test(String(title))) return false;
  const words = fold(title).split(' ');
  return !words.some((w) => FOREIGN_WORDS.has(w));
}

/* ------------------------------------------------------------------ */
/* Tags + mood: Spotify dataset                                        */
/* ------------------------------------------------------------------ */

/** Dataset genre -> SongTags (one readable table; genres not listed add nothing). */
export const GENRE_TAGS = {
  acoustic: ['chill', 'quiet'],
  afrobeat: ['party', 'flirty'],
  'alt-rock': ['dramatic'],
  alternative: ['dramatic'],
  ambient: ['quiet', 'chill'],
  bluegrass: ['wholesome', 'nostalgic'],
  blues: ['sad', 'nostalgic'],
  breakbeat: ['hype'],
  british: ['nostalgic'],
  'chicago-house': ['party'],
  children: ['wholesome', 'funny'],
  chill: ['chill'],
  club: ['party', 'night-owl'],
  comedy: ['funny'],
  country: ['wholesome', 'nostalgic'],
  dance: ['party'],
  dancehall: ['party', 'flirty'],
  'death-metal': ['unhinged', 'savage'],
  'deep-house': ['night-owl', 'chill'],
  'detroit-techno': ['night-owl'],
  disco: ['party', 'nostalgic'],
  disney: ['wholesome', 'nostalgic'],
  'drum-and-bass': ['hype', 'chaotic'],
  dub: ['chill'],
  dubstep: ['chaotic', 'hype'],
  edm: ['party', 'hype'],
  electro: ['party'],
  electronic: ['party'],
  emo: ['sad', 'dramatic'],
  folk: ['chill', 'wholesome'],
  funk: ['party', 'flirty'],
  garage: ['hype'], // Spotify's "garage" mixes UK garage and garage rock
  gospel: ['wholesome'],
  goth: ['night-owl', 'dramatic'],
  grindcore: ['unhinged', 'chaotic'],
  groove: ['party', 'flirty'],
  grunge: ['dry', 'sad'],
  guitar: ['chill'],
  happy: ['wholesome'],
  'hard-rock': ['hype', 'savage'],
  hardcore: ['unhinged', 'savage'],
  hardstyle: ['hype', 'unhinged'],
  'heavy-metal': ['savage', 'unhinged'],
  'hip-hop': ['savage', 'hype'],
  'honky-tonk': ['party', 'nostalgic'],
  house: ['party'],
  idm: ['nerdy'],
  indie: ['chill'],
  'indie-pop': ['chill', 'wholesome'],
  industrial: ['unhinged'],
  jazz: ['chill', 'night-owl'],
  kids: ['wholesome', 'funny'],
  metal: ['savage', 'unhinged'],
  metalcore: ['unhinged', 'savage'],
  'minimal-techno': ['night-owl', 'nerdy'],
  'new-age': ['quiet'],
  party: ['party', 'squad'],
  piano: ['quiet'],
  'pop-film': ['dramatic'],
  'power-pop': ['hype'],
  'progressive-house': ['party', 'night-owl'],
  'psych-rock': ['unhinged'],
  punk: ['chaotic', 'savage'],
  'punk-rock': ['chaotic', 'savage'],
  'r-n-b': ['romantic', 'night-owl', 'flirty'],
  reggae: ['chill'],
  rock: ['hype'],
  'rock-n-roll': ['nostalgic', 'party'],
  rockabilly: ['nostalgic'],
  romance: ['romantic'],
  sad: ['sad'],
  'show-tunes': ['dramatic'],
  'singer-songwriter': ['quiet', 'romantic'],
  ska: ['party', 'funny'],
  sleep: ['quiet', 'chill'],
  songwriter: ['quiet'],
  soul: ['romantic', 'nostalgic'],
  study: ['nerdy', 'quiet'],
  'synth-pop': ['nostalgic', 'party'],
  techno: ['night-owl', 'party'],
  trance: ['hype', 'night-owl'],
  'trip-hop': ['night-owl', 'chill'],
};

/**
 * Audio-feature rules -> SongTags, with a weight each (genre tags weigh 1). `rap` is true for
 * hip-hop rows and for any row with speechiness >= 0.33 (desi hip hop sits under `indian`).
 */
export const FEATURE_RULES = [
  { tags: ['party', 'hype'], weight: 1.2, why: 'energy >= 0.75 and danceability >= 0.65', when: (f) => f.energy >= 0.75 && f.danceability >= 0.65 },
  { tags: ['hype'], weight: 0.8, why: 'energy >= 0.85', when: (f) => f.energy >= 0.85 },
  { tags: ['chaotic'], weight: 0.8, why: 'energy >= 0.85 and tempo >= 140', when: (f) => f.energy >= 0.85 && f.tempo >= 140 },
  { tags: ['unhinged'], weight: 0.8, why: 'energy >= 0.85 and valence <= 0.35', when: (f) => f.energy >= 0.85 && f.valence <= 0.35 },
  { tags: ['sad'], weight: 1.3, why: 'valence <= 0.25', when: (f) => f.valence <= 0.25 },
  { tags: ['sad'], weight: 0.6, why: 'valence <= 0.35 and energy <= 0.5', when: (f) => f.valence <= 0.35 && f.energy <= 0.5 },
  { tags: ['dramatic'], weight: 0.9, why: 'valence <= 0.35 and energy >= 0.6', when: (f) => f.valence <= 0.35 && f.energy >= 0.6 },
  { tags: ['chill', 'quiet'], weight: 1.2, why: 'acousticness >= 0.6 and energy <= 0.4', when: (f) => f.acousticness >= 0.6 && f.energy <= 0.4 },
  { tags: ['chill'], weight: 0.6, why: 'energy <= 0.45 and valence 0.4-0.75', when: (f) => f.energy <= 0.45 && f.valence >= 0.4 && f.valence <= 0.75 },
  { tags: ['night-owl'], weight: 0.8, why: 'energy <= 0.55, valence <= 0.4, not acoustic', when: (f) => f.energy <= 0.55 && f.valence <= 0.4 && f.acousticness < 0.6 },
  { tags: ['wholesome'], weight: 1.0, why: 'valence >= 0.75 and energy < 0.8', when: (f) => f.valence >= 0.75 && f.energy < 0.8 },
  { tags: ['funny'], weight: 0.7, why: 'valence >= 0.85 and danceability >= 0.6', when: (f) => f.valence >= 0.85 && f.danceability >= 0.6 },
  { tags: ['flirty'], weight: 0.9, why: 'danceability >= 0.75, valence >= 0.55, energy < 0.8', when: (f) => f.danceability >= 0.75 && f.valence >= 0.55 && f.energy < 0.8 },
  { tags: ['romantic'], weight: 0.8, why: 'energy <= 0.55, valence 0.3-0.65, acousticness >= 0.3', when: (f) => f.energy <= 0.55 && f.valence >= 0.3 && f.valence <= 0.65 && f.acousticness >= 0.3 },
  { tags: ['savage'], weight: 1.0, why: 'explicit', when: (f) => f.explicit },
  { tags: ['savage'], weight: 1.0, why: 'rap with speechiness >= 0.2', when: (f) => f.rap && f.speechiness >= 0.2 },
  { tags: ['funny'], weight: 0.8, why: 'rap with speechiness >= 0.2 and valence >= 0.6', when: (f) => f.rap && f.speechiness >= 0.2 && f.valence >= 0.6 },
  { tags: ['spammy'], weight: 0.8, why: 'fast rap: speechiness >= 0.25 and tempo >= 150', when: (f) => f.rap && f.speechiness >= 0.25 && f.tempo >= 150 },
  { tags: ['dry'], weight: 0.7, why: 'flat: valence 0.25-0.5, energy <= 0.4, danceability <= 0.5, not acoustic', when: (f) => f.valence >= 0.25 && f.valence <= 0.5 && f.energy <= 0.4 && f.danceability <= 0.5 && f.acousticness < 0.6 },
];

/** Picks 2-5 tags from weighted scores: >= 35% of the best, ties by SongTag order; padded by mood. */
export function pickTags(scores, mood, { min = 2, max = 5 } = {}) {
  const ranked = Object.entries(scores)
    .filter(([t, s]) => TAG_SET.has(t) && s > 0)
    .sort((a, b) => b[1] - a[1] || TAG_ORDER.get(a[0]) - TAG_ORDER.get(b[0]));
  const best = ranked[0]?.[1] ?? 0;
  const out = ranked.filter(([, s]) => s >= best * 0.35).slice(0, max).map(([t]) => t);
  if (out.length < min) for (const t of nearestTags(mood)) if (out.length < min && !out.includes(t)) out.push(t);
  return out;
}

/** Tags that describe how a song sounds (used to pad a song's tags from its mood alone). */
const MOOD_TAGS = new Set(['party', 'hype', 'chill', 'quiet', 'sad', 'romantic', 'wholesome', 'night-owl', 'dramatic', 'flirty', 'nostalgic']);

/** Mood-type SongTags ordered by distance from a mood to each tag's TAG_MOOD point (valence and energy count double). */
export function nearestTags(mood) {
  const m = mood ?? { valence: 0.5, energy: 0.5, danceability: 0.5 };
  return SONG_TAGS.filter((t) => MOOD_TAGS.has(t))
    .map((t) => {
      const p = TAG_MOOD[t];
      const d = 2 * (p.valence - m.valence) ** 2 + 2 * (p.energy - m.energy) ** 2 + (p.danceability - m.danceability) ** 2;
      return [t, d];
    })
    .sort((a, b) => a[1] - b[1] || TAG_ORDER.get(a[0]) - TAG_ORDER.get(b[0]))
    .map(([t]) => t);
}

const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** Mood numbers from the audio features (2 decimals; tempo rounded to whole BPM). */
export function datasetMood(t) {
  const mood = { valence: round(t.valence, 2), energy: round(t.energy, 2), danceability: round(t.danceability, 2) };
  if (Number.isFinite(t.tempo) && t.tempo > 0) mood.tempo = Math.round(t.tempo);
  return mood;
}

/**
 * Tag scores for a dataset track: genre table + feature rules. A song listed under many genres
 * (popular songs show up in many of the dataset's genre searches) gets 1/sqrt(n) per genre, so
 * noisy genre lists cannot drown out its audio features.
 */
export function datasetTagScores(t) {
  const scores = {};
  const add = (tags, w) => {
    for (const tag of tags) scores[tag] = (scores[tag] ?? 0) + w;
  };
  const gw = 1 / Math.sqrt(Math.max(1, t.genres.length));
  for (const g of t.genres) add(GENRE_TAGS[g] ?? [], gw);
  const f = { ...t, rap: t.genres.includes('hip-hop') || t.speechiness >= 0.33 };
  for (const r of FEATURE_RULES) if (r.when(f)) add(r.tags, r.weight);
  return scores;
}

/** 2-5 tags for a dataset track. */
export function datasetTags(t) {
  return pickTags(datasetTagScores(t), datasetMood(t));
}

/* ------------------------------------------------------------------ */
/* Tags + mood: MusicBrainz crowd tags                                 */
/* ------------------------------------------------------------------ */

export function normTag(tag) {
  return String(tag ?? '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** MusicBrainz crowd tag / genre (normalised) -> SongTags. Language-only tags carry no mood here. */
export const CROWD_TAGS = {
  party: ['party'], dance: ['party'], 'dance pop': ['party', 'flirty'], 'electropop': ['party'], edm: ['party', 'hype'],
  electronic: ['party'], 'electronic dance music': ['party', 'hype'], house: ['party'], 'electro house': ['party', 'hype'],
  club: ['party', 'night-owl'], disco: ['party', 'nostalgic'], 'nu disco': ['party'], techno: ['night-owl', 'party'],
  trance: ['hype', 'night-owl'], dubstep: ['chaotic', 'hype'], 'drum and bass': ['hype', 'chaotic'], hardstyle: ['hype', 'unhinged'],
  'hip hop': ['savage', 'hype'], rap: ['savage', 'hype'], trap: ['savage', 'night-owl'], drill: ['savage', 'unhinged'],
  'desi hip hop': ['savage', 'hype'], 'indian hip hop': ['savage', 'hype'], 'gangsta rap': ['savage'], grime: ['savage'],
  'pop rap': ['savage', 'party'], 'punjabi hip hop': ['savage', 'hype'], 'conscious hip hop': ['nerdy', 'savage'],
  bhangra: ['party', 'squad', 'hype'], 'punjabi pop': ['party', 'flirty'], 'item song': ['party', 'flirty'], 'item number': ['party', 'flirty'],
  kuthu: ['party', 'chaotic', 'squad'], gaana: ['funny', 'squad', 'party'], mass: ['hype', 'savage'], wedding: ['party', 'squad', 'wholesome'],
  bollywood: ['dramatic', 'romantic'], filmi: ['dramatic', 'romantic'], soundtrack: ['dramatic'], 'film soundtrack': ['dramatic'],
  'indian pop': ['romantic'], 'hindi pop': ['romantic'], 'tamil pop': ['romantic'], 'telugu pop': ['romantic'],
  melody: ['romantic', 'chill'], sufi: ['romantic', 'nostalgic'], 'sufi rock': ['dramatic', 'hype'], qawwali: ['dramatic', 'squad'],
  ghazal: ['sad', 'romantic', 'quiet'], 'indian classical': ['quiet', 'nerdy'], carnatic: ['quiet', 'nerdy'],
  'hindustani classical': ['quiet', 'nerdy'], devotional: ['wholesome', 'quiet'], bhajan: ['wholesome', 'quiet'],
  religious: ['wholesome', 'quiet'], 'indian folk': ['wholesome', 'nostalgic'], folk: ['wholesome', 'chill'],
  patriotic: ['hype', 'wholesome'], motivational: ['hype', 'planner'], inspirational: ['hype', 'wholesome'], friendship: ['squad', 'wholesome'],
  'road trip': ['planner', 'squad'], travel: ['planner', 'chill'], study: ['nerdy', 'quiet'], 'progressive rock': ['nerdy', 'dramatic'],
  'post rock': ['nerdy', 'dramatic'], 'slacker rock': ['dry', 'chill'], sadcore: ['sad', 'dry'], deadpan: ['dry', 'funny'],
  indie: ['chill'], 'indie pop': ['chill', 'wholesome'], 'indie folk': ['chill', 'quiet'], 'indie rock': ['chill', 'dramatic'],
  'bedroom pop': ['chill', 'quiet'], 'dream pop': ['chill', 'night-owl'], shoegaze: ['night-owl', 'chill'],
  'singer songwriter': ['quiet', 'romantic'], acoustic: ['chill', 'quiet'], ambient: ['quiet', 'chill'], 'new age': ['quiet'],
  romantic: ['romantic'], romance: ['romantic'], love: ['romantic'], 'love song': ['romantic'], 'love songs': ['romantic'],
  ballad: ['romantic', 'sad'], 'power ballad': ['dramatic', 'romantic'],
  sad: ['sad'], melancholic: ['sad'], melancholy: ['sad'], heartbreak: ['sad', 'dramatic'], breakup: ['sad', 'dramatic'], emotional: ['sad', 'dramatic'],
  happy: ['wholesome'], upbeat: ['wholesome', 'hype'], 'feel good': ['wholesome'], uplifting: ['wholesome', 'hype'], cheerful: ['wholesome'],
  energetic: ['hype'], 'high energy': ['hype'], workout: ['hype'], gym: ['hype'], aggressive: ['savage', 'unhinged'],
  chill: ['chill'], chillout: ['chill'], relaxing: ['chill', 'quiet'], calm: ['chill', 'quiet'], mellow: ['chill'], soft: ['quiet', 'romantic'],
  night: ['night-owl'], dark: ['night-owl', 'dramatic'], 'late night': ['night-owl'], nocturnal: ['night-owl'], moody: ['night-owl', 'sad'],
  'r and b': ['romantic', 'night-owl'], rnb: ['romantic', 'night-owl'], 'contemporary r and b': ['romantic', 'night-owl', 'flirty'],
  'alternative r and b': ['night-owl', 'romantic'], soul: ['romantic', 'nostalgic'], 'neo soul': ['romantic', 'chill'], funk: ['party', 'flirty'],
  rock: ['hype'], 'pop rock': ['hype'], 'alternative rock': ['dramatic'], 'hard rock': ['hype', 'savage'], 'classic rock': ['nostalgic', 'hype'],
  metal: ['unhinged', 'savage'], 'heavy metal': ['savage', 'unhinged'], 'nu metal': ['unhinged', 'savage'], punk: ['chaotic', 'savage'],
  'pop punk': ['chaotic', 'hype'], emo: ['sad', 'dramatic'], grunge: ['dry', 'sad'], hyperpop: ['chaotic', 'unhinged'],
  experimental: ['unhinged'], noise: ['unhinged', 'chaotic'], 'math rock': ['nerdy'], nerdcore: ['nerdy', 'funny'],
  'video game music': ['nerdy'], anime: ['nerdy'],
  funny: ['funny'], comedy: ['funny'], humour: ['funny'], humor: ['funny'], novelty: ['funny'], parody: ['funny'], meme: ['funny', 'unhinged'],
  "childrens music": ['wholesome', 'funny'], children: ['wholesome', 'funny'],
  retro: ['nostalgic'], oldies: ['nostalgic'], classic: ['nostalgic'], 'golden oldies': ['nostalgic'], '80s': ['nostalgic'], '90s': ['nostalgic'],
  '70s': ['nostalgic'], '60s': ['nostalgic'], 'new wave': ['nostalgic', 'party'], synthpop: ['nostalgic', 'party'], 'synth pop': ['nostalgic', 'party'],
  reggaeton: ['party', 'flirty'], latin: ['party', 'flirty'], dancehall: ['party', 'flirty'], afrobeats: ['party', 'flirty'],
  jazz: ['chill', 'night-owl'], blues: ['sad', 'nostalgic'], country: ['wholesome', 'nostalgic'], gospel: ['wholesome'],
  sexy: ['flirty'], sensual: ['flirty', 'night-owl'], flirty: ['flirty'], seductive: ['flirty', 'night-owl'],
  'k pop': ['party'], 'j pop': ['party'],
};

/** Tags + weights from a ListenBrainz metadata `tag` block: recording 3, release group 2, artist 1, x log(1+votes). */
export function weightedCrowdTags(tagBlock) {
  const out = [];
  const levels = [
    ['recording', 3],
    ['release_group', 2],
    ['artist', 1],
  ];
  for (const [level, w] of levels) {
    for (const t of tagBlock?.[level] ?? []) {
      const count = Number(t.count);
      if (!t.tag || !(count > 0)) continue;
      out.push({ tag: t.tag, weight: w * Math.log1p(count) });
    }
  }
  return out;
}

/** Crowd tags (weighted) + year -> SongTag scores. Songs first released before 2006 lean nostalgic. */
export function crowdTagScores(weighted, year) {
  const scores = {};
  for (const { tag, weight } of weighted) {
    for (const t of CROWD_TAGS[normTag(tag)] ?? []) scores[t] = (scores[t] ?? 0) + weight;
  }
  if (Number.isFinite(year) && year < 2006) {
    const best = Math.max(0, ...Object.values(scores));
    scores.nostalgic = (scores.nostalgic ?? 0) + Math.max(0.5, best * 0.6);
  }
  return scores;
}

/** Fallback tags for a song whose crowd tags say nothing about mood, by language. */
export const LANGUAGE_DEFAULT_TAGS = {
  en: ['chill', 'wholesome'],
  hi: ['romantic', 'dramatic'],
  pa: ['party', 'hype'],
  ta: ['dramatic', 'hype'],
  te: ['hype', 'dramatic'],
};

/** Weighted mean of TAG_MOOD over the picked tags (earlier tags weigh more), rounded to 3 places. */
export function moodFromTagList(tags) {
  let w = 0;
  const acc = { valence: 0, energy: 0, danceability: 0 };
  tags.forEach((t, i) => {
    const m = TAG_MOOD[t];
    if (!m) return;
    const k = 1 / (1 + 0.25 * i);
    w += k;
    acc.valence += m.valence * k;
    acc.energy += m.energy * k;
    acc.danceability += m.danceability * k;
  });
  if (w === 0) return { valence: 0.5, energy: 0.5, danceability: 0.5 };
  return { valence: round(acc.valence / w, 2), energy: round(acc.energy / w, 2), danceability: round(acc.danceability / w, 2) };
}

/**
 * Tags + mood for a MusicBrainz song. Returns `defaulted: true` when crowd tags gave fewer than 2
 * tags and language defaults were used.
 */
export function crowdTagsAndMood(weighted, year, lang) {
  const scores = crowdTagScores(weighted, year);
  const known = Object.keys(scores).filter((t) => scores[t] > 0).length;
  let defaulted = false;
  if (known < 2) {
    defaulted = true;
    const defs = LANGUAGE_DEFAULT_TAGS[lang] ?? ['chill', 'wholesome'];
    const best = Math.max(0, ...Object.values(scores));
    defs.forEach((t, i) => {
      scores[t] = (scores[t] ?? 0) + Math.max(0.3, best * 0.5) / (1 + i * 0.1);
    });
  }
  const ranked = Object.entries(scores)
    .filter(([t, s]) => TAG_SET.has(t) && s > 0)
    .sort((a, b) => b[1] - a[1] || TAG_ORDER.get(a[0]) - TAG_ORDER.get(b[0]));
  const best = ranked[0]?.[1] ?? 0;
  const tags = ranked.filter(([, s]) => s >= best * 0.3).slice(0, 5).map(([t]) => t);
  const mood = moodFromTagList(tags);
  if (tags.length < 2) for (const t of nearestTags(mood)) if (tags.length < 2 && !tags.includes(t)) tags.push(t);
  return { tags, mood: moodFromTagList(tags), defaulted };
}

/* ------------------------------------------------------------------ */
/* Popularity                                                          */
/* ------------------------------------------------------------------ */

/** q-quantile (0-1) of a numeric list (nearest rank). */
export function quantile(values, q) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (v.length === 0) return 0;
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))];
}

/**
 * ListenBrainz listen count -> 0-100 on a log scale: a song with `ref` listens (the language's
 * 99th percentile) scores 90, one listen scores about 0.
 */
export function listensToPopularity(count, ref) {
  if (!(count > 0)) return 0;
  const r = Math.max(10, ref);
  return Math.max(0, Math.min(100, Math.round((90 * Math.log10(1 + count)) / Math.log10(1 + r))));
}

/* ------------------------------------------------------------------ */
/* Dedupe + language resolution                                        */
/* ------------------------------------------------------------------ */

/**
 * Dedupes dataset tracks by normalised title + primary artist: keeps the most popular row
 * (ties: smaller track id) and unions the genres of every duplicate row.
 */
export function dedupeDataset(tracks) {
  const byKey = new Map();
  for (const t of tracks) {
    const k = songKey(t.title, t.artists);
    const cur = byKey.get(k);
    if (!cur) {
      byKey.set(k, { ...t, genres: [...t.genres] });
      continue;
    }
    const genres = [...new Set([...cur.genres, ...t.genres])].sort();
    const better = t.popularity > cur.popularity || (t.popularity === cur.popularity && t.trackId < cur.trackId);
    byKey.set(k, { ...(better ? t : cur), genres });
  }
  return [...byKey.values()];
}

/** True when two artist lists share at least one artist (by nameKey). */
export function artistsOverlap(a, b) {
  const keys = new Set(a.map(nameKey).filter(Boolean));
  return b.some((x) => keys.has(nameKey(x)));
}

/**
 * Indexes songs (anything with title + artists) by base title for cross-source duplicate checks.
 */
export class TitleIndex {
  constructor() {
    this.map = new Map();
  }
  add(song) {
    const k = baseTitle(song.title);
    const list = this.map.get(k) ?? [];
    list.push(song);
    this.map.set(k, list);
  }
  /** First indexed song with the same base title and an overlapping artist, or null. */
  find(title, artists) {
    for (const s of this.map.get(baseTitle(title)) ?? []) if (artistsOverlap(s.artists, artists)) return s;
    return null;
  }
}

/**
 * Language votes per artist (nameKey -> { lang: count }) from songs with a known language.
 */
export function artistLanguageCounts(songs) {
  const out = new Map();
  for (const s of songs) {
    if (!s.lang) continue;
    for (const a of new Set(s.artists.map(nameKey))) {
      if (!a) continue;
      const c = out.get(a) ?? {};
      c[s.lang] = (c[s.lang] ?? 0) + 1;
      out.set(a, c);
    }
  }
  return out;
}

/** The language most of these artists' songs are in, when the vote is clear (>= 75%, >= 4 songs). */
export function artistPriorLanguage(artists, counts, { minSongs = 4, minShare = 0.75 } = {}) {
  const total = {};
  for (const a of new Set(artists.map(nameKey))) {
    for (const [l, n] of Object.entries(counts.get(a) ?? {})) total[l] = (total[l] ?? 0) + n;
  }
  const ranked = Object.entries(total).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const sum = ranked.reduce((s, [, n]) => s + n, 0);
  if (sum < minSongs || ranked.length === 0) return null;
  return ranked[0][1] / sum >= minShare ? ranked[0][0] : null;
}

/** Majority language of a list (ties -> null). */
export function majority(langs) {
  const c = {};
  for (const l of langs) if (l) c[l] = (c[l] ?? 0) + 1;
  const ranked = Object.entries(c).sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0) return null;
  if (ranked.length > 1 && ranked[1][1] === ranked[0][1]) return null;
  return ranked[0][0];
}

/**
 * Language for one dataset `indian`/`pop-film` track, in order of trust:
 *  1. script of the title, 2. explicit language word in title/album,
 *  3. a MusicBrainz recording with the same title and an overlapping artist (pool or per-track search),
 *  4. the clear majority language of the credited artists' other songs.
 * Returns { lang, via } with lang null when unresolved ('other'/'foreign' mean "leave it out").
 */
export function resolveIndianLanguage(track, { pool, searchLangs, artistCounts }) {
  const script = scriptLanguage(track.title);
  if (script) return { lang: script, via: 'script' };
  const marker = markerLanguage(track.title, track.album);
  if (marker) return { lang: marker, via: 'marker' };
  const hit = pool?.find(track.title, track.artists);
  if (hit?.lang) return { lang: hit.lang, via: 'pool' };
  const searched = searchLangs?.get(songKey(track.title, track.artists));
  if (searched) return { lang: searched, via: 'search' };
  const prior = artistCounts ? artistPriorLanguage(track.artists, artistCounts) : null;
  if (prior) return { lang: prior, via: 'artist' };
  return { lang: null, via: 'none' };
}

/**
 * Dataset English check: no Indian/non-English genre, the primary artist is not mostly found in
 * non-English genres, and the title looks English.
 */
export function isDatasetEnglish(track, nonEnglishArtists) {
  if (track.genres.some((g) => NON_ENGLISH_GENRES.has(g) || INDIAN_GENRES.has(g))) return false;
  if (nonEnglishArtists.has(nameKey(track.artists[0] ?? ''))) return false;
  return looksEnglish(track.title, track.artists);
}

/**
 * Language for any dataset track. `indian`/`pop-film` tracks go through resolveIndianLanguage.
 * Other tracks are English unless MusicBrainz knows better: a pool match or a clear majority of
 * the artists' songs in another language (Punjabi rappers under `hip-hop`, Spanish acts under
 * `pop`) moves or drops them. Songs in non-English genres never become English.
 */
export function resolveDatasetLanguage(track, ctx) {
  if (track.genres.some((g) => INDIAN_GENRES.has(g))) return resolveIndianLanguage(track, ctx);
  const script = scriptLanguage(track.title);
  if (script) return { lang: script, via: 'script' };
  const hit = ctx.pool?.find(track.title, track.artists);
  if (hit?.lang && hit.lang !== 'en') return { lang: hit.lang, via: 'pool' };
  const prior = ctx.artistCounts ? artistPriorLanguage(track.artists, ctx.artistCounts, { minSongs: 3, minShare: 0.7 }) : null;
  if (prior && prior !== 'en') return { lang: prior, via: 'artist' };
  return isDatasetEnglish(track, ctx.nonEnglishArtists ?? new Set()) ? { lang: 'en', via: 'english' } : { lang: null, via: 'not-english' };
}

/** Primary artists with >= 50% of their dataset rows in non-English or Indian genres. */
export function nonEnglishArtistSet(tracks) {
  const c = new Map();
  for (const t of tracks) {
    const k = nameKey(t.artists[0] ?? '');
    const e = c.get(k) ?? { all: 0, foreign: 0 };
    e.all++;
    if (t.genres.some((g) => NON_ENGLISH_GENRES.has(g) || INDIAN_GENRES.has(g))) e.foreign++;
    c.set(k, e);
  }
  return new Set([...c].filter(([, e]) => e.foreign / e.all >= 0.5).map(([k]) => k));
}

/**
 * CSV text -> usable dataset tracks: unwanted versions and failed audio filters dropped, then
 * deduped by title + primary artist (genres unioned). `dropped` counts rows by reason.
 */
export function prepareDataset(csvText) {
  const dropped = {};
  const keep = [];
  const rows = parseCsv(csvText);
  for (const row of rows) {
    const t = datasetTrack(row);
    const reason = unwantedReason(t.title, { album: t.album, artists: t.artists }) ?? datasetAudioReason(t);
    if (reason) {
      dropped[reason] = (dropped[reason] ?? 0) + 1;
      continue;
    }
    keep.push(t);
  }
  const tracks = dedupeDataset(keep);
  return { rows: rows.length, tracks, dropped, duplicates: keep.length - tracks.length };
}

/* ------------------------------------------------------------------ */
/* Capping                                                             */
/* ------------------------------------------------------------------ */

/**
 * Chooses up to `cap` songs: every manual song, then the rest by popularity (desc, then id).
 * `reserve` keeps up to `reserve.count` slots for songs matching `reserve.test` (e.g. recent
 * hits), filled by popularity among them before the open ranking.
 */
export function capSongs(manual, rest, cap, reserve) {
  const byPop = (a, b) => (b.popularity ?? 0) - (a.popularity ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const room = Math.max(0, cap - manual.length);
  const sorted = [...rest].sort(byPop);
  const chosen = new Set();
  if (reserve && reserve.count > 0) {
    for (const s of sorted) {
      if (chosen.size >= Math.min(room, reserve.count)) break;
      if (reserve.test(s)) chosen.add(s);
    }
  }
  for (const s of sorted) {
    if (chosen.size >= room) break;
    chosen.add(s);
  }
  return [...manual, ...[...chosen].sort(byPop)];
}
