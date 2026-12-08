/**
 * Small, pure text helpers shared by sampling, the rules fallback and the model engine.
 * Nothing here logs or stores text.
 */
import { SAMPLE_MAX_CHARS, SAMPLE_MIN_CHARS } from './config';

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const EMOJI_RE = /\p{Extended_Pictographic}/gu;
/** Variation selectors and skin-tone modifiers: ignored when comparing emojis. */
const EMOJI_NOISE_RE = /[\u{FE0E}\u{FE0F}\u{1F3FB}-\u{1F3FF}]/gu;
const TOKEN_RE = /[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}]+)?/gu;
const DEVANAGARI_RE = /[\u{900}-\u{97F}]/u;

export function stripUrls(text: string): string {
  return text.replace(URL_RE, ' ');
}

/** Cut to at most `max` UTF-16 units without splitting a surrogate pair. */
export function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end).trimEnd();
}

/**
 * Turns a raw text message into an embedding/rules sample, or null when it should be skipped:
 * URLs removed, whitespace collapsed, at least SAMPLE_MIN_CHARS left, truncated to SAMPLE_MAX_CHARS.
 */
export function cleanSample(text: string, hasLinks = false): string | null {
  let t = hasLinks || text.includes('://') || text.includes('www.') ? stripUrls(text) : text;
  t = t.replace(/\s+/g, ' ').trim();
  if (t.length < SAMPLE_MIN_CHARS) return null;
  return truncateText(t, SAMPLE_MAX_CHARS);
}

export function normEmoji(e: string): string {
  return e.replace(EMOJI_NOISE_RE, '');
}

/** Emoji pictographs in order of appearance, normalised (no skin tones / variation selectors). */
export function extractEmojis(text: string): string[] {
  return text.match(EMOJI_RE) ?? [];
}

export function countEmojis(text: string): number {
  let n = 0;
  EMOJI_RE.lastIndex = 0;
  while (EMOJI_RE.exec(text)) n++;
  return n;
}

export function tokenize(text: string): string[] {
  return text.toLowerCase().match(TOKEN_RE) ?? [];
}

/** Collapse runs of 3+ identical characters to 2 ("pagalll" -> "pagall", "hmmmm" -> "hmm"). */
function squeeze2(s: string): string {
  return s.replace(/(.)\1{2,}/gu, '$1$1');
}
/** Collapse every run to 1 ("acchha" -> "acha", "pagalll" -> "pagal"). Lossy; used as a second chance. */
function squeeze1(s: string): string {
  return s.replace(/(.)\1+/gu, '$1');
}

/** Pre-normalised forms of a text for whole-word / phrase keyword matching. */
export interface MatchText {
  /** Lowercased raw text (for symbol keywords such as "!!!"). */
  raw: string;
  /** " tok tok tok " with long runs squeezed to 2. */
  a: string;
  /** Same with every run squeezed to 1. */
  b: string;
  /** Emoji-normalised raw text. */
  emoji: string;
}

export function toMatchText(text: string): MatchText {
  const raw = text.toLowerCase();
  const joined = tokenize(raw).join(' ');
  return { raw, a: ` ${squeeze2(joined)} `, b: ` ${squeeze1(joined)} `, emoji: normEmoji(text) };
}

/** A keyword prepared once for matchKeyword. */
export interface PreparedKeyword {
  a: string;
  b: string;
  /** Set when the keyword has no letters/digits (e.g. "!!!"): matched as a raw substring. */
  symbol: string | null;
}

export function prepareKeyword(keyword: string): PreparedKeyword | null {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return null;
  const joined = tokenize(kw).join(' ');
  if (!joined) return { a: '', b: '', symbol: kw };
  return { a: ` ${squeeze2(joined)} `, b: ` ${squeeze1(joined)} `, symbol: null };
}

export function matchKeyword(t: MatchText, kw: PreparedKeyword): boolean {
  if (kw.symbol !== null) return t.raw.includes(kw.symbol);
  return t.a.includes(kw.a) || (kw.b.length > 3 && t.b.includes(kw.b));
}

/** Common romanised-Hindi function words: used to estimate how Hinglish a member texts. */
const HINGLISH_MARKERS = new Set([
  'hai', 'hain', 'kya', 'nahi', 'nhi', 'nahin', 'bhai', 'yaar', 'yr', 'kal', 'aaj', 'kar', 'karo', 'karna',
  'kr', 'mein', 'mai', 'tum', 'tu', 'tujhe', 'mujhe', 'hum', 'acha', 'accha', 'achha', 'theek', 'thik',
  'bas', 'chal', 'chalo', 'abhi', 'kuch', 'kaise', 'kyun', 'kyu', 'matlab', 'sab', 'bhi', 'toh', 'wala',
  'wali', 'haan', 'ji', 'gaya', 'gaye', 'raha', 'rahe', 'rahi', 'diya', 'liya', 'apna', 'yeh', 'woh', 'vo',
  'ho', 'hoga', 'tha', 'thi', 'baat', 'baje', 'kab', 'kaha', 'kahan', 'kaun', 'kitna', 'bohot', 'bahut',
  'pagal', 'bakwaas', 'scene', 'milte', 'ghar', 'khana', 'paisa', 'dekh', 'dekho', 'sun', 'suno', 'bolo',
]);

/**
 * Distinctive romanised Punjabi / Tamil / Telugu words (Tanglish, Tenglish). Kept to words that are
 * rare in English and Hinglish, so a sample needs 2+ of them to count.
 */
const ROMANISED_MARKERS: Record<'pa' | 'ta' | 'te', ReadonlySet<string>> = {
  pa: new Set([
    'kithe', 'kitthe', 'ithe', 'othe', 'mainu', 'mennu', 'tainu', 'tenu', 'sanu', 'sannu', 'tuhanu', 'tuhada', 'tuhadi',
    'tusi', 'assi', 'sadda', 'sadde', 'saddi', 'karda', 'kardi', 'karde', 'janda', 'jandi', 'jande', 'hunda', 'hundi',
    'lagda', 'lagdi', 'paaji', 'paji', 'veere', 'veerji', 'kudi', 'kuri', 'munda', 'mundeya', 'balle', 'chak', 'haiga',
    'hega', 'kiddan', 'kidda', 'vadhiya', 'changa', 'puttar', 'dasso', 'dass', 'ohnu', 'onu', 'kive',
  ]),
  ta: new Set([
    'machan', 'machi', 'macha', 'mchn', 'enna', 'enga', 'epdi', 'eppadi', 'illa', 'illai', 'seri', 'romba', 'nalla',
    'sollu', 'sollunga', 'solren', 'solla', 'panna', 'pannu', 'pannalam', 'poda', 'podi', 'vaa', 'vanga',
    'iruku', 'irukku', 'irukken', 'theriyum', 'theriyala', 'venum', 'vendam', 'paaru', 'naan', 'unaku', 'enaku',
    'avan', 'aval', 'saapadu', 'sapadu', 'pesu', 'vandhu', 'varen', 'poren', 'mokka', 'gethu', 'semma', 'sema',
    'aiyo', 'aiyyo', 'thala', 'dei', 'dey', 'kandippa', 'apram', 'appram', 'ippo', 'eppo',
  ]),
  te: new Set([
    'enti', 'entra', 'ento', 'emi', 'emiti', 'ledu', 'leda', 'ledhu', 'cheppu', 'chepu', 'chesav', 'chesanu', 'chestha',
    'nenu', 'nuvvu', 'nuvu', 'meeru', 'kada', 'kadha', 'baga', 'bagundi', 'avunu', 'bava', 'unnav', 'unnava',
    'emaindi', 'ekkada', 'akkada', 'ikkada', 'vachav', 'vastunna', 'velthunna', 'vellu', 'pora',
    'ippudu', 'eppudu', 'manam', 'meeku', 'naaku', 'neeku', 'tinnava', 'ayindi', 'undi', 'gurinchi', 'raa', 'ra',
  ]),
};

/**
 * Romanised Punjabi / Tamil / Telugu: the language with the most marker words (2+ needed, and at
 * least as many as the Hindi markers, since Punjabi shares a lot of them), else null.
 */
export function romanisedIndicLanguage(s: string): 'pa' | 'ta' | 'te' | null {
  const toks = tokenize(s);
  let best: 'pa' | 'ta' | 'te' | null = null;
  let bestN = 1;
  let hindi = 0;
  const counts = { pa: 0, ta: 0, te: 0 };
  for (const tok of toks) {
    if (HINGLISH_MARKERS.has(tok)) hindi++;
    for (const l of ['pa', 'ta', 'te'] as const) if (ROMANISED_MARKERS[l].has(tok)) counts[l]++;
  }
  for (const l of ['pa', 'ta', 'te'] as const) {
    if (counts[l] > bestN) {
      best = l;
      bestN = counts[l];
    }
  }
  if (best && bestN + (best === 'pa' ? 1 : 0) >= hindi) return best;
  return null;
}

function isHinglish(s: string): boolean {
  let markers = 0;
  for (const tok of tokenize(s)) {
    if (HINGLISH_MARKERS.has(tok) && ++markers >= 2) return true;
  }
  return false;
}

/** Share (0-1) of samples that look Hindi or Hinglish (Devanagari or 2+ common romanised Hindi words). */
export function hindiShare(samples: readonly string[]): number {
  if (samples.length === 0) return 0;
  let hits = 0;
  for (const s of samples) if (DEVANAGARI_RE.test(s) || isHinglish(s)) hits++;
  return hits / samples.length;
}

/** Indic scripts -> ISO 639-1 song language (Devanagari counts as Hindi; Marathi cannot be told apart). */
const SCRIPT_LANGS: readonly { re: RegExp; lang: string }[] = [
  { re: DEVANAGARI_RE, lang: 'hi' },
  { re: /[\u{980}-\u{9FF}]/u, lang: 'bn' },
  { re: /[\u{A00}-\u{A7F}]/u, lang: 'pa' },
  { re: /[\u{A80}-\u{AFF}]/u, lang: 'gu' },
  { re: /[\u{B80}-\u{BFF}]/u, lang: 'ta' },
  { re: /[\u{C00}-\u{C7F}]/u, lang: 'te' },
  { re: /[\u{C80}-\u{CFF}]/u, lang: 'kn' },
  { re: /[\u{D00}-\u{D7F}]/u, lang: 'ml' },
];
const LATIN_RE = /[a-z]/i;

/**
 * Romanised Hindi beyond the vibe markers: short forms and everyday words people actually type
 * ("kya hua", "kidhar hai", "bhot sahi", "abe chup"). Song language only; one is enough.
 */
const HINDI_WORDS = new Set([
  ...HINGLISH_MARKERS,
  'hua', 'hui', 'hue', 'kidhar', 'kidhr', 'idhar', 'udhar', 'bhot', 'bht', 'nai', 'abe', 'gya', 'gyi', 'gye', 'hogya',
  'hogaya', 'kro', 'krna', 'krde', 'kardo', 'karde', 'rha', 'rhi', 'rhe', 'kiya', 'kia', 'mat', 'mt', 'pata', 'pta',
  'bata', 'bta', 'batao', 'bol', 'bolna', 'koi', 'sahi', 'sach', 'arre', 'arey', 'oye', 'chup', 'jaldi', 'phir', 'fir',
  'wapas', 'lekin', 'aur', 'aaja', 'aaya', 'aayi', 'jaa', 'jao', 'hu', 'hoon', 'hun', 'mera', 'meri', 'mere', 'tera',
  'teri', 'tere', 'uska', 'uski', 'unka', 'kyunki', 'kyuki', 'kaisa', 'kaisi', 'yahan', 'wahan', 'waha', 'yaha',
  'apun', 'bkl', 'bsdk', 'bc', 'mc', 'saala', 'sala', 'kamina', 'chutiya', 'bhenchod', 'lodu', 'kyaa', 'haa', 'haanji',
  'thoda', 'zyada', 'jyada', 'bilkul', 'dekha', 'dekhna', 'suna', 'samjha', 'samajh', 'lagta', 'mast', 'bindaas',
  'bakchodi', 'timepass', 'bhaiya', 'didi', 'kaam', 'kyon', 'jab', 'tab', 'agar', 'magar', 'sirf', 'bahar', 'andar',
]);

/** Common English words that are not also Hinglish (so no "to", "me", "do", "so", "hi", "in", "us"). */
const ENGLISH_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'you', 'your', "you're", 'i', 'im', "i'm", 'it', 'its', "it's", 'this', 'that',
  'what', 'when', 'where', 'why', 'how', 'and', 'but', 'or', 'of', 'for', 'with', 'at', 'from', 'about', 'will',
  'would', 'can', 'could', 'should', 'have', 'has', 'had', 'been', 'just', 'not', 'dont', "don't", 'cant', "can't",
  'didnt', "didn't", 'doesnt', "doesn't", 'going', 'gonna', 'wanna', 'know', 'think', 'want', 'need', 'really', 'very',
  'there', 'they', 'them', 'their', 'we', 'our', 'he', 'she', 'his', 'her', 'him', 'my', 'all', 'some', 'if', 'then',
  'than', 'because', 'coming', 'come', 'tomorrow', 'today', 'tonight', 'yes', 'yeah', 'thanks', 'thank', 'please',
  'sorry', 'good', 'great', 'nice', 'love', 'see', 'get', 'got', 'make', 'let', "let's", 'lets', 'time', 'now',
  'still', 'also', 'already', 'again', 'an', 'be', 'on', 'by', 'up', 'out', 'who', 'which', 'one', 'like', 'any',
]);

/**
 * Language of one Latin-script message: romanised Punjabi/Tamil/Telugu, Hindi ('hi') or English,
 * or null when it has no telling words ("ok", "lol", "haha", names). Hindi wins ties, and a single
 * Hindi word is enough when there is no English.
 */
export function latinLanguage(s: string): string | null {
  const regional = romanisedIndicLanguage(s);
  if (regional) return regional;
  let hi = 0;
  let en = 0;
  const regionalHits = { pa: 0, ta: 0, te: 0 };
  for (const tok of tokenize(s)) {
    if (HINDI_WORDS.has(tok)) hi++;
    else if (ENGLISH_WORDS.has(tok)) en++;
    for (const l of ['pa', 'ta', 'te'] as const) if (ROMANISED_MARKERS[l].has(tok)) regionalHits[l]++;
  }
  if (hi === 0 && en === 0) {
    // one distinctive regional word and nothing else ("machan", "emaindi")
    const one = (['pa', 'ta', 'te'] as const).find((l) => regionalHits[l] > 0);
    return one ?? null;
  }
  return hi >= en ? 'hi' : 'en';
}

/** Language code -> share (0-1) of samples written in it. */
export type LanguageShares = Record<string, number>;

/**
 * Rough language mix of a member's texting: Indic script per sample; romanised Punjabi, Tamil and
 * Telugu by marker words; romanised Hinglish counts as 'hi'; other Latin text as 'en'. Samples with
 * neither (emoji only) are ignored.
 */
export function languageShares(samples: readonly string[]): LanguageShares {
  const counts: Record<string, number> = {};
  let n = 0;
  for (const s of samples) {
    let lang: string | null = null;
    for (const { re, lang: l } of SCRIPT_LANGS) {
      if (re.test(s)) {
        lang = l;
        break;
      }
    }
    if (!lang && LATIN_RE.test(s)) lang = latinLanguage(s);
    if (!lang) continue;
    counts[lang] = (counts[lang] ?? 0) + 1;
    n++;
  }
  const out: LanguageShares = {};
  for (const [k, v] of Object.entries(counts)) out[k] = v / n;
  return out;
}

/** Weighted average of several members' language shares. */
export function mergeLanguageShares(shares: readonly LanguageShares[], weights: readonly number[]): LanguageShares {
  const out: LanguageShares = {};
  let total = 0;
  shares.forEach((s, i) => {
    const w = Math.max(0, weights[i] ?? 0);
    if (w <= 0 || Object.keys(s).length === 0) return;
    total += w;
    for (const [k, v] of Object.entries(s)) out[k] = (out[k] ?? 0) + v * w;
  });
  if (total > 0) for (const k of Object.keys(out)) out[k] = (out[k] as number) / total;
  return out;
}

/** FNV-1a 32-bit hash: deterministic tie-breaks and template picks. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
