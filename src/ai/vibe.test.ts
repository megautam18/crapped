import { describe, expect, it } from 'vitest';
import { VIBE_IDS } from '../types';
import { CHAOTIC_TEXTS, CHAOTIC_TEXTS_2, DRY_TEXTS, PLANNER_TEXTS, WHOLESOME_TEXTS } from './__fixtures__/hinglish';
import { sanitizeContent } from './content';
import { AI_VIBES } from './data';
import { compileVibeRules, sampleVibeEvidence, sampleVibeEvidenceNaive } from './vibe';

// Made-up samples that exercise phrases, squeezed spellings, symbols, emojis and the dry gate.
const EXTRA = [
  'theek hai', 'ok', 'hmm ok fine', 'hmmmm', 'acchhaaa', 'pagalllll ho kya', 'love you \u{2764}\u{FE0F}',
  'miss you so much yaar', 'kal 5 baje milte hain sab reach karo', 'WHAT IS THIS!!!!', 'what?!', 'ok so the plan is',
  'good night sweet dreams', 'happy birthday bhai \u{1F382}', 'ye kya bakwaas hai \u{1F602}\u{1F602}', '...', 'hahahaha',
  'deadline is 12th dec, 80% done', 'I can\'t even', 'abe chup', 'take care', 'see you tomorrow at 7pm',
  'proud of you', 'nooooo whyyyy', 'bro wtf', 'k', 'sure sure sure', '', '   ', '\u{1F602}',
];

describe('indexed keyword matching (H1)', () => {
  it.each([
    ['app vibes', sanitizeContent({ vibes: AI_VIBES, songs: [] })],
  ])('matches the naive scan exactly on %s', (_name, content) => {
    const rules = compileVibeRules(content);
    const samples = [...CHAOTIC_TEXTS, ...CHAOTIC_TEXTS_2, ...DRY_TEXTS, ...PLANNER_TEXTS, ...WHOLESOME_TEXTS, ...EXTRA];
    // every keyword as its own sample, and inside a longer sentence (catches phrase/first-token bugs)
    for (const id of VIBE_IDS) {
      for (const { kw } of rules[id].keywords) {
        const word = (kw.symbol ?? kw.a).trim();
        samples.push(word, `so ${word} again`, `${word}${word}`);
      }
    }
    for (const s of samples) {
      const fast = sampleVibeEvidence(s, rules);
      const slow = sampleVibeEvidenceNaive(s, rules);
      for (const id of VIBE_IDS) expect(fast[id], `${id} in sample #${samples.indexOf(s)}`).toBeCloseTo(slow[id], 9);
    }
  });
});
