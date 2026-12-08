/**
 * Full-screen story player. The music clock drives everything: each card lasts N bars, the
 * progress bar and the shader pulse read the same clock every frame, and hold-to-pause
 * suspends the audio (which freezes the clock). Taps re-start the next card on the next beat
 * so auto-advances keep landing on the beat.
 *
 * Phones: the card fills the screen. Wide screens: a centred 9:16 card over an ambient glow,
 * with prev/next buttons and keyboard hints.
 */
import { AnimatePresence, motion, type Variants } from 'framer-motion';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ShareButton } from '../../share/ShareButton';
import type { Music, SfxKind } from '../audio/music';
import { findPreview, peekPreview, previewPlayer, type Preview } from '../audio/preview';
import type { SongPick } from '../../types';
import { Field } from '../shader/Field';
import { paletteFor, regionMask, type SkinId } from '../skins';
import { CardEnvContext } from './kit';
import type { CardSpec, StoryCtx } from './types';

const HOLD_MS = 200;
/** Skins whose accent headlines glow on the beat (index.css reads --pulse). */
const PULSE_SKINS: ReadonlySet<SkinId> = new Set(['orbit', 'ember']);
/** --pulse is written in 1/12 steps: invisible on an 18-36px glow, and far fewer restyles. */
const PULSE_STEPS = 12;

export interface StoryProps {
  title: string;
  cards: CardSpec[];
  ctx: StoryCtx;
  music: Music;
  muted: boolean;
  onMute: (m: boolean) => void;
  onExit: () => void;
}

interface Fit {
  scale: number;
  height: number;
  wide: boolean;
}

/**
 * Scales the 360-wide logical card to the screen. Phones taller than 9:16 get a taller card
 * (fills the screen, no letterbox); wider screens get a centred 9:16 card with room around it.
 */
export function useFitScale() {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit>({ scale: 1, height: 640, wide: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.height / r.width >= 640 / 360) {
        const scale = r.width / 360;
        setFit({ scale, height: Math.min(860, r.height / scale), wide: false });
      } else {
        const wide = r.width >= 640;
        setFit({ scale: (r.height * (wide ? 0.9 : 1)) / 640, height: 640, wide });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...fit };
}

/** Card-to-card transitions, one feel per skin. `custom` = direction (+1 next, -1 back). */
const TRANSITIONS: Record<SkinId, Variants> = {
  // paper slips sliding across the desk
  riso: {
    enter: (d: number) => ({ x: 70 * d, rotate: 2 * d, opacity: 0 }),
    center: { x: 0, rotate: 0, opacity: 1, transition: { type: 'spring', stiffness: 260, damping: 26 } },
    exit: (d: number) => ({ x: -70 * d, rotate: -2 * d, opacity: 0, transition: { duration: 0.22 } }),
  },
  // zooming through the rings
  orbit: {
    enter: (d: number) => ({ scale: d > 0 ? 1.18 : 0.86, opacity: 0, filter: 'blur(10px)' }),
    center: { scale: 1, opacity: 1, filter: 'blur(0px)', transition: { duration: 0.5, ease: [0.2, 0.8, 0.2, 1] } },
    exit: (d: number) => ({ scale: d > 0 ? 0.86 : 1.18, opacity: 0, filter: 'blur(10px)', transition: { duration: 0.3 } }),
  },
  // a hard horizontal push, like turning a page in a printed grid
  swiss: {
    enter: (d: number) => ({ x: d > 0 ? '100%' : '-100%' }),
    center: { x: '0%', transition: { duration: 0.5, ease: [0.76, 0, 0.24, 1] } },
    exit: (d: number) => ({ x: d > 0 ? '-35%' : '35%', opacity: 0, transition: { duration: 0.5, ease: [0.76, 0, 0.24, 1] } }),
  },
  // curtain wipe rising from the horizon
  ember: {
    enter: (d: number) => ({ clipPath: d > 0 ? 'inset(100% 0 0 0)' : 'inset(0 0 100% 0)', y: 30 * d }),
    center: { clipPath: 'inset(0% 0 0% 0)', y: 0, transition: { duration: 0.55, ease: [0.7, 0, 0.2, 1] } },
    exit: { opacity: 0, transition: { duration: 0.2 } },
  },
};

/** How long a song card plays its preview clip (the clips are 30 s). */
const PREVIEW_SECONDS = 15;

/** The song a card shows, if it is a song card ('song', 'g-song', 'd-song'). */
function songPickFor(card: CardSpec, ctx: StoryCtx): SongPick | null {
  const r = ctx.ai.results;
  if (!r) return null;
  if (card.id === 'song') return ctx.member ? (r.members[ctx.member.id]?.song ?? null) : null;
  if (card.id === 'g-song' || card.id === 'd-song') return r.group.song;
  return null;
}

export function Story({ title, cards, ctx, music, muted, onMute, onExit }: StoryProps) {
  const skin = ctx.skin;
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState(1);
  const [ended, setEnded] = useState(false);
  const [paused, setPaused] = useState(false);
  const indexRef = useRef(0);
  const cardStart = useRef(0);
  const cardEnd = useRef(0);
  const fills = useRef<(HTMLDivElement | null)[]>([]);
  const frameRef = useRef<HTMLDivElement>(null);
  const hold = useRef<{ timer: ReturnType<typeof setTimeout> | null; held: boolean }>({ timer: null, held: false });
  const { ref: fitRef, scale, height, wide } = useFitScale();

  // Song previews (experiment): look up every song card's clip as soon as the picks exist, so
  // it is ready (and its card can be lengthened) by the time the card shows.
  const songKeys = cards.map((c) => songPickFor(c, ctx)).map((p) => (p ? `${p.title}\u{1F}${p.artist}` : ''));
  const songKeysSig = songKeys.join('\u{1E}');
  useEffect(() => {
    for (const c of cards) {
      const p = songPickFor(c, ctx);
      if (p) void findPreview(p.title, p.artist);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songKeysSig]);

  const durOf = useCallback(
    (i: number) => {
      const base = (cards[i]?.bars ?? skin.track.barsPerCard) * music.bar;
      const p = cards[i] ? songPickFor(cards[i]!, ctx) : null;
      // a song card with a clip stays up long enough to hear it
      return p && peekPreview(p.title, p.artist) ? Math.max(base, PREVIEW_SECONDS + 0.5) : base;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards, music, skin, songKeysSig],
  );

  /**
   * Card i runs from `start` (beat-snapped, so taps feel instant) to the nearest bar line about
   * N bars later, so every auto-advance, riser and impact resolves on a downbeat. The music
   * scheduler is told about both boundaries in advance.
   */
  const startCard = useCallback(
    (i: number, start: number, clear: boolean) => {
      const bar = music.bar;
      const end = Math.max(start + music.beat, Math.ceil((start + durOf(i) - bar / 2) / bar - 1e-6) * bar);
      cardStart.current = start;
      cardEnd.current = end;
      const c = cards[i]!;
      // on auto-advance the previous card already planned this boundary
      if (clear) music.plan(start, c.energy, c.impact ? 'impact' : i > 0 ? 'whoosh' : undefined, true);
      const n = cards[i + 1];
      if (n) music.plan(end, n.energy, n.impact ? 'impact' : 'whoosh');
    },
    [cards, durOf, music],
  );

  const goTo = useCallback(
    (i: number) => {
      const next = Math.max(0, Math.min(cards.length - 1, i));
      startCard(next, music.nextCue(), true);
      setDir(next >= indexRef.current ? 1 : -1);
      indexRef.current = next;
      setEnded(false);
      setIndex(next);
    },
    [cards.length, music, startCard],
  );

  // first card
  useEffect(() => {
    startCard(0, music.nextCue(), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the frame loop: progress bars, beat pulse, auto-advance on the bar line
  useEffect(() => {
    let raf = 0;
    // The beat glow is written only on the elements that read it (not the card root, which
    // restyled the whole card every frame), and only when its quantised value changes.
    const glow = PULSE_SKINS.has(skin.id) && !(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    let lastPulse = -1;
    const loop = () => {
      const i = indexRef.current;
      const t = music.now();
      let p = (t - cardStart.current) / (cardEnd.current - cardStart.current);
      if (p >= 1) {
        if (i < cards.length - 1) {
          // the scheduler already switched the music at cardEnd; just follow it
          startCard(i + 1, cardEnd.current, false);
          indexRef.current = i + 1;
          setDir(1);
          setIndex(i + 1);
          p = 0;
        } else {
          p = 1;
          setEnded(true);
        }
      }
      fills.current.forEach((el, j) => {
        if (!el) return;
        const v = j < indexRef.current ? 1 : j > indexRef.current ? 0 : Math.max(0, Math.min(1, p));
        el.style.transform = `scaleX(${v})`;
      });
      if (glow) {
        const q = Math.round(music.pulse() * PULSE_STEPS);
        if (q !== lastPulse) {
          lastPulse = q;
          const v = (q / PULSE_STEPS).toFixed(3);
          frameRef.current?.querySelectorAll<HTMLElement>('.display.accent').forEach((el) => el.style.setProperty('--pulse', v));
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [music, cards.length, startCard, skin.id]);

  const setPausedBoth = useCallback(
    (v: boolean) => {
      if (v) music.pause();
      else music.resume();
      setPaused(v);
    },
    [music],
  );

  // Song card: play the matched song's preview (soundtrack ducked), stop it when the card goes.
  const [activePreview, setActivePreview] = useState<Preview | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const currentSongKey = songKeys[index] ?? '';
  useEffect(() => {
    const pick = cards[index] ? songPickFor(cards[index]!, ctx) : null;
    if (!pick || muted) return;
    let cancelled = false;
    let started = false;
    void findPreview(pick.title, pick.artist).then((p) => {
      if (cancelled || !p) return;
      started = true;
      music.setMuted(true);
      previewPlayer.play(p.url, PREVIEW_SECONDS);
      if (music.isPaused) previewPlayer.pause();
      setActivePreview(p);
    });
    return () => {
      cancelled = true;
      if (!started) return;
      previewPlayer.stop();
      music.setMuted(mutedRef.current);
      setActivePreview(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, currentSongKey, muted, music]);

  const wasPaused = useRef(false);
  useEffect(() => {
    const was = wasPaused.current;
    wasPaused.current = paused;
    if (!activePreview || was === paused) return;
    if (paused) previewPlayer.pause();
    else previewPlayer.resume();
  }, [paused, activePreview]);

  // pause when the tab is hidden
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) setPausedBoth(true);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [setPausedBoth]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') goTo(indexRef.current + 1);
      else if (e.key === 'ArrowLeft') goTo(indexRef.current - 1);
      else if (e.key === ' ') {
        e.preventDefault();
        setPausedBoth(!music.isPaused);
      } else if (e.key === 'Escape') onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goTo, onExit, setPausedBoth, music]);

  const onPointerDown = (e: React.PointerEvent) => {
    // keep the release coming back here even if the pointer leaves the frame, so a hold always ends
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    hold.current.held = false;
    hold.current.timer = setTimeout(() => {
      hold.current.held = true;
      setPausedBoth(true);
    }, HOLD_MS);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (hold.current.timer) clearTimeout(hold.current.timer);
    hold.current.timer = null;
    if (hold.current.held) {
      hold.current.held = false;
      setPausedBoth(false);
      return;
    }
    if (music.isPaused) setPausedBoth(false);
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX - r.left < r.width * 0.3) goTo(indexRef.current - 1);
    else goTo(indexRef.current + 1);
  };

  // interactive bits inside a card pause the story while touched
  const interact = useCallback((active: boolean) => setPausedBoth(active), [setPausedBoth]);
  const sfx = useCallback((kind: SfxKind, i?: number) => music.sfx(kind, i), [music]);

  const card = cards[index]!;
  const pal = paletteFor(skin, index);
  const bg = pal.bg ?? skin.bg;
  const [my, mh] = regionMask(card.field);
  const strength = card.field === 'full' ? skin.fullStrength : 1;
  const frameStyle = {
    '--ink': skin.ink,
    '--muted': skin.muted,
    '--accent': pal.accent,
    '--panel': skin.panel,
    '--line': skin.panel,
    '--bg': bg,
    width: 360,
    height,
    transform: `scale(${scale})`,
    color: skin.ink,
  } as CSSProperties;
  const Comp = card.Component;
  const stop = (e: React.PointerEvent | React.MouseEvent) => e.stopPropagation();
  const cardW = 360 * scale;
  const sideBtn = 'grid h-12 w-12 place-items-center rounded-full text-[20px] transition hover:scale-110 disabled:opacity-30';

  return (
    <div ref={fitRef} className="fixed inset-0 flex items-center justify-center overflow-hidden" style={{ background: skin.dark ? '#040507' : '#e9e4d8' }}>
      {/* ambient glow behind the card on wide screens */}
      {wide ? (
        <AnimatePresence initial={false}>
          <motion.div
            key={index}
            aria-hidden
            className="pointer-events-none absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.8 }}
            style={{
              background: `radial-gradient(40% 55% at 30% 40%, ${pal.stops[1]}55 0%, transparent 70%), radial-gradient(40% 55% at 72% 62%, ${pal.stops[2]}44 0%, transparent 70%)`,
            }}
          />
        </AnimatePresence>
      ) : null}

      {wide ? (
        <>
          <button
            type="button"
            aria-label="Previous card"
            disabled={index === 0}
            onClick={() => goTo(index - 1)}
            className={`${sideBtn} absolute top-1/2 -translate-y-1/2`}
            style={{ left: `calc(50% - ${cardW / 2 + 76}px)`, background: skin.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)', color: skin.dark ? '#fff' : '#111' }}
          >
            ←
          </button>
          <button
            type="button"
            aria-label="Next card"
            disabled={index === cards.length - 1}
            onClick={() => goTo(index + 1)}
            className={`${sideBtn} absolute top-1/2 -translate-y-1/2`}
            style={{ left: `calc(50% + ${cardW / 2 + 28}px)`, background: skin.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)', color: skin.dark ? '#fff' : '#111' }}
          >
            →
          </button>
          <div className="mono absolute bottom-[1.6vh] left-1/2 -translate-x-1/2 text-[10px] tracking-[0.16em] uppercase" style={{ color: skin.dark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.45)' }}>
            ← → skip · space pause · esc close · move the mouse over the card
          </div>
        </>
      ) : null}

      <div
        ref={frameRef}
        data-skin={skin.id}
        className={`story-frame relative shrink-0 origin-center overflow-hidden select-none ${wide ? 'rounded-[22px] shadow-[0_40px_120px_rgba(0,0,0,0.45)]' : ''}`}
        style={frameStyle}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          if (hold.current.timer) clearTimeout(hold.current.timer);
          hold.current.timer = null;
          if (hold.current.held) {
            hold.current.held = false;
            setPausedBoth(false);
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Field
          className="absolute inset-0 h-full w-full"
          mode={skin.mode}
          bg={bg}
          stops={pal.stops}
          mask={[my, mh]}
          strength={strength}
          pitch={skin.pitch}
          pulse={() => music.pulse()}
          paused={paused}
          seed={3.7}
        />

        <AnimatePresence initial={false} custom={dir}>
          <motion.div
            key={card.id}
            className="absolute inset-0"
            custom={dir}
            variants={TRANSITIONS[skin.id]}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <CardEnvContext.Provider
              value={{ still: false, beat: music.beat, skin: skin.id, region: card.field, index, total: cards.length, interact, sfx }}
            >
              <Comp ctx={ctx} still={false} />
            </CardEnvContext.Provider>
          </motion.div>
        </AnimatePresence>

        {/* chrome */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 px-3 pt-3">
          <div className="flex gap-1">
            {cards.map((c, i) => (
              <div key={c.id} className="h-[3px] flex-1 overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, var(--ink) 22%, transparent)' }}>
                <div
                  ref={(el) => {
                    fills.current[i] = el;
                  }}
                  className="h-full w-full origin-left rounded-full"
                  style={{ background: 'var(--ink)', transform: 'scaleX(0)' }}
                />
              </div>
            ))}
          </div>
          <div className="pointer-events-auto mt-2.5 flex items-center justify-between gap-2" onPointerDown={stop} onPointerUp={stop}>
            <span className="mono truncate text-[10px] tracking-[0.14em] uppercase" style={{ color: 'var(--muted)' }}>
              {title}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <ShareButton ctx={ctx} cards={cards} index={index} setPaused={setPausedBoth} isPaused={() => music.isPaused} />
              <button type="button" className="chip grid h-6 w-6 place-items-center rounded-full text-[11px]" onClick={() => onMute(!muted)} aria-label={muted ? 'Unmute' : 'Mute'}>
                {muted ? '\u{1F507}' : '\u{1F50A}'}
              </button>
              <button type="button" className="chip grid h-6 w-6 place-items-center rounded-full text-[13px] leading-none" onClick={onExit} aria-label="Close story">
                ×
              </button>
            </div>
          </div>
        </div>

        {/* song preview credit (Apple's terms: attribute and link back) */}
        <AnimatePresence>
          {activePreview ? (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="absolute top-[46px] right-3 z-10"
              onPointerDown={stop}
              onPointerUp={stop}
            >
              {activePreview.pageUrl ? (
                <a
                  href={activePreview.pageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="chip mono rounded-full px-2.5 py-1 text-[9px] tracking-[0.12em] uppercase"
                >
                  {'\u{266A}'} Preview · Apple Music
                </a>
              ) : (
                <span className="chip mono rounded-full px-2.5 py-1 text-[9px] tracking-[0.12em] uppercase">{'\u{266A}'} Preview · Apple Music</span>
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {paused ? (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="pointer-events-none absolute inset-x-0 bottom-4 z-10 text-center"
            >
              <span className="chip mono rounded-full px-3 py-1.5 text-[10px] tracking-[0.14em] uppercase">Paused</span>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {ended ? (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            className="absolute inset-x-0 bottom-0 z-10 flex justify-center gap-2 pb-5"
            onPointerDown={stop}
            onPointerUp={stop}
          >
            <button type="button" className="chip mono rounded-full px-4 py-2.5 text-[10px] tracking-[0.14em] uppercase" onClick={() => goTo(0)}>
              Replay
            </button>
            <button
              type="button"
              className="mono rounded-full px-4 py-2.5 text-[10px] tracking-[0.14em] uppercase"
              style={{ background: 'var(--ink)', color: 'var(--bg)' }}
              onClick={onExit}
            >
              Pick someone else
            </button>
          </motion.div>
        ) : null}
      </div>
    </div>
  );
}
