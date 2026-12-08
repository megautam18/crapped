/**
 * A made-up American group chat for "Try a demo" (and the README screenshots). Every name and
 * line is fictional. It is a real Android-format export string (US dates, M/D/YY), so the demo
 * runs through the exact same parser, stats and AI pipeline as an upload. The year has seasons
 * (a spring-break trip, a summer of concerts, fantasy football in the fall) so the eras and
 * moments have something to find.
 */

const E = {
  joy: '\u{1F602}',
  skull: '\u{1F480}',
  heart: '\u{2764}\u{FE0F}',
  sob: '\u{1F62D}',
  party: '\u{1F389}',
  taco: '\u{1F32E}',
  beach: '\u{1F3D6}\u{FE0F}',
  football: '\u{1F3C8}',
  moon: '\u{1F319}',
  cal: '\u{1F4C5}',
  music: '\u{1F3B6}',
  thumbs: '\u{1F44D}',
  fire: '\u{1F525}',
};

interface Persona {
  name: string;
  weight: number;
  /** Relative activity per hour band: [0-5, 5-9, 9-17, 17-21, 21-24]. */
  hours: [number, number, number, number, number];
  burst: number; // chance to keep talking
  media: number;
  deleted: number;
  lines: string[];
}

const PERSONAS: Persona[] = [
  {
    name: 'Jake Miller',
    weight: 9,
    hours: [1, 1, 5, 5, 4],
    burst: 0.6,
    media: 0.04,
    deleted: 0.01,
    lines: [
      'bro', 'lmao', `lol ${E.joy}`, 'wait what', 'no way', 'who is down', 'im in', 'bruh', `${E.joy}${E.joy}${E.joy}`, 'LETS GO',
      'hello??', 'guys', 'ok hear me out', 'thats wild', 'say less', 'nah', 'deadass', 'tacos tonight?', `${E.taco}${E.taco}`,
      'reply someone', 'left on read again', `${E.fire}${E.fire}`,
    ],
  },
  {
    name: 'Emma Johnson',
    weight: 6,
    hours: [7, 0, 1, 3, 6],
    burst: 0.35,
    media: 0.03,
    deleted: 0.01,
    lines: [
      `cant sleep ${E.moon}`, 'who is awake', 'why is 3am so loud in my head', 'ok one more episode then bed', 'someone talk to me',
      'good morning (i have not slept)', `${E.skull}${E.skull}`, 'the stars are kinda pretty tonight', 'existential crisis hour',
      'is it weird that im hungry rn', 'just finished the whole season again',
    ],
  },
  {
    name: 'Tyler Brooks',
    weight: 5,
    hours: [0, 3, 6, 3, 1],
    burst: 0.3,
    media: 0.02,
    deleted: 0.08,
    lines: [
      'what time works for everyone?', 'reservation is at 7pm', 'I made a poll', `${E.cal} saturday 6:30pm`, 'Venmo me $18 each',
      'updated the spreadsheet', 'can we lock the plan pls', 'meet at the usual spot at 8', 'confirming for friday',
      `parking is on 5th street ${E.thumbs}`,
    ],
  },
  {
    name: 'Olivia Carter',
    weight: 5,
    hours: [1, 1, 3, 5, 3],
    burst: 0.4,
    media: 0.08,
    deleted: 0.01,
    lines: [
      `love you guys ${E.heart}`, 'so proud of you!!', 'this made my day', 'you deserve it', 'miss you all', `happy birthday!! ${E.party}`,
      'group hug', 'thank you so much', 'aww stop', 'best friends ever', `${E.heart}${E.heart}`,
    ],
  },
  {
    name: 'Ryan Thompson',
    weight: 3,
    hours: [0, 2, 4, 3, 1],
    burst: 0.2,
    media: 0.01,
    deleted: 0.01,
    lines: ['ok', 'k', 'sure', 'cool', 'hmm', 'fine', 'yeah', 'noted', 'nice', 'same', 'lol ok'],
  },
  {
    name: 'Madison Lee',
    weight: 4,
    hours: [2, 0, 2, 4, 5],
    burst: 0.45,
    media: 0.03,
    deleted: 0.02,
    lines: [
      'I am literally dying', 'why does this always happen to me', 'I CANNOT', 'this is the worst day of my life',
      'ok I am being dramatic but', 'never speaking to him again', 'plot twist', `${E.sob}${E.sob}${E.sob}`, 'I need a vacation',
      'my life is a movie honestly',
    ],
  },
  {
    // an unsaved contact: shows phone masking and the merge option on the Setup screen
    name: '+1 (415) 555-0134',
    weight: 0.25,
    hours: [0, 1, 2, 2, 1],
    burst: 0,
    media: 0.2,
    deleted: 0,
    lines: ['hi', 'congrats', 'ok', `${E.thumbs}`, 'who is this group'],
  },
];

/** Extra lines by month (0-11): the seasons the eras pick up. */
const SEASONS: { months: number[]; share: number; lines: string[] }[] = [
  {
    months: [1, 2],
    share: 0.35,
    lines: ['cancun countdown', 'cancun flights are so cheap rn', `${E.beach} cancun!!`, 'booked the cancun airbnb', 'sunscreen for cancun', 'cancun packing list', 'only 3 weeks till cancun'],
  },
  {
    months: [5, 6, 7],
    share: 0.3,
    lines: [`concert tickets ${E.music}`, 'that concert was insane', 'who has the concert pics', 'festival lineup just dropped', 'concert outfit check', 'still not over that concert'],
  },
  {
    months: [8, 9, 10],
    share: 0.35,
    lines: [`fantasy draft tonight ${E.football}`, 'my fantasy team is cursed', 'fantasy trade?', 'who benched their QB lol', 'fantasy league standings', 'touchdown!!', 'fantasy playoffs baby'],
  },
];

const BANDS: [number, number][] = [
  [0, 5],
  [5, 9],
  [9, 17],
  [17, 21],
  [21, 24],
];

const pad = (n: number) => String(n).padStart(2, '0');

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(r: () => number, items: T[], weight: (t: T) => number): T {
  const total = items.reduce((s, t) => s + weight(t), 0);
  let x = r() * total;
  for (const t of items) {
    x -= weight(t);
    if (x <= 0) return t;
  }
  return items[items.length - 1]!;
}

function line(ts: number, sender: string, text: string): string {
  const d = new Date(ts);
  const h = d.getUTCHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  // US export style: M/D/YY, h:mm AM/PM with a narrow no-break space (the parser detects month-first)
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${pad(d.getUTCFullYear() % 100)}, ${h12}:${pad(d.getUTCMinutes())}\u{202F}${h < 12 ? 'AM' : 'PM'} - ${sender}: ${text}`;
}

export const DEMO_FILE_NAME = 'WhatsApp Chat with Taco Tuesday Crew.txt';

export const DEMO_DM_FILE_NAME = 'WhatsApp Chat with Emma Johnson.txt';

/** Builds the demo group export for `year`, ending yesterday (or 6 Dec for past years). */
export function buildDemoChat(year = new Date().getFullYear()): string {
  return buildChat(year, PERSONAS, 2026, 'Jake Miller created group "Taco Tuesday Crew"');
}

/** A one-on-one demo between two of the personas (no group system line). */
export function buildDemoDm(year = new Date().getFullYear()): string {
  return buildChat(year, PERSONAS.slice(0, 2), 77, null);
}

function buildChat(year: number, people: Persona[], seed: number, systemLine: string | null): string {
  const r = rng(seed);
  const out: string[] = [];
  const startDay = Date.UTC(year, 0, 1);
  const now = new Date();
  const endDay = year === now.getFullYear() ? Date.UTC(year, now.getMonth(), Math.max(1, now.getDate() - 1)) : Date.UTC(year, 11, 6);
  if (systemLine) out.push(`${line(startDay, 'x', 'x').split(' - ')[0]} - ${systemLine}`);
  let lastEnd = startDay + 60_000;
  for (let day = startDay; day <= endDay; day += 86_400_000) {
    const date = new Date(day);
    const month = date.getUTCMonth();
    const season = SEASONS.find((x) => x.months.includes(month));
    const dow = date.getUTCDay();
    // busier in season, a quiet August lull before football
    const base = (dow === 0 || dow === 6 ? 5 : 3.5) * (season ? 1.4 : month === 7 ? 0.5 : 1);
    const sessions = 1 + Math.floor(r() * base);
    for (let s = 0; s < sessions; s++) {
      const opener = pick(r, people, (p) => p.weight);
      const band = BANDS[pick(r, [0, 1, 2, 3, 4], (i) => opener.hours[i]!)]!;
      let ts = day + (band[0] * 60 + Math.floor(r() * (band[1] - band[0]) * 60)) * 60_000;
      if (ts < lastEnd) ts = lastEnd + Math.floor((0.5 + r() * 7) * 60 * 60_000);
      if (ts >= day + 86_400_000) break;
      const n = 4 + Math.floor(r() * r() * 46);
      let who = opener;
      for (let i = 0; i < n; i++) {
        let text: string;
        const x = r();
        if (x < who.media) text = '<Media omitted>';
        else if (x < who.media + who.deleted) text = 'This message was deleted';
        else if (season && who.weight >= 1 && r() < season.share) text = season.lines[Math.floor(r() * season.lines.length)]!;
        else text = who.lines[Math.floor(r() * who.lines.length)]!;
        if (text !== '<Media omitted>' && text !== 'This message was deleted' && r() < 0.015) text += ' <This message was edited>';
        out.push(line(ts, who.name, text));
        ts += Math.floor((0.3 + r() * r() * 8) * 60_000);
        if (r() > who.burst) {
          const hourIdx = BANDS.findIndex(([a, b]) => new Date(ts).getUTCHours() >= a && new Date(ts).getUTCHours() < b);
          who = pick(r, people, (p) => (p === who ? 0 : p.weight * (0.3 + (p.hours[hourIdx] ?? 1))));
        }
      }
      lastEnd = ts;
    }
  }
  return out.join('\n') + '\n';
}

export function demoFile(): File {
  return new File([buildDemoChat()], DEMO_FILE_NAME, { type: 'text/plain' });
}

export function demoDmFile(): File {
  return new File([buildDemoDm()], DEMO_DM_FILE_NAME, { type: 'text/plain' });
}
