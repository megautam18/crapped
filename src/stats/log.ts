/**
 * Compact per-message facts recorded during computeStats' single pass, so eras and
 * moments can be derived afterwards without re-tokenising anything.
 * Indices are positions in the chronologically sorted message array.
 * No message text is kept: only numbers and interned token/emoji ids.
 */
export const KIND_TEXT = 0;
export const KIND_MEDIA = 1;
export const KIND_DELETED = 2;

/** Packing unit for (id, count) occurrences; counts are capped at SPAM_REPEAT_MAX (30) < 32. */
export const OCC_UNIT = 32;
export const packOcc = (id: number, count: number) => id * OCC_UNIT + (count < OCC_UNIT ? count : OCC_UNIT - 1);

export interface MessageLog {
  n: number;
  ts: Float64Array;
  /** floor(ts / DAY_MS): floating calendar day number. */
  day: Int32Array;
  hour: Uint8Array;
  /** Member index (engine order, not rank order). */
  sender: Int32Array;
  kind: Uint8Array;
  /** Per-message counts (after the SPAM_REPEAT_MAX cap). */
  swears: Uint16Array;
  laughs: Uint16Array;
  words: Uint16Array;
  /** Bitmask over VIBE_IDS of keyword/emoji hits (vibes.json). */
  vibes: Uint8Array;
  /**
   * occStart[i]..occStart[i+1]: era-word occurrences of message i, each packed as
   * id * OCC_UNIT + count (count <= SPAM_REPEAT_MAX after the cap). Length n + 1.
   */
  occStart: Int32Array;
  occ: number[];
  /** emoStart[i]..emoStart[i+1]: emoji occurrences of message i, packed like `occ`. Length n + 1. */
  emoStart: Int32Array;
  emo: number[];
  /** Interned token strings by id (all tokens, including stopwords). */
  tokens: string[];
  /** Interned normalised emojis by id. */
  emojis: string[];
}

export function createMessageLog(n: number): MessageLog {
  return {
    n,
    ts: new Float64Array(n),
    day: new Int32Array(n),
    hour: new Uint8Array(n),
    sender: new Int32Array(n),
    kind: new Uint8Array(n),
    swears: new Uint16Array(n),
    laughs: new Uint16Array(n),
    words: new Uint16Array(n),
    vibes: new Uint8Array(n),
    occStart: new Int32Array(n + 1),
    occ: [],
    emoStart: new Int32Array(n + 1),
    emo: [],
    tokens: [],
    emojis: [],
  };
}

/** Global message indices per member index (chronological), via one counting pass. */
export function indicesBySender(log: MessageLog, members: number): Int32Array[] {
  const counts = new Int32Array(members);
  for (let i = 0; i < log.n; i++) counts[log.sender[i]!]!++;
  const out = Array.from({ length: members }, (_, m) => new Int32Array(counts[m]!));
  const fill = new Int32Array(members);
  for (let i = 0; i < log.n; i++) {
    const s = log.sender[i]!;
    out[s]![fill[s]!++] = i;
  }
  return out;
}

export const clampU16 = (x: number) => (x > 65535 ? 65535 : x);
