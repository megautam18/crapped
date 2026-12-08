import { VIBE_IDS } from '../types';
import type { VibesFile } from '../types';
import vibesJson from '../data/vibes.json';
import { extractEmojis, forEachToken } from './text';

/**
 * Rule-only vibe matcher built from src/data/vibes.json keywords and emojis, used for era
 * features and era traits. Bit i of a mask = VIBE_IDS[i]. (The AI module has its own,
 * richer matcher; stats deliberately does not import src/ai.)
 */
export interface VibeLexicon {
  /** Single-token keyword -> vibe bitmask. */
  tokenMask: Map<string, number>;
  /** Multi-token keyword phrase (tokens joined by one space) -> vibe bitmask. */
  phraseMask: Map<string, number>;
  /** First tokens of multi-token phrases (cheap pre-check before building n-grams). */
  phraseFirst: Set<string>;
  maxPhraseTokens: number;
  /** Normalised emoji identity -> vibe bitmask. */
  emojiMask: Map<string, number>;
}

export function compileVibeLexicon(file: VibesFile | null | undefined): VibeLexicon {
  const lex: VibeLexicon = {
    tokenMask: new Map(),
    phraseMask: new Map(),
    phraseFirst: new Set(),
    maxPhraseTokens: 1,
    emojiMask: new Map(),
  };
  const or = (map: Map<string, number>, key: string, bit: number) => map.set(key, (map.get(key) ?? 0) | bit);
  for (const vibe of file?.vibes ?? []) {
    const index = VIBE_IDS.indexOf(vibe.id);
    if (index < 0) continue;
    const bit = 1 << index;
    for (const kw of vibe.keywords ?? []) {
      if (typeof kw !== 'string') continue;
      const toks: string[] = [];
      forEachToken(kw, (t) => toks.push(t));
      if (toks.length === 0) continue;
      if (toks.length === 1) {
        or(lex.tokenMask, toks[0]!, bit);
      } else {
        or(lex.phraseMask, toks.join(' '), bit);
        lex.phraseFirst.add(toks[0]!);
        lex.maxPhraseTokens = Math.max(lex.maxPhraseTokens, toks.length);
      }
    }
    for (const e of vibe.emojis ?? []) {
      if (typeof e !== 'string') continue;
      for (const id of extractEmojis(e)) or(lex.emojiMask, id, bit);
    }
  }
  return lex;
}

let bundled: VibeLexicon | null = null;
/** Lexicon from the bundled src/data/vibes.json (compiled once). */
export function bundledVibeLexicon(): VibeLexicon {
  if (!bundled) bundled = compileVibeLexicon(vibesJson as VibesFile);
  return bundled;
}
