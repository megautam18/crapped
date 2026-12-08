/**
 * One-time AI tagging of the song catalogue (run by hand before a release, like the pull).
 *
 * For every song in src/data/songs/*.json without a cached answer, asks Gemini (in batches) what
 * the song feels like: a short original vibe line (no lyrics), 3-5 tags from our tag set and mood
 * numbers. Answers go to scripts/songs/ai-tags.json (committed, keyed by language|title|artist),
 * which `npm run songs:build` applies. Songs the model does not recognise are stored as
 * { known: false } and keep their current data.
 *
 * Only song metadata (title, artist, language, year) is sent. Never anything about users or chats.
 * The key is read from GEMINI_API_KEY and never written anywhere.
 *
 *   GEMINI_API_KEY=... node scripts/songs/tag.mjs [--model=gemini-flash-latest] [--batch=40]
 *        [--limit=N] [--langs=hi,ta] [--ids=a,b] [--dry-run] [--retag]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGS, SONG_TAGS } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SONGS_DIR = path.join(ROOT, 'src', 'data', 'songs');
export const AI_TAGS_PATH = path.join(HERE, 'ai-tags.json');

const LANG_NAMES = { en: 'English', hi: 'Hindi', pa: 'Punjabi', ta: 'Tamil', te: 'Telugu' };

/** What each tag means for a SONG. The chat side maps texting vibes onto the same words. */
export const TAG_GUIDE = {
  chaotic: 'messy, wild, all-over-the-place energy; a song that feels like a group chat at 100 messages a minute',
  wholesome: 'warm, kind, feel-good, friendship or family love, innocent',
  dry: 'deadpan, flat, unbothered, minimal, monotone delivery, low emotion on purpose',
  dramatic: 'big emotions, heartbreak, longing, theatrical, intense build-ups, filmy drama',
  flirty: 'playful romance, teasing, crush energy, seductive, cheeky',
  unhinged: 'absurd, bizarre, over-the-top, a bit crazy, meme-worthy weirdness',
  nerdy: 'clever, quirky, geeky, wordplay, indie-thoughtful, a song for overthinkers',
  planner: 'motivational, purposeful, mission or road-trip energy, getting things done, marching forward',
  'night-owl': 'late-night, 2 AM, nocturnal, moody after-dark, insomnia vibes',
  party: 'dance-floor banger, club or wedding dance song',
  chill: 'relaxed, mellow, easy listening, lo-key',
  romantic: 'love song, tender, devoted',
  sad: 'sad, melancholic, hurting, crying-in-the-rain',
  hype: 'pumped-up, anthemic, adrenaline, gym or stadium energy',
  nostalgic: 'old-school, retro, a throwback that brings back memories',
  savage: 'attitude, swagger, diss, confident, I-do-not-care, boastful',
  spammy: 'repetitive, catchy loop, earworm, the same hook again and again',
  quiet: 'soft, gentle, sparse, whisper-quiet, introverted',
  funny: 'comic, silly, parody, laugh-out-loud lyrics or video',
  squad: 'friendship, the gang, group singalong, yaari/dosti, all-of-us-together',
};

const SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      n: { type: 'INTEGER' },
      known: { type: 'BOOLEAN' },
      vibe: { type: 'STRING' },
      tags: { type: 'ARRAY', items: { type: 'STRING', enum: SONG_TAGS } },
      valence: { type: 'NUMBER' },
      energy: { type: 'NUMBER' },
      danceability: { type: 'NUMBER' },
    },
    required: ['n', 'known'],
  },
};

function prompt(batch) {
  const guide = Object.entries(TAG_GUIDE)
    .map(([t, d]) => `- ${t}: ${d}`)
    .join('\n');
  const list = batch
    .map((s, i) => `${i + 1}. "${s.title}" by ${s.artist} (${LANG_NAMES[s.language] ?? s.language}${s.year ? `, ${s.year}` : ''})`)
    .join('\n');
  return `You are a music expert with deep knowledge of English, Bollywood/Hindi, Punjabi, Tamil and Telugu music.
For each song below, describe how it FEELS, so it can be matched to people's texting personalities.

Rules:
- Set "known": true only if you actually know this specific song (its sound and mood). If you are not sure, set "known": false and leave the other fields out. Do not guess from the title alone.
- "vibe": one original line (max 110 characters) about the song's feel and who it suits. No lyrics, no quoted lines, no artist trivia.
- "tags": 3 to 5 tags from the list, most fitting first. Use the personality tags (chaotic, dry, nerdy, planner, unhinged, savage, spammy, funny, flirty, wholesome, squad, night-owl) whenever they genuinely fit, not only the genre-like ones.
- "valence" (0 = dark/sad, 1 = happy/euphoric), "energy" (0 = calm, 1 = intense), "danceability" (0 = not danceable, 1 = made for dancing), each 0-1 with 2 decimals.
- "n" is the song's number in the list.

Tags:
${guide}

Songs:
${list}`;
}

function args() {
  const out = {};
  for (const a of process.argv.slice(2)) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) out[m[1]] = m[2] ?? true;
  }
  return out;
}

export function tagKey(s) {
  return `${s.language}|${s.title.trim().toLowerCase()}|${s.artist.trim().toLowerCase()}`;
}

export function loadAiTags() {
  if (!fs.existsSync(AI_TAGS_PATH)) return {};
  return JSON.parse(fs.readFileSync(AI_TAGS_PATH, 'utf8')).songs ?? {};
}

function saveAiTags(model, tags) {
  const sorted = Object.fromEntries(Object.entries(tags).sort(([a], [b]) => a.localeCompare(b)));
  const body = Object.entries(sorted)
    .map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`)
    .join(',\n');
  const tmp = `${AI_TAGS_PATH}.tmp`;
  fs.writeFileSync(tmp, `{"version":1,"model":${JSON.stringify(model)},"songs":{\n${body}\n}}\n`);
  fs.renameSync(tmp, AI_TAGS_PATH);
}

const clamp01 = (x) => Math.max(0, Math.min(1, Math.round(Number(x) * 100) / 100));

/** Validates one answer; returns the stored entry or null when unusable. */
export function cleanAnswer(a) {
  if (!a || typeof a !== 'object') return null;
  if (a.known !== true) return { known: false };
  const tags = [...new Set((a.tags ?? []).filter((t) => SONG_TAGS.includes(t)))].slice(0, 5);
  const nums = ['valence', 'energy', 'danceability'].map((k) => Number(a[k]));
  if (tags.length < 2 || nums.some((x) => !Number.isFinite(x))) return null;
  let vibe = typeof a.vibe === 'string' ? a.vibe.replace(/\s+/g, ' ').trim() : '';
  if (vibe.length > 140 || /["\u{201C}\u{201D}]/u.test(vibe)) vibe = '';
  const out = { known: true, tags, valence: clamp01(nums[0]), energy: clamp01(nums[1]), danceability: clamp01(nums[2]) };
  if (vibe) out.vibe = vibe;
  return out;
}

async function callGemini(model, key, batch) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt(batch) }] }],
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseSchema: SCHEMA },
  };
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
    });
    if (res.status === 429 || res.status >= 500) {
      const wait = Math.min(60, 5 * 2 ** attempt);
      console.warn(`  ${res.status}, retrying in ${wait}s`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    const data = await res.json();
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${JSON.stringify(data.error ?? data).slice(0, 300)}`);
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    try {
      return JSON.parse(text);
    } catch {
      console.warn('  unparseable answer, retrying');
    }
  }
  throw new Error('Gemini: too many retries');
}

async function main() {
  const a = args();
  const model = a.model || 'gemini-flash-latest';
  const batchSize = Number(a.batch) || 40;
  const key = process.env.GEMINI_API_KEY;
  if (!key && !a['dry-run']) throw new Error('set GEMINI_API_KEY');
  const langs = a.langs ? String(a.langs).split(',') : LANGS;
  const ids = a.ids ? new Set(String(a.ids).split(',')) : null;

  const tags = loadAiTags();
  let songs = [];
  for (const l of langs) songs.push(...JSON.parse(fs.readFileSync(path.join(SONGS_DIR, `${l}.json`), 'utf8')).songs);
  if (ids) songs = songs.filter((s) => ids.has(s.id));
  // hand-written songs keep their own vibe lines and tags
  songs = songs.filter((s) => !s.vibe || ids);
  const todo = songs.filter((s) => a.retag || !(tagKey(s) in tags));
  const limited = a.limit ? todo.slice(0, Number(a.limit)) : todo;
  console.log(`songs ${songs.length}, to tag ${todo.length}${a.limit ? ` (limit ${limited.length})` : ''}, model ${model}`);
  if (a['dry-run']) {
    console.log(prompt(limited.slice(0, 3)));
    return;
  }

  let done = 0;
  let unknown = 0;
  for (let i = 0; i < limited.length; i += batchSize) {
    const batch = limited.slice(i, i + batchSize);
    const answers = await callGemini(model, key, batch);
    const byN = new Map((Array.isArray(answers) ? answers : []).map((x) => [Number(x?.n), x]));
    batch.forEach((s, j) => {
      const c = cleanAnswer(byN.get(j + 1));
      if (!c) return; // missing or malformed: retried on the next run
      tags[tagKey(s)] = c;
      done++;
      if (!c.known) unknown++;
    });
    saveAiTags(model, tags);
    console.log(`  ${Math.min(i + batchSize, limited.length)}/${limited.length} (saved ${done}, unknown ${unknown})`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
