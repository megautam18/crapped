/* Synthetic, made-up group exports with many members (perf tests only). */
const WORDS = [
  'haha', 'ok', 'chalo', 'kal', 'milte', 'hain', 'bro', 'pizza', 'plan', 'kya', 'scene', 'done', 'yaar',
  'lol', 'sure', 'traffic', 'movie', 'tonight', 'arre', 'pakka', 'love', 'miss', 'party', 'sorry', 'bhai',
  'deadline', 'meeting', 'sleep', 'night', 'cute', 'omg', 'wtf', 'hmm', 'acha', 'theek', 'pagal', 'bakwaas',
  'goa', 'trip', 'birthday', 'cake', 'exam', 'coffee', 'gym', 'match', 'cricket', '\u{1F602}', '\u{1F525}',
  '\u{2764}\u{FE0F}', '\u{1F62D}',
];

const pad = (n: number) => String(n).padStart(2, '0');

/** Android-style export (DD/MM/YY, 24h) for `members` people, `count` messages in 2026. */
export function manyMemberExport(members: number, count: number): string {
  let seed = 7;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const names = Array.from({ length: members }, (_, i) => `Person ${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}`);
  const start = Date.UTC(2026, 0, 1, 8, 0);
  const span = Date.UTC(2026, 11, 20) - start;
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const ts = start + Math.floor((i / count) * span);
    const d = new Date(ts - (ts % 60_000));
    const header = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCFullYear() % 100)}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} - `;
    // skewed activity so ranks differ
    const who = names[Math.min(members - 1, Math.floor(members * rand() * rand()))]!;
    const n = 1 + Math.floor(rand() * 12);
    const words: string[] = [];
    for (let w = 0; w < n; w++) words.push(WORDS[Math.floor(rand() * WORDS.length)]!);
    out.push(`${header}${who}: ${words.join(' ')}`);
  }
  return out.join('\n') + '\n';
}
