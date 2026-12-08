/**
 * Song previews (experiment, branch `musictest`): when a song card shows, play the matched
 * song's 30-second Apple preview for a few seconds inside the card.
 *
 * - Lookup: the public iTunes Search API (no key, no account, CORS-enabled). Only the matched
 *   song's title and artist are sent; never chat text. Results are cached in memory.
 * - Playback: one shared <audio> element. Mobile browsers only allow sound after a tap, and iOS
 *   Safari wants that element itself to be started inside the tap, so `unlock()` is called from
 *   the click that opens the story; later `play()` calls on the same element are then allowed.
 * - The procedural soundtrack is ducked by the caller while a preview plays.
 */

export interface Preview {
  /** Direct 30 s AAC clip (audio-ssl.itunes.apple.com). */
  url: string;
  /** The song's Apple Music page, for the credit link. */
  pageUrl: string;
}

interface ItunesResult {
  wrapperType?: string;
  kind?: string;
  trackName?: string;
  artistName?: string;
  previewUrl?: string;
  trackViewUrl?: string;
}

const SEARCH = 'https://itunes.apple.com/search';
const LOOKUP_TIMEOUT_MS = 5000;

/** Lower-case, drop accents, brackets ("(From X)", "[Remix]"), "feat." parts and punctuation. */
export function normalize(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[\u{0300}-\u{036f}]/gu, '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\s(feat\.?|ft\.?|featuring)\s.*$/, ' ')
    .replace(/\s-\s.*$/, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Individual artist names ("Pritam, Arijit Singh & X" -> 3 names). */
export function artistNames(s: string): string[] {
  return s
    .split(/,|&|\band\b|\bx\b|\bfeat\.?|\bft\.?|\bwith\b|\//i)
    .map(normalize)
    .filter(Boolean);
}

const UNWANTED = /\b(karaoke|instrumental|cover|remix|reprise|lofi|lo fi|slowed|reverb|sped up|8d|unplugged|acoustic|live|mashup|version)\b/;

/** The version part of a title: bracketed bits and anything after " - " ("(Remix)", "- Live"). */
export function versionPart(s: string): string {
  const parts = [...s.matchAll(/\((.*?)\)|\[(.*?)\]/g)].map((m) => m[1] ?? m[2] ?? '');
  const dash = s.split(/\s-\s/).slice(1).join(' ');
  return [...parts, dash].join(' ').toLowerCase();
}

/**
 * Picks the result that is really this song: matching base title, at least one shared artist,
 * and not a remix/karaoke/cover/live version (unless our own title is one). Exact titles beat
 * near ones ("Tum Hi Ho" vs "Tum Hi Ho Rahat"); then the plainest raw title wins.
 */
export function pickPreview(results: readonly ItunesResult[], title: string, artist: string): Preview | null {
  const wantTitle = normalize(title);
  const wantArtists = artistNames(artist);
  const wantVersion = UNWANTED.test(versionPart(title));
  if (!wantTitle || wantArtists.length === 0) return null;
  let best: { score: number; p: Preview } | null = null;
  for (const r of results) {
    if (!r.previewUrl || !r.trackName || !r.artistName) continue;
    if (r.kind && r.kind !== 'song') continue;
    if (!/^https:\/\/audio-ssl\.itunes\.apple\.com\//.test(r.previewUrl)) continue;
    const gotTitle = normalize(r.trackName);
    const exact = gotTitle === wantTitle;
    const near = !exact && wantTitle.length >= 4 && (gotTitle.startsWith(`${wantTitle} `) || wantTitle.startsWith(`${gotTitle} `));
    if (!exact && !near) continue;
    const gotArtists = artistNames(r.artistName);
    const shared = wantArtists.some((a) => gotArtists.some((g) => g === a || (a.length >= 4 && g.length >= 4 && (g.includes(a) || a.includes(g)))));
    if (!shared) continue;
    if (!wantVersion && UNWANTED.test(versionPart(r.trackName))) continue;
    // exact first; then fewer extras ("Kesariya" over "Kesariya (From "Brahmastra")")
    const score = (exact ? 1000 : 0) - r.trackName.length;
    const pageUrl = r.trackViewUrl && /^https:\/\/music\.apple\.com\//.test(r.trackViewUrl) ? r.trackViewUrl : '';
    if (!best || score > best.score) best = { score, p: { url: r.previewUrl, pageUrl } };
  }
  return best?.p ?? null;
}

const cache = new Map<string, Promise<Preview | null>>();
const settled = new Map<string, Preview | null>();

const keyOf = (title: string, artist: string) => `${title}\u{1F}${artist}`;

/** The cached result if the lookup has finished (undefined while pending or never asked). */
export function peekPreview(title: string, artist: string): Preview | null | undefined {
  return settled.get(keyOf(title, artist));
}

/** Looks up a preview; cached, never rejects (null = none found or offline). */
export function findPreview(title: string, artist: string): Promise<Preview | null> {
  const key = keyOf(title, artist);
  let p = cache.get(key);
  if (!p) {
    p = lookup(title, artist).then((r) => {
      settled.set(key, r);
      return r;
    });
    cache.set(key, p);
  }
  return p;
}

async function lookup(title: string, artist: string): Promise<Preview | null> {
  const firstArtist = artistNames(artist)[0] ?? '';
  const term = `${normalize(title)} ${firstArtist}`.trim();
  // the Indian storefront carries Hindi, Punjabi, Tamil and Telugu releases and the global hits
  for (const country of ['in', 'us']) {
    const url = `${SEARCH}?${new URLSearchParams({ term, entity: 'song', limit: '15', country })}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), LOOKUP_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) continue;
      const data = (await res.json()) as { results?: ItunesResult[] };
      const hit = pickPreview(data.results ?? [], title, artist);
      if (hit) return hit;
    } catch {
      /* offline, blocked or timed out: try the next store */
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Player                                                              */
/* ------------------------------------------------------------------ */

/** A tiny silent WAV, played once inside the opening tap to unlock the element on iOS. */
const SILENT_WAV =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

const VOLUME = 0.9;
const FADE_IN_S = 0.8;
const FADE_OUT_S = 1.2;

class PreviewPlayer {
  private el: HTMLAudioElement | null = null;
  private fadeRaf = 0;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private current: string | null = null;
  private remainingMs = 0;
  private startedAt = 0;

  private audio(): HTMLAudioElement | null {
    if (this.el) return this.el;
    if (typeof Audio === 'undefined') return null;
    const el = new Audio();
    el.preload = 'auto';
    el.crossOrigin = null;
    (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
    this.el = el;
    return el;
  }

  /** Call inside a tap/click handler, before any preview should play. */
  unlock(): void {
    const el = this.audio();
    if (!el || this.current) return;
    el.src = SILENT_WAV;
    el.volume = 0;
    void el.play().then(
      () => el.pause(),
      () => undefined,
    );
  }

  /** Starts `url` with a fade-in, stopping (with a fade-out) after `seconds`. */
  play(url: string, seconds: number): void {
    const el = this.audio();
    if (!el) return;
    this.clearTimers();
    this.current = url;
    el.src = url;
    el.currentTime = 0;
    el.volume = 0;
    this.remainingMs = seconds * 1000;
    void el.play().then(
      () => {
        if (this.current !== url) return;
        this.fade(VOLUME, FADE_IN_S);
        this.armStop();
      },
      () => {
        // autoplay refused (no tap yet) or the clip failed: stay silent
        if (this.current === url) this.current = null;
      },
    );
  }

  get isPlaying(): boolean {
    return this.current !== null;
  }

  pause(): void {
    const el = this.el;
    if (!el || !this.current) return;
    this.remainingMs -= performance.now() - this.startedAt;
    this.clearTimers();
    el.pause();
  }

  resume(): void {
    const el = this.el;
    if (!el || !this.current) return;
    if (this.remainingMs <= 0) return this.stop();
    void el.play().then(
      () => {
        this.fade(VOLUME, 0.3);
        this.armStop();
      },
      () => undefined,
    );
  }

  /** Fades out and stops. */
  stop(): void {
    const el = this.el;
    if (!el || !this.current) return;
    const url = this.current;
    this.current = null;
    this.clearTimers();
    this.fade(0, FADE_OUT_S, () => {
      if (this.current === null && el.src === url) el.pause();
    });
  }

  private armStop(): void {
    this.startedAt = performance.now();
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = setTimeout(() => this.stop(), Math.max(0, this.remainingMs - FADE_OUT_S * 1000));
  }

  private clearTimers(): void {
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = null;
    cancelAnimationFrame(this.fadeRaf);
  }

  /** Volume ramp. (iOS ignores element volume, so there it simply starts and stops.) */
  private fade(to: number, seconds: number, done?: () => void): void {
    const el = this.el;
    if (!el) return;
    cancelAnimationFrame(this.fadeRaf);
    const from = el.volume;
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / (seconds * 1000));
      el.volume = Math.max(0, Math.min(1, from + (to - from) * k));
      if (k < 1) this.fadeRaf = requestAnimationFrame(step);
      else done?.();
    };
    this.fadeRaf = requestAnimationFrame(step);
  }
}

export const previewPlayer = new PreviewPlayer();
