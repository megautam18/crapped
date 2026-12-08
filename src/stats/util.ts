import type { Count } from '../types';

/**
 * Deterministic, locale-independent name ordering (case-insensitive first, then
 * exact code units). Used for every "ties -> alphabetical" rule so results never
 * depend on the device's ICU data.
 */
export function compareNames(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la < lb) return -1;
  if (la > lb) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function safeDiv(a: number, b: number): number {
  return b > 0 ? a / b : 0;
}

/** Increment a counter map. */
export function inc<K>(map: Map<K, number>, key: K, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

/**
 * Top-k entries of a counter map in one linear pass.
 * Order: count desc, then key ascending (code units) so ties are deterministic.
 * `accept` filters keys (e.g. stopwords) without building an intermediate array.
 */
export function topK(map: ReadonlyMap<string, number>, k: number, accept?: (key: string) => boolean): Count[] {
  return topKBy(map, k, (s) => s, accept);
}

/** topK for maps keyed by something else (e.g. interned token ids); `keyOf` gives the display value. */
export function topKBy<K>(
  map: ReadonlyMap<K, number>,
  k: number,
  keyOf: (key: K) => string,
  accept?: (key: K) => boolean,
): Count[] {
  const top: Count[] = [];
  if (k <= 0) return top;
  for (const [key, count] of map) {
    if (count <= 0) continue;
    if (top.length === k && count < top[k - 1]!.count) continue;
    if (accept && !accept(key)) continue;
    const value = keyOf(key);
    if (top.length === k) {
      const last = top[k - 1]!;
      if (count === last.count && value > last.value) continue;
    }
    // insertion into the small sorted array
    let i = top.length;
    while (i > 0) {
      const prev = top[i - 1]!;
      if (prev.count > count || (prev.count === count && prev.value < value)) break;
      i--;
    }
    top.splice(i, 0, { value, count });
    if (top.length > k) top.pop();
  }
  return top;
}

/** Median of numeric samples (average of the two middle values for even counts). null when empty. */
export function median(samples: readonly number[]): number | null {
  const n = samples.length;
  if (n === 0) return null;
  const sorted = Float64Array.from(samples).sort();
  const mid = n >> 1;
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** FNV-1a 32-bit hash; used for deterministic template choice. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 'YYYY-MM-DD' for a floating day number (days since 1970-01-01). */
export function dayKey(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}
