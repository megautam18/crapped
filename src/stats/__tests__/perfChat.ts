import type { Message } from '../../types';
import { chatFromMessages } from './helpers';

/** Deterministic PRNG (mulberry32). */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SENDERS = [
  'Asha Sharma', 'Bilal', 'Chen', 'Dev Patel', 'Esha', 'Farhan', 'Gauri', 'Harsh',
  'Isha K', 'Jai', '+91 98765 43210', '+44 7700 900123',
];
const COMMON = [
  'yaar', 'bhai', 'kya', 'scene', 'hai', 'kal', 'aaj', 'chal', 'party', 'the', 'and', 'you', 'what', 'lol',
  'haha', 'hahaha', 'lmao', 'ok', 'okay', 'done', 'sahi', 'mast', 'bc', 'fucking', 'shit', 'pizza', 'match',
  '\u{915}\u{94D}\u{92F}\u{93E}', '\u{939}\u{948}', '\u{92D}\u{93E}\u{908}', '\u{928}\u{92E}\u{938}\u{94D}\u{924}\u{947}', '\u{926}\u{94B}\u{938}\u{94D}\u{924}\u{94B}\u{902}', "don't", "can't", 'abhi', 'nahi', 'haan', 'acha',
];
const EMOJIS = ['\u{1F602}', '\u{1F923}', '\u{1F480}', '\u{1F44D}\u{1F3FD}', '\u{2764}\u{FE0F}', '\u{1F525}', '\u{1F64F}', '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}', '\u{1F1EE}\u{1F1F3}', '\u{1F62D}', '\u{1F972}', '\u{2728}'];

/** Deterministic synthetic chat (no real structure over the year) used by the perf test. */
export function makeChat(n: number) {
  const r = prng(2026);
  // synthetic vocabulary of ~6000 words for realistic map sizes
  const syll = ['ka', 'ra', 'mi', 'to', 'zu', 'pe', 'lo', 'ni', 'sha', 'dh', 'an', 'ex', 'qu', 'or', 'il'];
  const vocab: string[] = [];
  for (let i = 0; i < 6000; i++) {
    const len = 2 + Math.floor(r() * 3);
    let w = '';
    for (let j = 0; j < len; j++) w += syll[Math.floor(r() * syll.length)];
    vocab.push(w);
  }
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(r() * arr.length)]!;
  const weights = SENDERS.map((_, i) => 1 / (i + 1));
  const wsum = weights.reduce((a, b) => a + b, 0);
  const pickSender = () => {
    let x = r() * wsum;
    for (let i = 0; i < SENDERS.length; i++) {
      x -= weights[i]!;
      if (x <= 0) return SENDERS[i]!;
    }
    return SENDERS[0]!;
  };

  const messages: Message[] = [];
  let ts = Date.UTC(2026, 0, 1, 0, 0);
  const yearMs = Date.UTC(2026, 11, 31) - ts;
  const meanGap = yearMs / n;
  let sender = pickSender();
  for (let i = 0; i < n; i++) {
    // bursty gaps: mostly short, sometimes hours
    const g = r();
    ts += g < 0.85 ? Math.floor(r() * meanGap * 0.4) : Math.floor(r() * meanGap * 5);
    if (r() > 0.35) sender = pickSender();
    const kindRoll = r();
    if (kindRoll < 0.05) {
      messages.push({ ts, sender, text: '', kind: 'media', media: r() < 0.5 ? 'sticker' : 'unknown' });
      continue;
    }
    if (kindRoll < 0.06) {
      messages.push({ ts, sender, text: '', kind: 'deleted' });
      continue;
    }
    const words = 1 + Math.floor(r() * 14);
    const parts: string[] = [];
    for (let w = 0; w < words; w++) parts.push(r() < 0.6 ? pick(COMMON) : pick(vocab));
    if (r() < 0.3) parts.push(pick(EMOJIS) + (r() < 0.5 ? pick(EMOJIS) : ''));
    let links = 0;
    if (r() < 0.03) {
      parts.push('https://example.com/watch?v=abc123');
      links = 1;
    }
    if (r() < 0.04) parts.unshift(`@${pick(SENDERS).split(' ')[0]}`);
    if (r() < 0.01) parts.push('@919876543210');
    const text = r() < 0.1 ? parts.join(' ').toUpperCase() + '!!' : parts.join(' ');
    const m: Message = { ts, sender, text, kind: 'text' };
    if (links) m.links = links;
    if (r() < 0.02) m.edited = true;
    messages.push(m);
  }
  return chatFromMessages(messages, { title: 'Perf Group' });
}

